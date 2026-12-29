// ============================================
// COOPERATIVA EL TRIUNFO - CONTROLLER
// Socios trabajadores y su feria (HU-03, HU-04, HU-06)
// ============================================
//
// El trabajador es un expediente de la PERSONA, separado del de ahorrista:
// darlo de alta no crea un socio ahorrista (HU-03, criterio 6), y ser
// ahorrista no lo convierte en trabajador.
//
// La feria no es un campo del trabajador sino un historial: cambiar de feria
// cierra la asociación actual y abre otra (RF-FER-04/05). Así un pago
// histórico conserva la feria que había en su momento.

import type { Request, Response } from 'express';
import { Prisma, type EstadoTrabajador } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { z } from 'zod';
import { BadRequestError, ConflictError, NotFoundError } from '../middleware/errorHandler';
import { registrarAuditoria } from '../services/auditoriaService';
import { normalizarIdentificacion } from '../services/personasService';
import { etiquetaFeria, formatearTrabajador, includeTrabajador } from '../services/trabajadoresService';
import { unirTrabajadores } from '../services/listadoTrabajadoresService';
import { actualizarMontosTriunfo, montosTriunfo } from '../services/montosTriunfoService';
import { verificarCupoPorCedula } from '../services/sectorFeriaService';
import { datosPersona, personaSchema } from './personasController';
import { bloquearTrabajador } from '../utils/bloqueos';
import { fechaDia, hoyDia, textoDia } from '../utils/fechaDia';
import { responderError, responderInvalido } from '../utils/responderError';

const ESTADOS: EstadoTrabajador[] = ['activo', 'suspendido', 'retirado', 'inactivo'];

// ============================================
// SCHEMAS
// ============================================

const crearTrabajadorSchema = z
  .object({
    /** Persona ya registrada (la que devolvió la búsqueda por identificación) */
    persona_id: z.number().int().positive().optional(),
    /** O los datos para registrarla; si la identificación ya existe se reutiliza */
    persona: personaSchema.optional(),
    /** Vacío: se genera T-000001, T-000002... */
    codigo_trabajador: z.string().trim().max(20).optional().nullable(),
    feria_id: z.number({ required_error: 'Seleccione la feria' }).int().positive(),
    fecha_ingreso: z.string().min(1, 'Indique la fecha de ingreso'),
    observaciones: z.string().trim().max(1000).optional().nullable(),
  })
  .refine((d) => d.persona_id !== undefined || d.persona !== undefined, {
    message: 'Indique la persona',
    path: ['persona'],
  });

const actualizarTrabajadorSchema = z.object({
  codigo_trabajador: z.string().trim().min(1).max(20).optional(),
  fecha_ingreso: z.string().optional(),
  observaciones: z.string().trim().max(1000).optional().nullable(),
  /** Retirar tiene su propia operación: exige fecha y motivo, y cierra la feria */
  estado: z.enum(['activo', 'suspendido', 'inactivo']).optional(),
});

const trasladoSchema = z.object({
  feria_id: z.number({ required_error: 'Seleccione la nueva feria' }).int().positive(),
  fecha: z.string().min(1, 'Indique la fecha del traslado'),
  motivo: z.string().trim().min(5, 'Explique el motivo del traslado').max(500),
});

const retiroSchema = z.object({
  fecha_salida: z.string().min(1, 'Indique la fecha de salida'),
  motivo: z.string().trim().min(5, 'Explique el motivo del retiro').max(500),
});

// ============================================
// HELPERS
// ============================================

const idDeRuta = (req: Request): number => {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) throw new BadRequestError('ID inválido');
  return id;
};

const noFutura = (fecha: Date, campo: string): void => {
  if (fecha > hoyDia()) throw new BadRequestError(`${campo} no puede ser posterior a hoy`);
};

const feriaActiva = async (tx: Prisma.TransactionClient, feriaId: number) => {
  const feria = await tx.ubicacion.findUnique({ where: { id: feriaId } });
  if (!feria) throw new NotFoundError('Feria no encontrada');
  // Un sector es de socios particulares: el trabajador va siempre a una feria
  if (feria.tipo !== 'feria') throw new BadRequestError(`${etiquetaFeria(feria)} es un sector, no una feria`);
  if (!feria.estado) throw new BadRequestError(`La feria ${etiquetaFeria(feria)} está inactiva`);
  return feria;
};

