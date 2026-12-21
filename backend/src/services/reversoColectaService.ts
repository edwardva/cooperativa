// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Reverso de una colecta
// ============================================
//
// No se borra nada: la colecta queda marcada y cada servicio recibe su
// movimiento espejo. Lo usan el reverso de un cobro y el de un pago masivo,
// que deshace los cobros de todos sus socios.

import type { Request } from 'express';
import type { Prisma, PrismaClient } from '@prisma/client';
import { ConflictError } from '../middleware/errorHandler';
import { semanaActual } from '../utils/calendarioSemanal';
import { semanasSinPagoDerivadas } from './coberturaService';
import { redondear } from './cobroSemanalService';
import { sincronizarCuotas } from './abonosPrestamoService';
import { registrarAuditoria } from './auditoriaService';

export type ColectaConDetalles = Prisma.ColectaGetPayload<{ include: { detalles: true } }>;

/** Lo que ya entró en un cierre de caja no se reversa: ese cierre quedaría mintiendo */
export const exigirSinCierre = async (
  db: PrismaClient | Prisma.TransactionClient,
  usuarioId: number,
  desde: Date,
  que: string
): Promise<void> => {
  const cierre = await db.cierreCaja.findFirst({
    where: { usuario_id: usuarioId, fecha_cierre: { gte: desde } },
    orderBy: { fecha_cierre: 'asc' },
  });
  if (cierre) {
    throw new ConflictError(
      `${que} ya está en el cierre de caja #${cierre.id} ` +
        `del ${cierre.fecha_cierre.toLocaleDateString('es-VE')}. ` +
        'Reversar descuadraría ese cierre; corresponde un ajuste contable.'
    );
  }
};

