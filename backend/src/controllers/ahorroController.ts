/**
 * ============================================
 * CONTROLLER: AHORRO
 * ============================================
 * Gestión de cuentas de ahorro y movimientos
 * - Apertura de cuentas
 * - Depósitos y retiros
 * - Consulta de movimientos
 * - Saldos dual-currency (USD + Bs)
 */

import type { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { z } from 'zod';
import { logger } from '../utils/logger';
import { ConflictError, BadRequestError } from '../middleware/errorHandler';
import { registrarAuditoria } from '../services/auditoriaService';
import { bloquearSocio } from '../utils/bloqueos';
import { normalizarCedula } from '../utils/cedula';
import { idsSociosPorTexto } from '../services/busquedaSociosService';
import { etiquetaFeria } from '../services/trabajadoresService';
import { resolverTasa } from '../services/tasaCambioService';

// ============================================
// SCHEMAS DE VALIDACIÓN
// ============================================

const aperturaCuentaSchema = z.object({
  socio_id: z.number().int().positive(),
  tipo_cuenta_id: z.number().int().positive(),
  /** En la moneda del tipo de cuenta, igual que los movimientos */
  monto_inicial: z.number().nonnegative().optional().default(0),
});

const movimientoSchema = z.object({
  cuenta_id: z.number().int().positive(),
  tipo_movimiento: z.enum(['deposito', 'retiro']),
  /**
   * El monto va SIEMPRE en la moneda de la cuenta: bolivares en la cuenta a la
   * vista, dolares en la de divisas. Antes solo se aceptaban dolares y los
   * bolivares se derivaban con la tasa del dia, asi que el saldo en bolivares
   * de un socio subia o bajaba solo porque cambiaba la tasa.
   */
  monto: z.number().positive(),
  concepto: z.string().optional(),
  referencia: z.string().max(50).optional(),
});

/** Día suelto del calendario, tal como lo entrega un <input type="date"> */
const DIA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Fecha de filtro: un día ('YYYY-MM-DD') o un instante ISO. Antes sólo se
 * aceptaba el instante, y la consulta de movimientos mandaba el día tal cual:
 * cualquier filtro combinado con una fecha respondía 400 y la pantalla se
 * quedaba con la lista sin filtrar.
 */
const fechaFiltro = z
  .string()
  .refine((v) => DIA.test(v) || !Number.isNaN(Date.parse(v)), 'Fecha inválida');

/**
 * Un día suelto se toma en hora de Venezuela (UTC-4, sin horario de verano).
 * `new Date('2025-03-01')` es medianoche UTC, que en Caracas son las 8 p.m.
 * del día anterior: el "desde" arrastraba movimientos de la víspera.
 */
function limiteDeDia(valor: string, finDelDia: boolean): Date {
  if (DIA.test(valor)) {
    return new Date(`${valor}T${finDelDia ? '23:59:59.999' : '00:00:00.000'}-04:00`);
  }
  return new Date(valor);
}

const consultaMovimientosSchema = z.object({
  cuenta_id: z.coerce.number().int().positive().optional(),
  socio_id: z.coerce.number().int().positive().optional(),
  tipo_cuenta_id: z.coerce.number().int().positive().optional(),
  // "todos" o vacío es lo que manda un <select> sin filtro: equivale a no filtrar
  tipo_movimiento: z.preprocess(
    (v) => (v === '' || v === 'todos' ? undefined : typeof v === 'string' ? v.toLowerCase() : v),
    z.enum(['deposito', 'retiro']).optional()
  ),
  fecha_desde: fechaFiltro.optional(),
  fecha_hasta: fechaFiltro.optional(),
  page: z.coerce.number().int().positive().optional().default(1),
  limit: z.coerce.number().int().positive().max(100).optional().default(50),
});

// ============================================
// FUNCIONES AUXILIARES
// ============================================

/**
 * Obtener la tasa de cambio actual
 *
 * Se exige que sea POSITIVA. Con la cuenta a la vista llevada en bolívares, el
 * dólar de referencia se obtiene dividiendo entre la tasa: una tasa en cero
 * escribía `Infinity` en el saldo. Y al revés ya pasaba lo mismo de forma
 * silenciosa: una cuenta en dólares con tasa cero guardaba 0 bolívares. Es un
 * error de configuración de la semana y debe verse, no absorberse.
 */
async function obtenerTasaActual(): Promise<number> {
  // La tasa del día de Parámetros, la misma que usa Colecta (15/12): la de la
  // semana de colecta se heredaba de la semana anterior y quedaba vieja.
  const resuelta = await resolverTasa();
  if (resuelta.origen === 'parametro' && resuelta.tasa > 0) return resuelta.tasa;

  // Sin parámetro: la de la semana activa, como antes
  const semanaActual = await prisma.semanaColecta.findFirst({
    where: {
      estado: true,
    },
    orderBy: { created_at: 'desc' },
  });

  // Error de negocio y no genérico: así la pantalla muestra el motivo en vez
  // de "Error al abrir cuenta de ahorro"
  if (!semanaActual) {
    throw new BadRequestError('No hay semana de colecta activa. Configure la tasa de cambio.');
  }

  const tasa = Number(semanaActual.tasa_usd_bs);

  if (!Number.isFinite(tasa) || tasa <= 0) {
    throw new BadRequestError(
      `La semana de colecta ${semanaActual.ano}-S${semanaActual.semana} no tiene tasa de cambio configurada`
    );
  }

  return tasa;
}

/**
 * Genera el número de cuenta siguiendo el formato del sistema viejo.
 *
 * Formato: TIPO-FERIA-EXPEDIENTE  (ej: 01-08-00-121753)
 *   - TIPO       01  = código del tipo de cuenta (CUENTA A LA VISTA)
 *   - FERIA      08-00 = código de la ubicación; ya trae un guion interno,
 *                por eso el número completo tiene 4 segmentos y no 3
 *   - EXPEDIENTE 121753 = codigo_socio del titular
 *
 * El último segmento NO es un correlativo: es el expediente del socio.
 * Verificado contra los datos reales: 18.315 de 18.317 cuentas migradas
 * terminan exactamente en el codigo_socio de su titular.
 */
async function generarNumeroCuenta(tipoCuentaId: number, socioId: number): Promise<string> {
  const tipoCuenta = await prisma.tipoCuentaAhorro.findUnique({
    where: { id: tipoCuentaId },
  });

  if (!tipoCuenta) {
    throw new Error('Tipo de cuenta no encontrado');
  }

  const socio = await prisma.socio.findUnique({
    where: { id: socioId },
    include: { ubicacion: true },
  });

  if (!socio) {
    throw new Error('Socio no encontrado');
  }

  if (!socio.ubicacion) {
    throw new BadRequestError('El socio no tiene feria asignada; no es posible formar el número de cuenta');
  }

  const numeroCuenta = `${tipoCuenta.codigo}-${socio.ubicacion.codigo}-${socio.codigo_socio}`;

  // Al derivarse del expediente, el número es determinista: si ya existe es
  // porque el socio YA tiene una cuenta de este tipo en esta feria. Antes esto
  // se resolvía incrementando un correlativo, lo que producía cuentas cuyo
  // último segmento no correspondía a ningún expediente.
  const existente = await prisma.cuentaAhorro.findUnique({
    where: { numero_cuenta: numeroCuenta },
  });

  if (existente) {
    throw new ConflictError(
      `El socio ${socio.codigo_socio} ya tiene una cuenta ${tipoCuenta.nombre} en esta feria (${numeroCuenta})`
    );
  }

  return numeroCuenta;
}

// ============================================
// ENDPOINTS: CUENTAS DE AHORRO
// ============================================

/**
 * GET /api/ahorro/cuentas
 * Listar todas las cuentas de ahorro con filtros
 */
export const listarCuentas = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      socio_id,
      tipo_cuenta_id,
      ubicacion_id,
      estado,
      busqueda,
      page = 1,
      limit = 50,
    } = req.query;

    const where: Prisma.CuentaAhorroWhereInput = {};

    if (socio_id) where.socio_id = Number(socio_id);
    if (tipo_cuenta_id) where.tipo_cuenta_id = Number(tipo_cuenta_id);
    
    // Filtro por feria/ubicación
    if (ubicacion_id) {
      where.socio = {
        ubicacion_id: Number(ubicacion_id),
      };
    }
    
    if (estado !== undefined) where.estado = estado === 'true';
    
    if (busqueda) {
      where.OR = [
        { numero_cuenta: { contains: String(busqueda), mode: 'insensitive' } },
        { socio: { codigo_socio: { contains: String(busqueda), mode: 'insensitive' } } },
        { socio: { cedula: { contains: String(busqueda), mode: 'insensitive' } } },
        { socio: { nombre: { contains: String(busqueda), mode: 'insensitive' } } },
        { socio: { apellido: { contains: String(busqueda), mode: 'insensitive' } } },
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);
    const take = Number(limit);

    const [cuentas, total] = await Promise.all([
      prisma.cuentaAhorro.findMany({
        where,
        skip,
        take,
        include: {
          socio: {
            select: {
              id: true,
              codigo_socio: true,
              cedula: true,
              nombre: true,
              apellido: true,
              estado: true,
            },
          },
          tipo_cuenta: {
            select: {
              id: true,
              codigo: true,
              nombre: true,
              descripcion: true,
              // La pantalla necesita saber en que moneda se opera la cuenta
              moneda: true,
            },
          },
          _count: {
            select: { movimientos: true },
          },
        },
        orderBy: { created_at: 'desc' },
      }),
      prisma.cuentaAhorro.count({ where }),
    ]);

    res.json({
      success: true,
      data: cuentas,
      meta: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (error) {
    logger.error('Error al listar cuentas de ahorro:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al listar cuentas de ahorro',
      },
    });
  }
};