/** T-000001. Un código manual con otro formato no interrumpe la secuencia. */
const siguienteCodigo = async (tx: Prisma.TransactionClient): Promise<string> => {
  const ultimo = await tx.$queryRaw<{ n: number | null }[]>`
    SELECT MAX(CAST(SUBSTRING(codigo_trabajador FROM 3) AS INTEGER))::int AS n
    FROM socios_trabajadores
    WHERE codigo_trabajador ~ '^T-[0-9]+$'
  `;
  return `T-${String((ultimo[0]?.n ?? 0) + 1).padStart(6, '0')}`;
};

const cargarDetalle = async (id: number) => {
  const [trabajador] = await Promise.all([
    prisma.socioTrabajador.findUnique({
      where: { id },
      include: {
        ...includeTrabajador,
        persona: {
          include: {
            socios: {
              select: { id: true, codigo_socio: true, estado: true, fecha_inscripcion: true },
              orderBy: { fecha_inscripcion: 'desc' },
            },
          },
        },
      },
    }),
  ]);
  if (!trabajador) throw new NotFoundError('Trabajador no encontrado');

  const formateado = formatearTrabajador(trabajador);
  const expedientes = trabajador.persona.socios;
  return {
    ...formateado,
    // HU-04: expedientes de ahorrista de la misma persona
    ahorrista: {
      expedientes,
      tiene_expediente_activo: expedientes.some((s) => s.estado === 'activo'),
    },
  };
};

// ============================================
// CONSULTAS
// ============================================

/** El socio que trabaja en El Triunfo, con la misma forma que el trabajador de feria */
const selectTriunfo = {
  id: true,
  codigo_socio: true,
  cedula: true,
  nombre: true,
  apellido: true,
  telefono: true,
  estado: true,
  persona_id: true,
  fecha_ingreso_trabajo: true,
  persona: { select: includeTrabajador.persona.select },
  ubicacion: { select: { id: true, codigo: true, nombre: true, direccion: true } },
} satisfies Prisma.SocioSelect;

const formatearTriunfo = (s: Prisma.SocioGetPayload<{ select: typeof selectTriunfo }>) => ({
  origen: 'triunfo' as const,
  es_trabajador_triunfo: true,
  id: s.id,
  persona_id: s.persona_id,
  codigo_trabajador: s.codigo_socio,
  // La que se anota en Socios (29/12); la de inscripción como socio es otra
  // cosa y no se hace pasar por ella
  fecha_ingreso: s.fecha_ingreso_trabajo,
  estado: s.estado,
  persona: s.persona ?? {
    id: null,
    tipo_identificacion: 'V' as const,
    numero_identificacion: s.cedula,
    nombres: s.nombre,
    apellidos: s.apellido,
    telefono: s.telefono,
  },
  feria_actual: s.ubicacion,
  salud: { asignada: false, detalle: 'La de su expediente de socio' },
});

/**
 * GET /api/trabajadores?tipo=&feria_id=&estado=&busqueda=&ingreso_desde=&ingreso_hasta=&page=&limit=
 * RF-FER-06: por feria, estado, nombre, identificación y fecha de ingreso.
 * `tipo`: feria, triunfo, o nada para los dos.
 */
