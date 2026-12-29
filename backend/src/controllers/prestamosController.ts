// ============================================
// COOPERATIVA EL TRIUNFO - CONTROLLER
// Préstamos: otorgamiento, plan de pagos, abonos y fiadores
// ============================================
//
// Modelo de cálculo: amortización con cuota fija semanal (sistema francés),
// que es lo que define el esquema (`cuota_semanal_usd` + tabla `plan_pagos`
// con capital e interés desglosados por cuota).
//
// Un abono se aplica SIEMPRE en el orden mora → interés → capital.

import type { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { z } from 'zod';
import { logger } from '../utils/logger';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../middleware/errorHandler';
import { exigirReversoDelDia } from '../utils/reversoDelDia';
import { saldosAlDia, usaInteresDiario } from '../services/interesPrestamoService';
import { ahorroLibre, bloquearAhorro, desbloquearAhorro } from '../services/garantiaPrestamoService';
import { avalRetiroDeSocio } from '../services/avalRetiroService';
import {
  condicionesDelMonto,
  DIAS_POR_CUOTA,
  interesDelPeriodo,
  interesMensualYDiario,
  planDeCuotas,
} from '../utils/planPrestamo';
import { fechaDia, hoyDia, textoDia } from '../utils/fechaDia';
import { resolverTasa } from '../services/tasaCambioService';
import { diferencialDePrestamo } from '../services/diferencialCambiarioService';
import { carteraPrestamos, cobrosPrestamos } from '../services/carteraService';
import { registrarAuditoria } from '../services/auditoriaService';
import { nombreEnMayusculas } from '../utils/reportes';
import { etiquetaFeria } from '../services/trabajadoresService';
import { obtenerPorcentajeFianzaGastosMedicos } from '../services/tarifasService';
import { bloquearSocio, bloquearSocios } from '../utils/bloqueos';
import {
  actualizarMoraYCuotas,
  ajustarGarantias,
  aplicarAbono,
  deshacerAbono,
} from '../services/abonosPrestamoService';

// ============================================
// SCHEMAS DE VALIDACIÓN
// ============================================

const simularSchema = z.object({
  tipo_prestamo_id: z.coerce.number().int().positive(),
  monto_usd: z.coerce.number().positive('El monto debe ser mayor a cero'),
  // El plazo sale de la tabla por monto: se acepta por compatibilidad y se ignora
  plazo_semanas: z.coerce.number().int().min(1).max(520).optional(),
  fecha_desembolso: z.string().optional(),
  // Cómo se paga la inicial (03/12): lo de su bolsillo se descuenta del
  // crédito, lo cubierto con ahorro no. Sin ellos se asume de su bolsillo.
  inicial_ahorro_usd: z.coerce.number().min(0).optional(),
  inicial_efectivo_usd: z.coerce.number().min(0).optional(),
  inicial_efectivo_bs: z.coerce.number().min(0).optional(),
});

const fiadorSchema = z.object({
  socio_id: z.number().int().positive(),
  monto_garantizado_usd: z.number().positive(),
});

const crearPrestamoSchema = z.object({
  socio_id: z.number().int().positive(),
  tipo_prestamo_id: z.number().int().positive(),
  monto_usd: z.number().positive('El monto debe ser mayor a cero'),
  // Las cuotas salen de la tabla por monto: el plazo ya no se elige
  plazo_semanas: z.number().int().min(1).max(520).optional(),
  fecha_desembolso: z.string().min(1, 'Indique la fecha de entrega'),
  fiadores: z.array(fiadorSchema).optional().default([]),
  // Inicial que se paga al llevarse el producto: con ahorro, en bolívares o mezclando
  inicial_ahorro_usd: z.number().min(0).optional().default(0),
  inicial_efectivo_usd: z.number().min(0).optional().default(0),
  inicial_efectivo_bs: z.number().min(0).optional().default(0),
  // Aval de retiro del trabajador que lo respalda (04/12)
  aval_retiro_usd: z.number().min(0).optional().default(0),
  // Cuánto bloquear del ahorro del socio, inicial incluida; vacío = automático (29/12)
  bloqueo_ahorro_usd: z.number().min(0).optional().nullable(),
  // Bolívares que transfiere contabilidad; vacío = el monto a la tasa del día
  monto_entrega_bs: z.number().positive().max(100_000_000_000).optional().nullable(),
  observaciones: z.string().trim().max(500).optional().nullable(),
});

const aprobarPrestamoSchema = z.object({
  fecha_entrega: z.string().min(1, 'Indique la fecha de entrega'),
  inicial_ahorro_usd: z.number().min(0).optional().default(0),
  inicial_efectivo_usd: z.number().min(0).optional().default(0),
  inicial_efectivo_bs: z.number().min(0).optional().default(0),
  // El día de la reunión la tasa puede ser otra: se corrige lo que se entrega (29/12)
  monto_entrega_bs: z.number().positive().max(100_000_000_000).optional().nullable(),
  observaciones: z.string().trim().max(500).optional().nullable(),
});

const abonoSchema = z.object({
  monto_usd: z.number().positive('El monto debe ser mayor a cero'),
  concepto: z.string().max(300).optional().nullable(),
});

const reversarAbonoSchema = z.object({
  motivo: z.string().trim().min(5, 'Explique el motivo del reverso').max(500),
});

// ============================================
// HELPERS
// ============================================

const redondear = (valor: number): number => Math.round(valor * 100) / 100;

const responderError = (res: Response, error: unknown, mensaje: string): void => {
  if (
    error instanceof BadRequestError ||
    error instanceof ConflictError ||
    error instanceof ForbiddenError ||
    error instanceof NotFoundError
  ) {
    res.status(error.statusCode).json({
      success: false,
      error: { code: error.code, message: error.message },
    });
    return;
  }
  logger.error(`${mensaje}:`, error);
  res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: mensaje } });
};

/**
 * Tasa vigente. Delega en el servicio central, que resuelve con respaldo
 * (parámetro -> histórico -> constante) y nunca falla.
 */
async function obtenerTasaActual(): Promise<number> {
  const { tasa } = await resolverTasa();
  return tasa;
}

const ABIERTOS = ['solicitado', 'aprobado', 'activo', 'moroso'] as const;

/** Préstamos de la misma categoría o de la misma moneda (03/12) */
const mismaCategoriaOMoneda = (tipo: { id: number; moneda: 'BS' | 'USD' }): Prisma.PrestamoWhereInput => ({
  OR: [{ tipo_prestamo_id: tipo.id }, { tipo_prestamo: { moneda: tipo.moneda } }],
});

const mensajeOtroAbierto = (
  abierto: { numero_prestamo: string; tipo_prestamo: { nombre: string; moneda: 'BS' | 'USD' } },
  tipo: { nombre: string; moneda: 'BS' | 'USD' }
): string =>
  `El socio ya tiene el préstamo ${abierto.numero_prestamo} de ${abierto.tipo_prestamo.nombre} sin saldar. ` +
  (abierto.tipo_prestamo.nombre === tipo.nombre
    ? 'No puede tener dos de la misma categoría.'
    : `No puede tener dos préstamos en ${tipo.moneda === 'USD' ? 'divisas' : 'bolívares'} a la vez.`);

/**
 * Número del préstamo, que es el del pagaré (03/12): sigue la numeración del
 * sistema actual, 6 dígitos correlativos (el último allá fue 081076).
 *
 * Mientras el sistema viejo siga dando números, el último que dio se guarda en
 * el parámetro `prestamo_ultimo_numero_legacy`: se toma el mayor entre ese y
 * el último de 6 dígitos que haya aquí, y se le suma uno. Los PR-2026-00001 de
 * antes se quedan como están.
 */
const PARAMETRO_ULTIMO_NUMERO = 'prestamo_ultimo_numero_legacy';

async function generarNumeroPrestamo(): Promise<string> {
  const [parametro, filas] = await Promise.all([
    prisma.parametroSistema.findUnique({ where: { clave: PARAMETRO_ULTIMO_NUMERO }, select: { valor: true } }),
    prisma.$queryRaw<Array<{ ultimo: number | null }>>`
      SELECT MAX(CAST(numero_prestamo AS INTEGER)) AS ultimo
      FROM prestamos WHERE numero_prestamo ~ '^[0-9]{6}$'`,
  ]);
  const delViejo = parseInt(parametro?.valor ?? '0', 10) || 0;
  const deAqui = Number(filas[0]?.ultimo ?? 0);
  return String(Math.max(delViejo, deAqui) + 1).padStart(6, '0');
}