/**
 * GET /api/ahorro/cuentas/socio/:socioId
 * Obtener todas las cuentas de un socio
 */
export const obtenerCuentasPorSocio = async (req: Request, res: Response): Promise<void> => {
  try {
    const socioId = parseInt(req.params.socioId!);

    if (isNaN(socioId)) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ID',
          message: 'ID de socio inválido',
        },
      });
      return;
    }

    // Verificar que el socio existe
    const socio = await prisma.socio.findUnique({
      where: { id: socioId },
      select: {
        id: true,
        codigo_socio: true,
        nombre: true,
        apellido: true,
        estado: true,
      },
    });

    if (!socio) {
      res.status(404).json({
        success: false,
        error: {
          code: 'SOCIO_NOT_FOUND',
          message: 'Socio no encontrado',
        },
      });
      return;
    }

    const cuentas = await prisma.cuentaAhorro.findMany({
      where: { socio_id: socioId },
      include: {
        tipo_cuenta: true,
        _count: {
          select: { movimientos: true },
        },
      },
      orderBy: { created_at: 'desc' },
    });

    // Calcular totales
    const totales = {
      total_usd: cuentas.reduce((sum, c) => sum + Number(c.saldo_usd), 0),
      total_bs: cuentas.reduce((sum, c) => sum + Number(c.saldo_bs), 0),
      total_bloqueado_usd: cuentas.reduce((sum, c) => sum + Number(c.monto_bloqueado_usd), 0),
      total_bloqueado_bs: cuentas.reduce((sum, c) => sum + Number(c.monto_bloqueado_bs), 0),
    };

    res.json({
      success: true,
      data: {
        socio,
        cuentas,
        totales,
      },
    });
  } catch (error) {
    logger.error('Error al obtener cuentas del socio:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al obtener cuentas del socio',
      },
    });
  }
};

/**
 * GET /api/ahorro/cuentas/:id
 * Obtener detalle de una cuenta
 */
