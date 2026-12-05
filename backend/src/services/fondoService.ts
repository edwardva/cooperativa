// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Fondo de los trabajadores de El Triunfo
// ============================================
//
// Reglas confirmadas por la cooperativa el 24/10:
//
//   - Es un fondo COMÚN de todos los trabajadores: cualquiera puede pedir.
//   - Entra lo que se consigue (ventas de pollo, queso, chucherías...). No hay
//     cuota fija ni saldo de arranque.
//   - Sale como AYUDA, que no se devuelve. El fondo cubre el porcentaje del
//     concepto (p. ej. lentes 70 %) y el resto lo pone el trabajador.
//   - Sin topes. Lo autoriza el cajero que atiende; queda el registro de quién
//     se lo llevó, el motivo y el monto.
//   - En bolívares; el dólar va al lado sólo como referencia.
//   - Familiares: padres, cónyuge e hijos, sin límite de edad, y uno puede
//     estar en el fondo de dos trabajadores.
//
// Saldo = ingresos − egresos (sin los reversados). Un egreso nunca deja el
// fondo en negativo: se valida con el fondo bloqueado.

import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { BadRequestError, NotFoundError } from '../middleware/errorHandler';
import { redondear } from './cobroSemanalService';
import { resolverTasa } from './tasaCambioService';
import { aplicarAbono, deshacerAbono } from './abonosPrestamoService';
import { ponerInteresAlDia, saldosAlDia } from './interesPrestamoService';
import { bloquearSocio } from '../utils/bloqueos';

type Tx = Prisma.TransactionClient;

/** Sectores de los trabajadores de El Triunfo. Falta confirmar el "código diferente" */
export const CLAVE_SECTORES_TRABAJADORES = 'FONDO_SECTORES_TRABAJADORES';
const SECTORES_TRABAJADORES_POR_DEFECTO = '01-06';

export const sectoresTrabajadores = async (): Promise<string[]> => {
  const p = await prisma.parametroSistema.findUnique({ where: { clave: CLAVE_SECTORES_TRABAJADORES } });
  return (p?.valor ?? SECTORES_TRABAJADORES_POR_DEFECTO)
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);
};

/** Deja creado el parámetro, para que se vea y se edite en Parámetros */
export const sembrarParametroFondo = async (): Promise<void> => {
  await prisma.parametroSistema.upsert({
    where: { clave: CLAVE_SECTORES_TRABAJADORES },
    update: {},
    create: {
      clave: CLAVE_SECTORES_TRABAJADORES,
      valor: SECTORES_TRABAJADORES_POR_DEFECTO,
      descripcion:
        'Códigos de sector, separados por coma, de los trabajadores de El Triunfo. El Fondo avisa si el socio no está en uno de ellos.',
      tipo_dato: 'string',
    },
  });
};