/**
 * Lo que corre hoy por día sobre el saldo (el interés del mes entre 30) y la
 * próxima cuota con el interés que tendrá el día que vence (03/12).
 *
 * El interés nunca es un monto fijo: se calcula sobre el saldo deudor, así que
 * cambia con cada abono y se va haciendo menor a medida que el saldo baja. La
 * cuota "a pagar" es su capital más el interés corrido hasta ese día; si ya
 * venció, el interés de hoy. Abonar más va al capital y abarata lo que sigue.
 */
function cuotaPorPagar(prestamo: {
  id: number;
  estado: string;
  saldo_capital_usd: Prisma.Decimal;
  saldo_interes_usd: Prisma.Decimal;
  saldo_mora_usd: Prisma.Decimal;
  tasa_interes_mensual: Prisma.Decimal;
  interes_calculado_hasta: Date | null;
  tasa_cambio_inicial: Prisma.Decimal;
  plan_pagos: Array<{ numero_cuota: number; fecha_vencimiento: Date; monto_capital_usd: Prisma.Decimal; estado: string }>;
}) {
  if (!usaInteresDiario(prestamo) || !['activo', 'moroso'].includes(prestamo.estado)) return {};
  const capital = Number(prestamo.saldo_capital_usd);
  const tasa = Number(prestamo.tasa_interes_mensual);
  const { mensual_usd, diario_usd } = interesMensualYDiario(capital, tasa);

  const proxima = prestamo.plan_pagos.find((c) => c.estado !== 'pagada');
  if (!proxima || capital <= 0) return { interes_mensual_usd: mensual_usd, interes_diario_usd: diario_usd };

  const hoy = hoyDia();
  const fecha = proxima.fecha_vencimiento > hoy ? proxima.fecha_vencimiento : hoy;
  const interes = saldosAlDia(prestamo, fecha).saldo_interes_usd;
  const capitalCuota = redondear(Math.min(Number(proxima.monto_capital_usd), capital));
  const mora = Number(prestamo.saldo_mora_usd);
  return {
    interes_mensual_usd: mensual_usd,
    interes_diario_usd: diario_usd,
    proxima_cuota: {
      numero: proxima.numero_cuota,
      fecha_vencimiento: proxima.fecha_vencimiento,
      capital_usd: capitalCuota,
      interes_usd: interes,
      mora_usd: mora,
      total_usd: redondear(capitalCuota + interes + mora),
      // Si se paga hoy: capital de la cuota más el interés corrido hasta hoy
      total_hoy_usd: redondear(capitalCuota + saldosAlDia(prestamo).saldo_interes_usd + mora),
    },
  };
}

/**
 * El préstamo con todo lo que muestra la pantalla: fiadores, plan, abonos y el
 * resumen calculado. Lo devuelven la consulta, el alta y la aprobación, para
 * que las tres respondan lo mismo.
 */
async function prestamoConResumen(id: number) {
  const prestamo = await prisma.prestamo.findUnique({
    where: { id },
    include: {
      socio: {
        select: {
          id: true,
          codigo_socio: true,
          cedula: true,
          nombre: true,
          apellido: true,
          telefono: true,
          // Para el encabezado de la libreta del préstamo
          fecha_inscripcion: true,
        },
      },
      tipo_prestamo: true,
      fiadores: {
        include: { socio: { select: { id: true, codigo_socio: true, cedula: true, nombre: true, apellido: true } } },
      },
      plan_pagos: { orderBy: { numero_cuota: 'asc' } },
      abonos: { orderBy: { fecha_abono: 'desc' } },
    },
  });
  if (!prestamo) throw new NotFoundError('Préstamo no encontrado');

  // Cuanto se esta cobrando de mas por los cambios de la tasa. Se calcula con
  // lo YA cobrado, abono por abono y a la tasa de cada uno: no es una
  // estimacion con la tasa de hoy, asi que no se mueve al volver a mirarlo.
  const diferencial = await diferencialDePrestamo(prisma, id, await obtenerTasaActual());

  const cuotasPagadas = prestamo.plan_pagos.filter((c) => c.estado === 'pagada').length;
  const cuotasVencidas = prestamo.plan_pagos.filter((c) => c.estado === 'vencida').length;
  // Los abonos reversados siguen en la lista, pero ya no cuentan como pagados
  const totalAbonado = prestamo.abonos.filter((ab) => !ab.reversado).reduce((a, ab) => a + Number(ab.monto_usd), 0);

  return {
    ...prestamo,
    diferencial_cambiario: diferencial,
    resumen: {
      cuotas_totales: prestamo.plan_pagos.length,
      cuotas_pagadas: cuotasPagadas,
      cuotas_vencidas: cuotasVencidas,
      total_abonado_usd: redondear(totalAbonado),
      // Monto deudor: lo que se financió, la suma del capital del plan. Es lo
      // que va en la fila de entrega de la libreta y en el pagaré (03/12)
      monto_deudor_usd:
        prestamo.plan_pagos.length > 0
          ? redondear(prestamo.plan_pagos.reduce((a, c) => a + Number(c.monto_capital_usd), 0))
          : Number(prestamo.saldo_capital_usd),
      deuda_total_usd: redondear(
        Number(prestamo.saldo_capital_usd) + Number(prestamo.saldo_interes_usd) + Number(prestamo.saldo_mora_usd)
      ),
      ...cuotaPorPagar(prestamo),
      avance_porcentaje:
        prestamo.plan_pagos.length > 0
          ? Math.round((cuotasPagadas / prestamo.plan_pagos.length) * 1000) / 10
          : 0,
    },
  };
}

/**
 * Entrega del préstamo: se cobra la inicial, se bloquea el ahorro que lo
 * respalda —el del socio y el de sus fiadores— y se arma el plan de cuotas.
 *
 * Es lo que pasa al otorgarlo, cuando el socio lo cubre con su propio ahorro, y
 * lo que pasa al aprobarlo en la reunión de los martes, cuando no lo cubre.
 */
/**
 * La inicial se paga en la moneda del préstamo, nunca mezclando (04/12): en
 * divisas sólo dólares, en bolívares sólo bolívares. El ahorro que la cubre
 * sale de las cuentas de esa misma moneda (garantiaPrestamoService).
 */
function exigirInicialEnSuMoneda(
  tipo: { nombre: string; moneda: 'BS' | 'USD' },
  inicial: { efectivo_usd: number; efectivo_bs: number }
): void {
  if (tipo.moneda === 'USD' && inicial.efectivo_bs > 0) {
    throw new BadRequestError(`${tipo.nombre} es en divisas: la inicial no se paga en bolívares`);
  }
  if (tipo.moneda === 'BS' && inicial.efectivo_usd > 0) {
    throw new BadRequestError(`${tipo.nombre} es en bolívares: la inicial no se paga en divisas`);
  }
}