export const obtenerCuenta = async (req: Request, res: Response): Promise<void> => {
  try {
    const cuentaId = parseInt(req.params.id!);

    if (isNaN(cuentaId)) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ID',
          message: 'ID de cuenta inválido',
        },
      });
      return;
    }

    const cuenta = await prisma.cuentaAhorro.findUnique({
      where: { id: cuentaId },
      include: {
        socio: {
          select: {
            id: true,
            codigo_socio: true,
            cedula: true,
            nombre: true,
            apellido: true,
            telefono: true,
            estado: true,
          },
        },
        tipo_cuenta: true,
        _count: {
          select: { movimientos: true },
        },
      },
    });

    if (!cuenta) {
      res.status(404).json({
        success: false,
        error: {
          code: 'CUENTA_NOT_FOUND',
          message: 'Cuenta no encontrada',
        },
      });
      return;
    }

    // Obtener últimos 10 movimientos
    const ultimosMovimientos = await prisma.movimientoAhorro.findMany({
      where: { cuenta_id: cuentaId },
      orderBy: { fecha_movimiento: 'desc' },
      take: 10,
    });

    // Calcular saldo disponible
    const saldoDisponibleUsd = Number(cuenta.saldo_usd) - Number(cuenta.monto_bloqueado_usd);
    const saldoDisponibleBs = Number(cuenta.saldo_bs) - Number(cuenta.monto_bloqueado_bs);

    res.json({
      success: true,
      data: {
        ...cuenta,
        saldo_disponible_usd: saldoDisponibleUsd,
        saldo_disponible_bs: saldoDisponibleBs,
        ultimos_movimientos: ultimosMovimientos,
      },
    });
  } catch (error) {
    logger.error('Error al obtener cuenta:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al obtener cuenta',
      },
    });
  }
};

/**
 * GET /api/ahorro/tipos-cuenta
 * Listar tipos de cuenta activos
 */
export const listarTiposCuenta = async (_req: Request, res: Response): Promise<void> => {
  try {
    const tipos = await prisma.tipoCuentaAhorro.findMany({
      where: { estado: true },
      orderBy: { codigo: 'asc' },
      select: {
        id: true,
        codigo: true,
        nombre: true,
        descripcion: true,
        // La apertura pide el monto en la moneda del tipo elegido
        moneda: true,
      },
    });

    res.json({
      success: true,
      data: tipos,
    });
  } catch (error) {
    logger.error('Error al listar tipos de cuenta:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al listar tipos de cuenta',
      },
    });
  }
};

/**
 * GET /api/ahorro/tipos-cuenta/todos
 * Listar TODOS los tipos de cuenta (incluyendo inactivos) con conteo de cuentas
 * Para uso en CRUD/administración
 */
export const listarTodosTiposCuenta = async (_req: Request, res: Response): Promise<void> => {
  try {
    const tipos = await prisma.tipoCuentaAhorro.findMany({
      orderBy: { codigo: 'asc' },
      select: {
        id: true,
        codigo: true,
        nombre: true,
        descripcion: true,
        moneda: true,
        estado: true,
        created_at: true,
        _count: {
          select: { cuentas: true },
        },
      },
    });

    res.json({
      success: true,
      data: tipos,
    });
  } catch (error) {
    logger.error('Error al listar todos los tipos de cuenta:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al listar tipos de cuenta',
      },
    });
  }
};

/**
 * Por qué un expediente no puede abrir ahorro, o null si puede. Es la misma
 * regla que aplica `aperturaCuenta`; aquí sirve para que la búsqueda lo diga
 * antes de que el operador llene el formulario.
 */
function motivoSinAhorro(socio: {
  estado: string;
  ubicacion: { tipo: string } | null;
}): string | null {
  if (socio.estado === 'retirado') return 'Socio retirado';
  if (socio.ubicacion?.tipo === 'feria') return 'Socio de feria: sólo tiene salud, no ahorro';
  if (!socio.ubicacion) return 'Sin sector asignado';
  return null;
}

/**
 * GET /api/ahorro/socios-apertura?q=texto
 * Búsqueda de socios para abrir cuenta, por cédula, expediente o nombre.
 *
 * Devuelve TODOS los expedientes que coinciden: una misma cédula puede tener
 * uno en un sector y otro en una feria, y antes la apertura tomaba la cédula
 * como si fuera única. Cada resultado dice si puede abrir ahorro y, si no,
 * por qué (sólo el particular de sector, incluidos los trabajadores).
 */
export const buscarSociosApertura = async (req: Request, res: Response): Promise<void> => {
  try {
    // Espacios al inicio, al final o repetidos no cambian la búsqueda
    const texto = String(req.query.q ?? '').trim().replace(/\s+/g, ' ');

    if (texto.length < 2) {
      res.status(400).json({
        success: false,
        error: {
          code: 'BUSQUEDA_CORTA',
          message: 'Escriba al menos 2 caracteres de la cédula, el expediente o el nombre',
        },
      });
      return;
    }

    // Sin letras (salvo la V/E de la nacionalidad) es una cédula o un
    // expediente. Se compara sin espacios, puntos ni guiones: el operador
    // escribe "12 345 678", "V-12.345.678" o " 01-0023 ".
    const esIdentificador = /^[VE]?[\s.\-\d]+$/i.test(texto);
    const compacto = texto.toUpperCase().replace(/[^0-9A-Z]/g, '');
    const cedula = esIdentificador ? normalizarCedula(texto).cedula : '';

    const exactos = await prisma.$queryRaw<{ id: number }[]>(Prisma.sql`
      SELECT id FROM socios
      WHERE upper(regexp_replace(codigo_socio, '[^0-9A-Za-z]', '', 'g')) = ${compacto}
         OR (${cedula} <> '' AND ltrim(regexp_replace(cedula, '[^0-9]', '', 'g'), '0') = ${cedula})
      LIMIT 100
    `);
    const ids = new Set(exactos.map((f) => f.id));

    if (!esIdentificador) {
      // Cada palabra en cualquiera de los campos: "juan perez" encuentra al
      // socio aunque el nombre y el apellido estén en columnas distintas
      const porNombre = await idsSociosPorTexto(prisma, texto, {
        campos: ['nombre', 'apellido', 'cedula', 'codigo_socio'],
        limite: 100,
      });
      porNombre.forEach((id) => ids.add(id));
    } else if (ids.size === 0) {
      // Nada exacto: se prueba como fragmento, sin los espacios intermedios
      const parcial = await idsSociosPorTexto(prisma, texto.replace(/\s/g, ''), {
        campos: ['cedula', 'codigo_socio'],
        limite: 50,
      });
      parcial.forEach((id) => ids.add(id));
    }

    if (ids.size === 0) {
      res.json({ success: true, data: [] });
      return;
    }

    const socios = await prisma.socio.findMany({
      where: { id: { in: [...ids] } },
      take: 50,
      orderBy: [{ apellido: 'asc' }, { nombre: 'asc' }, { codigo_socio: 'asc' }],
      select: {
        id: true,
        codigo_socio: true,
        cedula: true,
        nombre: true,
        apellido: true,
        estado: true,
        es_trabajador_triunfo: true,
        // La direccion es el nombre real del sector o feria (ver nombreUbicacion)
        ubicacion: { select: { id: true, codigo: true, nombre: true, direccion: true, tipo: true } },
        // El trabajador de El Triunfo también es particular: se marca para
        // que el operador lo reconozca
        persona: {
          select: {
            trabajadores: { where: { estado: 'activo' }, select: { codigo_trabajador: true }, take: 1 },
          },
        },
        // Para avisar antes de enviar qué tipos de cuenta ya tiene
        cuentas_ahorro: {
          select: {
            id: true,
            numero_cuenta: true,
            estado: true,
            tipo_cuenta_id: true,
            tipo_cuenta: { select: { nombre: true } },
          },
        },
      },
    });

    const data = socios
      .map(({ persona, ...socio }) => {
        const motivo = motivoSinAhorro(socio);
        return {
          ...socio,
          es_trabajador: (persona?.trabajadores.length ?? 0) > 0,
          puede_abrir: motivo === null,
          motivo_no_puede: motivo,
        };
      })
      // Primero los que pueden abrir: son los que el operador busca
      .sort((a, b) => Number(b.puede_abrir) - Number(a.puede_abrir));

    res.json({ success: true, data });
  } catch (error) {
    logger.error('Error al buscar socios para apertura:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al buscar el socio',
      },
    });
  }
};

