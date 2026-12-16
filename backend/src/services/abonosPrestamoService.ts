// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Efectos de un abono sobre el préstamo
// ============================================
//
// Hay cuatro caminos que mueven lo abonado a un préstamo: el abono directo, el
// abono cobrado en colecta, y el reverso de cada uno. Cada uno repetía (o se
// olvidaba de) lo que viene después del abono: el abono de colecta saldaba el
// préstamo sin liberar a los fiadores y no marcaba ninguna cuota. Todo lo
// común vive aquí.

import type { Prestamo, AbonoPrestamo, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { BadRequestError, NotFoundError } from '../middleware/errorHandler';
import { calcularMora, distribuirAbono, estadosDeCuotas } from '../utils/amortizacion';
import { situacionDeAtraso } from '../utils/planPrestamo';
import { desbloquearAhorro } from './garantiaPrestamoService';
import { ponerInteresAlDia, usaInteresDiario } from './interesPrestamoService';

const redondear = (valor: number): number => Math.round(valor * 100) / 100;

/**
 * Recalcula y escribe el estado de las cuotas desde los abonos no reversados
 * (ver `estadosDeCuotas`). Sólo toca las cuotas cuyo estado cambia, así que una
 * cuota que ya estaba pagada conserva su `fecha_pago` original.
 */
export const sincronizarCuotas = async (
  tx: Prisma.TransactionClient,
  prestamoId: number,
  hoy: Date = new Date()
): Promise<{ cuotas_pagadas: number }> => {
  const plan = await tx.planPago.findMany({
    where: { prestamo_id: prestamoId },
    orderBy: { numero_cuota: 'asc' },
  });

  const abonado = await tx.abonoPrestamo.aggregate({
    where: { prestamo_id: prestamoId, reversado: false },
    _sum: { aplicado_capital_usd: true, aplicado_interes_usd: true },
  });

  const aplicado =
    Number(abonado._sum.aplicado_capital_usd ?? 0) + Number(abonado._sum.aplicado_interes_usd ?? 0);

  const estados = new Map(
    estadosDeCuotas(
      plan.map((c) => ({
        numero_cuota: c.numero_cuota,
        monto_total_usd: Number(c.monto_total_usd),
        fecha_vencimiento: c.fecha_vencimiento,
      })),
      aplicado,
      hoy
    ).map((e) => [e.numero_cuota, e.estado])
  );

  let cuotasPagadas = 0;
  for (const cuota of plan) {
    const nuevo = estados.get(cuota.numero_cuota) ?? cuota.estado;
    if (nuevo === 'pagada') cuotasPagadas++;
    if (nuevo === cuota.estado) continue;

    await tx.planPago.update({
      where: { id: cuota.id },
      data: { estado: nuevo, fecha_pago: nuevo === 'pagada' ? hoy : null },
    });
  }

  return { cuotas_pagadas: cuotasPagadas };
};

/**
 * Garantías después de cada abono (confirmado por la cooperativa, 2026-09-18).
 *
 * Los fiadores cubren la parte del saldo que no cubre el ahorro propio del
 * socio. A medida que el socio paga, sobra garantía y se libera DE A UNO, en el
 * orden elegido al otorgar el préstamo: primero todo lo del fiador 1, después
 * el 2. Cuando lo que debe es igual o menor que su ahorro propio, los fiadores
 * ya no tienen nada que ver. Al saldar se libera todo, también el ahorro
 * propio del socio y lo que puso de inicial con su ahorro.
 *
 * Un reverso que reabre la deuda no vuelve a bloquear nada: la cooperativa
 * confirmó que a los fiadores liberados no se les bloquea de nuevo.
 */
export const ajustarGarantias = async (
  tx: Prisma.TransactionClient,
  prestamoId: number,
  tasa: number
): Promise<void> => {
  const prestamo = await tx.prestamo.findUniqueOrThrow({
    where: { id: prestamoId },
    include: {
      fiadores: { where: { estado: 'activo' }, orderBy: [{ orden: 'asc' }, { id: 'asc' }] },
      tipo_prestamo: { select: { respaldo_divisas: true } },
    },
  });
  const divisas = prestamo.tipo_prestamo.respaldo_divisas;
  const saldado = prestamo.estado === 'saldado';
  const propia = Number(prestamo.garantia_propia_usd);
  // El ahorro que puso como inicial queda bloqueado y también respalda la
  // deuda (03/12): el crédito es por el monto completo
  // También el aval de retiro del trabajador (04/12)
  const respaldoPropio = propia + Number(prestamo.inicial_ahorro_usd) + Number(prestamo.aval_retiro_usd);
  // Sólo la parte del saldo que debe quedar respaldada: 100 % salvo gastos
  // médicos del socio no trabajador, con el porcentaje de cuando se otorgó (15/12)
  const exigido = redondear((Number(prestamo.saldo_capital_usd) * Number(prestamo.porcentaje_respaldo)) / 100);
  const necesaria = saldado ? 0 : Math.max(0, redondear(exigido - respaldoPropio));
  let sobra = redondear(prestamo.fiadores.reduce((a, f) => a + Number(f.monto_bloqueado_usd), 0) - necesaria);

  for (const fiador of prestamo.fiadores) {
    if (sobra <= 0) break;
    const bloqueado = Number(fiador.monto_bloqueado_usd);
    const liberar = Math.min(bloqueado, sobra);
    await desbloquearAhorro(tx, fiador.socio_id, liberar, tasa, divisas);
    const resto = redondear(bloqueado - liberar);
    await tx.fiador.update({
      where: { id: fiador.id },
      data: {
        monto_bloqueado_usd: resto,
        monto_bloqueado_bs: redondear(resto * tasa),
        ...(resto <= 0 ? { estado: 'liberado' as const, fecha_liberacion: new Date() } : {}),
      },
    });
    sobra = redondear(sobra - liberar);
  }

  if (saldado && !prestamo.garantias_liberadas) {
    const propioBloqueado = redondear(propia + Number(prestamo.inicial_ahorro_usd));
    await desbloquearAhorro(tx, prestamo.socio_id, propioBloqueado, tasa, divisas);
    await tx.prestamo.update({ where: { id: prestamoId }, data: { garantias_liberadas: true } });
  }
};

/**
 * Pone al día la situación del préstamo: marca las cuotas vencidas y, en los
 * préstamos anteriores al cálculo nuevo, recalcula la mora.
 *
 * Con el cálculo confirmado por la cooperativa NO hay recargo por atraso: el
 * interés ya corre por día sobre el saldo, a los 21 días de la cuota más vieja
 * impaga el socio recibe un aviso y a los 30 queda moroso.
 */
export const actualizarMoraYCuotas = async (prestamoId: number): Promise<number> => {
  const prestamo = await prisma.prestamo.findUnique({
    where: { id: prestamoId },
    include: { tipo_prestamo: true, plan_pagos: true },
  });
  if (!prestamo) throw new NotFoundError('Préstamo no encontrado');

  const hoy = new Date();
  const vencidas = prestamo.plan_pagos.filter(
    (c) => c.estado !== 'pagada' && c.fecha_vencimiento < hoy
  );

  // Las cuotas pendientes que ya pasaron su fecha quedan marcadas
  const porMarcar = vencidas.filter((c) => c.estado === 'pendiente').map((c) => c.id);
  if (porMarcar.length > 0) {
    await prisma.planPago.updateMany({ where: { id: { in: porMarcar } }, data: { estado: 'vencida' } });
  }

  if (usaInteresDiario(prestamo)) {
    await ponerInteresAlDia(prisma, prestamo);
    const { situacion } = situacionDeAtraso(
      prestamo.plan_pagos.map((c) => ({ fecha_vencimiento: c.fecha_vencimiento, pagada: c.estado === 'pagada' })),
      hoy
    );
    await prisma.prestamo.update({
      where: { id: prestamoId },
      data: {
        saldo_mora_usd: 0,
        saldo_mora_bs: 0,
        ...(prestamo.estado === 'activo' && situacion === 'moroso' ? { estado: 'moroso' as const } : {}),
        ...(prestamo.estado === 'moroso' && situacion !== 'moroso' ? { estado: 'activo' as const } : {}),
      },
    });
    return 0;
  }

  const mora = calcularMora(
    vencidas.map((c) => ({
      monto_total_usd: Number(c.monto_total_usd),
      fecha_vencimiento: c.fecha_vencimiento,
    })),
    Number(prestamo.tipo_prestamo.tasa_mora_mensual),
    hoy
  );

  const tasa = Number(prestamo.tasa_cambio_inicial);
  await prisma.prestamo.update({
    where: { id: prestamoId },
    data: {
      saldo_mora_usd: mora,
      saldo_mora_bs: redondear(mora * tasa),
      // Con cuotas vencidas el préstamo pasa a moroso; sin ellas vuelve a activo
      ...(prestamo.estado === 'activo' && vencidas.length > 0 ? { estado: 'moroso' as const } : {}),
      ...(prestamo.estado === 'moroso' && vencidas.length === 0 ? { estado: 'activo' as const } : {}),
    },
  });

  return mora;
};

/**
 * Aplica un abono al préstamo (ya leído con el socio bloqueado): mora →
 * interés → capital, marca las cuotas cubiertas, salda si llega a cero y
 * libera garantías. Lo usan el abono directo y el reintegro del Fondo (05/12).
 * Un abono mayor que la deuda se rechaza: quien llama decide cuánto abonar.
 */
export const aplicarAbono = async (
  tx: Prisma.TransactionClient,
  prestamo: Prestamo,
  datos: {
    montoUsd: number;
    tasa: number;
    concepto: string;
    usuarioId: number;
    cajaId?: number | null;
    /** Aporte del Fondo de trabajadores que lo pagó (05/12) */
    fondoGrupoId?: number | null;
  }
) => {
  // El interés corre por día: se suma lo que va hasta hoy antes de repartir
  const { saldo_interes_usd: saldoInteres } = await ponerInteresAlDia(tx, prestamo);

  const reparto = distribuirAbono(
    datos.montoUsd,
    Number(prestamo.saldo_mora_usd),
    saldoInteres,
    Number(prestamo.saldo_capital_usd)
  );

  if (reparto.sobrante > 0) {
    throw new BadRequestError(
      `El abono excede la deuda en $${reparto.sobrante}. La deuda total es $${redondear(
        Number(prestamo.saldo_mora_usd) + saldoInteres + Number(prestamo.saldo_capital_usd)
      )}`
    );
  }

  const abono = await tx.abonoPrestamo.create({
    data: {
      prestamo_id: prestamo.id,
      monto_usd: datos.montoUsd,
      monto_bs: redondear(datos.montoUsd * datos.tasa),
      tasa_cambio: datos.tasa,
      aplicado_capital_usd: reparto.capital,
      aplicado_capital_bs: redondear(reparto.capital * datos.tasa),
      aplicado_interes_usd: reparto.interes,
      aplicado_interes_bs: redondear(reparto.interes * datos.tasa),
      aplicado_mora_usd: reparto.mora,
      aplicado_mora_bs: redondear(reparto.mora * datos.tasa),
      concepto: datos.concepto,
      usuario_id: datos.usuarioId,
      caja_id: datos.cajaId ?? null,
      fondo_grupo_id: datos.fondoGrupoId ?? null,
    },
  });

  const nuevoCapital = redondear(Number(prestamo.saldo_capital_usd) - reparto.capital);
  const nuevoInteres = redondear(saldoInteres - reparto.interes);
  const nuevaMora = redondear(Number(prestamo.saldo_mora_usd) - reparto.mora);
  const saldado = nuevoCapital <= 0 && nuevoInteres <= 0 && nuevaMora <= 0;

  await tx.prestamo.update({
    where: { id: prestamo.id },
    data: {
      saldo_capital_usd: Math.max(nuevoCapital, 0),
      saldo_capital_bs: redondear(Math.max(nuevoCapital, 0) * datos.tasa),
      saldo_interes_usd: Math.max(nuevoInteres, 0),
      saldo_interes_bs: redondear(Math.max(nuevoInteres, 0) * datos.tasa),
      saldo_mora_usd: Math.max(nuevaMora, 0),
      saldo_mora_bs: redondear(Math.max(nuevaMora, 0) * datos.tasa),
      fecha_ultimo_abono: new Date(),
      ...(saldado ? { estado: 'saldado' as const } : {}),
    },
  });

  const { cuotas_pagadas } = await sincronizarCuotas(tx, prestamo.id);
  // Libera de a un fiador, en su orden; al saldar, también el ahorro propio
  await ajustarGarantias(tx, prestamo.id, datos.tasa);

  return { abono, reparto, saldado, cuotas_pagadas };
};

/**
 * Deshace un abono: lo marca reversado y devuelve a la deuda lo que había
 * aplicado a capital, interés y mora. Quien llama valida si se puede.
 */
export const deshacerAbono = async (
  tx: Prisma.TransactionClient,
  prestamo: Prestamo,
  abono: AbonoPrestamo,
  motivo: string,
  usuarioId: number
) => {
  await tx.abonoPrestamo.update({
    where: { id: abono.id },
    data: {
      reversado: true,
      fecha_reverso: new Date(),
      motivo_reverso: motivo,
      reversado_por: usuarioId,
    },
  });

  const tasa = Number(abono.tasa_cambio);
  const capital = redondear(Number(prestamo.saldo_capital_usd) + Number(abono.aplicado_capital_usd));
  const interes = redondear(Number(prestamo.saldo_interes_usd) + Number(abono.aplicado_interes_usd));
  const mora = redondear(Number(prestamo.saldo_mora_usd) + Number(abono.aplicado_mora_usd));

  // Fecha del último abono: la del abono vigente anterior, si queda alguno
  const anterior = await tx.abonoPrestamo.findFirst({
    where: { prestamo_id: prestamo.id, reversado: false },
    orderBy: { fecha_abono: 'desc' },
    select: { fecha_abono: true },
  });

  await tx.prestamo.update({
    where: { id: prestamo.id },
    data: {
      saldo_capital_usd: capital,
      saldo_capital_bs: redondear(capital * tasa),
      saldo_interes_usd: interes,
      saldo_interes_bs: redondear(interes * tasa),
      saldo_mora_usd: mora,
      saldo_mora_bs: redondear(mora * tasa),
      fecha_ultimo_abono: anterior?.fecha_abono ?? null,
      ...(prestamo.estado === 'saldado' ? { estado: 'activo' as const } : {}),
    },
  });

  const { cuotas_pagadas } = await sincronizarCuotas(tx, prestamo.id);

  return { capital, interes, mora, cuotas_pagadas };
};