async function entregarPrestamo(
  tx: Prisma.TransactionClient,
  prestamoId: number,
  opciones: {
    fechaEntrega: Date;
    tasaCambio: number;
    tasaMensual: number;
    inicial: { ahorro_usd: number; efectivo_usd: number; efectivo_bs: number };
  }
): Promise<void> {
  const { fechaEntrega, tasaCambio, tasaMensual, inicial } = opciones;
  const prestamo = await tx.prestamo.findUniqueOrThrow({
    where: { id: prestamoId },
    include: {
      fiadores: true,
      tipo_prestamo: {
        select: {
          moneda: true,
          nombre: true,
          sin_monto_maximo: true,
          sin_inicial: true,
          respaldo_divisas: true,
          permite_fiadores: true,
        },
      },
    },
  });
  const monto = Number(prestamo.monto_original_usd);
  // El aval de retiro respalda como el ahorro: no se descuenta (04/12)
  const aval = Number(prestamo.aval_retiro_usd);
  // La del préstamo, no la del tipo: el tipo puede haber cambiado después
  const divisas = prestamo.respaldo_divisas;
  const sinInicial = prestamo.tipo_prestamo.sin_inicial;
  const base = condicionesDelMonto(monto, {
    sinMaximo: prestamo.tipo_prestamo.sin_monto_maximo,
    sinInicial,
  });

  exigirInicialEnSuMoneda(prestamo.tipo_prestamo, inicial);

  // Lo que se bloqueó del socio al solicitarlo (04/12) se suelta y se vuelve a
  // calcular con la inicial con la que se entrega
  if (prestamo.estado === 'solicitado') {
    const yaBloqueado = redondear(Number(prestamo.inicial_ahorro_usd) + Number(prestamo.garantia_propia_usd));
    if (yaBloqueado > 0) await desbloquearAhorro(tx, prestamo.socio_id, yaBloqueado, tasaCambio, divisas);
  }

  // La inicial se paga al llevarse el producto: con ahorro en divisas, en
  // bolívares, o mezclando las dos
  const efectivoUsd = redondear(
    inicial.efectivo_usd + (inicial.efectivo_bs > 0 ? inicial.efectivo_bs / tasaCambio : 0)
  );
  // La inicial la cubren el ahorro (bloqueado), el aval de retiro (bloqueado a
  // la vista) y lo que pone de su bolsillo
  const cubierta = redondear(inicial.ahorro_usd + efectivoUsd + (sinInicial ? 0 : aval));
  if (cubierta + 0.009 < base.inicial_usd) {
    throw new BadRequestError(
      `La inicial es $${base.inicial_usd} (${base.tramo.inicial_porcentaje}% de $${monto}) ` +
        `y se están cubriendo $${cubierta}`
    );
  }
  if (sinInicial && inicial.ahorro_usd + efectivoUsd > 0) {
    throw new BadRequestError(`${prestamo.tipo_prestamo.nombre} no lleva inicial: lo respalda completo el ahorro`);
  }
  // Con ahorro se pone a lo sumo la inicial. De su bolsillo puede poner más
  // (04/12): todo se descuenta del préstamo.
  const ahorroAplicado = Math.min(redondear(inicial.ahorro_usd), base.inicial_usd);
  const efectivoAplicado = redondear(Math.min(efectivoUsd, monto));

  // Lo que se debe: el monto menos lo que puso de su bolsillo. La inicial
  // cubierta con ahorro o con el aval no se descuenta: el crédito es por el
  // monto completo (03/12). Las cuotas, por lo que queda debiendo (04/12).
  let condiciones;
  try {
    condiciones = condicionesDelMonto(monto, {
      sinMaximo: prestamo.tipo_prestamo.sin_monto_maximo,
      sinInicial,
      inicialEnEfectivoUsd: efectivoAplicado,
    });
  } catch (e) {
    throw new BadRequestError(e instanceof Error ? e.message : 'Monto fuera de la tabla de préstamos');
  }
  const financiado = condiciones.financiado_usd;
  const cuotaCapital = condiciones.cuota_capital_usd;

  // Del ahorro del socio se bloquea la parte de la inicial que pone con ahorro
  // y, con lo que le quede, la garantía del resto de la deuda. Los fiadores
  // cubren lo que falte, y se van liberando a medida que paga. En línea blanca
  // (sin fiadores) sólo se bloquea lo que pone de inicial: la inicial es la
  // garantía, y no se toca el resto de su ahorro.
  const libre = await ahorroLibre(tx, prestamo.socio_id, divisas);
  if (ahorroAplicado > libre + 0.009) {
    throw new BadRequestError(`El socio tiene $${libre} de ahorro libre y no alcanza para $${ahorroAplicado} de inicial`);
  }
  // Lo que debe quedar respaldado: todo lo que debe, salvo gastos médicos del
  // socio no trabajador, que pide sólo el porcentaje guardado al otorgarlo (15/12)
  const exigido = redondear((financiado * Number(prestamo.porcentaje_respaldo)) / 100);
  // Si la cooperativa escribió cuánto bloquear, no se pasa de eso (29/12)
  const pedido = prestamo.bloqueo_pedido_usd === null ? null : Number(prestamo.bloqueo_pedido_usd);
  const tope = pedido === null ? libre : Math.min(libre, pedido);
  const garantiaPropia = prestamo.tipo_prestamo.permite_fiadores
    ? redondear(Math.max(0, Math.min(tope - ahorroAplicado, exigido - ahorroAplicado - aval)))
    : 0;
  await bloquearAhorro(tx, prestamo.socio_id, redondear(ahorroAplicado + garantiaPropia), tasaCambio, 'socio', divisas);

  for (const fiador of prestamo.fiadores) {
    if (Number(fiador.monto_bloqueado_usd) > 0) continue;
    await bloquearAhorro(tx, fiador.socio_id, Number(fiador.monto_garantizado_usd), tasaCambio, 'fiador', divisas);
    await tx.fiador.update({
      where: { id: fiador.id },
      data: {
        monto_bloqueado_usd: fiador.monto_garantizado_usd,
        monto_bloqueado_bs: redondear(Number(fiador.monto_garantizado_usd) * tasaCambio),
      },
    });
  }

  // Las cuotas reparten lo que se debe
  const plan = planDeCuotas(financiado, condiciones.cuotas, tasaMensual, fechaEntrega);
  await tx.planPago.createMany({
    data: plan.map((c) => ({
      prestamo_id: prestamoId,
      numero_cuota: c.numero_cuota,
      fecha_vencimiento: c.fecha_vencimiento,
      monto_capital_usd: c.monto_capital_usd,
      monto_capital_bs: redondear(c.monto_capital_usd * tasaCambio),
      // El interés del plan es estimado: el real corre por día sobre el saldo
      monto_interes_usd: c.monto_interes_estimado_usd,
      monto_interes_bs: redondear(c.monto_interes_estimado_usd * tasaCambio),
      monto_total_usd: c.monto_total_estimado_usd,
      monto_total_bs: redondear(c.monto_total_estimado_usd * tasaCambio),
    })),
  });

  await tx.prestamo.update({
    where: { id: prestamoId },
    data: {
      estado: 'activo',
      fecha_desembolso: fechaEntrega,
      fecha_vencimiento: plan[plan.length - 1]!.fecha_vencimiento,
      // Desde acá el interés corre por día sobre el saldo
      interes_calculado_hasta: fechaEntrega,
      inicial_usd: condiciones.inicial_usd,
      // Se fija lo que se debe con la inicial ya pagada, y sus cuotas
      cantidad_cuotas: condiciones.cuotas,
      plazo_semanas: condiciones.cuotas * 3,
      saldo_capital_usd: financiado,
      saldo_capital_bs: redondear(financiado * tasaCambio),
      cuota_semanal_usd: cuotaCapital,
      cuota_semanal_bs: redondear(cuotaCapital * tasaCambio),
      garantia_propia_usd: garantiaPropia,
      inicial_ahorro_usd: ahorroAplicado,
      inicial_efectivo_usd: efectivoAplicado,
      inicial_efectivo_bs: inicial.efectivo_bs,
    },
  });

  // Si al entregar el ahorro propio ya cubre más que al pedirlo, sobra garantía
  await ajustarGarantias(tx, prestamoId, tasaCambio);
}

// ============================================
// SIMULACIÓN
// ============================================

/**
 * GET /api/prestamos/simular?tipo_prestamo_id=&monto_usd=&plazo_semanas=
 *
 * Devuelve la cuota y el plan completo SIN crear nada. Permite mostrarle al
 * socio cuánto pagaría antes de decidir, que hoy se hace a mano.
 */