/**
 * POST /api/ahorro/cuentas/apertura
 * Apertura de nueva cuenta de ahorro
 */
export const aperturaCuenta = async (req: Request, res: Response): Promise<void> => {
  try {
    const datos = aperturaCuentaSchema.parse(req.body);

    // Validar que el socio existe y está activo
    const socio = await prisma.socio.findUnique({
      where: { id: datos.socio_id },
      include: { ubicacion: { select: { tipo: true } } },
    });

    if (!socio) {
      res.status(404).json({
        success: false,
        error: {
          code: 'SOCIO_NOT_FOUND',
          message: 'Socio no encontrado',
        },
      });
      return;
    }

    if (socio.estado === 'retirado') {
      res.status(400).json({
        success: false,
        error: {
          code: 'SOCIO_RETIRADO',
          message: 'No se puede abrir cuenta para un socio retirado',
        },
      });
      return;
    }

    // El socio de feria sólo tiene salud; el ahorro es del particular (sector)
    if (socio.ubicacion?.tipo === 'feria') {
      res.status(400).json({
        success: false,
        error: {
          code: 'SOCIO_DE_FERIA',
          message:
            'El socio está inscrito en una feria y el de feria sólo tiene derecho a salud. ' +
            'Para tener ahorro debe inscribirse como particular en un sector.',
        },
      });
      return;
    }

    // Validar que el tipo de cuenta existe y está activo
    const tipoCuenta = await prisma.tipoCuentaAhorro.findUnique({
      where: { id: datos.tipo_cuenta_id },
    });

    if (!tipoCuenta || !tipoCuenta.estado) {
      res.status(400).json({
        success: false,
        error: {
          code: 'TIPO_CUENTA_INVALID',
          message: 'Tipo de cuenta no válido o inactivo',
        },
      });
      return;
    }

    // Un expediente tiene a lo sumo una cuenta de cada tipo. Se busca también
    // la inactiva: el número se deriva del expediente, así que una segunda
    // cuenta chocaría con ella; lo que corresponde es reactivarla.
    const cuentaExistente = await prisma.cuentaAhorro.findFirst({
      where: {
        socio_id: datos.socio_id,
        tipo_cuenta_id: datos.tipo_cuenta_id,
      },
      orderBy: { estado: 'desc' },
    });

    if (cuentaExistente) {
      res.status(409).json({
        success: false,
        error: {
          code: 'CUENTA_DUPLICADA',
          message: cuentaExistente.estado
            ? `El socio ${socio.codigo_socio} ya tiene una cuenta ${tipoCuenta.nombre} ` +
              `(N° ${cuentaExistente.numero_cuenta}). No se puede abrir otra cuenta del mismo tipo.`
            : `El socio ${socio.codigo_socio} ya tiene una cuenta ${tipoCuenta.nombre} inactiva ` +
              `(N° ${cuentaExistente.numero_cuenta}). Reactívela en lugar de abrir otra.`,
          numero_cuenta: cuentaExistente.numero_cuenta,
        },
      });
      return;
    }

    // Obtener tasa de cambio actual
    const tasaCambio = await obtenerTasaActual();

    // El monto de apertura llega en la moneda del tipo de cuenta, igual que
    // los movimientos: bolivares en la cuenta a la vista, dolares en divisas
    const enBolivares = tipoCuenta.moneda === 'bs';
    const inicial = datos.monto_inicial || 0;
    const inicialBs = enBolivares ? inicial : inicial * tasaCambio;
    const inicialUsd = enBolivares ? inicial / tasaCambio : inicial;

    // Generar número de cuenta (formato: XX-XX-XX-XXXXXX)
    const numeroCuenta = await generarNumeroCuenta(datos.tipo_cuenta_id, datos.socio_id);

    // Crear cuenta en transacción
    const resultado = await prisma.$transaction(async (tx) => {
      // Crear cuenta
      const cuenta = await tx.cuentaAhorro.create({
        data: {
          socio_id: datos.socio_id,
          tipo_cuenta_id: datos.tipo_cuenta_id,
          numero_cuenta: numeroCuenta,
          saldo_usd: inicialUsd,
          saldo_bs: inicialBs,
          monto_bloqueado_usd: 0,
          monto_bloqueado_bs: 0,
          estado: true,
          fecha_apertura: new Date(),
        },
        include: {
          socio: {
            select: {
              codigo_socio: true,
              nombre: true,
              apellido: true,
            },
          },
          tipo_cuenta: true,
        },
      });

      // Si hay monto inicial, crear movimiento de apertura
      if (inicial > 0) {
        await tx.movimientoAhorro.create({
          data: {
            cuenta_id: cuenta.id,
            tipo_movimiento: 'deposito',
            monto_usd: inicialUsd,
            monto_bs: inicialBs,
            tasa_cambio: tasaCambio,
            saldo_anterior_usd: 0,
            saldo_nuevo_usd: inicialUsd,
            // En bolivares tal cual: derivarlo de los dolares por la tasa
            // pierde centimos y descuadra la libreta
            saldo_nuevo_bs: Math.round(inicialBs * 100) / 100,
            concepto: 'Apertura de cuenta',
            fecha_movimiento: new Date(),
            usuario_id: req.user!.userId,
            caja_id: req.user!.cajaId ?? null,
          },
        });
      }

      // Audit log
      await registrarAuditoria(tx, {
        req,
        accion: 'CREAR',
        modulo: 'ahorro',
        registro_id: cuenta.id,
        despues: cuenta,
      });

      return cuenta;
    });

    logger.info(`Cuenta de ahorro abierta: ${resultado.numero_cuenta}`);

    res.status(201).json({
      success: true,
      data: resultado,
      message: `Cuenta de ahorro N° ${resultado.numero_cuenta} abierta exitosamente`,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Datos de entrada inválidos',
          details: error.errors,
        },
      });
      return;
    }

    // Los errores de negocio del generador de número llevan su propio mensaje
    if (error instanceof ConflictError || error instanceof BadRequestError) {
      res.status(error.statusCode).json({
        success: false,
        error: { code: error.code ?? 'BAD_REQUEST', message: error.message },
      });
      return;
    }

    // Dos aperturas simultáneas del mismo socio pasan las dos la validación y
    // la segunda choca con el número único: es la misma cuenta duplicada
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      res.status(409).json({
        success: false,
        error: {
          code: 'CUENTA_DUPLICADA',
          message: 'El socio ya tiene una cuenta de este tipo. No se puede abrir otra.',
        },
      });
      return;
    }

    logger.error('Error al abrir cuenta:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al abrir cuenta de ahorro',
      },
    });
  }
};