/** Dos egresos a la vez no pueden leer el mismo saldo y dejarlo en negativo */
const bloquearFondo = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('fondo_trabajadores'))`;

export const saldoDelFondo = async (db: Tx | typeof prisma = prisma) => {
  const grupos = await db.fondoMovimiento.groupBy({
    by: ['tipo'],
    where: { reversado: false },
    _sum: { monto_bs: true, monto_usd: true },
  });
  const suma = (tipo: 'ingreso' | 'egreso', campo: 'monto_bs' | 'monto_usd') =>
    Number(grupos.find((g) => g.tipo === tipo)?._sum[campo] ?? 0);
  return {
    ingresos_bs: redondear(suma('ingreso', 'monto_bs')),
    egresos_bs: redondear(suma('egreso', 'monto_bs')),
    saldo_bs: redondear(suma('ingreso', 'monto_bs') - suma('egreso', 'monto_bs')),
  };
};

export const registrarIngreso = async (
  tx: Tx,
  datos: {
    conceptoId: number;
    montoBs: number;
    descripcion?: string | null;
    entregadoPor?: string | null;
    referencia?: string | null;
    usuarioId: number;
  }
) => {
  const concepto = await tx.fondoConcepto.findUnique({ where: { id: datos.conceptoId } });
  if (!concepto || concepto.tipo !== 'ingreso' || !concepto.activo) {
    throw new BadRequestError('Elija un concepto de ingreso activo');
  }
  if (!(datos.montoBs > 0)) throw new BadRequestError('Indique el monto en bolívares');
  const { tasa } = await resolverTasa();
  await bloquearFondo(tx);
  return tx.fondoMovimiento.create({
    data: {
      tipo: 'ingreso',
      concepto_id: concepto.id,
      descripcion: datos.descripcion?.trim() || null,
      monto_bs: redondear(datos.montoBs),
      monto_usd: redondear(datos.montoBs / tasa),
      tasa_cambio: tasa,
      entregado_por: datos.entregadoPor?.trim() || null,
      referencia: datos.referencia?.trim() || null,
      usuario_id: datos.usuarioId,
    },
    include: { concepto: true },
  });
};

/**
 * Un aporte del fondo. Con el gasto total y el porcentaje del concepto se
 * calcula lo que pone el fondo y lo que pone el trabajador.
 *
 * El porcentaje es SIEMPRE el del concepto (28/11): antes el cajero podía
 * escribir otro, y la cooperativa pidió quitarlo porque cada quien busca
 * sacar lo máximo del fondo. Sólo para trabajadores de El Triunfo.
 */
export const registrarEgreso = async (
  tx: Tx,
  datos: {
    conceptoId: number;
    socioId: number;
    beneficiarioId?: number | null;
    gastoTotalBs: number;
    descripcion: string;
    usuarioId: number;
    /** N° de la factura (04/12) */
    facturaNumero?: string | null;
  }
) => {
  const concepto = await tx.fondoConcepto.findUnique({ where: { id: datos.conceptoId } });
  if (!concepto || concepto.tipo !== 'egreso' || !concepto.activo) {
    throw new BadRequestError('Elija un concepto de gasto activo');
  }
  const socio = await tx.socio.findUnique({
    where: { id: datos.socioId },
    select: { id: true, estado: true, codigo_socio: true, es_trabajador_triunfo: true },
  });
  if (!socio) throw new NotFoundError('Socio no encontrado');
  if (socio.estado === 'retirado') throw new BadRequestError(`El socio ${socio.codigo_socio} está retirado`);
  if (!socio.es_trabajador_triunfo) {
    throw new BadRequestError(
      `El socio ${socio.codigo_socio} no está marcado como trabajador de El Triunfo en su ficha; el fondo sólo da aportes a sus trabajadores`
    );
  }

  if (datos.beneficiarioId) {
    const b = await tx.fondoBeneficiario.findUnique({ where: { id: datos.beneficiarioId } });
    if (!b || b.socio_id !== socio.id || !b.activo) {
      throw new BadRequestError('Ese familiar no está registrado en el fondo de este trabajador');
    }
  }
  if (!(datos.gastoTotalBs > 0)) throw new BadRequestError('Indique el monto total del gasto en bolívares');
  if (!datos.descripcion?.trim()) throw new BadRequestError('Escriba el motivo del aporte');

  const porcentaje = concepto.porcentaje !== null ? Number(concepto.porcentaje) : 100;
  if (porcentaje <= 0 || porcentaje > 100) throw new BadRequestError('El porcentaje debe estar entre 1 y 100');

  const montoFondo = redondear((datos.gastoTotalBs * porcentaje) / 100);
  const { tasa } = await resolverTasa();

  await bloquearFondo(tx);
  const { saldo_bs } = await saldoDelFondo(tx);
  if (montoFondo > saldo_bs) {
    throw new BadRequestError(
      `El fondo no alcanza: tiene Bs ${saldo_bs.toLocaleString('es-VE', { minimumFractionDigits: 2 })} y el aporte es de Bs ${montoFondo.toLocaleString('es-VE', { minimumFractionDigits: 2 })}`
    );
  }

  return tx.fondoMovimiento.create({
    data: {
      tipo: 'egreso',
      concepto_id: concepto.id,
      descripcion: datos.descripcion.trim(),
      monto_bs: montoFondo,
      monto_usd: redondear(montoFondo / tasa),
      tasa_cambio: tasa,
      socio_id: socio.id,
      beneficiario_id: datos.beneficiarioId ?? null,
      gasto_total_bs: redondear(datos.gastoTotalBs),
      porcentaje,
      a_cargo_socio_bs: redondear(datos.gastoTotalBs - montoFondo),
      factura_numero: datos.facturaNumero?.trim() || null,
      usuario_id: datos.usuarioId,
    },
    include: {
      concepto: true,
      socio: { select: { codigo_socio: true, cedula: true, nombre: true, apellido: true } },
      beneficiario: true,
    },
  });
};

const PRESTAMO_ABIERTO = ['activo', 'moroso'] as const;

/**
 * Préstamo de gastos médicos (o medicamentos) que el trabajador tiene abierto,
 * con lo que debe hoy. Al registrar el aporte por sus facturas, el reintegro
 * se le abona a ese préstamo y así lo salda para poder sacar otro (05/12).
 */
export const prestamoParaReintegro = async (db: Tx | typeof prisma, socioId: number) => {
  const p = await db.prestamo.findFirst({
    where: { socio_id: socioId, estado: { in: [...PRESTAMO_ABIERTO] }, tipo_prestamo: { trabajador_sin_fianza: true } },
    include: { tipo_prestamo: { select: { nombre: true } } },
    orderBy: { id: 'asc' },
  });
  if (!p) return null;
  const s = saldosAlDia(p);
  return {
    id: p.id,
    numero_prestamo: p.numero_prestamo,
    tipo: p.tipo_prestamo.nombre,
    deuda_usd: redondear(s.deuda_total_usd + Number(p.saldo_mora_usd)),
  };
};

/**
 * Abona el reintegro de un aporte al préstamo de gastos médicos del trabajador.
 * Se abona hasta lo que debe; si el reintegro es mayor, el resto se le entrega.
 */
const abonarReintegro = async (
  tx: Tx,
  datos: { socioId: number; prestamoId: number; grupoId: number; totalBs: number; tasa: number; usuarioId: number }
) => {
  await bloquearSocio(tx, datos.socioId);
  const previo = await tx.prestamo.findUnique({
    where: { id: datos.prestamoId },
    include: { tipo_prestamo: { select: { trabajador_sin_fianza: true, nombre: true } } },
  });
  if (!previo || previo.socio_id !== datos.socioId) {
    throw new BadRequestError('Ese préstamo no es de este trabajador');
  }
  if (!previo.tipo_prestamo.trabajador_sin_fianza) {
    throw new BadRequestError(`El reintegro sólo se abona a gastos médicos o medicamentos, no a ${previo.tipo_prestamo.nombre}`);
  }
  if (!(PRESTAMO_ABIERTO as readonly string[]).includes(previo.estado)) {
    throw new BadRequestError(`El préstamo ${previo.numero_prestamo} está ${previo.estado}: no se le puede abonar`);
  }
  // El interés corre por día: con él al día se sabe cuánto debe hoy
  await ponerInteresAlDia(tx, previo);
  const prestamo = await tx.prestamo.findUniqueOrThrow({ where: { id: datos.prestamoId } });
  const deuda = redondear(
    Number(prestamo.saldo_capital_usd) + Number(prestamo.saldo_interes_usd) + Number(prestamo.saldo_mora_usd)
  );
  const montoUsd = Math.min(redondear(datos.totalBs / datos.tasa), deuda);
  if (!(montoUsd > 0)) return null;
  const r = await aplicarAbono(tx, prestamo, {
    montoUsd,
    tasa: datos.tasa,
    concepto: `Reintegro del Fondo de trabajadores (aporte #${datos.grupoId})`,
    usuarioId: datos.usuarioId,
    cajaId: null,
    fondoGrupoId: datos.grupoId,
  });
  const abonoBs = Number(r.abono.monto_bs);
  return {
    prestamo_id: prestamo.id,
    numero_prestamo: prestamo.numero_prestamo,
    abono_id: r.abono.id,
    monto_usd: montoUsd,
    monto_bs: abonoBs,
    saldado: r.saldado,
    // Lo que sobra del reintegro después de saldar la deuda se le entrega. Sin
    // saldar no sobra nada: la diferencia sería sólo el redondeo del cambio.
    entregar_bs: r.saldado ? redondear(Math.max(datos.totalBs - abonoBs, 0)) : 0,
  };
};