export const simularPrestamo = async (req: Request, res: Response): Promise<void> => {
  try {
    const validacion = simularSchema.safeParse(req.query);
    if (!validacion.success) {
      res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Datos inválidos', details: validacion.error.errors },
      });
      return;
    }

    const { tipo_prestamo_id, monto_usd, fecha_desembolso } = validacion.data;

    const tipo = await prisma.tipoPrestamo.findUnique({ where: { id: tipo_prestamo_id } });
    if (!tipo) throw new NotFoundError('Tipo de préstamo no encontrado');
    if (!tipo.estado) throw new BadRequestError('El tipo de préstamo está inactivo');
    const porcentajeRespaldo = tipo.respaldo_parcial ? await obtenerPorcentajeFianzaGastosMedicos() : 100;

    const tasaSimulacion = await obtenerTasaActual();
    const { inicial_ahorro_usd, inicial_efectivo_usd, inicial_efectivo_bs } = validacion.data;
    const dijoComoPaga =
      inicial_ahorro_usd !== undefined || inicial_efectivo_usd !== undefined || inicial_efectivo_bs !== undefined;
    const efectivoSimulado = dijoComoPaga
      ? redondear((inicial_efectivo_usd ?? 0) + (inicial_efectivo_bs ?? 0) / tasaSimulacion)
      : undefined;

    let condiciones;
    try {
      condiciones = condicionesDelMonto(monto_usd, {
        sinMaximo: tipo.sin_monto_maximo,
        sinInicial: tipo.sin_inicial,
        inicialEnEfectivoUsd: efectivoSimulado,
      });
    } catch (e) {
      throw new BadRequestError(e instanceof Error ? e.message : 'Monto fuera de la tabla de préstamos');
    }

    const fecha = fecha_desembolso ? fechaDia(fecha_desembolso.slice(0, 10), 'La fecha de entrega') : hoyDia();
    const tasaMensual = Number(tipo.tasa_interes_mensual) || redondear(Number(tipo.tasa_interes_anual) / 12);
    // Las cuotas reparten el saldo que queda después de la inicial
    const plan = planDeCuotas(condiciones.financiado_usd, condiciones.cuotas, tasaMensual, fecha);
    const tasaCambio = tasaSimulacion;
    const totalInteres = redondear(plan.reduce((a, c) => a + c.monto_interes_estimado_usd, 0));

    res.json({
      success: true,
      data: {
        tipo_prestamo: { id: tipo.id, codigo: tipo.codigo, nombre: tipo.nombre },
        monto_usd,
        cuotas: condiciones.cuotas,
        dias_por_cuota: DIAS_POR_CUOTA,
        cuota_capital_usd: condiciones.cuota_capital_usd,
        cuota_capital_bs: redondear(condiciones.cuota_capital_usd * tasaCambio),
        // La inicial se paga al llevarse el producto, aparte de las cuotas
        inicial_usd: condiciones.inicial_usd,
        inicial_bs: redondear(condiciones.inicial_usd * tasaCambio),
        inicial_porcentaje: condiciones.tramo.inicial_porcentaje,
        tasa_interes_mensual: tasaMensual,
        tasa_cambio: tasaCambio,
        requiere_fiadores: tipo.requiere_fiadores,
        // Sin inicial: el ahorro respalda el 100% (03/12). En divisas, sólo
        // el de las cuentas en divisas.
        sin_inicial: tipo.sin_inicial,
        respaldo_divisas: tipo.respaldo_divisas,
        permite_fiadores: tipo.permite_fiadores,
        // Qué parte de lo que debe tiene que quedar respaldada: 100 salvo
        // gastos médicos del socio no trabajador, que sale del parámetro (15/12)
        porcentaje_respaldo: porcentajeRespaldo,
        respaldo_exigido_usd: redondear((condiciones.financiado_usd * porcentajeRespaldo) / 100),
        // Interés del primer mes sobre el saldo deudor y lo que corre por día:
        // el del mes entre 30 (03/12)
        interes_mensual_usd: interesMensualYDiario(condiciones.financiado_usd, tasaMensual).mensual_usd,
        interes_diario_usd: interesMensualYDiario(condiciones.financiado_usd, tasaMensual).diario_usd,
        // Lo que se paga de interés en la primera cuota, a los 21 días: 21 veces
        // el diario (03/12). Las siguientes pagan menos, porque el saldo baja.
        interes_primera_cuota_usd: interesDelPeriodo(condiciones.financiado_usd, tasaMensual, DIAS_POR_CUOTA),
        // Estimado: el interés real depende del día en que se pague cada cuota
        total_interes_estimado_usd: totalInteres,
        saldo_deudor_usd: condiciones.financiado_usd,
        // Lo que paga en total: lo que se debe, el interés estimado y la
        // inicial que pone de su bolsillo (la de ahorro no es un pago)
        total_a_pagar_estimado_usd: redondear(
          condiciones.financiado_usd + totalInteres + (monto_usd - condiciones.financiado_usd)
        ),
        plan,
      },
    });
  } catch (error) {
    responderError(res, error, 'Error al simular el préstamo');
  }
};

// ============================================
// OTORGAMIENTO
// ============================================

/**
 * POST /api/prestamos
 *
 * Crea el préstamo, genera su plan de pagos completo y bloquea el ahorro de
 * los fiadores, todo en una transacción.
 */