export const listarTrabajadores = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = req.query;
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 20));
    const where: Prisma.SocioTrabajadorWhereInput = {};
    const whereTriunfo: Prisma.SocioWhereInput = { es_trabajador_triunfo: true, estado: { not: 'invalido' } };

    const tipo = String(q.tipo ?? '');
    if (!['', 'feria', 'triunfo'].includes(tipo)) throw new BadRequestError(`Tipo inválido: ${tipo}`);
    // Quien además tiene expediente de feria sale con ese expediente
    if (tipo === 'triunfo') where.persona = { socios: { some: { es_trabajador_triunfo: true } } };
    let conTriunfo = tipo !== 'feria';

    if (q.estado) {
      const estado = String(q.estado) as EstadoTrabajador;
      if (!ESTADOS.includes(estado)) throw new BadRequestError(`Estado inválido: ${estado}`);
      where.estado = estado;
      // Un socio nunca está "inactivo"
      if (estado === 'inactivo') conTriunfo = false;
      else whereTriunfo.estado = estado;
    }

    if (q.feria_id) {
      const feriaId = Number(q.feria_id);
      if (!Number.isInteger(feriaId) || feriaId <= 0) throw new BadRequestError('Feria inválida');
      // Por la feria ACTUAL: los que ya se fueron de esa feria no aparecen
      where.ferias = { some: { feria_id: feriaId, fecha_fin: null } };
      whereTriunfo.ubicacion_id = feriaId;
    }

    const desde = q.ingreso_desde ? fechaDia(String(q.ingreso_desde), 'Ingreso desde') : null;
    const hasta = q.ingreso_hasta ? fechaDia(String(q.ingreso_hasta), 'Ingreso hasta') : null;
    if (desde || hasta) {
      const rango = { ...(desde ? { gte: desde } : {}), ...(hasta ? { lte: hasta } : {}) };
      where.fecha_ingreso = rango;
      // Los de El Triunfo, por la que se anota en Socios; quien no la tiene no sale
      whereTriunfo.fecha_ingreso_trabajo = rango;
    }

    const busqueda = String(q.busqueda ?? '').trim();
    if (busqueda) {
      const digitos = busqueda.replace(/\D/g, '');
      const insensible = Prisma.QueryMode.insensitive;
      const palabras = busqueda.split(/\s+/);
      where.OR = [
        { codigo_trabajador: { contains: busqueda, mode: insensible } },
        ...(digitos.length >= 3 ? [{ persona: { numero_identificacion: { contains: digitos } } }] : []),
        {
          AND: palabras.map((palabra) => ({
            persona: {
              OR: [
                { nombres: { contains: palabra, mode: insensible } },
                { apellidos: { contains: palabra, mode: insensible } },
              ],
            },
          })),
        },
      ];
      whereTriunfo.OR = [
        { codigo_socio: { contains: busqueda, mode: insensible } },
        ...(digitos.length >= 3 ? [{ cedula: { contains: digitos } }] : []),
        {
          AND: palabras.map((palabra) => ({
            OR: [
              { nombre: { contains: palabra, mode: insensible } },
              { apellido: { contains: palabra, mode: insensible } },
            ],
          })),
        },
      ];
    }

    // Primero sólo lo necesario para unir y ordenar; el detalle, de la página
    const [deFeria, deTriunfo] = await Promise.all([
      prisma.socioTrabajador.findMany({
        where,
        select: { id: true, persona_id: true, estado: true, persona: { select: { apellidos: true, nombres: true } } },
      }),
      conTriunfo
        ? prisma.socio.findMany({
            where: whereTriunfo,
            select: { id: true, persona_id: true, cedula: true, estado: true, apellido: true, nombre: true },
          })
        : [],
    ]);
    const claves = unirTrabajadores(
      deFeria.map((t) => ({ ...t, nombre: `${t.persona.apellidos} ${t.persona.nombres}` })),
      deTriunfo.map((s) => ({ ...s, nombre: `${s.apellido} ${s.nombre}` }))
    );
    const total = claves.length;
    const deLaPagina = claves.slice((page - 1) * limit, page * limit);
    const ids = (origen: 'feria' | 'triunfo') => deLaPagina.filter((c) => c.origen === origen).map((c) => c.id);

    const [trabajadores, socios] = await Promise.all([
      prisma.socioTrabajador.findMany({
        where: { id: { in: ids('feria') } },
        include: {
          ...includeTrabajador,
          persona: {
            select: {
              ...includeTrabajador.persona.select,
              socios: { where: { es_trabajador_triunfo: true }, select: { id: true }, take: 1 },
            },
          },
        },
      }),
      prisma.socio.findMany({ where: { id: { in: ids('triunfo') } }, select: selectTriunfo }),
    ]);
    const filas = new Map<string, unknown>([
      ...trabajadores.map((t): [string, unknown] => {
        const { socios: marcados, ...persona } = t.persona;
        return [
          `feria${t.id}`,
          { ...formatearTrabajador(t), persona, origen: 'feria', es_trabajador_triunfo: marcados.length > 0 },
        ];
      }),
      ...socios.map((s): [string, unknown] => [`triunfo${s.id}`, formatearTriunfo(s)]),
    ]);

    res.json({
      success: true,
      data: deLaPagina.map((c) => filas.get(`${c.origen}${c.id}`)).filter(Boolean),
      meta: { total, page, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    responderError(res, error, 'Error al listar los trabajadores');
  }
};

/** GET /api/trabajadores/:id — ficha con historial de ferias y expedientes ahorristas */
export const obtenerTrabajador = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await cargarDetalle(idDeRuta(req)) });
  } catch (error) {
    responderError(res, error, 'Error al obtener el trabajador');
  }
};