/**
 * Un aporte con varios ítems (04/12): cada factura con su concepto y su
 * porcentaje. Cada ítem queda como un movimiento (así los reportes por
 * concepto siguen cuadrando) y todos comparten grupo_id, el id del primero.
 * Va entero o no va: si el fondo no alcanza para uno, no se registra ninguno.
 */
export const registrarAporte = async (
  tx: Tx,
  datos: {
    socioId: number;
    beneficiarioId?: number | null;
    descripcion: string;
    usuarioId: number;
    items: { conceptoId: number; gastoBs: number; facturaNumero?: string | null }[];
    /** Préstamo de gastos médicos al que se abona el reintegro (05/12) */
    abonarPrestamoId?: number | null;
  }
) => {
  if (datos.items.length === 0) throw new BadRequestError('Agregue al menos un ítem al aporte');
  const ids: number[] = [];
  for (const item of datos.items) {
    const m = await registrarEgreso(tx, {
      conceptoId: item.conceptoId,
      socioId: datos.socioId,
      beneficiarioId: datos.beneficiarioId,
      gastoTotalBs: item.gastoBs,
      facturaNumero: item.facturaNumero,
      descripcion: datos.descripcion,
      usuarioId: datos.usuarioId,
    });
    ids.push(m.id);
  }
  await tx.fondoMovimiento.updateMany({ where: { id: { in: ids } }, data: { grupo_id: ids[0]! } });
  const items = await tx.fondoMovimiento.findMany({
    where: { id: { in: ids } },
    orderBy: { id: 'asc' },
    include: {
      concepto: true,
      socio: { select: { id: true, codigo_socio: true, cedula: true, nombre: true, apellido: true } },
      beneficiario: true,
    },
  });
  const abono = datos.abonarPrestamoId
    ? await abonarReintegro(tx, {
        socioId: datos.socioId,
        prestamoId: datos.abonarPrestamoId,
        grupoId: ids[0]!,
        totalBs: redondear(items.reduce((a, i) => a + Number(i.monto_bs), 0)),
        tasa: Number(items[0]!.tasa_cambio),
        usuarioId: datos.usuarioId,
      })
    : null;
  return { items, abono };
};

