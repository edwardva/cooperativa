// ============================================
// COOPERATIVA EL TRIUNFO - UTILIDAD
// Préstamos: tabla de cuotas, inicial e interés diario
// ============================================
//
// Reglas confirmadas por la cooperativa (2026-09-16/17), que reemplazan a la
// cuota fija semanal del sistema francés:
//
//   - La CANTIDAD DE CUOTAS sale de una tabla por monto, igual para todos los
//     tipos (línea blanca, efectivo y gastos médicos).
//   - La INICIAL ("% de divisas en el fondo") se paga al llevarse el producto:
//     con ahorro en divisas, que queda bloqueado, en bolívares, o mezclando.
//   - Las cuotas reparten el SALDO DEUDOR que queda después de la inicial
//     (confirmado el 2026-09-18): con 1.000 hay 500 de inicial y los otros 500
//     se pagan en 24 cuotas. La columna "pagos x cuota" de la tabla, que dividía
//     el monto completo, no es la que se usa.
//   - El INTERÉS es mensual por tipo de préstamo (1,5% línea blanca, 1%
//     efectivo) y se calcula DIARIO sobre el saldo que se debe, así que pagar
//     antes abarata el préstamo y pagar tarde lo encarece.
//   - Las cuotas vencen cada 21 días desde la entrega.
//   - No hay recargo por atraso: a los 21 días de una cuota vencida el socio
//     recibe un aviso y a los 30 queda moroso.

/** Un tramo de la tabla: hasta `hasta` dólares, tantas cuotas y tanto de inicial */
export interface TramoPrestamo {
  desde: number;
  hasta: number;
  cuotas: number;
  /** Porcentaje del monto que se paga como inicial */
  inicial_porcentaje: number;
}

/** Tabla que pasó la cooperativa el 2026-09-17, con la nueva de la reunión de delegados del 04/12. Fuera de estos montos no se presta. */
export const TABLA_PRESTAMOS: TramoPrestamo[] = [
  { desde: 5, hasta: 25, cuotas: 1, inicial_porcentaje: 10 },
  { desde: 26, hasta: 50, cuotas: 2, inicial_porcentaje: 10 },
  // Tabla nueva de la reunión de delegados (04/12): se agrega 51-75 en 3 cuotas
  // con 10 %, y el tramo de 5 cuotas queda de 76 a 120
  { desde: 51, hasta: 75, cuotas: 3, inicial_porcentaje: 10 },
  { desde: 76, hasta: 120, cuotas: 5, inicial_porcentaje: 20 },
  { desde: 121, hasta: 220, cuotas: 6, inicial_porcentaje: 20 },
  { desde: 221, hasta: 320, cuotas: 8, inicial_porcentaje: 20 },
  { desde: 321, hasta: 420, cuotas: 10, inicial_porcentaje: 30 },
  { desde: 421, hasta: 520, cuotas: 13, inicial_porcentaje: 30 },
  { desde: 521, hasta: 620, cuotas: 15, inicial_porcentaje: 30 },
  { desde: 621, hasta: 720, cuotas: 18, inicial_porcentaje: 30 },
  { desde: 721, hasta: 1000, cuotas: 24, inicial_porcentaje: 50 },
  { desde: 1001, hasta: 2000, cuotas: 30, inicial_porcentaje: 50 },
];

export const DIAS_POR_CUOTA = 21;
export const DIAS_PARA_AVISO = 21;
export const DIAS_PARA_MOROSO = 30;

const DIA_MS = 86_400_000;
const redondear = (valor: number): number => Math.round(valor * 100) / 100;

/** Días completos entre dos fechas */
export const diasEntre = (desde: Date, hasta: Date): number =>
  Math.floor((hasta.getTime() - desde.getTime()) / DIA_MS);

/**
 * El tramo que le toca a un monto, o null si queda fuera de la tabla.
 *
 * Con `sinMaximo` (tipos sin tope, como gastos médicos: "se presta lo que el
 * socio necesite", 03/12) un monto por encima del último tramo toma las
 * condiciones de ese último tramo. El mínimo de la tabla sigue valiendo.
 */