// ============================================
// OPERACIONES
// ============================================

/**
 * POST /api/trabajadores
 *
 * Reutiliza la persona si la identificación ya existe (HU-01, criterio 4) y
 * rechaza a quien ya tiene un expediente de trabajador sin retirar. Queda
 * activo, en su feria, con salud asignada por derivación; no se crea ningún
 * expediente de ahorrista.
 */
export const crearTrabajador = async (req: Request, res: Response): Promise<void> => {
  try {
    const validacion = crearTrabajadorSchema.safeParse(req.body);
    if (!validacion.success) return responderInvalido(res, validacion.error);
    const d = validacion.data;

    const ingreso = fechaDia(d.fecha_ingreso, 'La fecha de ingreso');
    noFutura(ingreso, 'La fecha de ingreso');

    const id = await prisma.$transaction(async (tx) => {
      const feria = await feriaActiva(tx, d.feria_id);

      // --- Persona: la indicada, la de esa identificación, o una nueva ---
      let persona;
      if (d.persona_id !== undefined) {
        persona = await tx.persona.findUnique({ where: { id: d.persona_id } });
        if (!persona) throw new NotFoundError('Persona no encontrada');
      } else {
        const datos = d.persona!;
        const numero = normalizarIdentificacion(datos.tipo_identificacion, datos.numero_identificacion);
        persona =
          (await tx.persona.findUnique({ where: { numero_identificacion: numero } })) ??
          (await tx.persona.create({
            data: {
              ...datosPersona(datos),
              nombres: datos.nombres,
              apellidos: datos.apellidos,
              numero_identificacion: numero,
              created_by: req.user?.userId ?? null,
            },
          }));
      }

      const vigente = await tx.socioTrabajador.findFirst({
        where: { persona_id: persona.id, estado: { not: 'retirado' } },
      });
      if (vigente) {
        throw new ConflictError(
          `${persona.nombres} ${persona.apellidos} ya es trabajador (${vigente.codigo_trabajador}, ${vigente.estado}). ` +
            'Para cambiarlo de feria use Trasladar.',
          { trabajador_id: vigente.id }
        );
      }

      // Si ya es socio de otra feria, quedaría en dos ferias
      await verificarCupoPorCedula(tx, {
        cedula: persona.numero_identificacion,
        tipo: 'feria',
        personaId: persona.id,
      });

      const codigo = d.codigo_trabajador || (await siguienteCodigo(tx));
      const existeCodigo = await tx.socioTrabajador.findUnique({ where: { codigo_trabajador: codigo } });
      if (existeCodigo) throw new ConflictError(`El código ${codigo} ya está en uso`);

      const trabajador = await tx.socioTrabajador.create({
        data: {
          persona_id: persona.id,
          codigo_trabajador: codigo,
          fecha_ingreso: ingreso,
          observaciones: d.observaciones || null,
          created_by: req.user?.userId ?? null,
        },
      });

      await tx.trabajadorFeria.create({
        data: {
          trabajador_id: trabajador.id,
          feria_id: feria.id,
          fecha_inicio: ingreso,
          motivo_cambio: 'Ingreso',
          created_by: req.user?.userId ?? null,
        },
      });

      await registrarAuditoria(tx, {
        req,
        accion: 'CREAR',
        modulo: 'trabajadores',
        registro_id: trabajador.id,
        despues: { trabajador, persona_id: persona.id, feria: feria.codigo },
      });

      return trabajador.id;
    });

    res.status(201).json({ success: true, data: await cargarDetalle(id), message: 'Trabajador registrado' });
  } catch (error) {
    responderError(res, error, 'Error al registrar el trabajador');
  }
};