/**
 * Deshace un movimiento. Un ingreso no se reversa si con eso el fondo queda en
 * negativo: ya se gastó. Un ítem de un aporte se reversa con todo su aporte.
 */
export const reversarMovimiento = async (tx: Tx, id: number, motivo: string, usuarioId: number) => {
  await bloquearFondo(tx);
  const m = await tx.fondoMovimiento.findUnique({ where: { id } });
  if (!m) throw new NotFoundError('Movimiento no encontrado');
  if (m.reversado) throw new BadRequestError('Ese movimiento ya fue reversado');
  if (m.tipo === 'ingreso') {
    const { saldo_bs } = await saldoDelFondo(tx);
    if (Number(m.monto_bs) > saldo_bs) {
      throw new BadRequestError('No se puede reversar ese ingreso: el fondo quedaría en negativo porque ya se usó');
    }
  }
  const datos = { reversado: true, fecha_reverso: new Date(), motivo_reverso: motivo, reversado_por: usuarioId };
  if (m.grupo_id) {
    await tx.fondoMovimiento.updateMany({ where: { grupo_id: m.grupo_id, reversado: false }, data: datos });
    const prestamos = await reversarReintegro(tx, m.grupo_id, motivo, usuarioId);
    return { movimiento: await tx.fondoMovimiento.findUniqueOrThrow({ where: { id } }), prestamos };
  }
  return { movimiento: await tx.fondoMovimiento.update({ where: { id }, data: datos }), prestamos: [] as number[] };
};

/**
 * Si el aporte se había abonado a un préstamo, el abono se reversa con él y la
 * deuda vuelve (05/12). Devuelve los préstamos tocados, para ponerlos al día.
 */
const reversarReintegro = async (tx: Tx, grupoId: number, motivo: string, usuarioId: number): Promise<number[]> => {
  const abonos = await tx.abonoPrestamo.findMany({ where: { fondo_grupo_id: grupoId, reversado: false } });
  for (const abono of abonos) {
    const previo = await tx.prestamo.findUniqueOrThrow({ where: { id: abono.prestamo_id }, select: { socio_id: true } });
    await bloquearSocio(tx, previo.socio_id);
    const prestamo = await tx.prestamo.findUniqueOrThrow({ where: { id: abono.prestamo_id } });
    if (prestamo.estado === 'cancelado') {
      throw new BadRequestError(`El préstamo ${prestamo.numero_prestamo} está cancelado: no se le puede quitar el reintegro`);
    }
    if (prestamo.estado === 'saldado') {
      // Reabrirlo le dejaría dos abiertos de la misma categoría
      const otro = await tx.prestamo.findFirst({
        where: {
          socio_id: prestamo.socio_id,
          tipo_prestamo_id: prestamo.tipo_prestamo_id,
          id: { not: prestamo.id },
          estado: { in: ['solicitado', 'aprobado', 'activo', 'moroso'] },
        },
        select: { numero_prestamo: true },
      });
      if (otro) {
        throw new BadRequestError(
          `Este aporte saldó el préstamo ${prestamo.numero_prestamo} y el trabajador ya sacó el ${otro.numero_prestamo}. ` +
            'Reversarlo le dejaría dos préstamos abiertos de la misma categoría.'
        );
      }
    }
    await deshacerAbono(tx, prestamo, abono, `Reverso del aporte del Fondo: ${motivo}`, usuarioId);
  }
  return abonos.map((a) => a.prestamo_id);
};