/**
 * PUT /api/ahorro/cuentas/:id/estado
 * Activar/desactivar cuenta
 */
export const cambiarEstadoCuenta = async (req: Request, res: Response): Promise<void> => {
  try {
    const cuentaId = parseInt(req.params.id!);
    const { estado } = req.body;

    if (isNaN(cuentaId)) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ID',
          message: 'ID de cuenta inválido',
        },
      });
      return;
    }

    if (typeof estado !== 'boolean') {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ESTADO',
          message: 'Estado debe ser true o false',
        },
      });
      return;
    }

    const cuenta = await prisma.cuentaAhorro.findUnique({
      where: { id: cuentaId },
    });

    if (!cuenta) {
      res.status(404).json({
        success: false,
        error: {
          code: 'CUENTA_NOT_FOUND',
          message: 'Cuenta no encontrada',
        },
      });
      return;
    }

    // Si se va a desactivar, validar que no tenga saldo
    if (!estado && (Number(cuenta.saldo_usd) > 0 || Number(cuenta.saldo_bs) > 0)) {
      res.status(400).json({
        success: false,
        error: {
          code: 'CUENTA_CON_SALDO',
          message: 'No se puede desactivar una cuenta con saldo. Retire el saldo primero.',
        },
      });
      return;
    }

    // El cambio de estado y su auditoría se confirman juntos
    const cuentaActualizada = await prisma.$transaction(async (tx) => {
      const actualizada = await tx.cuentaAhorro.update({
        where: { id: cuentaId },
        data: { estado },
        include: {
          socio: {
            select: {
              codigo_socio: true,
              nombre: true,
              apellido: true,
            },
          },
          tipo_cuenta: true,
        },
      });

      await registrarAuditoria(tx, {
        req,
        accion: 'ACTUALIZAR',
        modulo: 'ahorro',
        registro_id: cuentaId,
        antes: cuenta,
        despues: actualizada,
      });

      return actualizada;
    });

    res.json({
      success: true,
      data: cuentaActualizada,
      message: `Cuenta ${estado ? 'activada' : 'desactivada'} exitosamente`,
    });
  } catch (error) {
    logger.error('Error al cambiar estado de cuenta:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al cambiar estado de cuenta',
      },
    });
  }
};

// ============================================
// ENDPOINTS: MOVIMIENTOS
// ============================================

/**
 * POST /api/ahorro/movimientos
 * Registrar depósito o retiro
 */
