// ============================================
// COOPERATIVA EL TRIUNFO - CONTROLLER
// Pago masivo de salud de una feria
// ============================================

import type { Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { BadRequestError, ConflictError, NotFoundError } from '../middleware/errorHandler';
import { exigirReversoDelDia } from '../utils/reversoDelDia';
import { resolverTasaSemanal } from '../services/tasaCambioService';
import { obtenerTarifas } from '../services/tarifasService';
import { registrarAuditoria } from '../services/auditoriaService';
import { redondear } from '../services/cobroSemanalService';
import { etiquetaFeria } from '../services/trabajadoresService';
import {
  aplicarPagoDeSocio,
  conceptoPagoMasivo,
  montoBsDePrevia,
  previaPagoMasivo,
} from '../services/pagoMasivoFeriaService';
import { detallePagoMasivo, feriasPorPagar, listarPagosMasivos } from '../services/pagosMasivosConsultaService';
import { deshacerColecta, exigirSinCierre } from '../services/reversoColectaService';
import { obtenerTasaActual } from './colectaController';
import { bloquearSocios } from '../utils/bloqueos';
import { responderError } from '../utils/responderError';
import { fechaDia, hoyDia, textoDia } from '../utils/fechaDia';
import {
  diferenciaSemanas,
  formatearPeriodo,
  normalizarPeriodo,
  rangoDeSemana,
  semanaActual,
  semanasEnAno,
  type Periodo,
} from '../utils/calendarioSemanal';

// ============================================
// PAGO MASIVO DE SALUD DE UNA FERIA (15/12)
// ============================================
//
// "Gen. Pago Ferias" del sistema viejo: la feria descuenta la salud a sus
// socios trabajadores y la paga junta. Se elige la ubicación y hasta qué
// semana/año se paga; cada socio con salud activa o suspendida queda con su
// propia colecta (agrupadas por el encabezado del pago masivo).

const periodoMasivoSchema = z.object({
  ubicacion_id: z.coerce.number().int().positive('Seleccione la ubicación'),
  ano: z.coerce.number().int().min(2000).max(2100),
  semana: z.coerce.number().int().min(1).max(53),
});

const registrarPagoMasivoSchema = periodoMasivoSchema.extend({
  fecha_pago: z.string().min(1, 'Indique la fecha del pago'),
  /** Puede faltar: salud la avisa días después y se carga entonces (20/12) */
  documento: z.string().trim().max(50).optional().nullable(),
  monto_recibido_bs: z.number().nonnegative().max(100_000_000_000),
  /** La feria aún no pagó: queda por cobrar (21/12) */
  por_cobrar: z.boolean().optional(),
  observaciones: z.string().trim().max(1000).optional().nullable(),
  /** Lo que vio el cajero: si cambió mientras confirmaba, se le avisa */
  esperado: z.object({ socios: z.number().int(), monto_usd: z.number() }),
  aceptar_diferencia: z.boolean().optional(),
});

const LIMITE_ADELANTO_MASIVO = 60; // semanas por delante de la actual

function validarHastaMasivo(hasta: Periodo, actual: Periodo): void {
  if (hasta.semana > semanasEnAno(hasta.ano)) {
    throw new BadRequestError(`El año ${hasta.ano} tiene ${semanasEnAno(hasta.ano)} semanas`);
  }
  if (diferenciaSemanas(actual, hasta) > LIMITE_ADELANTO_MASIVO) {
    throw new BadRequestError(`No se puede pagar más de ${LIMITE_ADELANTO_MASIVO} semanas por adelantado`);
  }
}

/** GET /api/colecta/masivo-feria/previo?ubicacion_id=&ano=&semana= */
export const previoPagoMasivoFeria = async (req: Request, res: Response): Promise<void> => {
  try {
    // Sin semana/año: hasta la semana en curso
    const actual = semanaActual();
    const v = periodoMasivoSchema.safeParse({ ano: actual.ano, semana: actual.semana, ...req.query });
    if (!v.success) throw new BadRequestError(v.error.errors[0]?.message ?? 'Datos inválidos');
    const hasta = { ano: v.data.ano, semana: v.data.semana };
    validarHastaMasivo(hasta, actual);

    const ubicacion = await prisma.ubicacion.findUnique({ where: { id: v.data.ubicacion_id } });
    if (!ubicacion) throw new NotFoundError('Ubicación no encontrada');
    const [{ tasa }, tarifas] = await Promise.all([resolverTasaSemanal(), obtenerTarifas()]);
    const previa = await previaPagoMasivo(prisma, { ubicacionId: ubicacion.id, hasta, tarifas, actual });

    res.json({
      success: true,
      data: {
        ...previa,
        // Bs por renglón: suman exactamente el total, sin céntimos de más
        socios: previa.socios.map((s) => ({
          ...s,
          acuerdos: s.acuerdos.map((a) => ({ ...a, monto_bs: redondear(redondear(a.monto_usd) * tasa) })),
        })),
        hasta_fecha: rangoDeSemana(previa.hasta).fin,
        ubicacion: { id: ubicacion.id, codigo: ubicacion.codigo, nombre: etiquetaFeria(ubicacion) },
        semana_actual: actual,
        semana_actual_texto: formatearPeriodo(actual),
        tasa,
        monto_bs: montoBsDePrevia(previa, tasa),
      },
    });
  } catch (error) {
    responderError(res, error, 'Error al calcular el pago masivo');
  }
};

/** POST /api/colecta/masivo-feria */
export const registrarPagoMasivoFeria = async (req: Request, res: Response): Promise<void> => {
  try {
    const v = registrarPagoMasivoSchema.safeParse(req.body);
    if (!v.success) throw new BadRequestError(v.error.errors[0]?.message ?? 'Datos inválidos');
    const d = v.data;
    const actual = semanaActual();
    const hasta = normalizarPeriodo({ ano: d.ano, semana: d.semana });
    validarHastaMasivo(hasta, actual);
    const fechaPago = fechaDia(d.fecha_pago, 'La fecha del pago');
    if (fechaPago > hoyDia()) throw new BadRequestError('La fecha del pago no puede ser posterior a hoy');

    const ubicacion = await prisma.ubicacion.findUnique({ where: { id: d.ubicacion_id } });
    if (!ubicacion) throw new NotFoundError('Ubicación no encontrada');
    const [{ semanaId }, { tasa }, tarifas] = await Promise.all([
      obtenerTasaActual(),
      resolverTasaSemanal(),
      obtenerTarifas(),
    ]);
    const porCobrar = d.por_cobrar === true;
    // Por cobrar: no se recibió nada y la referencia llega al cobrar
    const documento = porCobrar ? null : d.documento || null;
    const montoRecibido = porCobrar ? 0 : d.monto_recibido_bs;
    const concepto = conceptoPagoMasivo(ubicacion, hasta, documento);

    const resultado = await prisma.$transaction(
      async (tx) => {
        // Se calcula con la lista de socios del momento y luego se bloquean
        // todos; con los candados puestos se recalcula: lo que se escribe es
        // lo que había ya bloqueado
        const inicial = await previaPagoMasivo(tx, { ubicacionId: ubicacion.id, hasta, tarifas, actual });
        await bloquearSocios(tx, inicial.socios.map((s) => s.socio_id));
        await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext('calendario_colecta'))`;
        const previa = await previaPagoMasivo(tx, { ubicacionId: ubicacion.id, hasta, tarifas, actual });

        const aPagar = previa.socios.filter((s) => s.semanas > 0);
        if (aPagar.length === 0) {
          throw new ConflictError(
            `Ningún socio de ${etiquetaFeria(ubicacion)} debe salud hasta la semana ${formatearPeriodo(hasta)}`
          );
        }
        const { socios, monto_usd: esperadoUsd } = previa.resumen;
        if (d.esperado.socios !== socios || Math.abs(d.esperado.monto_usd - esperadoUsd) > 0.009) {
          throw new ConflictError(
            `El pago cambió mientras se confirmaba: ahora son ${socios} socio(s) por $${esperadoUsd}. ` +
              'Revise el detalle y confirme de nuevo.'
          );
        }

        const esperadoBs = montoBsDePrevia(previa, tasa);
        const diferencia = porCobrar ? 0 : redondear(montoRecibido - esperadoBs);
        if (Math.abs(diferencia) > 0.009 && !d.aceptar_diferencia) {
          throw new ConflictError(
            `El monto recibido (Bs ${d.monto_recibido_bs}) difiere del calculado (Bs ${esperadoBs}) en Bs ${diferencia}. ` +
              'Confirme la diferencia para registrarlo.'
          );
        }

        const pago = await tx.pagoMasivoFeria.create({
          data: {
            ubicacion_id: ubicacion.id,
            ano: hasta.ano,
            semana: hasta.semana,
            fecha_pago: fechaPago,
            documento,
            monto_recibido_bs: montoRecibido,
            por_cobrar: porCobrar,
            fecha_cobro: porCobrar ? null : new Date(),
            cobrado_por: porCobrar ? null : req.user!.userId,
            monto_calculado_usd: esperadoUsd,
            monto_calculado_bs: esperadoBs,
            tasa_cambio: tasa,
            cantidad_socios: socios,
            cantidad_acuerdos: previa.resumen.acuerdos,
            cantidad_semanas: previa.resumen.semanas,
            observaciones: d.observaciones || null,
            usuario_id: req.user!.userId,
            caja_id: req.user!.cajaId ?? null,
          },
        });

        for (const socio of aPagar) {
          await aplicarPagoDeSocio(tx, {
            socio,
            pagoMasivoId: pago.id,
            ubicacionId: ubicacion.id,
            usuarioId: req.user!.userId,
            cajaId: req.user!.cajaId ?? null,
            tasa,
            semanaColectaId: semanaId,
            tarifas,
            documento,
            concepto,
            actual,
          });
        }

        await registrarAuditoria(tx, {
          req,
          accion: 'PAGO_MASIVO_FERIA',
          modulo: 'colecta',
          registro_id: pago.id,
          despues: {
            ubicacion: ubicacion.codigo,
            hasta: formatearPeriodo(hasta),
            documento,
            socios,
            monto_usd: esperadoUsd,
            monto_recibido_bs: montoRecibido,
            por_cobrar: porCobrar,
            diferencia_bs: diferencia,
          },
        });

        return { id: pago.id, socios, monto_usd: esperadoUsd, monto_bs: esperadoBs, diferencia_bs: diferencia };
      },
      { timeout: 120_000, maxWait: 20_000 }
    );

    res.status(201).json({ success: true, data: resultado });
  } catch (error) {
    responderError(res, error, 'Error al registrar el pago masivo');
  }
};

// ============================================
// CONSULTAS, REFERENCIA Y REVERSO (20/12)
// ============================================

const idDeRuta = (req: Request): number => {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) throw new BadRequestError('ID inválido');
  return id;
};

/**
 * GET /api/colecta/masivo-feria?ubicacion_id=&desde=&hasta=&estado=&busqueda=&page=&limit=
 * El historial, del más reciente al más viejo, por el día en que se registró.
 */
export const listarPagosMasivosFeria = async (req: Request, res: Response): Promise<void> => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    const r = await listarPagosMasivos(req.query as Record<string, string | undefined>, { page, limit });
    res.json({
      success: true,
      data: r.pagos,
      totales: r.totales,
      meta: { total: r.total, page, totalPages: Math.max(1, Math.ceil(r.total / limit)) },
    });
  } catch (error) {
    responderError(res, error, 'Error al listar los pagos masivos');
  }
};

/** GET /api/colecta/masivo-feria/pendientes?ano=&semana= — qué debe cada feria */
export const feriasPendientesMasivo = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await feriasPorPagar(req.query as Record<string, string | undefined>) });
  } catch (error) {
    responderError(res, error, 'Error al calcular las ferias pendientes');
  }
};

/** GET /api/colecta/masivo-feria/:id — con el renglón de cada acuerdo pagado */
export const obtenerPagoMasivoFeria = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, data: await detallePagoMasivo(idDeRuta(req)) });
  } catch (error) {
    responderError(res, error, 'Error al obtener el pago masivo');
  }
};

/** La referencia también está en el cobro de cada socio */
const ponerReferencia = async (tx: Prisma.TransactionClient, id: number, concepto: string, documento: string) => {
  await tx.colecta.updateMany({ where: { pago_masivo_id: id }, data: { referencia: documento, observaciones: concepto } });
  const colectas = (await tx.colecta.findMany({ where: { pago_masivo_id: id }, select: { id: true } })).map((c) => c.id);
  await tx.detalleColecta.updateMany({ where: { colecta_id: { in: colectas } }, data: { concepto } });
  await tx.movimientoSalud.updateMany({
    where: { colecta_id: { in: colectas }, tipo_movimiento: 'pago' },
    data: { concepto },
  });
};

const referenciaSchema = z.object({
  documento: z.string().trim().min(1, 'Escriba la referencia').max(50),
  fecha_pago: z.string().optional(),
});

/**
 * PUT /api/colecta/masivo-feria/:id — la referencia y la fecha en que pagaron.
 *
 * Salud revisa y paga otro día; entonces avisa con qué movimiento. No toca
 * montos ni cobertura, por eso se puede hacer cualquier día.
 */
export const actualizarReferenciaPagoMasivo = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = idDeRuta(req);
    const v = referenciaSchema.safeParse(req.body);
    if (!v.success) throw new BadRequestError(v.error.errors[0]?.message ?? 'Datos inválidos');
    const { documento } = v.data;
    const fecha = v.data.fecha_pago ? fechaDia(v.data.fecha_pago, 'La fecha del pago') : null;
    if (fecha && fecha > hoyDia()) throw new BadRequestError('La fecha del pago no puede ser posterior a hoy');

    await prisma.$transaction(async (tx) => {
      const pago = await tx.pagoMasivoFeria.findUnique({ where: { id } });
      if (!pago) throw new NotFoundError('Pago masivo no encontrado');
      if (pago.fecha_reverso) throw new ConflictError('El pago masivo está reversado');
      const ubicacion = await tx.ubicacion.findUniqueOrThrow({ where: { id: pago.ubicacion_id } });

      await tx.pagoMasivoFeria.update({ where: { id }, data: { documento, ...(fecha ? { fecha_pago: fecha } : {}) } });

      await ponerReferencia(tx, id, conceptoPagoMasivo(ubicacion, { ano: pago.ano, semana: pago.semana }, documento), documento);

      await registrarAuditoria(tx, {
        req,
        accion: 'REFERENCIA_PAGO_MASIVO',
        modulo: 'colecta',
        registro_id: id,
        antes: { documento: pago.documento, fecha_pago: textoDia(pago.fecha_pago) },
        despues: { documento, fecha_pago: textoDia(fecha ?? pago.fecha_pago) },
      });
    });
    res.json({ success: true, data: await detallePagoMasivo(id) });
  } catch (error) {
    responderError(res, error, 'Error al guardar la referencia');
  }
};

const cobroSchema = z.object({
  documento: z.string().trim().max(50).optional().nullable(),
  fecha_pago: z.string().min(1, 'Indique la fecha en que pagaron'),
  monto_recibido_bs: z.number().positive('Indique el monto recibido').max(100_000_000_000),
  aceptar_diferencia: z.boolean().optional(),
});

/**
 * POST /api/colecta/masivo-feria/:id/cobrar — salud pagó lo que quedó por
 * cobrar (21/12). Los socios ya estaban al día: sólo cambia el estado del
 * dinero, la referencia y el monto que llegó.
 */
export const cobrarPagoMasivoFeria = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = idDeRuta(req);
    const v = cobroSchema.safeParse(req.body);
    if (!v.success) throw new BadRequestError(v.error.errors[0]?.message ?? 'Datos inválidos');
    const d = v.data;
    const fecha = fechaDia(d.fecha_pago, 'La fecha del pago');
    if (fecha > hoyDia()) throw new BadRequestError('La fecha del pago no puede ser posterior a hoy');
    const documento = d.documento || null;

    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM pagos_masivos_feria WHERE id = ${id} FOR UPDATE`;
      const pago = await tx.pagoMasivoFeria.findUnique({ where: { id } });
      if (!pago) throw new NotFoundError('Pago masivo no encontrado');
      if (!pago.por_cobrar) throw new ConflictError('Este pago masivo ya está cobrado');
      const vigente = await tx.colecta.aggregate({
        where: { pago_masivo_id: id, reversada: false },
        _count: { _all: true },
        _sum: { monto_total_bs: true },
      });
      if (vigente._count._all === 0) throw new ConflictError('El pago masivo está reversado');
      // Si se reversó algún socio, se cobra sólo lo que sigue vigente
      const esperado = Number(vigente._sum.monto_total_bs ?? 0);
      const diferencia = redondear(d.monto_recibido_bs - esperado);
      if (Math.abs(diferencia) > 0.009 && !d.aceptar_diferencia) {
        throw new ConflictError(
          `El monto recibido (Bs ${d.monto_recibido_bs}) difiere del pendiente (Bs ${esperado}) en Bs ${diferencia}. ` +
            'Confirme la diferencia para registrarlo.'
        );
      }

      await tx.pagoMasivoFeria.update({
        where: { id },
        data: {
          por_cobrar: false,
          fecha_cobro: new Date(),
          cobrado_por: req.user!.userId,
          fecha_pago: fecha,
          monto_recibido_bs: d.monto_recibido_bs,
          ...(documento ? { documento } : {}),
        },
      });
      if (documento) {
        const ubicacion = await tx.ubicacion.findUniqueOrThrow({ where: { id: pago.ubicacion_id } });
        await ponerReferencia(tx, id, conceptoPagoMasivo(ubicacion, { ano: pago.ano, semana: pago.semana }, documento), documento);
      }
      await registrarAuditoria(tx, {
        req,
        accion: 'COBRO_PAGO_MASIVO',
        modulo: 'colecta',
        registro_id: id,
        antes: { por_cobrar: true, documento: pago.documento },
        despues: { por_cobrar: false, documento: documento ?? pago.documento, fecha_pago: textoDia(fecha), monto_recibido_bs: d.monto_recibido_bs, diferencia_bs: diferencia },
      });
    });
    res.json({ success: true, data: await detallePagoMasivo(id) });
  } catch (error) {
    responderError(res, error, 'Error al registrar el cobro');
  }
};