export const crearPrestamo = async (req: Request, res: Response): Promise<void> => {
  try {
    const validacion = crearPrestamoSchema.safeParse(req.body);
    if (!validacion.success) {
      res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Datos inválidos', details: validacion.error.errors },
      });
      return;
    }

    const datos = validacion.data;

    const [socio, tipo] = await Promise.all([
      prisma.socio.findUnique({ where: { id: datos.socio_id } }),
      prisma.tipoPrestamo.findUnique({ where: { id: datos.tipo_prestamo_id } }),
    ]);

    if (!socio) throw new NotFoundError('Socio no encontrado');
    if (socio.estado !== 'activo') {
      throw new BadRequestError(`El socio está ${socio.estado}; no puede recibir un préstamo`);
    }
    if (!tipo) throw new NotFoundError('Tipo de préstamo no encontrado');
    if (!tipo.estado) throw new BadRequestError('El tipo de préstamo está inactivo');
    // El plazo ya no se elige: la tabla dice cuántas cuotas van según el monto

    // 03/12: no puede tener a la vez dos préstamos de la misma categoría NI de
    // la misma moneda. Como mucho uno en bolívares y otro en divisas.
    const abierto = await prisma.prestamo.findFirst({
      where: { socio_id: datos.socio_id, ...mismaCategoriaOMoneda(tipo), estado: { in: [...ABIERTOS] } },
      include: { tipo_prestamo: { select: { nombre: true, moneda: true } } },
    });
    if (abierto) throw new ConflictError(mensajeOtroAbierto(abierto, tipo));

    if (!tipo.permite_fiadores && datos.fiadores.length > 0) {
      throw new BadRequestError(`${tipo.nombre} no lleva fiadores: para eso se da la inicial`);
    }

    // Gastos médicos y medicamentos: al socio trabajador se le da directo,
    // sin fianza ni reunión (04/12)
    const directoTrabajador = tipo.trabajador_sin_fianza && socio.es_trabajador_triunfo;

    // 15/12: gastos médicos a un socio que no es trabajador va por su propio
    // tipo, con interés y respaldo parcial. Cada uno es para quien es.
    if (tipo.trabajador_sin_fianza && !socio.es_trabajador_triunfo) {
      const paraSocios = await prisma.tipoPrestamo.findFirst({
        where: { respaldo_parcial: true, estado: true },
        select: { nombre: true },
      });
      if (paraSocios) {
        throw new BadRequestError(
          `${tipo.nombre} es para los trabajadores del Triunfo. Para este socio use "${paraSocios.nombre}".`
        );
      }
    }
    if (tipo.respaldo_parcial && socio.es_trabajador_triunfo) {
      throw new BadRequestError(
        `${tipo.nombre} es para socios que no son trabajadores. Al trabajador se le da gastos médicos directo, sin fianza.`
      );
    }
    // Qué parte de lo que va a deber debe quedar respaldada
    const porcentajeRespaldo = tipo.respaldo_parcial ? await obtenerPorcentajeFianzaGastosMedicos() : 100;

    // Aval de retiro (04/12): sólo trabajadores, en los tipos que lo admiten, y
    // hasta lo que tenga disponible
    const aval = redondear(datos.aval_retiro_usd);
    if (aval > 0) {
      if (!socio.es_trabajador_triunfo) {
        throw new BadRequestError('El aval de retiro es sólo de los trabajadores del Triunfo');
      }
      if (!tipo.admite_aval_retiro) {
        throw new BadRequestError(`${tipo.nombre} no se respalda con el aval de retiro`);
      }
      if (aval > datos.monto_usd + 0.009) {
        throw new BadRequestError('El aval de retiro no puede ser mayor que el préstamo');
      }
      const disponible = (await avalRetiroDeSocio(prisma, socio.id)).disponible_usd;
      if (aval > disponible + 0.009) {
        throw new BadRequestError(`El socio tiene $${disponible} disponible de aval de retiro y se están usando $${aval}`);
      }
    }

    exigirInicialEnSuMoneda(tipo, { efectivo_usd: datos.inicial_efectivo_usd, efectivo_bs: datos.inicial_efectivo_bs });
    const fechaEntrega = fechaDia(datos.fecha_desembolso.slice(0, 10), 'La fecha de entrega');
    const tasaCambio = await obtenerTasaActual();
    const inicialEfectivoUsd = redondear(datos.inicial_efectivo_usd + datos.inicial_efectivo_bs / tasaCambio);

    // --- Condiciones de la tabla que pasó la cooperativa ---
    let condiciones;
    try {
      condiciones = condicionesDelMonto(datos.monto_usd, {
        sinMaximo: tipo.sin_monto_maximo,
        sinInicial: tipo.sin_inicial,
        inicialEnEfectivoUsd: inicialEfectivoUsd,
      });
    } catch (e) {
      throw new BadRequestError(e instanceof Error ? e.message : 'Monto fuera de la tabla de préstamos');
    }
    const tasaMensual = Number(tipo.tasa_interes_mensual) || redondear(Number(tipo.tasa_interes_anual) / 12);

    // --- ¿Va a la reunión? Sólo si su ahorro no cubre lo que va a deber ---
    // Lo que debe es el monto menos lo que puso de su bolsillo. Lo cubre su
    // ahorro, también el que bloquea como inicial (03/12: ese ahorro no se
    // descuenta, respalda), y lo que falte, los fiadores. Línea blanca no lleva
    // fiadores ni va a la reunión: la respalda la inicial.
    const divisas = tipo.respaldo_divisas;
    if (tipo.sin_inicial && datos.inicial_ahorro_usd + datos.inicial_efectivo_usd + datos.inicial_efectivo_bs > 0) {
      throw new BadRequestError(`${tipo.nombre} no lleva inicial: lo respalda completo el ahorro`);
    }
    const ahorroPropio = await ahorroLibre(prisma, datos.socio_id, divisas);
    const inicialConAhorro = Math.min(datos.inicial_ahorro_usd, condiciones.inicial_usd);
    if (inicialConAhorro > ahorroPropio + 0.009) {
      throw new BadRequestError(
        `El socio tiene $${ahorroPropio} de ahorro libre y no alcanza para poner $${inicialConAhorro} de inicial`
      );
    }
    // Lo que la cooperativa decide bloquear de su ahorro (29/12). Si es menos
    // de lo que tiene, lo que falte lo cubren los fiadores.
    const pedido = datos.bloqueo_ahorro_usd == null ? null : redondear(datos.bloqueo_ahorro_usd);
    if (pedido !== null) {
      if (pedido > ahorroPropio + 0.009) {
        throw new BadRequestError(
          `El socio tiene $${ahorroPropio} de ahorro libre${divisas ? ' en divisas' : ''} y se quieren bloquear $${pedido}`
        );
      }
      if (!tipo.sin_inicial && pedido + 0.009 < inicialConAhorro) {
        throw new BadRequestError(
          `Se ponen $${inicialConAhorro} de inicial con ahorro: hay que bloquear por lo menos eso (se escribió $${pedido})`
        );
      }
    }
    const ahorroDisponible = redondear(Math.max(0, pedido === null ? ahorroPropio : Math.min(pedido, ahorroPropio)));
    // El aval de retiro respalda como el ahorro; al trabajador en gastos
    // médicos no se le pide fianza
    const respaldoExigido = redondear((condiciones.financiado_usd * porcentajeRespaldo) / 100);
    const faltante =
      tipo.permite_fiadores && !directoTrabajador
        ? redondear(Math.max(0, respaldoExigido - ahorroDisponible - aval))
        : 0;
    const requiereAprobacion = faltante > 0;
    const garantizado = redondear(datos.fiadores.reduce((a, f) => a + f.monto_garantizado_usd, 0));

    if (requiereAprobacion && garantizado + 0.009 < faltante) {
      throw new BadRequestError(
        `El socio va a deber $${condiciones.financiado_usd}` +
          (porcentajeRespaldo < 100 ? ` (respaldo exigido: ${porcentajeRespaldo}% = $${respaldoExigido})` : '') +
          ` y le quedan $${ahorroDisponible} de ahorro` +
          `${divisas ? ' en divisas' : ''}: ` +
          `los fiadores deben cubrir los $${faltante} que faltan y suman $${garantizado}`
      );
    }
    for (const fiador of datos.fiadores) {
      if (fiador.socio_id === datos.socio_id) {
        throw new BadRequestError('El socio no puede ser fiador de su propio préstamo');
      }
      const libre = await ahorroLibre(prisma, fiador.socio_id, divisas);
      if (libre + 0.009 < fiador.monto_garantizado_usd) {
        const s = await prisma.socio.findUnique({ where: { id: fiador.socio_id }, select: { codigo_socio: true } });
        throw new BadRequestError(
          `El fiador ${s?.codigo_socio ?? fiador.socio_id} tiene $${libre} disponible${divisas ? ' en divisas' : ''} ` +
            `y debe garantizar $${fiador.monto_garantizado_usd}`
        );
      }
    }

    const numero = await generarNumeroPrestamo();

    const prestamo = await prisma.$transaction(async (tx) => {
      // Las validaciones de arriba leen sin bloquear. Con deudor y fiadores
      // bloqueados se repite la que otra operación simultánea puede volver
      // falsa: que el socio no tenga ya otro préstamo abierto.
      await bloquearSocios(tx, [datos.socio_id, ...datos.fiadores.map((f) => f.socio_id)]);

      const otroAbierto = await tx.prestamo.findFirst({
        where: { socio_id: datos.socio_id, ...mismaCategoriaOMoneda(tipo), estado: { in: [...ABIERTOS] } },
        include: { tipo_prestamo: { select: { nombre: true, moneda: true } } },
      });
      if (otroAbierto) throw new ConflictError(mensajeOtroAbierto(otroAbierto, tipo));

      const creado = await tx.prestamo.create({
        data: {
          socio_id: datos.socio_id,
          tipo_prestamo_id: datos.tipo_prestamo_id,
          numero_prestamo: numero,
          monto_original_usd: datos.monto_usd,
          monto_original_bs: redondear(datos.monto_usd * tasaCambio),
          tasa_cambio_inicial: tasaCambio,
          tasa_interes: Number(tipo.tasa_interes_anual),
          tasa_interes_mensual: tasaMensual,
          // El plazo en semanas se conserva por los reportes viejos: 21 días son 3 semanas
          plazo_semanas: condiciones.cuotas * 3,
          cantidad_cuotas: condiciones.cuotas,
          dias_por_cuota: DIAS_POR_CUOTA,
          cuota_semanal_usd: condiciones.cuota_capital_usd,
          cuota_semanal_bs: redondear(condiciones.cuota_capital_usd * tasaCambio),
          // Lo que se debe es el saldo después de la inicial, que se paga al entregar
          saldo_capital_usd: condiciones.financiado_usd,
          saldo_capital_bs: redondear(condiciones.financiado_usd * tasaCambio),
          // El interés arranca en cero y corre por día desde la entrega
          saldo_interes_usd: 0,
          saldo_interes_bs: 0,
          inicial_usd: condiciones.inicial_usd,
          aval_retiro_usd: aval,
          porcentaje_respaldo: porcentajeRespaldo,
          bloqueo_pedido_usd: pedido,
          // Con qué ahorro se respalda queda en el préstamo: si después cambia el
          // tipo (Efectivo pasó a divisas el 29/12), se libera de la cuenta correcta
          respaldo_divisas: divisas,
          // El de divisas se entrega en divisas, en físico (29/12): sin bolívares
          monto_entrega_bs: tipo.moneda === 'USD' ? null : (datos.monto_entrega_bs ?? null),
          estado: requiereAprobacion ? 'solicitado' : 'activo',
          fecha_solicitud: hoyDia(),
          fecha_desembolso: fechaEntrega,
          fecha_vencimiento: new Date(fechaEntrega.getTime() + condiciones.cuotas * DIAS_POR_CUOTA * 86_400_000),
          observaciones_aprobacion: datos.observaciones ?? null,
        },
      });

      // El orden de la lista es el orden en que se van liberando. Lo que cada
      // fiador decide respaldar se bloquea en su cuenta en el momento en que
      // queda registrado, no al aprobar (aclaración de la cooperativa, 01/12).
      // Si la reunión no aprueba la solicitud, se libera al rechazarla.
      for (const [indice, fiador] of datos.fiadores.entries()) {
        const monto = redondear(fiador.monto_garantizado_usd);
        await bloquearAhorro(tx, fiador.socio_id, monto, tasaCambio, 'fiador', divisas);
        await tx.fiador.create({
          data: {
            prestamo_id: creado.id,
            socio_id: fiador.socio_id,
            orden: indice + 1,
            monto_garantizado_usd: monto,
            monto_garantizado_bs: redondear(monto * tasaCambio),
            monto_bloqueado_usd: monto,
            monto_bloqueado_bs: redondear(monto * tasaCambio),
          },
        });
      }

      // En solicitud (04/12): el ahorro del socio se bloquea ya, como el de los
      // fiadores. Lo de la inicial con ahorro y la garantía de lo que va a deber.
      // Al aprobarlo se recalcula; al rechazarlo se libera.
      if (requiereAprobacion) {
        const inicialAhorro = tipo.sin_inicial ? 0 : redondear(inicialConAhorro);
        const garantia = redondear(
          Math.max(0, Math.min(ahorroDisponible - inicialAhorro, respaldoExigido - inicialAhorro - aval))
        );
        await bloquearAhorro(tx, datos.socio_id, redondear(inicialAhorro + garantia), tasaCambio, 'socio', divisas);
        await tx.prestamo.update({
          where: { id: creado.id },
          data: { inicial_ahorro_usd: inicialAhorro, garantia_propia_usd: garantia },
        });
      }

      // Lo que cubre con su ahorro se entrega sin pasar por la reunión
      if (!requiereAprobacion) {
        await entregarPrestamo(tx, creado.id, {
          fechaEntrega,
          tasaCambio,
          tasaMensual,
          inicial: {
            ahorro_usd: datos.inicial_ahorro_usd,
            efectivo_usd: datos.inicial_efectivo_usd,
            efectivo_bs: datos.inicial_efectivo_bs,
          },
        });
      }

      await registrarAuditoria(tx, {
        req,
        accion: requiereAprobacion ? 'SOLICITAR_PRESTAMO' : 'CREAR',
        modulo: 'prestamos',
        registro_id: creado.id,
        despues: {
          numero,
          monto: datos.monto_usd,
          cuotas: condiciones.cuotas,
          inicial_usd: condiciones.inicial_usd,
          ahorro_propio_usd: ahorroPropio,
          falta_cubrir_usd: faltante,
          bloqueo_pedido_usd: pedido,
          monto_entrega_bs: datos.monto_entrega_bs ?? null,
          estado: requiereAprobacion ? 'solicitado' : 'activo',
        },
      });

      return creado;
    });

    logger.info(
      `Préstamo ${numero}: $${datos.monto_usd} en ${condiciones.cuotas} cuotas` +
        (requiereAprobacion ? ' — EN SOLICITUD, espera la reunión' : ' — entregado')
    );
    res.status(201).json({ success: true, data: await prestamoConResumen(prestamo.id) });
  } catch (error) {
    responderError(res, error, 'Error al otorgar el préstamo');
  }
};