/** PUT /api/trabajadores/:id — código, fecha de ingreso, observaciones y estado (no el retiro) */
export const actualizarTrabajador = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = idDeRuta(req);
    const validacion = actualizarTrabajadorSchema.safeParse(req.body);
    if (!validacion.success) return responderInvalido(res, validacion.error);
    const d = validacion.data;

    await prisma.$transaction(async (tx) => {
      await bloquearTrabajador(tx, id);
      const actual = await tx.socioTrabajador.findUniqueOrThrow({
        where: { id },
        include: { ferias: { orderBy: { fecha_inicio: 'asc' } } },
      });
      if (actual.estado === 'retirado') {
        throw new ConflictError('El trabajador está retirado. Si vuelve a trabajar, regístrelo de nuevo.');
      }

      let ingreso: Date | undefined;
      if (d.fecha_ingreso !== undefined) {
        ingreso = fechaDia(d.fecha_ingreso, 'La fecha de ingreso');
        noFutura(ingreso, 'La fecha de ingreso');
        const primera = actual.ferias[0];
        const segunda = actual.ferias[1];
        // La primera asociación nace con el ingreso: se corrige junto con él,
        // siempre que no quede después del traslado siguiente
        if (segunda && ingreso > segunda.fecha_inicio) {
          throw new BadRequestError(
            `La fecha de ingreso no puede ser posterior al primer traslado (${textoDia(segunda.fecha_inicio)})`
          );
        }
        if (primera && primera.fecha_inicio.getTime() === actual.fecha_ingreso.getTime()) {
          await tx.trabajadorFeria.update({ where: { id: primera.id }, data: { fecha_inicio: ingreso } });
        }
      }

      if (d.codigo_trabajador && d.codigo_trabajador !== actual.codigo_trabajador) {
        const otro = await tx.socioTrabajador.findUnique({ where: { codigo_trabajador: d.codigo_trabajador } });
        if (otro) throw new ConflictError(`El código ${d.codigo_trabajador} ya está en uso`);
      }

      const actualizado = await tx.socioTrabajador.update({
        where: { id },
        data: {
          ...(d.codigo_trabajador ? { codigo_trabajador: d.codigo_trabajador } : {}),
          ...(ingreso ? { fecha_ingreso: ingreso } : {}),
          ...(d.observaciones !== undefined ? { observaciones: d.observaciones || null } : {}),
          ...(d.estado ? { estado: d.estado } : {}),
        },
      });

      await registrarAuditoria(tx, {
        req,
        accion: 'ACTUALIZAR',
        modulo: 'trabajadores',
        registro_id: id,
        antes: { ...actual, ferias: undefined },
        despues: actualizado,
      });
    });

    res.json({ success: true, data: await cargarDetalle(id), message: 'Trabajador actualizado' });
  } catch (error) {
    responderError(res, error, 'Error al actualizar el trabajador');
  }
};

/**
 * POST /api/trabajadores/:id/traslado-feria
 *
 * HU-06: cierra la asociación actual en la fecha del traslado y abre la nueva
 * desde esa fecha, con el motivo. Nada se modifica hacia atrás.
 */
export const trasladarTrabajador = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = idDeRuta(req);
    const validacion = trasladoSchema.safeParse(req.body);
    if (!validacion.success) return responderInvalido(res, validacion.error);
    const d = validacion.data;

    const fecha = fechaDia(d.fecha, 'La fecha del traslado');
    noFutura(fecha, 'La fecha del traslado');

    await prisma.$transaction(async (tx) => {
      // Dos traslados a la vez leían la misma asociación abierta
      await bloquearTrabajador(tx, id);

      const trabajador = await tx.socioTrabajador.findUniqueOrThrow({ where: { id } });
      if (trabajador.estado === 'retirado' || trabajador.estado === 'inactivo') {
        throw new ConflictError(`No se puede trasladar a un trabajador ${trabajador.estado}`);
      }

      const destino = await feriaActiva(tx, d.feria_id);
      const actual = await tx.trabajadorFeria.findFirst({
        where: { trabajador_id: id, fecha_fin: null },
        include: { feria: true },
      });

      if (actual?.feria_id === destino.id) {
        throw new BadRequestError(`El trabajador ya está en la feria ${etiquetaFeria(destino)}`);
      }
      if (actual && fecha < actual.fecha_inicio) {
        throw new BadRequestError(
          `La fecha del traslado no puede ser anterior a su ingreso en ${etiquetaFeria(actual.feria)} ` +
            `(${textoDia(actual.fecha_inicio)})`
        );
      }

      if (actual) {
        await tx.trabajadorFeria.update({ where: { id: actual.id }, data: { fecha_fin: fecha } });
      }
      await tx.trabajadorFeria.create({
        data: {
          trabajador_id: id,
          feria_id: destino.id,
          fecha_inicio: fecha,
          motivo_cambio: d.motivo,
          created_by: req.user?.userId ?? null,
        },
      });

      await registrarAuditoria(tx, {
        req,
        accion: 'TRASLADO_FERIA',
        modulo: 'trabajadores',
        registro_id: id,
        antes: { feria: actual?.feria.codigo ?? null, desde: actual ? textoDia(actual.fecha_inicio) : null },
        despues: { feria: destino.codigo, desde: d.fecha, motivo: d.motivo },
      });
    });

    res.json({ success: true, data: await cargarDetalle(id), message: 'Traslado registrado' });
  } catch (error) {
    responderError(res, error, 'Error al trasladar el trabajador');
  }
};