export const registrarMovimiento = async (req: Request, res: Response): Promise<void> => {
  try {
    const datos = movimientoSchema.parse(req.body);

    // Validar que la cuenta existe y está activa
    const cuenta = await prisma.cuentaAhorro.findUnique({
      where: { id: datos.cuenta_id },
      include: {
        socio: true,
        tipo_cuenta: true,
      },
    });

    if (!cuenta) {
      res.status(404).json({
        success: false,
        error: {
          code: 'CUENTA_NOT_FOUND',
          message: 'Cuenta no encontrada',
        },
      });
      return;
    }

    if (!cuenta.estado) {
      res.status(400).json({
        success: false,
        error: {
          code: 'CUENTA_INACTIVA',
          message: 'La cuenta está inactiva',
        },
      });
      return;
    }

    // Obtener tasa de cambio actual
    const tasaCambio = await obtenerTasaActual();

    // La moneda de la cuenta manda: es la que el socio deposita y retira, y la
    // que guarda su saldo real. La otra queda como referencia del dia.
    const enBolivares = cuenta.tipo_cuenta.moneda === 'bs';
    const simbolo = enBolivares ? 'Bs ' : '$';
    const montoBs = enBolivares ? datos.monto : datos.monto * tasaCambio;
    const montoUsd = enBolivares ? datos.monto / tasaCambio : datos.monto;

    // Calcular saldo disponible (sin bloqueos), en la moneda de la cuenta
    const disponible = enBolivares
      ? Number(cuenta.saldo_bs) - Number(cuenta.monto_bloqueado_bs)
      : Number(cuenta.saldo_usd) - Number(cuenta.monto_bloqueado_usd);

    // Validar retiro
    if (datos.tipo_movimiento === 'retiro' && datos.monto > disponible) {
      res.status(400).json({
        success: false,
        error: {
          code: 'SALDO_INSUFICIENTE',
          message: `Saldo disponible insuficiente. Disponible: ${simbolo}${disponible.toFixed(2)}`,
        },
      });
      return;
    }

    // Registrar movimiento en transacción
    const resultado = await prisma.$transaction(async (tx) => {
      // El saldo se relee con el socio bloqueado. El leído arriba puede estar
      // viejo si entre medio entró otro depósito, retiro o colecta del mismo
      // socio: uno de los dos se perdía, y un retiro se validaba contra un
      // saldo que ya no existía (ver utils/bloqueos.ts)
      await bloquearSocio(tx, cuenta.socio_id);
      const vigente = await tx.cuentaAhorro.findUniqueOrThrow({ where: { id: datos.cuenta_id } });

      if (datos.tipo_movimiento === 'retiro') {
        const disponibleVigente = enBolivares
          ? Number(vigente.saldo_bs) - Number(vigente.monto_bloqueado_bs)
          : Number(vigente.saldo_usd) - Number(vigente.monto_bloqueado_usd);
        if (datos.monto > disponibleVigente) {
          throw new BadRequestError(
            `Saldo disponible insuficiente. Disponible: ${simbolo}${disponibleVigente.toFixed(2)}`
          );
        }
      }

      // Calcular nuevo saldo. Cada moneda se mueve por su propio monto: el de
      // la cuenta es el real, el otro acompaña como referencia. Antes el saldo
      // en bolívares se recalculaba desde el de dólares con la tasa del día,
      // así que se movía solo aunque nadie tocara la cuenta.
      const signo = datos.tipo_movimiento === 'deposito' ? 1 : -1;
      const saldoAnteriorUsd = Number(vigente.saldo_usd);
      const saldoAnteriorBs = Number(vigente.saldo_bs);
      const nuevoSaldoUsd = saldoAnteriorUsd + signo * montoUsd;
      const nuevoSaldoBs = saldoAnteriorBs + signo * montoBs;

      // Crear movimiento
      const movimiento = await tx.movimientoAhorro.create({
        data: {
          cuenta_id: datos.cuenta_id,
          tipo_movimiento: datos.tipo_movimiento,
          monto_usd: montoUsd,
          monto_bs: montoBs,
          tasa_cambio: tasaCambio,
          saldo_anterior_usd: saldoAnteriorUsd,
          saldo_nuevo_usd: nuevoSaldoUsd,
          saldo_nuevo_bs: Math.round(nuevoSaldoBs * 100) / 100,
          concepto: datos.concepto,
          referencia: datos.referencia,
          fecha_movimiento: new Date(),
          // Quién y desde qué caja: entra en el cuadre por caja (28/11)
          usuario_id: req.user!.userId,
          caja_id: req.user!.cajaId ?? null,
        },
      });

      // Actualizar saldo de cuenta
      const cuentaActualizada = await tx.cuentaAhorro.update({
        where: { id: datos.cuenta_id },
        data: {
          saldo_usd: nuevoSaldoUsd,
          saldo_bs: nuevoSaldoBs,
        },
        include: {
          socio: {
            select: {
              codigo_socio: true,
              cedula: true,
              nombre: true,
              apellido: true,
            },
          },
          tipo_cuenta: true,
        },
      });

      // Audit log
      await registrarAuditoria(tx, {
        req,
        accion: 'CREAR',
        modulo: 'movimientos_ahorro',
        registro_id: movimiento.id,
        despues: {
          movimiento,
          cuenta: cuentaActualizada.numero_cuenta,
          socio: `${cuentaActualizada.socio.codigo_socio} - ${cuentaActualizada.socio.nombre} ${cuentaActualizada.socio.apellido}`,
        },
      });

      // El saldo anterior en bolívares no se guarda en el movimiento, pero el
      // recibo de una cuenta en bolívares lo necesita: se devuelve aparte
      return {
        movimiento,
        cuenta: cuentaActualizada,
        saldo_anterior_bs: Math.round(saldoAnteriorBs * 100) / 100,
      };
    });

    logger.info(
      `${datos.tipo_movimiento.toUpperCase()} registrado: ${resultado.cuenta.numero_cuenta} - ${simbolo}${datos.monto}`
    );

    res.status(201).json({
      success: true,
      data: resultado,
      message: `${datos.tipo_movimiento === 'deposito' ? 'Depósito' : 'Retiro'} registrado exitosamente`,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Datos de entrada inválidos',
          details: error.errors,
        },
      });
      return;
    }

    // Saldo insuficiente (releído dentro de la transacción) o semana sin tasa
    if (error instanceof BadRequestError) {
      res.status(400).json({
        success: false,
        error: {
          code: error.message.startsWith('Saldo disponible insuficiente') ? 'SALDO_INSUFICIENTE' : error.code,
          message: error.message,
        },
      });
      return;
    }

    logger.error('Error al registrar movimiento:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al registrar movimiento',
      },
    });
  }
};

/**
 * GET /api/ahorro/movimientos
 * Consultar movimientos con filtros
 */