/**
 * POST /api/prestamos/:id/aprobar
 *
 * La reunión ordinaria de los martes aprueba los préstamos que el socio no
 * cubre con su propio ahorro (confirmado: no es la junta directiva ni la
 * asamblea, y no se anota número de acta). Aprobar es entregar: se cobra la
 * inicial, se bloquean los ahorros y queda el plan de cuotas.
 */
export const aprobarPrestamo = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) throw new BadRequestError('ID inválido');

    const validacion = aprobarPrestamoSchema.safeParse(req.body);
    if (!validacion.success) {
      res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Datos inválidos', details: validacion.error.errors },
      });
      return;
    }
    const datos = validacion.data;

    const existe = await prisma.prestamo.findUnique({ where: { id }, select: { socio_id: true, estado: true } });
    if (!existe) throw new NotFoundError('Préstamo no encontrado');
    if (existe.estado !== 'solicitado') {
      throw new ConflictError(`El préstamo está ${existe.estado}: sólo se aprueba el que está en solicitud`);
    }

    const fechaEntrega = fechaDia(datos.fecha_entrega.slice(0, 10), 'La fecha de entrega');
    const tasaCambio = await obtenerTasaActual();

    await prisma.$transaction(async (tx) => {
      const prestamo = await tx.prestamo.findUniqueOrThrow({
        where: { id },
        include: { fiadores: true, tipo_prestamo: true },
      });
      await bloquearSocios(tx, [prestamo.socio_id, ...prestamo.fiadores.map((f) => f.socio_id)]);
      if (prestamo.estado !== 'solicitado') throw new ConflictError('El préstamo ya fue aprobado');

      const tasaMensual =
        Number(prestamo.tipo_prestamo.tasa_interes_mensual) ||
        redondear(Number(prestamo.tipo_prestamo.tasa_interes_anual) / 12);

      await entregarPrestamo(tx, id, {
        fechaEntrega,
        tasaCambio,
        tasaMensual,
        inicial: {
          ahorro_usd: datos.inicial_ahorro_usd,
          efectivo_usd: datos.inicial_efectivo_usd,
          efectivo_bs: datos.inicial_efectivo_bs,
        },
      });

      await tx.prestamo.update({
        where: { id },
        data: {
          fecha_aprobacion: hoyDia(),
          aprobado_por: req.user!.userId,
          ...(datos.monto_entrega_bs && prestamo.tipo_prestamo.moneda !== 'USD' ? { monto_entrega_bs: datos.monto_entrega_bs } : {}),
          ...(datos.observaciones ? { observaciones_aprobacion: datos.observaciones } : {}),
        },
      });

      await registrarAuditoria(tx, {
        req,
        accion: 'APROBAR_PRESTAMO',
        modulo: 'prestamos',
        registro_id: id,
        antes: { estado: 'solicitado' },
        despues: {
          estado: 'activo',
          fecha_entrega: fechaEntrega.toISOString().slice(0, 10),
          numero: prestamo.numero_prestamo,
        },
      });
    });

    res.json({
      success: true,
      data: await prestamoConResumen(id),
      message: 'Préstamo aprobado y entregado',
    });
  } catch (error) {
    responderError(res, error, 'Error al aprobar el préstamo');
  }
};

const rechazarPrestamoSchema = z.object({
  motivo: z.string().trim().min(3, 'Indique el motivo').max(500),
});

/**
 * POST /api/prestamos/:id/rechazar
 *
 * La reunión no aprueba la solicitud. Como los fiadores quedan bloqueados al
 * registrarse (01/12), rechazarla les libera lo que respaldaban. El préstamo
 * no se borra: queda cancelado con el motivo.
 */
export const rechazarPrestamo = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) throw new BadRequestError('ID inválido');
    const validacion = rechazarPrestamoSchema.safeParse(req.body);
    if (!validacion.success) {
      res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: validacion.error.errors[0]?.message ?? 'Datos inválidos' },
      });
      return;
    }

    const tasaCambio = await obtenerTasaActual();
    await prisma.$transaction(async (tx) => {
      const prestamo = await tx.prestamo.findUnique({
        where: { id },
        include: { fiadores: true },
      });
      if (!prestamo) throw new NotFoundError('Préstamo no encontrado');
      await bloquearSocios(tx, [prestamo.socio_id, ...prestamo.fiadores.map((f) => f.socio_id)]);
      const vigente = await tx.prestamo.findUniqueOrThrow({ where: { id }, select: { estado: true } });
      if (vigente.estado !== 'solicitado') {
        throw new ConflictError(`El préstamo está ${vigente.estado}: sólo se rechaza el que está en solicitud`);
      }

      const liberados: Array<{ socio_id: number; usd: number }> = [];
      // Lo que se bloqueó del socio al solicitarlo (04/12)
      const propio = redondear(Number(prestamo.inicial_ahorro_usd) + Number(prestamo.garantia_propia_usd));
      if (propio > 0) {
        liberados.push({
          socio_id: prestamo.socio_id,
          usd: await desbloquearAhorro(tx, prestamo.socio_id, propio, tasaCambio, prestamo.respaldo_divisas),
        });
      }
      for (const fiador of prestamo.fiadores) {
        const bloqueado = Number(fiador.monto_bloqueado_usd);
        const usd =
          bloqueado > 0
            ? await desbloquearAhorro(tx, fiador.socio_id, bloqueado, tasaCambio, prestamo.respaldo_divisas)
            : 0;
        await tx.fiador.update({
          where: { id: fiador.id },
          data: { estado: 'liberado', monto_bloqueado_usd: 0, monto_bloqueado_bs: 0, fecha_liberacion: hoyDia() },
        });
        liberados.push({ socio_id: fiador.socio_id, usd });
      }

      await tx.prestamo.update({
        where: { id },
        data: {
          estado: 'cancelado',
          observaciones_aprobacion: `Solicitud rechazada: ${validacion.data.motivo}`,
          inicial_ahorro_usd: 0,
          garantia_propia_usd: 0,
        },
      });

      await registrarAuditoria(tx, {
        req,
        accion: 'RECHAZAR_PRESTAMO',
        modulo: 'prestamos',
        registro_id: id,
        antes: { estado: 'solicitado' },
        despues: { estado: 'cancelado', motivo: validacion.data.motivo, fiadores_liberados: liberados },
      });
    });

    res.json({ success: true, data: await prestamoConResumen(id), message: 'Solicitud rechazada; se liberó el ahorro de los fiadores' });
  } catch (error) {
    responderError(res, error, 'Error al rechazar la solicitud');
  }
};

// ============================================
// CONSULTAS
// ============================================

