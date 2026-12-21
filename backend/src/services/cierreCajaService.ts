// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Cierres de caja ya hechos: buscar, ver y corregir
// ============================================
//
// Pedido de la cooperativa (19/12): a veces cierran y la cuenta no da; días
// después buscan el cierre por su fecha, ven de dónde era la diferencia y
// corrigen lo contado. Lo que se corrige es SÓLO el dinero en físico y las
// observaciones: los cobros de un cierre no se tocan (no hay reversos de días
// anteriores), así que lo cobrado según el sistema nunca cambia.

import type { Prisma, PrismaClient } from '@prisma/client';
import { resolverTasa } from './tasaCambioService';
import { totalizarFisico } from './conciliacionCajaService';

type Db = PrismaClient | Prisma.TransactionClient;

const redondear = (valor: number): number => Math.round(valor * 100) / 100;

const CONCEPTO: Record<string, string> = {
  ahorro: 'Ahorro',
  funeraria: 'Funeraria',
  salud: 'Salud',
  prestamo: 'Préstamo',
};

export interface MovimientoCierre {
  id: number;
  fecha: Date;
  numero_del_dia: number | null;
  socio: { codigo_socio: string; cedula: string; nombre: string };
  conceptos: { concepto: string; usd: number; bs: number }[];
  total_usd: number;
  total_bs: number;
  referencia: string | null;
  observaciones: string | null;
  /** Se muestra pero no suma: su efecto ya fue deshecho */
  reversada: boolean;
}

/** Los cobros de un cajero en (desde, hasta], uno por uno, del primero al último */
export async function movimientosDeCaja(
  db: Db,
  usuarioId: number,
  desde: Date,
  hasta: Date
): Promise<MovimientoCierre[]> {
  const colectas = await db.colecta.findMany({
    where: { usuario_id: usuarioId, fecha_colecta: { gt: desde, lte: hasta } },
    orderBy: [{ fecha_colecta: 'asc' }, { id: 'asc' }],
    include: {
      detalles: { select: { servicio: true, es_reintegro: true, monto_usd: true, monto_bs: true } },
      socio: { select: { codigo_socio: true, cedula: true, nombre: true, apellido: true } },
    },
  });

  return colectas.map((c) => {
    // Salud guarda un renglón por persona: se muestra una sola línea por concepto
    const conceptos = new Map<string, { concepto: string; usd: number; bs: number }>();
    for (const d of c.detalles) {
      const concepto = d.es_reintegro ? 'Reintegro' : (CONCEPTO[d.servicio] ?? d.servicio);
      const previo = conceptos.get(concepto) ?? { concepto, usd: 0, bs: 0 };
      previo.usd = redondear(previo.usd + Number(d.monto_usd));
      previo.bs = redondear(previo.bs + Number(d.monto_bs));
      conceptos.set(concepto, previo);
    }
    return {
      id: c.id,
      fecha: c.fecha_colecta,
      numero_del_dia: c.numero_del_dia,
      socio: {
        codigo_socio: c.socio.codigo_socio,
        cedula: c.socio.cedula,
        nombre: `${c.socio.apellido}, ${c.socio.nombre}`,
      },
      conceptos: [...conceptos.values()],
      total_usd: Number(c.monto_total_usd),
      total_bs: Number(c.monto_total_bs),
      referencia: c.referencia,
      observaciones: c.observaciones,
      reversada: c.reversada,
    };
  });
}

/** Un cierre abarca desde el cierre anterior de ese cajero; el primero, desde siempre */
export async function inicioDelCierre(db: Db, cierre: { usuario_id: number; fecha_cierre: Date }): Promise<Date> {
  const anterior = await db.cierreCaja.findFirst({
    where: { usuario_id: cierre.usuario_id, fecha_cierre: { lt: cierre.fecha_cierre } },
    orderBy: { fecha_cierre: 'desc' },
    select: { fecha_cierre: true },
  });
  return anterior?.fecha_cierre ?? new Date(0);
}

/**
 * Tasa con la que se pasan a bolívares las divisas de ese cierre: la que guardó
 * al conciliar o, si cerró sin contar el dinero, la que regía ese día. Nunca la
 * de hoy: corregir un cierre viejo no puede moverle la diferencia.
 */
export async function tasaDelCierre(
  db: Db,
  cierre: { fecha_cierre: Date; tasa_conciliacion: Prisma.Decimal | null }
): Promise<number> {
  if (cierre.tasa_conciliacion !== null) return Number(cierre.tasa_conciliacion);
  const deEntonces = await db.historicoTasaCambio.findFirst({
    where: { created_at: { lte: cierre.fecha_cierre } },
    orderBy: { created_at: 'desc' },
  });
  return deEntonces ? Number(deEntonces.tasa) : (await resolverTasa()).tasa;
}