/**
 * POST /api/trabajadores/:id/retiro
 *
 * Cierra la feria en la fecha de salida: desde ese día deja de tener salud por
 * la feria y de aparecer en su cálculo. El expediente se conserva.
 */
export const retirarTrabajador = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = idDeRuta(req);
    const validacion = retiroSchema.safeParse(req.body);
    if (!validacion.success) return responderInvalido(res, validacion.error);
    const d = validacion.data;

    const salida = fechaDia(d.fecha_salida, 'La fecha de salida');
    noFutura(salida, 'La fecha de salida');

    await prisma.$transaction(async (tx) => {
      await bloquearTrabajador(tx, id);

      const trabajador = await tx.socioTrabajador.findUniqueOrThrow({ where: { id } });
      if (trabajador.estado === 'retirado') throw new ConflictError('El trabajador ya está retirado');
      if (salida < trabajador.fecha_ingreso) {
        throw new BadRequestError(
          `La fecha de salida no puede ser anterior al ingreso (${textoDia(trabajador.fecha_ingreso)})`
        );
      }

      const abierta = await tx.trabajadorFeria.findFirst({ where: { trabajador_id: id, fecha_fin: null } });
      if (abierta) {
        if (salida < abierta.fecha_inicio) {
          throw new BadRequestError(
            `La fecha de salida no puede ser anterior a su ingreso en la feria actual (${textoDia(abierta.fecha_inicio)})`
          );
        }
        await tx.trabajadorFeria.update({ where: { id: abierta.id }, data: { fecha_fin: salida } });
      }

      const retirado = await tx.socioTrabajador.update({
        where: { id },
        data: { estado: 'retirado', fecha_salida: salida, motivo_salida: d.motivo },
      });

      await registrarAuditoria(tx, {
        req,
        accion: 'RETIRAR',
        modulo: 'trabajadores',
        registro_id: id,
        antes: { estado: trabajador.estado },
        despues: { estado: retirado.estado, fecha_salida: d.fecha_salida, motivo: d.motivo },
      });
    });

    res.json({ success: true, data: await cargarDetalle(id), message: 'Retiro registrado' });
  } catch (error) {
    responderError(res, error, 'Error al retirar el trabajador');
  }
};

// ============================================
// MONTOS DE LOS SOCIOS TRABAJADORES DE EL TRIUNFO (29/12)
// ============================================

const montosSchema = z.object({
  cuentas: z
    .array(z.object({ cuenta_id: z.number().int().positive(), saldo: z.number().min(0).max(100_000_000_000) }))
    .max(20)
    .default([]),
  aval_retiro_usd: z.number().min(0).max(10_000_000).optional().nullable(),
  nota: z.string().trim().max(200).optional().nullable(),
});

/** GET /api/trabajadores/triunfo/montos — ahorro, aval de retiro y deuda de cada uno */
export const listarMontosTriunfo = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await montosTriunfo() });
  } catch (error) {
    responderError(res, error, 'Error al consultar los montos de los trabajadores');
  }
};

/** PUT /api/trabajadores/triunfo/:socioId/montos — lo que informó contabilidad */
export const actualizarMontosTrabajadorTriunfo = async (req: Request, res: Response): Promise<void> => {
  try {
    const socioId = parseInt(String(req.params.socioId), 10);
    if (isNaN(socioId)) throw new BadRequestError('ID inválido');
    const v = montosSchema.safeParse(req.body);
    if (!v.success) throw new BadRequestError(v.error.errors[0]?.message ?? 'Datos inválidos');
    res.json({ success: true, data: await actualizarMontosTriunfo(socioId, v.data, req) });
  } catch (error) {
    responderError(res, error, 'Error al guardar los montos');
  }
};