/** Quien llama ya bloqueó al socio y comprobó que la colecta sigue vigente */
export const deshacerColecta = async (
  tx: Prisma.TransactionClient,
  colecta: ColectaConDetalles,
  motivo: string,
  req: Request
): Promise<void> => {
  const tasa = Number(colecta.tasa_cambio);
  const actual = semanaActual();

  for (const detalle of colecta.detalles) {
    const montoUsd = Number(detalle.monto_usd);
    const montoBs = Number(detalle.monto_bs);
    if (!detalle.referencia_id) continue;

    if (detalle.servicio === 'ahorro') {
      const cuenta = await tx.cuentaAhorro.findUnique({ where: { id: detalle.referencia_id } });
      if (!cuenta) continue;

      const saldoAnterior = Number(cuenta.saldo_usd);
      const saldoNuevo = redondear(saldoAnterior - montoUsd);
      // Se devuelven exactamente los bolivares que entraron, no su
      // equivalente recalculado con la tasa (ver el deposito)
      const saldoNuevoBs = redondear(Number(cuenta.saldo_bs) - montoBs);

      await tx.movimientoAhorro.create({
        data: {
          cuenta_id: cuenta.id,
          tipo_movimiento: 'retiro',
          monto_usd: montoUsd,
          monto_bs: montoBs,
          tasa_cambio: tasa,
          saldo_anterior_usd: saldoAnterior,
          saldo_nuevo_usd: saldoNuevo,
          saldo_nuevo_bs: saldoNuevoBs,
          concepto: `Reverso de colecta #${colecta.id}: ${motivo}`,
          referencia: `REV-${colecta.id}`,
        },
      });

      await tx.cuentaAhorro.update({
        where: { id: cuenta.id },
        data: { saldo_usd: saldoNuevo, saldo_bs: saldoNuevoBs },
      });
    } else if (detalle.servicio === 'prestamo') {
      // El cliente pidió expresamente poder reversar abonos a préstamo
      // (req. 6). Antes el reverso de la colecta los dejaba aplicados.
      const prestamo = await tx.prestamo.findUnique({ where: { id: detalle.referencia_id } });
      if (!prestamo) continue;

      // Se busca el abono de ESTA colecta, no "el último": entremedio puede
      // haber habido otro abono desde el módulo de préstamos.
      const abono = await tx.abonoPrestamo.findFirst({
        where: { prestamo_id: prestamo.id, colecta_id: colecta.id, reversado: false },
      });
      if (!abono) continue;

      // Los fiadores ya liberados siguen liberados (confirmado por la cooperativa)
      await tx.abonoPrestamo.update({
        where: { id: abono.id },
        data: {
          reversado: true,
          fecha_reverso: new Date(),
          motivo_reverso: motivo,
          reversado_por: req.user!.userId,
        },
      });

      // La tasa del abono, no la de la colecta: esa puede ser la de la semana
      const tasa = Number(abono.tasa_cambio);

      // Se devuelve cada saldo a lo que era: capital, interés y mora
      const capital = redondear(
        Number(prestamo.saldo_capital_usd) + Number(abono.aplicado_capital_usd)
      );
      const interes = redondear(
        Number(prestamo.saldo_interes_usd) + Number(abono.aplicado_interes_usd)
      );
      const mora = redondear(Number(prestamo.saldo_mora_usd) + Number(abono.aplicado_mora_usd));

      // Fecha del último abono: la del abono vigente anterior, si queda alguno
      const anterior = await tx.abonoPrestamo.findFirst({
        where: { prestamo_id: prestamo.id, reversado: false, id: { not: abono.id } },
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
          // Si el abono lo había saldado, vuelve a estar activo
          ...(prestamo.estado === 'saldado' ? { estado: 'activo' as const } : {}),
        },
      });

      await sincronizarCuotas(tx, prestamo.id);
    } else if (detalle.servicio === 'funeraria' || detalle.servicio === 'salud') {
      // La cobertura anterior viene GUARDADA en el detalle: se devuelve
      // exactamente adonde estaba. Antes se buscaba "el último movimiento
      // del acuerdo", que podía ser el de otra operación posterior.
      const semanas = detalle.semanas ?? 0;
      const coberturaAntes =
        detalle.cobertura_ano_antes !== null && detalle.cobertura_semana_antes !== null
          ? { ano: detalle.cobertura_ano_antes, semana: detalle.cobertura_semana_antes }
          : null;

      const datosReverso = {
        acuerdo_id: detalle.referencia_id,
        tipo_movimiento: 'reverso',
        monto_usd: montoUsd,
        monto_bs: montoBs,
        tasa_cambio: tasa,
        semanas_pagadas: -semanas,
        ano_cobertura: coberturaAntes?.ano ?? null,
        semana_cobertura: coberturaAntes?.semana ?? null,
        concepto: `Reverso de colecta #${colecta.id}: ${motivo}`,
      };

      // Si el cobro había reactivado un acuerdo suspendido, el reverso lo
      // vuelve a dejar suspendido desde la misma fecha (10/11)
      const resuspender = detalle.fecha_suspension_antes
        ? { estado: 'suspendido' as const, fecha_suspension: detalle.fecha_suspension_antes }
        : {};

      // Datos viejos sin cobertura guardada: se cae al cálculo por contador
      const datosAcuerdo = coberturaAntes
        ? {
            ano_pagado_hasta: coberturaAntes.ano,
            semana_pagada_hasta: coberturaAntes.semana,
            semanas_sin_pago: semanasSinPagoDerivadas(coberturaAntes, actual),
          }
        : null;

      if (detalle.servicio === 'funeraria') {
        const acuerdo = await tx.acuerdoFuneraria.findUnique({ where: { id: detalle.referencia_id } });
        if (!acuerdo) continue;
        await tx.movimientoFuneraria.create({
          data: {
            ...datosReverso,
            fecha_suspension: detalle.fecha_suspension_antes ?? (acuerdo.estado === 'suspendido' ? acuerdo.fecha_suspension : null),
          },
        });

        // El pago original se marca: sin esto seguiría contando como
        // vigente y el "último pago" del socio tomaría un cobro deshecho.
        await tx.movimientoFuneraria.updateMany({
          where: { colecta_id: colecta.id, acuerdo_id: acuerdo.id, tipo_movimiento: 'pago' },
          data: { reversado: true },
        });

        // La fecha del último pago también retrocede: la del último pago
        // que siga vigente, o ninguna si este era el primero.
        const previo = await tx.movimientoFuneraria.findFirst({
          where: { acuerdo_id: acuerdo.id, tipo_movimiento: 'pago', reversado: false },
          orderBy: { fecha_movimiento: 'desc' },
          select: { fecha_movimiento: true },
        });

        await tx.acuerdoFuneraria.update({
          where: { id: acuerdo.id },
          data: {
            ...(datosAcuerdo ?? { semanas_sin_pago: acuerdo.semanas_sin_pago + semanas }),
            ...(semanas > 0 ? { fecha_ultimo_pago: previo?.fecha_movimiento ?? null } : {}),
            ...resuspender,
          },
        });
      } else {
        const acuerdo = await tx.acuerdoSalud.findUnique({ where: { id: detalle.referencia_id } });
        if (!acuerdo) continue;
        await tx.movimientoSalud.create({
          data: {
            ...datosReverso,
            fecha_suspension: detalle.fecha_suspension_antes ?? (acuerdo.estado === 'suspendido' ? acuerdo.fecha_suspension : null),
          },
        });

        await tx.movimientoSalud.updateMany({
          where: { colecta_id: colecta.id, acuerdo_id: acuerdo.id, tipo_movimiento: 'pago' },
          data: { reversado: true },
        });

        const previo = await tx.movimientoSalud.findFirst({
          where: { acuerdo_id: acuerdo.id, tipo_movimiento: 'pago', reversado: false },
          orderBy: { fecha_movimiento: 'desc' },
          select: { fecha_movimiento: true },
        });

        await tx.acuerdoSalud.update({
          where: { id: acuerdo.id },
          data: {
            ...(datosAcuerdo ?? { semanas_sin_pago: acuerdo.semanas_sin_pago + semanas }),
            ...(semanas > 0 ? { fecha_ultimo_pago: previo?.fecha_movimiento ?? null } : {}),
            ...resuspender,
          },
        });
      }
    }
  }

  await tx.colecta.update({
    where: { id: colecta.id },
    data: {
      reversada: true,
      fecha_reverso: new Date(),
      motivo_reverso: motivo,
      reversada_por: req.user!.userId,
    },
  });

  await registrarAuditoria(tx, {
    req,
    accion: 'REVERSAR_COLECTA',
    modulo: 'colecta',
    registro_id: colecta.id,
    antes: { monto_total_usd: colecta.monto_total_usd },
    despues: { motivo: motivo },
  });
};