/**
 * Vuelve a sacar lo contado y la diferencia después de corregir un renglón. El
 * cierre se bloquea: dos correcciones a la vez se suman las dos.
 */
export async function recalcularCierre(tx: Prisma.TransactionClient, cierreId: number): Promise<void> {
  await tx.$queryRaw`SELECT id FROM cierre_caja WHERE id = ${cierreId} FOR UPDATE`;
  const cierre = await tx.cierreCaja.findUniqueOrThrow({ where: { id: cierreId }, include: { ingresos: true } });
  const tasa = await tasaDelCierre(tx, cierre);
  const fisico = cierre.ingresos.length > 0 ? totalizarFisico(cierre.ingresos, tasa) : null;
  await tx.cierreCaja.update({
    where: { id: cierreId },
    data: {
      total_fisico_bs: fisico?.total_bs ?? null,
      diferencia_bs: fisico ? redondear(fisico.total_bs - Number(cierre.total_general_bs)) : null,
      tasa_conciliacion: tasa,
    },
  });
}

const INCLUIR = {
  usuario: { select: { username: true, nombre_completo: true } },
  caja: { select: { nombre: true } },
} satisfies Prisma.CierreCajaInclude;

/**
 * Los cierres de una fecha: los que se hicieron ese día y los que, hechos
 * después, traen cobros de ese día (cerraron a la mañana siguiente). Aparte,
 * lo cobrado ese día que nadie ha cerrado todavía.
 */
export async function cierresDeFecha(db: Db, fecha: string, usuarioId: number | null) {
  const inicio = new Date(`${fecha}T00:00:00.000-04:00`);
  const fin = new Date(`${fecha}T23:59:59.999-04:00`);
  const deQuien = usuarioId === null ? {} : { usuario_id: usuarioId };

  const [delDia, colectas] = await Promise.all([
    db.cierreCaja.findMany({ where: { ...deQuien, fecha_cierre: { gte: inicio, lte: fin } }, include: INCLUIR }),
    db.colecta.findMany({
      where: { ...deQuien, fecha_colecta: { gte: inicio, lte: fin }, reversada: false },
      select: {
        usuario_id: true,
        fecha_colecta: true,
        monto_total_usd: true,
        monto_total_bs: true,
        usuario: { select: { username: true, nombre_completo: true } },
      },
    }),
  ]);

  const cierres = new Map(delDia.map((c) => [c.id, c]));
  const sinCerrar: { cajero: string; cantidad: number; total_usd: number; total_bs: number }[] = [];

  for (const cajero of new Set(colectas.map((c) => c.usuario_id))) {
    const suyas = colectas.filter((c) => c.usuario_id === cajero);
    // El siguiente cierre después de terminar el día es el que trae lo que quedó
    const siguiente = await db.cierreCaja.findFirst({
      where: { usuario_id: cajero, fecha_cierre: { gt: fin } },
      orderBy: { fecha_cierre: 'asc' },
      include: INCLUIR,
    });
    const ultimoDelDia = delDia
      .filter((c) => c.usuario_id === cajero)
      .reduce((max, c) => Math.max(max, c.fecha_cierre.getTime()), 0);
    const quedaron = suyas.filter((c) => c.fecha_colecta.getTime() > ultimoDelDia);
    if (quedaron.length === 0) continue;
    if (siguiente) {
      cierres.set(siguiente.id, siguiente);
      continue;
    }
    const usuario = quedaron[0]!.usuario;
    sinCerrar.push({
      cajero: usuario.nombre_completo || usuario.username,
      cantidad: quedaron.length,
      total_usd: redondear(quedaron.reduce((t, c) => t + Number(c.monto_total_usd), 0)),
      total_bs: redondear(quedaron.reduce((t, c) => t + Number(c.monto_total_bs), 0)),
    });
  }

  return {
    cierres: [...cierres.values()].sort((a, b) => b.fecha_cierre.getTime() - a.fecha_cierre.getTime()),
    sin_cerrar: sinCerrar,
  };
}

/** Los últimos cierres, cuando no se busca una fecha */
export const ultimosCierres = (db: Db, usuarioId: number | null) =>
  db.cierreCaja.findMany({
    where: usuarioId === null ? {} : { usuario_id: usuarioId },
    orderBy: { fecha_cierre: 'desc' },
    take: 30,
    include: INCLUIR,
  });