export const consultarMovimientos = async (req: Request, res: Response): Promise<void> => {
  try {
    const filtros = consultaMovimientosSchema.parse(req.query);

    const where: Prisma.MovimientoAhorroWhereInput = {};

    if (filtros.cuenta_id) where.cuenta_id = filtros.cuenta_id;
    if (filtros.tipo_movimiento) where.tipo_movimiento = filtros.tipo_movimiento;

    if (filtros.socio_id || filtros.tipo_cuenta_id) {
      where.cuenta = {};
      if (filtros.socio_id) where.cuenta.socio_id = filtros.socio_id;
      if (filtros.tipo_cuenta_id) where.cuenta.tipo_cuenta_id = filtros.tipo_cuenta_id;
    }

    if (filtros.fecha_desde || filtros.fecha_hasta) {
      where.fecha_movimiento = {};
      if (filtros.fecha_desde) {
        where.fecha_movimiento.gte = limiteDeDia(filtros.fecha_desde, false);
      }
      if (filtros.fecha_hasta) {
        where.fecha_movimiento.lte = limiteDeDia(filtros.fecha_hasta, true);
      }
    }

    const skip = (filtros.page - 1) * filtros.limit;
    const take = filtros.limit;

    const [movimientos, total] = await Promise.all([
      prisma.movimientoAhorro.findMany({
        where,
        skip,
        take,
        include: {
          cuenta: {
            select: {
              id: true,
              numero_cuenta: true,
              socio: {
                select: {
                  codigo_socio: true,
                  nombre: true,
                  apellido: true,
                },
              },
              tipo_cuenta: {
                select: {
                  nombre: true,
                  // Cada movimiento se muestra en la moneda de su cuenta: el
                  // reporte mezcla cuentas en bolívares y en dólares
                  moneda: true,
                },
              },
            },
          },
        },
        // El id desempata movimientos del mismo instante (apertura + depósito)
        orderBy: [{ fecha_movimiento: 'desc' }, { id: 'desc' }],
      }),
      prisma.movimientoAhorro.count({ where }),
    ]);

    // Calcular totales
    const totales = await prisma.movimientoAhorro.aggregate({
      where,
      _sum: {
        monto_usd: true,
        monto_bs: true,
      },
    });

    res.json({
      success: true,
      data: movimientos,
      meta: {
        total,
        page: filtros.page,
        limit: filtros.limit,
        totalPages: Math.ceil(total / filtros.limit),
        totales: {
          total_usd: totales._sum.monto_usd || 0,
          total_bs: totales._sum.monto_bs || 0,
        },
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Parámetros de consulta inválidos',
          details: error.errors,
        },
      });
      return;
    }

    logger.error('Error al consultar movimientos:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al consultar movimientos',
      },
    });
  }
};

/**
 * GET /api/ahorro/estadisticas
 * Estadísticas generales de ahorro
 */
export const obtenerEstadisticas = async (_req: Request, res: Response): Promise<void> => {
  try {
    const [
      totalCuentas,
      cuentasActivas,
      cuentasInactivas,
      totalSaldos,
      totalBloqueado,
      totalMovimientos,
    ] = await Promise.all([
      prisma.cuentaAhorro.count(),
      prisma.cuentaAhorro.count({ where: { estado: true } }),
      prisma.cuentaAhorro.count({ where: { estado: false } }),
      prisma.cuentaAhorro.aggregate({
        _sum: {
          saldo_usd: true,
          saldo_bs: true,
        },
      }),
      prisma.cuentaAhorro.aggregate({
        _sum: {
          monto_bloqueado_usd: true,
          monto_bloqueado_bs: true,
        },
      }),
      prisma.movimientoAhorro.count(),
    ]);

    res.json({
      success: true,
      data: {
        total_cuentas: totalCuentas,
        cuentas_activas: cuentasActivas,
        cuentas_inactivas: cuentasInactivas,
        total_saldo_usd: totalSaldos._sum.saldo_usd || 0,
        total_saldo_bs: totalSaldos._sum.saldo_bs || 0,
        total_bloqueado_usd: totalBloqueado._sum.monto_bloqueado_usd || 0,
        total_bloqueado_bs: totalBloqueado._sum.monto_bloqueado_bs || 0,
        total_movimientos: totalMovimientos,
      },
    });
  } catch (error) {
    logger.error('Error al obtener estadísticas:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al obtener estadísticas',
      },
    });
  }
};

// ============================================
// UTILIDADES: RECÁLCULO DE SALDOS
// ============================================

/**
 * POST /api/ahorro/recalcular-saldos
 * Recalcular todos los saldos en Bs con la tasa actual
 * (Ejecutar cuando cambie la tasa de cambio)
 */
export const recalcularSaldos = async (req: Request, res: Response): Promise<void> => {
  try {
    // Obtener tasa actual
    const tasaCambio = await obtenerTasaActual();

    // Obtener todas las cuentas activas
    const cuentas = await prisma.cuentaAhorro.findMany({
      where: { estado: true },
      include: { tipo_cuenta: { select: { moneda: true } } },
    });

    let actualizadas = 0;

    // Se recalcula SIEMPRE la moneda de referencia, nunca la de la cuenta.
    //
    // Antes esto hacia `saldo_bs = saldo_usd * tasa` para todas. Con las
    // cuentas a la vista —que son un producto en bolivares— eso reescribia el
    // saldo real del socio con la tasa del dia: 16.136 cuentas habrian pasado
    // de 7.626.385 Bs a 4.539.066 Bs de golpe, sin que nadie retirara nada.
    for (const cuenta of cuentas) {
      const enBolivares = cuenta.tipo_cuenta.moneda === 'bs';

      const datos = enBolivares
        ? {
            // El bolivar es el saldo real: el dolar se deriva de el
            saldo_usd: Number(cuenta.saldo_bs) / tasaCambio,
            monto_bloqueado_usd: Number(cuenta.monto_bloqueado_bs) / tasaCambio,
          }
        : {
            // En divisas manda el dolar, como hasta ahora
            saldo_bs: Number(cuenta.saldo_usd) * tasaCambio,
            monto_bloqueado_bs: Number(cuenta.monto_bloqueado_usd) * tasaCambio,
          };

      await prisma.cuentaAhorro.update({ where: { id: cuenta.id }, data: datos });

      actualizadas++;
    }

    // Queda fuera de transacción a propósito: son miles de cuentas, una por
    // una, y lo que se audita es cuántas se actualizaron realmente
    await registrarAuditoria(prisma, {
      req,
      accion: 'ACTUALIZAR',
      modulo: 'ahorro',
      registro_id: null,
      despues: {
        accion: 'recalculo_masivo',
        tasa_aplicada: tasaCambio,
        cuentas_actualizadas: actualizadas,
      },
    });

    logger.info(`Saldos recalculados: ${actualizadas} cuentas con tasa ${tasaCambio}`);

    res.json({
      success: true,
      data: {
        tasa_aplicada: tasaCambio,
        cuentas_actualizadas: actualizadas,
      },
      message: `Saldos recalculados exitosamente para ${actualizadas} cuentas`,
    });
  } catch (error) {
    logger.error('Error al recalcular saldos:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al recalcular saldos',
      },
    });
  }
};