export const tramoDelMonto = (montoUsd: number, sinMaximo = false): TramoPrestamo | null => {
  // Por el tope de cada tramo: la tabla va en dólares enteros y un monto con
  // centavos entre dos tramos (25,50) cae en el siguiente
  const tramo =
    montoUsd >= TABLA_PRESTAMOS[0]!.desde ? TABLA_PRESTAMOS.find((t) => montoUsd <= t.hasta) : undefined;
  if (tramo) return tramo;
  const mayor = TABLA_PRESTAMOS[TABLA_PRESTAMOS.length - 1]!;
  return sinMaximo && montoUsd > mayor.hasta ? mayor : null;
};

export interface CondicionesPrestamo {
  tramo: TramoPrestamo;
  cuotas: number;
  /** Capital de cada cuota; la última absorbe el redondeo */
  cuota_capital_usd: number;
  /** Se paga al llevarse el producto */
  inicial_usd: number;
  /** Saldo deudor que se paga en cuotas: el monto menos la inicial */
  financiado_usd: number;
}

/**
 * Condiciones de un monto: cuántas cuotas, cuánto de inicial y de cuánto es
 * cada cuota. Las cuotas reparten lo que queda después de la inicial.
 * `sinMaximo`: tipos sin tope (gastos médicos). `sinInicial`: préstamo en
 * divisas, que se respalda entero con ahorro y no paga inicial.
 */
export const condicionesDelMonto = (
  montoUsd: number,
  opciones: { sinMaximo?: boolean; sinInicial?: boolean; inicialEnEfectivoUsd?: number } = {}
): CondicionesPrestamo => {
  const { sinMaximo = false, sinInicial = false, inicialEnEfectivoUsd } = opciones;
  const tramo = tramoDelMonto(montoUsd, sinMaximo);
  if (!tramo) {
    const menor = TABLA_PRESTAMOS[0]!;
    const mayor = TABLA_PRESTAMOS[TABLA_PRESTAMOS.length - 1]!;
    throw new Error(
      sinMaximo
        ? `El monto mínimo es $${menor.desde}`
        : `El monto $${montoUsd} está fuera de la tabla: va de $${menor.desde} a $${mayor.hasta}`
    );
  }
  // El préstamo en divisas no lleva inicial: el 100% lo respalda el ahorro (03/12)
  const inicial = sinInicial ? 0 : redondear((montoUsd * tramo.inicial_porcentaje) / 100);
  // Lo que se debe (03/12): la inicial pagada de su bolsillo se descuenta del
  // monto; la cubierta con ahorro NO, porque ese ahorro sólo queda bloqueado
  // y el crédito es por el monto completo. Sin decir cómo se paga, se asume
  // toda de su bolsillo, que es el ejemplo que confirmó la cooperativa
  // (1.000 con 500 de inicial son 500 en cuotas).
  //
  // De su bolsillo puede poner MÁS que la inicial (04/12): con 150 y 30 de
  // inicial, si paga 50 el préstamo queda en 100. Entonces "el préstamo es por
  // 100" y las cuotas salen de la tabla para lo que queda debiendo; la inicial
  // se sigue calculando sobre el monto pedido.
  const descontado =
    inicialEnEfectivoUsd === undefined ? inicial : Math.min(Math.max(inicialEnEfectivoUsd, 0), montoUsd);
  const financiado = redondear(montoUsd - descontado);
  if (financiado <= 0) {
    throw new Error(`Los recursos propios cubren el monto total de $${montoUsd}: no se requiere préstamo`);
  }
  // Las cuotas, por lo que queda debiendo cuando puso más que la inicial. Si
  // queda por debajo de la tabla, el primer tramo.
  const tramoCuotas =
    descontado > inicial ? (tramoDelMonto(financiado, sinMaximo) ?? TABLA_PRESTAMOS[0]!) : tramo;
  return {
    tramo: sinInicial ? { ...tramo, inicial_porcentaje: 0 } : tramo,
    cuotas: tramoCuotas.cuotas,
    cuota_capital_usd: redondear(financiado / tramoCuotas.cuotas),
    inicial_usd: inicial,
    financiado_usd: financiado,
  };
};

export interface CuotaProgramada {
  numero_cuota: number;
  fecha_vencimiento: Date;
  monto_capital_usd: number;
  /** Interés estimado si la cuota se paga el día que vence; el real se calcula por día */
  monto_interes_estimado_usd: number;
  monto_total_estimado_usd: number;
  saldo_restante_usd: number;
}

/**
 * Plan de cuotas: capital parejo y una cuota cada 21 días desde la entrega.
 *
 * El interés del plan es una ESTIMACIÓN, porque el real depende del día en que
 * se pague cada cuota. La última cuota se lleva el redondeo para que el capital
 * cierre exacto y el préstamo no quede con centavos que nunca se saldan.
 */