const reversoMasivoSchema = z.object({
  motivo: z.string().trim().min(5, 'Explique el motivo del reverso (mínimo 5 caracteres)').max(500),
});

/**
 * POST /api/colecta/masivo-feria/:id/reversar
 *
 * Deshace los cobros de todos los socios del pago, o ninguno. Las reglas son
 * las de cualquier reverso: sólo el mismo día y antes del cierre de caja.
 */
export const reversarPagoMasivoFeria = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = idDeRuta(req);
    const v = reversoMasivoSchema.safeParse(req.body);
    if (!v.success) throw new BadRequestError(v.error.errors[0]?.message ?? 'Datos inválidos');
    const { motivo } = v.data;

    const cantidad = await prisma.$transaction(
      async (tx) => {
        // Dos personas reversando a la vez: la segunda espera y ve que ya está
        await tx.$queryRaw`SELECT id FROM pagos_masivos_feria WHERE id = ${id} FOR UPDATE`;
        const pago = await tx.pagoMasivoFeria.findUnique({ where: { id } });
        if (!pago) throw new NotFoundError('Pago masivo no encontrado');
        if (pago.fecha_reverso) throw new ConflictError('Este pago masivo ya fue reversado');
        exigirReversoDelDia(pago.created_at);

        const socios = await tx.colecta.findMany({
          where: { pago_masivo_id: id, reversada: false },
          select: { socio_id: true },
        });
        await bloquearSocios(tx, socios.map((s) => s.socio_id));
        const colectas = await tx.colecta.findMany({
          where: { pago_masivo_id: id, reversada: false },
          include: { detalles: true },
          orderBy: { id: 'asc' },
        });
        if (colectas.length === 0) throw new ConflictError('Los cobros de este pago ya fueron reversados uno a uno');
        await exigirSinCierre(tx, pago.usuario_id, colectas[0]!.fecha_colecta, 'El pago masivo');

        // Si a alguien le cobraron salud después, devolver la cobertura a la de
        // antes de este pago borraría también ese otro cobro
        const detalles = colectas.flatMap((c) => c.detalles.map((d) => ({ ...d, socio_id: c.socio_id })));
        const acuerdos = new Map(
          (
            await tx.acuerdoSalud.findMany({
              where: { id: { in: detalles.flatMap((d) => (d.referencia_id ? [d.referencia_id] : [])) } },
              select: { id: true, ano_pagado_hasta: true, semana_pagada_hasta: true },
            })
          ).map((a) => [a.id, a])
        );
        const movidos = detalles.filter((d) => {
          const a = acuerdos.get(d.referencia_id ?? 0);
          return a && (a.ano_pagado_hasta !== d.cobertura_ano_despues || a.semana_pagada_hasta !== d.cobertura_semana_despues);
        });
        if (movidos.length > 0) {
          const quienes = await tx.socio.findMany({
            where: { id: { in: [...new Set(movidos.map((d) => d.socio_id))] } },
            select: { codigo_socio: true },
            orderBy: { codigo_socio: 'asc' },
          });
          const lista = quienes.slice(0, 5).map((s) => s.codigo_socio).join(', ');
          throw new ConflictError(
            `A ${quienes.length} socio(s) les cambió la salud después de este pago (expediente ${lista}` +
              `${quienes.length > 5 ? '…' : ''}). Reverse primero el pago más reciente.`
          );
        }

        for (const c of colectas) await deshacerColecta(tx, c, motivo, req);

        await tx.pagoMasivoFeria.update({
          where: { id },
          data: { fecha_reverso: new Date(), motivo_reverso: motivo, reversado_por: req.user!.userId },
        });
        await registrarAuditoria(tx, {
          req,
          accion: 'REVERSAR_PAGO_MASIVO',
          modulo: 'colecta',
          registro_id: id,
          antes: { monto_calculado_bs: pago.monto_calculado_bs, socios: colectas.length },
          despues: { motivo },
        });
        return colectas.length;
      },
      { timeout: 120_000, maxWait: 20_000 }
    );
    res.json({ success: true, data: { ...(await detallePagoMasivo(id)), reversadas_ahora: cantidad } });
  } catch (error) {
    responderError(res, error, 'Error al reversar el pago masivo');
  }
};
