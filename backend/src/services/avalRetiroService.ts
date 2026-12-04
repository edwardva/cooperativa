// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Aval de retiro del trabajador
// ============================================
//
// Observación del 04/12. Los trabajadores del Triunfo van acumulando sus
// prestaciones (lo que en otros lados es la liquidación). Ese monto lo lleva
// contabilidad; la oficina lo carga a mano en la ficha del socio, cada mes o
// cada trimestre, para tenerlo a la vista al dar un préstamo.
//
// Respalda préstamos de divisas, efectivo y línea blanca: el que lo usa no
// necesita fianza. Aquí no se puede bloquear de verdad (el dinero no está en
// este sistema), así que se bloquea "a la vista": lo bloqueado es lo que falta
// pagar de cada préstamo abierto, hasta el aval que lo respalda. Con eso la
// oficina le dice a contabilidad cuánto tiene comprometido si se retira.

import type { Prisma, PrismaClient } from '@prisma/client';
import { redondear } from './cobroSemanalService';

type Db = PrismaClient | Prisma.TransactionClient;

const ABIERTOS = ['solicitado', 'aprobado', 'activo', 'moroso'] as const;

export interface AvalRetiro {
  es_trabajador: boolean;
  acumulado_usd: number;
  bloqueado_usd: number;
  disponible_usd: number;
  actualizado_at: Date | null;
  prestamos: Array<{ id: number; numero_prestamo: string; tipo: string; aval_usd: number; bloqueado_usd: number }>;
}

/** Lo que sigue bloqueado de un préstamo: lo que falta pagar, hasta su aval */
export const avalBloqueadoDe = (p: { aval_retiro_usd: unknown; saldo_capital_usd: unknown }): number =>
  redondear(Math.max(0, Math.min(Number(p.aval_retiro_usd), Number(p.saldo_capital_usd))));

export const avalRetiroDeSocio = async (db: Db, socioId: number, sinPrestamo?: number): Promise<AvalRetiro> => {
  const socio = await db.socio.findUnique({
    where: { id: socioId },
    select: { es_trabajador_triunfo: true, aval_retiro_usd: true, aval_retiro_actualizado_at: true },
  });
  const prestamos = await db.prestamo.findMany({
    where: {
      socio_id: socioId,
      estado: { in: [...ABIERTOS] },
      aval_retiro_usd: { gt: 0 },
      ...(sinPrestamo ? { id: { not: sinPrestamo } } : {}),
    },
    select: {
      id: true,
      numero_prestamo: true,
      aval_retiro_usd: true,
      saldo_capital_usd: true,
      tipo_prestamo: { select: { nombre: true } },
    },
    orderBy: { id: 'asc' },
  });
  const detalle = prestamos.map((p) => ({
    id: p.id,
    numero_prestamo: p.numero_prestamo,
    tipo: p.tipo_prestamo.nombre,
    aval_usd: Number(p.aval_retiro_usd),
    bloqueado_usd: avalBloqueadoDe(p),
  }));
  const acumulado = Number(socio?.aval_retiro_usd ?? 0);
  const bloqueado = redondear(detalle.reduce((a, p) => a + p.bloqueado_usd, 0));
  return {
    es_trabajador: !!socio?.es_trabajador_triunfo,
    acumulado_usd: acumulado,
    bloqueado_usd: bloqueado,
    disponible_usd: redondear(Math.max(0, acumulado - bloqueado)),
    actualizado_at: socio?.aval_retiro_actualizado_at ?? null,
    prestamos: detalle,
  };
};
