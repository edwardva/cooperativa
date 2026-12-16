// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Conciliación de caja
// ============================================
//
// Pedido de la cooperativa (15/12), que lo hace todos los días: antes de cerrar
// la caja, ver en detalle lo cobrado por tipo (funeraria, salud, interés...) y
// anotar a mano lo que hay en físico, por medio de pago (efectivo en bolívares,
// efectivo en divisas, banco, pago móvil, punto de venta...), cada renglón con
// su justificación. Todo se puede corregir hasta el cierre, y se imprime.
//
// Lo "según el sistema" sale de las mismas colectas que suma el cierre de caja,
// así que la conciliación y el cierre siempre hablan de lo mismo.

import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

const redondear = (valor: number): number => Math.round(valor * 100) / 100;

/** Medios de pago que se cuentan en físico. La moneda sale del medio, salvo "otro". */
export const MEDIOS_CONCILIACION = [
  'efectivo_bs',
  'efectivo_usd',
  'transferencia',
  'pago_movil',
  'punto_venta',
  'deposito',
  'otro',
] as const;
export type MedioConciliacion = (typeof MEDIOS_CONCILIACION)[number];

export const NOMBRE_MEDIO: Record<MedioConciliacion, string> = {
  efectivo_bs: 'Efectivo bolívares',
  efectivo_usd: 'Efectivo divisas',
  transferencia: 'Transferencia bancaria',
  pago_movil: 'Pago móvil',
  punto_venta: 'Punto de venta',
  deposito: 'Depósito bancario',
  otro: 'Otro',
};

/** El efectivo en divisas va en dólares; "otro" lleva la que se indique; el resto, bolívares */
export const monedaDelMedio = (medio: MedioConciliacion, indicada?: 'BS' | 'USD' | null): 'BS' | 'USD' =>
  medio === 'efectivo_usd' ? 'USD' : medio === 'otro' ? (indicada ?? 'BS') : 'BS';

export interface RenglonSistema {
  clave: string;
  concepto: string;
  cantidad: number;
  usd: number;
  bs: number;
}

/**
 * Lo cobrado en esas colectas, por tipo. El préstamo se abre en capital e
 * interés (y mora, si hubo) con lo que guardó cada abono al repartirse.
 */
export async function desgloseDeColectas(db: Db, colectaIds: number[]): Promise<RenglonSistema[]> {
  const renglones: RenglonSistema[] = [
    { clave: 'ahorro', concepto: 'Ahorro', cantidad: 0, usd: 0, bs: 0 },
    { clave: 'funeraria', concepto: 'Funeraria', cantidad: 0, usd: 0, bs: 0 },
    { clave: 'salud', concepto: 'Salud', cantidad: 0, usd: 0, bs: 0 },
    { clave: 'reintegro', concepto: 'Reintegros (reactivación)', cantidad: 0, usd: 0, bs: 0 },
    { clave: 'prestamo_capital', concepto: 'Préstamos · capital', cantidad: 0, usd: 0, bs: 0 },
    { clave: 'prestamo_interes', concepto: 'Préstamos · interés', cantidad: 0, usd: 0, bs: 0 },
    { clave: 'prestamo_mora', concepto: 'Préstamos · mora', cantidad: 0, usd: 0, bs: 0 },
  ];
  if (colectaIds.length === 0) return renglones.filter((r) => r.clave !== 'prestamo_mora');
  const por = new Map(renglones.map((r) => [r.clave, r]));
  const sumar = (clave: string, usd: number, bs: number, cantidad = 1) => {
    const r = por.get(clave)!;
    r.cantidad += cantidad;
    r.usd += usd;
    r.bs += bs;
  };

  const [detalles, abonos] = await Promise.all([
    db.detalleColecta.findMany({
      where: { colecta_id: { in: colectaIds }, servicio: { in: ['ahorro', 'funeraria', 'salud'] } },
      select: { servicio: true, es_reintegro: true, monto_usd: true, monto_bs: true },
    }),
    db.abonoPrestamo.findMany({
      where: { colecta_id: { in: colectaIds }, reversado: false },
      select: {
        aplicado_capital_usd: true,
        aplicado_capital_bs: true,
        aplicado_interes_usd: true,
        aplicado_interes_bs: true,
        aplicado_mora_usd: true,
        aplicado_mora_bs: true,
      },
    }),
  ]);

  for (const d of detalles) {
    sumar(d.es_reintegro ? 'reintegro' : d.servicio, Number(d.monto_usd), Number(d.monto_bs));
  }
  for (const a of abonos) {
    sumar('prestamo_capital', Number(a.aplicado_capital_usd), Number(a.aplicado_capital_bs));
    if (Number(a.aplicado_interes_usd) > 0) {
      sumar('prestamo_interes', Number(a.aplicado_interes_usd), Number(a.aplicado_interes_bs));
    }
    if (Number(a.aplicado_mora_usd) > 0) {
      sumar('prestamo_mora', Number(a.aplicado_mora_usd), Number(a.aplicado_mora_bs));
    }
  }

  return renglones
    // La mora casi nunca aparece (no hay recargo por atraso): sólo si hubo
    .filter((r) => r.clave !== 'prestamo_mora' || r.cantidad > 0)
    .map((r) => ({ ...r, usd: redondear(r.usd), bs: redondear(r.bs) }));
}

/** Los renglones de lo contado en físico que el cajero todavía no cerró */
export const ingresosAbiertos = (db: Db, usuarioId: number) =>
  db.ingresoConciliacion.findMany({
    where: { usuario_id: usuarioId, cierre_id: null },
    orderBy: { id: 'asc' },
  });

/**
 * Totales de lo contado: por medio, y todo en bolívares con las divisas a la
 * tasa del día, para compararlo con lo cobrado.
 */
export function totalizarFisico(
  ingresos: { medio: string; moneda: 'BS' | 'USD'; monto: Prisma.Decimal | number }[],
  tasa: number
) {
  const porMedio = new Map<string, { medio: string; nombre: string; moneda: 'BS' | 'USD'; monto: number; bs: number }>();
  let totalBs = 0;
  for (const i of ingresos) {
    const monto = Number(i.monto);
    const bs = i.moneda === 'USD' ? monto * tasa : monto;
    totalBs += bs;
    const clave = `${i.medio}-${i.moneda}`;
    const previo = porMedio.get(clave) ?? {
      medio: i.medio,
      nombre: NOMBRE_MEDIO[i.medio as MedioConciliacion] ?? i.medio,
      moneda: i.moneda,
      monto: 0,
      bs: 0,
    };
    previo.monto += monto;
    previo.bs += bs;
    porMedio.set(clave, previo);
  }
  return {
    por_medio: [...porMedio.values()].map((m) => ({ ...m, monto: redondear(m.monto), bs: redondear(m.bs) })),
    total_bs: redondear(totalBs),
  };
}