export const planDeCuotas = (
  financiadoUsd: number,
  cuotas: number,
  tasaMensualPorcentaje: number,
  fechaEntrega: Date,
  diasPorCuota: number = DIAS_POR_CUOTA
): CuotaProgramada[] => {
  if (cuotas <= 0) throw new Error('La cantidad de cuotas debe ser mayor a cero');
  if (financiadoUsd <= 0) throw new Error('El monto a financiar debe ser mayor a cero');

  const capitalCuota = redondear(financiadoUsd / cuotas);
  const plan: CuotaProgramada[] = [];
  let saldo = financiadoUsd;

  for (let n = 1; n <= cuotas; n++) {
    const capital = n === cuotas ? redondear(saldo) : capitalCuota;
    const interes = interesDelPeriodo(saldo, tasaMensualPorcentaje, diasPorCuota);
    saldo = redondear(saldo - capital);
    const vencimiento = new Date(fechaEntrega.getTime() + n * diasPorCuota * DIA_MS);
    plan.push({
      numero_cuota: n,
      fecha_vencimiento: vencimiento,
      monto_capital_usd: capital,
      monto_interes_estimado_usd: interes,
      monto_total_estimado_usd: redondear(capital + interes),
      saldo_restante_usd: Math.max(saldo, 0),
    });
  }

  return plan;
};

/** Interés de `dias` sobre un saldo, con la tasa mensual prorrateada a 30 días */
export const interesDelPeriodo = (
  saldoUsd: number,
  tasaMensualPorcentaje: number,
  dias: number
): number => {
  if (saldoUsd <= 0 || dias <= 0) return 0;
  return redondear((saldoUsd * (tasaMensualPorcentaje / 100) * dias) / 30);
};

/** Interés corrido entre dos fechas sobre el saldo que se debe */
/**
 * El interés del mes y el del día sobre un saldo, como lo explica la
 * cooperativa (03/12): $200 al 1% son $2 al mes, que se dividen siempre entre
 * 30 aunque el mes tenga 28 o 31 días: $0,0667 por día. Es lo que se muestra
 * en pantalla; el diario va con 4 decimales porque con 2 no se ve.
 */
export const interesMensualYDiario = (
  saldoUsd: number,
  tasaMensualPorcentaje: number
): { mensual_usd: number; diario_usd: number } => {
  if (saldoUsd <= 0 || tasaMensualPorcentaje <= 0) return { mensual_usd: 0, diario_usd: 0 };
  const mensual = (saldoUsd * tasaMensualPorcentaje) / 100;
  return { mensual_usd: redondear(mensual), diario_usd: Math.round((mensual / 30) * 10000) / 10000 };
};

export const interesAcumulado = (
  saldoUsd: number,
  tasaMensualPorcentaje: number,
  desde: Date,
  hasta: Date
): number => interesDelPeriodo(saldoUsd, tasaMensualPorcentaje, diasEntre(desde, hasta));

export type SituacionPago = 'al_dia' | 'con_aviso' | 'moroso';

export interface AtrasoPrestamo {
  situacion: SituacionPago;
  /** Días desde el vencimiento de la cuota impaga más vieja */
  dias_atraso: number;
  cuotas_vencidas: number;
}

/**
 * Situación del préstamo: sin recargo por atraso, sólo el aviso a los 21 días
 * de la cuota más vieja sin pagar y la mora a los 30 (confirmado).
 */
export const situacionDeAtraso = (
  cuotas: { fecha_vencimiento: Date; pagada: boolean }[],
  hoy: Date = new Date()
): AtrasoPrestamo => {
  const vencidas = cuotas
    .filter((c) => !c.pagada && c.fecha_vencimiento <= hoy)
    .sort((a, b) => a.fecha_vencimiento.getTime() - b.fecha_vencimiento.getTime());

  if (vencidas.length === 0) return { situacion: 'al_dia', dias_atraso: 0, cuotas_vencidas: 0 };

  const dias = diasEntre(vencidas[0]!.fecha_vencimiento, hoy);
  const situacion: SituacionPago =
    dias >= DIAS_PARA_MOROSO ? 'moroso' : dias >= DIAS_PARA_AVISO ? 'con_aviso' : 'al_dia';
  return { situacion, dias_atraso: Math.max(dias, 0), cuotas_vencidas: vencidas.length };
};