/** GET /api/prestamos?estado=&socio_id=&busqueda=&page=&limit= */
export const listarPrestamos = async (req: Request, res: Response): Promise<void> => {
  try {
    const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
    const limit = Math.min(100, parseInt(String(req.query.limit ?? '50'), 10) || 50);
    const estado = req.query.estado ? String(req.query.estado) : undefined;
    const socioId = req.query.socio_id ? parseInt(String(req.query.socio_id), 10) : undefined;
    const busqueda = req.query.busqueda ? String(req.query.busqueda).trim() : '';

    const where: Prisma.PrestamoWhereInput = {};
    if (estado && estado !== 'todos') where.estado = estado as Prisma.EnumEstadoPrestamoFilter['equals'];
    if (socioId) where.socio_id = socioId;
    if (busqueda) {
      where.OR = [
        { numero_prestamo: { contains: busqueda, mode: 'insensitive' } },
        { socio: { codigo_socio: { contains: busqueda, mode: 'insensitive' } } },
        { socio: { cedula: { contains: busqueda, mode: 'insensitive' } } },
        { socio: { apellido: { contains: busqueda, mode: 'insensitive' } } },
      ];
    }

    const [prestamos, total, agregado] = await Promise.all([
      prisma.prestamo.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { created_at: 'desc' },
        include: {
          socio: { select: { id: true, codigo_socio: true, cedula: true, nombre: true, apellido: true } },
          tipo_prestamo: { select: { codigo: true, nombre: true } },
          _count: { select: { abonos: true, fiadores: true } },
        },
      }),
      prisma.prestamo.count({ where }),
      prisma.prestamo.aggregate({
        where,
        _sum: { saldo_capital_usd: true, saldo_interes_usd: true, saldo_mora_usd: true, monto_original_usd: true },
      }),
    ]);

    res.json({
      success: true,
      data: prestamos,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
        totales: {
          otorgado_usd: Number(agregado._sum.monto_original_usd ?? 0),
          capital_usd: Number(agregado._sum.saldo_capital_usd ?? 0),
          interes_usd: Number(agregado._sum.saldo_interes_usd ?? 0),
          mora_usd: Number(agregado._sum.saldo_mora_usd ?? 0),
        },
      },
    });
  } catch (error) {
    responderError(res, error, 'Error al listar los préstamos');
  }
};

/** GET /api/prestamos/:id — ficha completa con plan, abonos y fiadores */
export const obtenerPrestamo = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) throw new BadRequestError('ID inválido');

    // La mora depende de la fecha, así que se recalcula al consultar
    await actualizarMoraYCuotas(id);

    res.json({ success: true, data: await prestamoConResumen(id) });
  } catch (error) {
    responderError(res, error, 'Error al obtener el préstamo');
  }
};

// ============================================
// ABONOS
// ============================================

/**
 * POST /api/prestamos/:id/abonos
 *
 * Aplica un pago en el orden mora → interés → capital, marca las cuotas que
 * queden cubiertas y, si el saldo llega a cero, salda el préstamo y libera a
 * los fiadores devolviéndoles el ahorro bloqueado.
 */
export const registrarAbono = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) throw new BadRequestError('ID inválido');

    const validacion = abonoSchema.safeParse(req.body);
    if (!validacion.success) {
      res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Datos inválidos', details: validacion.error.errors },
      });
      return;
    }

    await actualizarMoraYCuotas(id);

    const existe = await prisma.prestamo.findUnique({ where: { id }, select: { socio_id: true } });
    if (!existe) throw new NotFoundError('Préstamo no encontrado');

    const monto = redondear(validacion.data.monto_usd);
    const tasa = await obtenerTasaActual();

    const resultado = await prisma.$transaction(async (tx) => {
      // El préstamo se lee DESPUÉS de bloquear al socio. Leído antes, dos abonos
      // simultáneos partían del mismo saldo y uno de los dos se perdía.
      await bloquearSocio(tx, existe.socio_id);

      const prestamo = await tx.prestamo.findUnique({ where: { id } });
      if (!prestamo) throw new NotFoundError('Préstamo no encontrado');
      if (prestamo.estado === 'saldado') throw new ConflictError('El préstamo ya está saldado');
      if (prestamo.estado === 'cancelado') throw new ConflictError('El préstamo está cancelado');
      if (prestamo.estado === 'solicitado' || prestamo.estado === 'aprobado') {
        throw new ConflictError('El préstamo todavía no se ha entregado: no se le pueden cargar abonos');
      }

      const { abono, reparto, saldado, cuotas_pagadas } = await aplicarAbono(tx, prestamo, {
        montoUsd: monto,
        tasa,
        concepto: validacion.data.concepto ?? 'Abono a préstamo',
        // Quién y desde qué caja: entra en el cuadre por caja (28/11)
        usuarioId: req.user!.userId,
        cajaId: req.user!.cajaId ?? null,
      });

      await registrarAuditoria(tx, {
        req,
        accion: 'ABONO_PRESTAMO',
        modulo: 'prestamos',
        registro_id: id,
        despues: { abono_id: abono.id, monto, reparto, saldado, cuotas_pagadas },
      });

      return { abono, reparto, saldado, numero: prestamo.numero_prestamo };
    });

    logger.info(
      `Abono de $${monto} al préstamo ${resultado.numero}` +
        (resultado.saldado ? ' — SALDADO, fiadores liberados' : '')
    );

    res.status(201).json({
      success: true,
      data: { abono: resultado.abono, reparto: resultado.reparto, saldado: resultado.saldado },
    });
  } catch (error) {
    responderError(res, error, 'Error al registrar el abono');
  }
};

/**
 * POST /api/prestamos/:id/abonos/:abonoId/reversar
 *
 * Corrige un abono mal cargado (RF-PRE-08). No se borra: queda marcado con
 * motivo, fecha y usuario, y la deuda vuelve a lo que era — capital, interés y
 * mora por separado, con lo que ese abono había aplicado a cada uno.
 *
 * Se rechazan dos casos:
 *  - Abonos cobrados en colecta. Se reversan reversando la colecta, que es lo
 *    que entró en caja; reversados sueltos, el cierre de caja quedaría mintiendo.
 *  - Préstamos saldados cuyos fiadores ya recuperaron el ahorro.
 */
export const reversarAbono = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseInt(String(req.params.id), 10);
    const abonoId = parseInt(String(req.params.abonoId), 10);
    if (isNaN(id) || isNaN(abonoId)) throw new BadRequestError('ID inválido');

    const validacion = reversarAbonoSchema.safeParse(req.body);
    if (!validacion.success) {
      res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Datos inválidos', details: validacion.error.errors },
      });
      return;
    }
    const { motivo } = validacion.data;

    const existe = await prisma.prestamo.findUnique({ where: { id }, select: { socio_id: true } });
    if (!existe) throw new NotFoundError('Préstamo no encontrado');

    const resultado = await prisma.$transaction(async (tx) => {
      await bloquearSocio(tx, existe.socio_id);

      const [prestamo, abono] = [
        await tx.prestamo.findUnique({ where: { id } }),
        await tx.abonoPrestamo.findUnique({ where: { id: abonoId } }),
      ];
      if (!prestamo) throw new NotFoundError('Préstamo no encontrado');
      if (!abono || abono.prestamo_id !== id) throw new NotFoundError('El abono no pertenece a este préstamo');
      if (abono.reversado) throw new ConflictError('Este abono ya fue reversado');
      if (abono.colecta_id) {
        throw new ConflictError(
          `Este abono se cobró en la colecta #${abono.colecta_id}. Reverse esa colecta: ` +
            'el dinero entró por caja y el cierre tiene que reflejar el reverso.'
        );
      }
      if (abono.fondo_grupo_id) {
        throw new ConflictError(
          `Este abono es el reintegro del aporte #${abono.fondo_grupo_id} del Fondo de trabajadores. ` +
            'Reverse ese aporte en el Fondo: así el dinero vuelve al fondo y la deuda al préstamo.'
        );
      }
      if (prestamo.estado === 'cancelado') throw new ConflictError('El préstamo está cancelado');
      // Sólo los abonos del día en curso; los de días anteriores no (01/12)
      exigirReversoDelDia(abono.fecha_abono);
      // Si el abono había saldado el préstamo, la deuda se reabre y los fiadores
      // ya liberados siguen liberados: la cooperativa confirmó que no se les
      // vuelve a bloquear el ahorro.

      const { capital, interes, mora, cuotas_pagadas } = await deshacerAbono(tx, prestamo, abono, motivo, req.user!.userId);

      await registrarAuditoria(tx, {
        req,
        accion: 'REVERSAR_ABONO',
        modulo: 'prestamos',
        registro_id: id,
        antes: {
          abono_id: abono.id,
          monto_usd: abono.monto_usd,
          estado: prestamo.estado,
          saldo_capital_usd: prestamo.saldo_capital_usd,
          saldo_interes_usd: prestamo.saldo_interes_usd,
          saldo_mora_usd: prestamo.saldo_mora_usd,
        },
        despues: { motivo, saldo_capital_usd: capital, saldo_interes_usd: interes, saldo_mora_usd: mora, cuotas_pagadas },
      });

      return { numero: prestamo.numero_prestamo, monto: Number(abono.monto_usd) };
    });

    // La mora depende de la fecha y de qué cuotas quedaron vencidas: con las
    // cuotas ya desmarcadas se recalcula, igual que al consultar el préstamo
    await actualizarMoraYCuotas(id);

    logger.info(`Abono ${abonoId} de $${resultado.monto} al préstamo ${resultado.numero} reversado: ${motivo}`);
    res.json({ success: true, data: { id: abonoId, reversado: true } });
  } catch (error) {
    responderError(res, error, 'Error al reversar el abono');
  }
};