// ============================================
// ENDPOINTS: ESTADÍSTICAS POR FERIA
// ============================================

/**
 * GET /api/ahorro/estadisticas/por-feria
 * Obtener estadísticas de ahorro agrupadas por feria/ubicación
 */
export const obtenerEstadisticasPorFeria = async (req: Request, res: Response): Promise<void> => {
  try {
    const { tipo_cuenta_id } = req.query;

    // Obtener todas las ubicaciones activas
    const ubicaciones = await prisma.ubicacion.findMany({
      where: { estado: true },
      orderBy: { nombre: 'asc' },
    });

    // Construir filtro base
    const whereBase: Prisma.CuentaAhorroWhereInput = {
      estado: true,
    };

    if (tipo_cuenta_id) {
      whereBase.tipo_cuenta_id = Number(tipo_cuenta_id);
    }

    // Obtener estadísticas por cada ubicación
    const estadisticas = await Promise.all(
      ubicaciones.map(async (ubicacion) => {
        const where: Prisma.CuentaAhorroWhereInput = {
          ...whereBase,
          socio: {
            ubicacion_id: ubicacion.id,
            estado: 'activo',
          },
        };

        const [cuentas, totalSocios] = await Promise.all([
          prisma.cuentaAhorro.findMany({
            where,
            select: {
              saldo_usd: true,
              saldo_bs: true,
              monto_bloqueado_usd: true,
              monto_bloqueado_bs: true,
            },
          }),
          prisma.socio.count({
            where: {
              ubicacion_id: ubicacion.id,
              estado: 'activo',
            },
          }),
        ]);

        // Calcular totales
        const total_cuentas = cuentas.length;
        const total_saldo_usd = cuentas.reduce((sum, c) => sum + Number(c.saldo_usd), 0);
        const total_saldo_bs = cuentas.reduce((sum, c) => sum + Number(c.saldo_bs), 0);
        const total_bloqueado_usd = cuentas.reduce((sum, c) => sum + Number(c.monto_bloqueado_usd), 0);
        const total_bloqueado_bs = cuentas.reduce((sum, c) => sum + Number(c.monto_bloqueado_bs), 0);
        const promedio_saldo_usd = total_cuentas > 0 ? total_saldo_usd / total_cuentas : 0;

        return {
          ubicacion: {
            id: ubicacion.id,
            codigo: ubicacion.codigo,
            // El nombre real va en la direccion (ver etiquetaFeria)
            nombre: etiquetaFeria(ubicacion),
          },
          socios_activos: totalSocios,
          cuentas: {
            total: total_cuentas,
            porcentaje_penetracion: totalSocios > 0 ? (total_cuentas / totalSocios) * 100 : 0,
          },
          saldos: {
            total_usd: total_saldo_usd,
            total_bs: total_saldo_bs,
            promedio_usd: promedio_saldo_usd,
            bloqueado_usd: total_bloqueado_usd,
            bloqueado_bs: total_bloqueado_bs,
          },
        };
      })
    );

    // Calcular totales generales
    const totales = estadisticas.reduce(
      (acc, est) => ({
        total_socios: acc.total_socios + est.socios_activos,
        total_cuentas: acc.total_cuentas + est.cuentas.total,
        total_saldo_usd: acc.total_saldo_usd + est.saldos.total_usd,
        total_saldo_bs: acc.total_saldo_bs + est.saldos.total_bs,
        total_bloqueado_usd: acc.total_bloqueado_usd + est.saldos.bloqueado_usd,
        total_bloqueado_bs: acc.total_bloqueado_bs + est.saldos.bloqueado_bs,
      }),
      {
        total_socios: 0,
        total_cuentas: 0,
        total_saldo_usd: 0,
        total_saldo_bs: 0,
        total_bloqueado_usd: 0,
        total_bloqueado_bs: 0,
      }
    );

    res.json({
      success: true,
      data: estadisticas,
      meta: {
        totales,
        total_ubicaciones: ubicaciones.length,
      },
    });
  } catch (error) {
    logger.error('Error al obtener estadísticas por feria:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al obtener estadísticas por feria',
      },
    });
  }
};

/**
 * GET /api/ahorro/estadisticas/resumen-ferias
 * Obtener resumen simplificado de ahorro por ferias
 */
export const obtenerResumenPorFeria = async (_req: Request, res: Response): Promise<void> => {
  try {
    const ubicaciones = await prisma.ubicacion.findMany({
      where: { estado: true },
      select: {
        id: true,
        codigo: true,
        nombre: true,
        direccion: true,
        _count: {
          select: { socios: true },
        },
      },
      orderBy: { nombre: 'asc' },
    });

    const resumen = await Promise.all(
      ubicaciones.map(async (ubicacion) => {
        const resultado = await prisma.cuentaAhorro.aggregate({
          where: {
            estado: true,
            socio: {
              ubicacion_id: ubicacion.id,
              estado: 'activo',
            },
          },
          _sum: {
            saldo_usd: true,
            saldo_bs: true,
          },
          _count: true,
        });

        return {
          ubicacion: {
            id: ubicacion.id,
            codigo: ubicacion.codigo,
            // El nombre real va en la direccion (ver etiquetaFeria)
            nombre: etiquetaFeria(ubicacion),
          },
          total_socios: ubicacion._count.socios,
          total_cuentas: resultado._count,
          total_saldo_usd: Number(resultado._sum.saldo_usd || 0),
          total_saldo_bs: Number(resultado._sum.saldo_bs || 0),
        };
      })
    );

    res.json({
      success: true,
      data: resumen,
    });
  } catch (error) {
    logger.error('Error al obtener resumen por feria:', error);
    res.status(500).json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Error al obtener resumen por feria',
      },
    });
  }
};
