// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Cartera de préstamos
// ============================================
//
// Reemplaza los cuatro listados del sistema viejo (Por Cobrar, Cobrados,
// Morosos, Emitidos) con una sola consulta filtrada por vista. La usan la
// pantalla de préstamos y el reporte exportable (RF-REP-06), así los dos
// muestran las mismas cifras.

import { type Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { redondear } from './cobroSemanalService';

export const VISTAS_CARTERA = {
  // Los que esperan la reunión de los martes para entregarse
  solicitudes: 'En solicitud',
  por_cobrar: 'Por cobrar',
  morosos: 'Morosos (vencidos)',
  cobrados: 'Cobrados',
  emitidos: 'Todos los emitidos',
} as const;

export type VistaCartera = keyof typeof VISTAS_CARTERA;

const FILTROS: Record<VistaCartera, Prisma.PrestamoWhereInput> = {
  solicitudes: { estado: { in: ['solicitado', 'aprobado'] } },
  por_cobrar: { estado: { in: ['activo', 'moroso'] } },
  morosos: { estado: 'moroso' },
  cobrados: { estado: 'saldado' },
  emitidos: {},
};

/** Rango de días AAAA-MM-DD; cualquiera de los dos puede faltar */
export interface RangoDias {
  desde?: string;
  hasta?: string;
}

const inicioDia = (dia: string) => new Date(`${dia}T00:00:00.000-04:00`);
const finDia = (dia: string) => new Date(`${dia}T23:59:59.999-04:00`);

/**
 * La fecha que le importa a cada vista: cuándo se solicitó, cuándo se terminó
 * de pagar (su último abono) o cuándo se otorgó.
 */
const filtroFecha = (vista: VistaCartera, { desde, hasta }: RangoDias): Prisma.PrestamoWhereInput => {
  if (!desde && !hasta) return {};
  // Columnas de sólo fecha: se comparan en UTC
  const dia = {
    ...(desde ? { gte: new Date(`${desde}T00:00:00Z`) } : {}),
    ...(hasta ? { lte: new Date(`${hasta}T00:00:00Z`) } : {}),
  };
  if (vista === 'solicitudes') return { fecha_solicitud: dia };
  if (vista !== 'cobrados') return { fecha_desembolso: dia };
  return {
    AND: [
      {
        abonos: {
          some: {
            reversado: false,
            fecha_abono: { ...(desde ? { gte: inicioDia(desde) } : {}), ...(hasta ? { lte: finDia(hasta) } : {}) },
          },
        },
      },
      ...(hasta ? [{ abonos: { none: { reversado: false, fecha_abono: { gt: finDia(hasta) } } } }] : []),
    ],
  };
};

export const carteraPrestamos = async (vistaPedida: string, rango: RangoDias = {}) => {
  const vista: VistaCartera = vistaPedida in FILTROS ? (vistaPedida as VistaCartera) : 'por_cobrar';

  const prestamos = await prisma.prestamo.findMany({
    where: { ...FILTROS[vista], ...filtroFecha(vista, rango) },
    orderBy: { fecha_desembolso: 'desc' },
    include: {
      socio: { select: { codigo_socio: true, cedula: true, nombre: true, apellido: true, telefono: true } },
      tipo_prestamo: { select: { codigo: true, nombre: true } },
      plan_pagos: { select: { estado: true } },
    },
  });

  const filas = prestamos.map((p) => {
    const vencidas = p.plan_pagos.filter((c) => c.estado === 'vencida').length;
    const pagadas = p.plan_pagos.filter((c) => c.estado === 'pagada').length;
    return {
      id: p.id,
      numero_prestamo: p.numero_prestamo,
      codigo_socio: p.socio.codigo_socio,
      cedula: p.socio.cedula,
      socio: `${p.socio.apellido}, ${p.socio.nombre}`,
      telefono: p.socio.telefono,
      tipo: p.tipo_prestamo.nombre,
      monto_original_usd: Number(p.monto_original_usd),
      saldo_capital_usd: Number(p.saldo_capital_usd),
      saldo_interes_usd: Number(p.saldo_interes_usd),
      saldo_mora_usd: Number(p.saldo_mora_usd),
      deuda_total_usd: redondear(
        Number(p.saldo_capital_usd) + Number(p.saldo_interes_usd) + Number(p.saldo_mora_usd)
      ),
      cuotas_pagadas: pagadas,
      cuotas_vencidas: vencidas,
      cuotas_totales: p.plan_pagos.length,
      estado: p.estado,
      fecha_desembolso: p.fecha_desembolso,
      fecha_vencimiento: p.fecha_vencimiento,
    };
  });

  return {
    vista,
    filas,
    resumen: {
      cantidad: filas.length,
      otorgado_usd: redondear(filas.reduce((a, f) => a + f.monto_original_usd, 0)),
      por_cobrar_usd: redondear(filas.reduce((a, f) => a + f.deuda_total_usd, 0)),
      mora_usd: redondear(filas.reduce((a, f) => a + f.saldo_mora_usd, 0)),
      cuotas_pendientes: filas.reduce((a, f) => a + (f.cuotas_totales - f.cuotas_pagadas), 0),
    },
  };
};

/**
 * Los abonos cobrados entre dos días, con cuánto fue a capital, interés y mora.
 * Los reversados no salen: ese dinero no se recibió. El reintegro del Fondo de
 * trabajadores paga el préstamo pero no entra por caja, así que se totaliza aparte.
 */
export const cobrosPrestamos = async (desde: string, hasta: string) => {
  const abonos = await prisma.abonoPrestamo.findMany({
    where: { reversado: false, fecha_abono: { gte: inicioDia(desde), lte: finDia(hasta) } },
    orderBy: [{ fecha_abono: 'asc' }, { id: 'asc' }],
    include: {
      usuario: { select: { username: true, nombre_completo: true } },
      prestamo: {
        select: {
          numero_prestamo: true,
          tipo_prestamo: { select: { nombre: true } },
          socio: { select: { codigo_socio: true, cedula: true, nombre: true, apellido: true } },
        },
      },
    },
  });

  // Los abonos de la colecta no llevan usuario: quien cobró está en la colecta
  const idsColecta = [...new Set(abonos.map((a) => a.colecta_id).filter((x): x is number => x !== null))];
  const colectas = idsColecta.length
    ? await prisma.colecta.findMany({
        where: { id: { in: idsColecta } },
        select: { id: true, usuario: { select: { username: true, nombre_completo: true } } },
      })
    : [];
  const cajeroDeColecta = new Map(colectas.map((c) => [c.id, c.usuario.nombre_completo || c.usuario.username]));

  const filas = abonos.map((a) => ({
    id: a.id,
    prestamo_id: a.prestamo_id,
    fecha: a.fecha_abono,
    numero_prestamo: a.prestamo.numero_prestamo,
    tipo: a.prestamo.tipo_prestamo.nombre,
    codigo_socio: a.prestamo.socio.codigo_socio,
    cedula: a.prestamo.socio.cedula,
    socio: `${a.prestamo.socio.apellido}, ${a.prestamo.socio.nombre}`,
    colecta_id: a.colecta_id,
    origen: a.fondo_grupo_id !== null ? ('fondo' as const) : a.colecta_id !== null ? ('colecta' as const) : ('prestamos' as const),
    cajero: a.colecta_id !== null
      ? (cajeroDeColecta.get(a.colecta_id) ?? '')
      : (a.usuario?.nombre_completo || a.usuario?.username || ''),
    capital_bs: Number(a.aplicado_capital_bs),
    interes_bs: Number(a.aplicado_interes_bs),
    mora_bs: Number(a.aplicado_mora_bs),
    monto_bs: Number(a.monto_bs),
    capital_usd: Number(a.aplicado_capital_usd),
    interes_usd: Number(a.aplicado_interes_usd),
    mora_usd: Number(a.aplicado_mora_usd),
    monto_usd: Number(a.monto_usd),
  }));

  return { desde, hasta, filas };
};