// ============================================
// REPORTES
// ============================================

/** Fecha AAAA-MM-DD de un filtro, o nada si no se puso */
const diaOpcional = (valor: unknown): string | undefined => {
  const dia = valor ? String(valor) : '';
  if (!dia) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || isNaN(new Date(`${dia}T00:00:00Z`).getTime())) {
    throw new BadRequestError('La fecha debe tener el formato AAAA-MM-DD');
  }
  return dia;
};

/**
 * GET /api/prestamos/reportes/cartera
 *
 * Reemplaza los cuatro listados del sistema viejo (Por Cobrar, Cobrados,
 * Morosos, Emitidos) con un solo endpoint filtrado por estado.
 */
export const reporteCartera = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({
      success: true,
      data: await carteraPrestamos(String(req.query.vista ?? 'por_cobrar'), {
        desde: diaOpcional(req.query.desde),
        hasta: diaOpcional(req.query.hasta),
      }),
    });
  } catch (error) {
    responderError(res, error, 'Error al generar el reporte de cartera');
  }
};

/**
 * GET /api/prestamos/reportes/cobros?desde=&hasta=
 *
 * Los abonos cobrados en esas fechas, vengan de la colecta o de Préstamos
 * (pedido del 20/12: "préstamos cobrados por día"). Sin fechas, los de hoy.
 */
export const reporteCobros = async (req: Request, res: Response): Promise<void> => {
  try {
    const hoy = textoDia(hoyDia());
    const desde = diaOpcional(req.query.desde) ?? hoy;
    const hasta = diaOpcional(req.query.hasta) ?? desde;
    if (desde > hasta) throw new BadRequestError('La fecha desde no puede ser posterior a la fecha hasta');
    res.json({ success: true, data: await cobrosPrestamos(desde, hasta) });
  } catch (error) {
    responderError(res, error, 'Error al generar los cobros de préstamos');
  }
};

/** GET /api/prestamos/socio/:socioId — préstamos de un socio, para la colecta */
export const prestamosPorSocio = async (req: Request, res: Response): Promise<void> => {
  try {
    const socioId = parseInt(String(req.params.socioId), 10);
    if (isNaN(socioId)) throw new BadRequestError('ID de socio inválido');

    const prestamos = await prisma.prestamo.findMany({
      where: { socio_id: socioId, estado: { in: ['activo', 'moroso'] } },
      include: { tipo_prestamo: { select: { codigo: true, nombre: true } } },
      orderBy: { fecha_desembolso: 'desc' },
    });

    // La mora depende de la fecha: se refresca antes de mostrarla en caja
    for (const p of prestamos) {
      await actualizarMoraYCuotas(p.id);
    }

    const actualizados = await prisma.prestamo.findMany({
      where: { socio_id: socioId, estado: { in: ['activo', 'moroso'] } },
      include: { tipo_prestamo: { select: { codigo: true, nombre: true } } },
      orderBy: { fecha_desembolso: 'desc' },
    });

    res.json({ success: true, data: actualizados });
  } catch (error) {
    responderError(res, error, 'Error al obtener los préstamos del socio');
  }
};

/**
 * GET /api/prestamos/fiador/:socioId
 *
 * Lo que se ve del fiador al agregarlo (01/12): datos personales, cada cuenta
 * con su saldo, lo bloqueado y lo disponible, a quién más respalda ya y sus
 * propios préstamos abiertos. Es para ver en el momento si tiene dinero libre
 * o si lo tiene bloqueado. Sólo lectura.
 */
export const fichaFiador = async (req: Request, res: Response): Promise<void> => {
  try {
    const socioId = parseInt(String(req.params.socioId), 10);
    if (isNaN(socioId)) throw new BadRequestError('ID inválido');
    // Para un préstamo en divisas sólo cuenta lo disponible en divisas (03/12)
    const soloDivisas = req.query.solo_divisas === '1';

    const socio = await prisma.socio.findUnique({
      where: { id: socioId },
      select: {
        id: true,
        codigo_socio: true,
        cedula: true,
        nombre: true,
        apellido: true,
        fecha_nacimiento: true,
        telefono: true,
        email: true,
        direccion: true,
        estado: true,
        es_trabajador_triunfo: true,
        ubicacion: { select: { codigo: true, nombre: true, direccion: true } },
        cuentas_ahorro: {
          where: { estado: true },
          orderBy: { numero_cuenta: 'asc' },
          select: {
            id: true,
            numero_cuenta: true,
            saldo_usd: true,
            saldo_bs: true,
            monto_bloqueado_usd: true,
            monto_bloqueado_bs: true,
            tipo_cuenta: { select: { nombre: true, moneda: true } },
          },
        },
      },
    });
    if (!socio) throw new NotFoundError('Socio no encontrado');

    const abiertos = ['solicitado', 'aprobado', 'activo', 'moroso'] as const;
    const [fianzas, propios] = await Promise.all([
      prisma.fiador.findMany({
        where: { socio_id: socioId, estado: 'activo', prestamo: { estado: { in: [...abiertos] } } },
        select: {
          monto_garantizado_usd: true,
          monto_bloqueado_usd: true,
          prestamo: {
            select: {
              numero_prestamo: true,
              estado: true,
              socio: { select: { codigo_socio: true, nombre: true, apellido: true } },
            },
          },
        },
      }),
      prisma.prestamo.findMany({
        where: { socio_id: socioId, estado: { in: [...abiertos] } },
        select: {
          numero_prestamo: true,
          estado: true,
          saldo_capital_usd: true,
          tipo_prestamo: { select: { nombre: true } },
        },
      }),
    ]);

    const cuentas = socio.cuentas_ahorro.map((c) => {
      const saldo = Number(c.saldo_usd);
      const bloqueado = Number(c.monto_bloqueado_usd);
      return {
        id: c.id,
        numero_cuenta: c.numero_cuenta,
        tipo: c.tipo_cuenta.nombre,
        moneda: c.tipo_cuenta.moneda,
        saldo_usd: redondear(saldo),
        saldo_bs: Number(c.saldo_bs),
        bloqueado_usd: redondear(bloqueado),
        disponible_usd: redondear(Math.max(0, saldo - bloqueado)),
        // En un préstamo en divisas sólo se fía con la cuenta en divisas (03/12)
        // Sólo las de la moneda del préstamo (04/12)
        cuenta_para_respaldo: c.tipo_cuenta.moneda === (soloDivisas ? 'usd' : 'bs'),
      };
    });
    const queRespaldan = cuentas.filter((c) => c.cuenta_para_respaldo);

    const { cuentas_ahorro: _cuentas, ...datos } = socio;
    res.json({
      success: true,
      data: {
        socio: {
          ...datos,
          nombre_completo: nombreEnMayusculas(`${socio.apellido}, ${socio.nombre}`),
          sector: socio.ubicacion ? etiquetaFeria(socio.ubicacion) : null,
        },
        cuentas,
        totales: {
          saldo_usd: redondear(queRespaldan.reduce((a, c) => a + c.saldo_usd, 0)),
          bloqueado_usd: redondear(queRespaldan.reduce((a, c) => a + c.bloqueado_usd, 0)),
          // Lo mismo que se valida al registrarlo como fiador
          disponible_usd: await ahorroLibre(prisma, socioId, soloDivisas),
        },
        respalda_a: fianzas.map((f) => ({
          numero_prestamo: f.prestamo.numero_prestamo,
          estado: f.prestamo.estado,
          deudor: `${f.prestamo.socio.codigo_socio} · ${nombreEnMayusculas(`${f.prestamo.socio.apellido}, ${f.prestamo.socio.nombre}`)}`,
          garantizado_usd: Number(f.monto_garantizado_usd),
          bloqueado_usd: Number(f.monto_bloqueado_usd),
        })),
        prestamos_propios: propios.map((p) => ({
          numero_prestamo: p.numero_prestamo,
          tipo: p.tipo_prestamo.nombre,
          estado: p.estado,
          saldo_capital_usd: Number(p.saldo_capital_usd),
        })),
      },
    });
  } catch (error) {
    responderError(res, error, 'Error al consultar el fiador');
  }
};
