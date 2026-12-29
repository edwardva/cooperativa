// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Montos de los socios trabajadores de El Triunfo (29/12)
// ============================================
//
// El ahorro y la bonificación (aval de retiro) de los trabajadores de El
// Triunfo los lleva contabilidad: nadie los deposita por caja. La cooperativa
// pregunta allá cuánto tiene cada uno y lo escribe aquí, para ver al dar un
// préstamo o cuando alguien se retira qué tiene, qué está avalando y qué debe.
//
// El saldo escrito entra como un movimiento de la cuenta con canal
// "contabilidad": la libreta y el historial lo muestran, pero no es dinero
// recibido en caja y no aparece en sus resúmenes.

import type { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { BadRequestError, NotFoundError } from '../middleware/errorHandler';
import { registrarAuditoria } from './auditoriaService';
import { avalRetiroDeSocio } from './avalRetiroService';
import { resolverTasa } from './tasaCambioService';
import { bloquearSocio } from '../utils/bloqueos';
import type { Request } from 'express';

export const CANAL_CONTABILIDAD = 'contabilidad';

const redondear = (v: number) => Math.round(v * 100) / 100;
const ABIERTOS = ['solicitado', 'aprobado', 'activo', 'moroso'] as const;

const cuentasDe = (socioId: number) =>
  prisma.cuentaAhorro.findMany({
    where: { socio_id: socioId, estado: true },
    include: { tipo_cuenta: { select: { nombre: true, moneda: true } } },
    orderBy: { id: 'asc' },
  });

type CuentaConTipo = Awaited<ReturnType<typeof cuentasDe>>[number];

/** En la moneda de la cuenta: es la que guarda su saldo real */
const formatearCuenta = (c: CuentaConTipo) => {
  const bs = c.tipo_cuenta.moneda === 'bs';
  const saldo = Number(bs ? c.saldo_bs : c.saldo_usd);
  const bloqueado = Number(bs ? c.monto_bloqueado_bs : c.monto_bloqueado_usd);
  return {
    id: c.id,
    numero_cuenta: c.numero_cuenta,
    tipo: c.tipo_cuenta.nombre,
    moneda: c.tipo_cuenta.moneda,
    saldo: redondear(saldo),
    bloqueado: redondear(bloqueado),
    disponible: redondear(Math.max(0, saldo - bloqueado)),
  };
};

/** Lo de un trabajador: cuentas, aval de retiro y lo que debe */
export const montosDeTrabajador = async (socioId: number) => {
  const [socio, cuentas, aval, prestamos, ultimo] = await Promise.all([
    prisma.socio.findUnique({
      where: { id: socioId },
      select: { id: true, codigo_socio: true, cedula: true, nombre: true, apellido: true, estado: true, es_trabajador_triunfo: true, fecha_ingreso_trabajo: true },
    }),
    cuentasDe(socioId),
    avalRetiroDeSocio(prisma, socioId),
    prisma.prestamo.findMany({
      where: { socio_id: socioId, estado: { in: [...ABIERTOS] } },
      select: {
        numero_prestamo: true,
        estado: true,
        saldo_capital_usd: true,
        saldo_interes_usd: true,
        saldo_mora_usd: true,
        garantia_propia_usd: true,
        inicial_ahorro_usd: true,
        tipo_prestamo: { select: { nombre: true } },
      },
      orderBy: { id: 'asc' },
    }),
    prisma.movimientoAhorro.findFirst({
      where: { canal: CANAL_CONTABILIDAD, cuenta: { socio_id: socioId } },
      orderBy: { fecha_movimiento: 'desc' },
      select: { fecha_movimiento: true },
    }),
  ]);
  if (!socio) throw new NotFoundError('Socio no encontrado');
  const formateadas = cuentas.map(formatearCuenta);
  const suma = (moneda: string, campo: 'saldo' | 'bloqueado' | 'disponible') =>
    redondear(formateadas.filter((c) => c.moneda === moneda).reduce((t, c) => t + c[campo], 0));
  const deuda = prestamos.map((p) => ({
    numero_prestamo: p.numero_prestamo,
    tipo: p.tipo_prestamo.nombre,
    estado: p.estado,
    saldo_usd: redondear(Number(p.saldo_capital_usd) + Number(p.saldo_interes_usd) + Number(p.saldo_mora_usd)),
    ahorro_bloqueado_usd: redondear(Number(p.garantia_propia_usd) + Number(p.inicial_ahorro_usd)),
  }));
  return {
    socio_id: socio.id,
    codigo_socio: socio.codigo_socio,
    cedula: socio.cedula,
    nombre: `${socio.apellido} ${socio.nombre}`.trim(),
    estado: socio.estado,
    es_trabajador_triunfo: socio.es_trabajador_triunfo,
    fecha_ingreso_trabajo: socio.fecha_ingreso_trabajo,
    cuentas: formateadas,
    ahorro_bs: { saldo: suma('bs', 'saldo'), bloqueado: suma('bs', 'bloqueado'), disponible: suma('bs', 'disponible') },
    ahorro_usd: { saldo: suma('usd', 'saldo'), bloqueado: suma('usd', 'bloqueado'), disponible: suma('usd', 'disponible') },
    aval: { acumulado_usd: aval.acumulado_usd, bloqueado_usd: aval.bloqueado_usd, disponible_usd: aval.disponible_usd, actualizado_at: aval.actualizado_at },
    prestamos: deuda,
    deuda_usd: redondear(deuda.reduce((t, p) => t + p.saldo_usd, 0)),
    actualizado_contabilidad_at: ultimo?.fecha_movimiento ?? null,
  };
};

/** Todos los socios marcados como trabajadores de El Triunfo */
export const montosTriunfo = async () => {
  const socios = await prisma.socio.findMany({
    where: { es_trabajador_triunfo: true },
    select: { id: true },
    orderBy: [{ apellido: 'asc' }, { nombre: 'asc' }],
  });
  const filas = [];
  for (const s of socios) filas.push(await montosDeTrabajador(s.id));
  return filas;
};

export interface MontosEscritos {
  cuentas: { cuenta_id: number; saldo: number }[];
  aval_retiro_usd?: number | null;
  nota?: string | null;
}

/**
 * Pone lo que informó contabilidad. Cada cuenta queda con el saldo escrito
 * (en su moneda) por medio de un movimiento por la diferencia; el aval de
 * retiro, con el acumulado escrito. Nunca por debajo de lo bloqueado.
 */
export const actualizarMontosTriunfo = async (socioId: number, datos: MontosEscritos, req: Request) => {
  const socio = await prisma.socio.findUnique({ where: { id: socioId } });
  if (!socio) throw new NotFoundError('Socio no encontrado');
  if (!socio.es_trabajador_triunfo) {
    throw new BadRequestError('Sólo se escriben los montos de los socios trabajadores de El Triunfo');
  }
  const { tasa } = await resolverTasa();
  if (!(tasa > 0)) throw new BadRequestError('No hay tasa de cambio: cárguela en Parámetros');
  const concepto = `Saldo según contabilidad${datos.nota?.trim() ? `: ${datos.nota.trim()}` : ''}`;

  await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    await bloquearSocio(tx, socioId);
    const cambios: Record<string, unknown>[] = [];

    for (const escrito of datos.cuentas) {
      const cuenta = await tx.cuentaAhorro.findUnique({ where: { id: escrito.cuenta_id }, include: { tipo_cuenta: true } });
      if (!cuenta || cuenta.socio_id !== socioId) throw new BadRequestError('Esa cuenta no es de este socio');
      if (!cuenta.estado) throw new BadRequestError(`La cuenta ${cuenta.numero_cuenta} está inactiva`);
      const bs = cuenta.tipo_cuenta.moneda === 'bs';
      const nuevo = redondear(escrito.saldo);
      const actual = Number(bs ? cuenta.saldo_bs : cuenta.saldo_usd);
      const bloqueado = Number(bs ? cuenta.monto_bloqueado_bs : cuenta.monto_bloqueado_usd);
      const simbolo = bs ? 'Bs ' : '$';
      if (nuevo + 0.009 < bloqueado) {
        throw new BadRequestError(
          `La cuenta ${cuenta.numero_cuenta} tiene ${simbolo}${redondear(bloqueado)} bloqueados por préstamos: ` +
            `el saldo no puede quedar en ${simbolo}${nuevo}`
        );
      }
      const diferencia = redondear(nuevo - actual);
      if (Math.abs(diferencia) < 0.005) continue;
      const montoBs = redondear(Math.abs(bs ? diferencia : diferencia * tasa));
      const montoUsd = redondear(Math.abs(bs ? diferencia / tasa : diferencia));
      const signo = diferencia > 0 ? 1 : -1;
      const saldoUsd = redondear(Number(cuenta.saldo_usd) + signo * montoUsd);
      const saldoBs = redondear(Number(cuenta.saldo_bs) + signo * montoBs);
      await tx.movimientoAhorro.create({
        data: {
          cuenta_id: cuenta.id,
          tipo_movimiento: diferencia > 0 ? 'deposito' : 'retiro',
          monto_usd: montoUsd,
          monto_bs: montoBs,
          tasa_cambio: tasa,
          saldo_anterior_usd: cuenta.saldo_usd,
          saldo_nuevo_usd: saldoUsd,
          saldo_nuevo_bs: saldoBs,
          moneda: bs ? 'BS' : 'USD',
          canal: CANAL_CONTABILIDAD,
          concepto,
          fecha_movimiento: new Date(),
          usuario_id: req.user!.userId,
          caja_id: null,
        },
      });
      // La moneda de la cuenta queda exacta en lo escrito
      await tx.cuentaAhorro.update({
        where: { id: cuenta.id },
        data: bs ? { saldo_bs: nuevo, saldo_usd: saldoUsd } : { saldo_usd: nuevo, saldo_bs: saldoBs },
      });
      cambios.push({ cuenta: cuenta.numero_cuenta, antes: actual, despues: nuevo });
    }

    if (datos.aval_retiro_usd != null) {
      const nuevo = redondear(datos.aval_retiro_usd);
      const { bloqueado_usd } = await avalRetiroDeSocio(tx, socioId);
      if (nuevo + 0.009 < bloqueado_usd) {
        throw new BadRequestError(
          `El aval de retiro tiene $${bloqueado_usd} respaldando préstamos: no puede quedar en $${nuevo}`
        );
      }
      if (Math.abs(nuevo - Number(socio.aval_retiro_usd)) >= 0.005) {
        await tx.socio.update({
          where: { id: socioId },
          data: { aval_retiro_usd: nuevo, aval_retiro_actualizado_at: new Date() },
        });
        cambios.push({ aval_retiro: { antes: Number(socio.aval_retiro_usd), despues: nuevo } });
      }
    }

    if (cambios.length > 0) {
      await registrarAuditoria(tx, {
        req,
        accion: 'MONTOS_CONTABILIDAD',
        modulo: 'trabajadores',
        registro_id: socioId,
        despues: { socio: socio.codigo_socio, nota: datos.nota ?? null, cambios },
      });
    }
  });

  return montosDeTrabajador(socioId);
};
