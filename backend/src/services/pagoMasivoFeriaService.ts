// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Pago masivo de salud de una feria
// ============================================
//
// Pedido de la cooperativa (15/12): "cuando damos pago masivo no me los agrupa,
// no está actualizando". La feria le descuenta la salud a sus socios
// trabajadores y le paga a la cooperativa todo junto. En el sistema actual es
// "Gen. Pago Ferias" (salud/pagos.php → graba_colecta_global.php): se elige la
// ubicación (Feria del Este 50-00, del Centro 51-00, Ruiz Pineda 52-00, ...),
// la semana y el año hasta los que se paga, el documento y el monto, y quedan
// pagados los contratos de salud de todos los socios de esa ubicación.
//
// Aquí igual, mejorado:
//   - Antes de confirmar se ve a quién se le paga, agrupado por socio, con lo
//     que debe cada acuerdo hasta esa semana y el total esperado.
//   - Cada socio queda con su propia colecta (detalle, movimiento de salud y
//     cobertura adelantada), así el reverso, los reportes, el cierre de caja y
//     la conciliación lo tratan como cualquier cobro.
//   - Todo en una transacción: o se paga a todos o a ninguno.
//   - Un acuerdo que ya cubre esa semana no se vuelve a cobrar: repetir el pago
//     por error no paga dos veces.

import type { Prisma, PrismaClient } from '@prisma/client';
import { redondear } from './cobroSemanalService';
import { coberturaDe, semanasSinPagoDerivadas } from './coberturaService';
import type { TarifasColecta } from './tarifasService';
import { etiquetaFeria } from './trabajadoresService';
import {
  diferenciaSemanas,
  formatearPeriodo,
  normalizarPeriodo,
  rangoDeSemana,
  semanaActual,
  sumarSemanas,
  type Periodo,
} from '../utils/calendarioSemanal';

/** El concepto que lleva cada cobro del pago; la referencia puede llegar después */
export const conceptoPagoMasivo = (
  ubicacion: { codigo: string; nombre: string; direccion: string | null },
  hasta: Periodo,
  documento: string | null
): string =>
  `Pago masivo ${ubicacion.codigo} ${etiquetaFeria(ubicacion)} hasta ${formatearPeriodo(hasta)}` +
  (documento ? ` · Doc. ${documento}` : '');

type Db = PrismaClient | Prisma.TransactionClient;

export interface AcuerdoAPagar {
  acuerdo_id: number;
  numero_acuerdo: string | null;
  beneficiario: string;
  estado: string;
  /** Hasta dónde estaba pagado antes de este pago */
  cobertura: Periodo | null;
  cobertura_texto: string;
  /** Último día de esa semana, AAAA-MM-DD */
  cobertura_fecha: string | null;
  /** Semanas que faltan hasta la semana elegida (0 = ya la cubre) */
  semanas: number;
  tarifa_usd: number;
  monto_usd: number;
}

export interface SocioAPagar {
  socio_id: number;
  codigo_socio: string;
  cedula: string;
  nombre: string;
  acuerdos: AcuerdoAPagar[];
  semanas: number;
  monto_usd: number;
}

export interface PreviaPagoMasivo {
  hasta: Periodo;
  hasta_texto: string;
  tarifa_salud_usd: number;
  socios: SocioAPagar[];
  /** Socios activos de la ubicación sin acuerdo de salud activo o suspendido */
  socios_sin_salud: number;
  resumen: {
    socios: number;
    acuerdos: number;
    semanas: number;
    monto_usd: number;
  };
}

/**
 * A quién se le paga y cuánto, hasta la semana elegida. Se usa igual para la
 * vista previa y, dentro de la transacción, para registrar: el backend nunca
 * confía en lo que calculó la pantalla.
 */
export async function previaPagoMasivo(
  db: Db,
  opciones: { ubicacionId: number; hasta: Periodo; tarifas: TarifasColecta; actual?: Periodo }
): Promise<PreviaPagoMasivo> {
  const actual = opciones.actual ?? semanaActual();
  const hasta = normalizarPeriodo(opciones.hasta);

  const socios = await db.socio.findMany({
    where: { ubicacion_id: opciones.ubicacionId, estado: 'activo' },
    orderBy: [{ apellido: 'asc' }, { nombre: 'asc' }],
    select: {
      id: true,
      codigo_socio: true,
      cedula: true,
      nombre: true,
      apellido: true,
      beneficiarios: {
        select: {
          nombre: true,
          apellido: true,
          acuerdos_salud: {
            // Los suspendidos también: la feria paga y, al ponerse al día,
            // se reactivan como en Colecta
            where: { estado: { in: ['activo', 'suspendido'] } },
            include: { tipo_acuerdo: { select: { monto_usd: true } } },
            orderBy: { id: 'asc' },
          },
        },
      },
    },
  });

  let sinSalud = 0;
  const filas: SocioAPagar[] = [];
  for (const s of socios) {
    const acuerdos: AcuerdoAPagar[] = [];
    for (const b of s.beneficiarios) {
      for (const a of b.acuerdos_salud) {
        const cobertura = coberturaDe(a, actual);
        const semanas = cobertura ? Math.max(0, diferenciaSemanas(cobertura, hasta)) : 0;
        // La tarifa general de salud manda; la del plan es sólo respaldo (igual que Colecta)
        const tarifa = opciones.tarifas.salud_usd > 0 ? opciones.tarifas.salud_usd : Number(a.tipo_acuerdo.monto_usd);
        acuerdos.push({
          acuerdo_id: a.id,
          numero_acuerdo: a.numero_acuerdo,
          beneficiario: `${b.nombre} ${b.apellido}`.trim(),
          estado: a.estado,
          cobertura,
          cobertura_texto: formatearPeriodo(cobertura),
          cobertura_fecha: cobertura ? rangoDeSemana(cobertura).fin : null,
          semanas,
          tarifa_usd: tarifa,
          monto_usd: redondear(semanas * tarifa),
        });
      }
    }
    if (acuerdos.length === 0) {
      sinSalud++;
      continue;
    }
    filas.push({
      socio_id: s.id,
      codigo_socio: s.codigo_socio,
      cedula: s.cedula,
      nombre: `${s.apellido} ${s.nombre}`.trim(),
      acuerdos,
      semanas: acuerdos.reduce((t, a) => t + a.semanas, 0),
      monto_usd: redondear(acuerdos.reduce((t, a) => t + a.monto_usd, 0)),
    });
  }

  const conPago = filas.filter((f) => f.semanas > 0);
  return {
    hasta,
    hasta_texto: formatearPeriodo(hasta),
    tarifa_salud_usd: opciones.tarifas.salud_usd,
    socios: filas,
    socios_sin_salud: sinSalud,
    resumen: {
      socios: conPago.length,
      acuerdos: conPago.reduce((t, f) => t + f.acuerdos.filter((a) => a.semanas > 0).length, 0),
      semanas: conPago.reduce((t, f) => t + f.semanas, 0),
      monto_usd: redondear(conPago.reduce((t, f) => t + f.monto_usd, 0)),
    },
  };
}

/**
 * Bs del pago: cada renglón se redondea por separado, igual que lo guarda cada
 * colecta, para que la vista previa, el encabezado y la caja den lo mismo.
 */
export function montoBsDePrevia(previa: PreviaPagoMasivo, tasa: number): number {
  let total = 0;
  for (const s of previa.socios) {
    for (const a of s.acuerdos) if (a.semanas > 0) total += redondear(redondear(a.monto_usd) * tasa);
  }
  return redondear(total);
}

/**
 * Aplica el pago de UN socio: su colecta, un detalle y un movimiento por
 * acuerdo, y la cobertura adelantada hasta la semana elegida. Es la misma
 * escritura que hace Colecta para un renglón de salud, para que el reverso
 * de la colecta lo deshaga igual.
 */
export async function aplicarPagoDeSocio(
  tx: Prisma.TransactionClient,
  opciones: {
    socio: SocioAPagar;
    pagoMasivoId: number;
    ubicacionId: number;
    usuarioId: number;
    cajaId: number | null;
    tasa: number;
    semanaColectaId: number | null;
    tarifas: TarifasColecta;
    documento: string | null;
    concepto: string;
    actual?: Periodo;
  }
): Promise<{ colecta_id: number }> {
  const actual = opciones.actual ?? semanaActual();
  const { socio, tasa } = opciones;
  const acuerdos = socio.acuerdos.filter((a) => a.semanas > 0);

  const renglones = acuerdos.map((a) => {
    const montoUsd = redondear(a.monto_usd);
    return { a, montoUsd, montoBs: redondear(montoUsd * tasa) };
  });
  const totalUsd = redondear(renglones.reduce((t, r) => t + r.montoUsd, 0));
  const totalBs = redondear(renglones.reduce((t, r) => t + r.montoBs, 0));

  // Movimiento N° del socio hoy (el socio ya está bloqueado por quien llama)
  const inicioDia = new Date();
  inicioDia.setHours(0, 0, 0, 0);
  const numeroDelDia =
    (await tx.colecta.count({ where: { socio_id: socio.socio_id, fecha_colecta: { gte: inicioDia } } })) + 1;

  const colecta = await tx.colecta.create({
    data: {
      socio_id: socio.socio_id,
      usuario_id: opciones.usuarioId,
      semana_colecta_id: opciones.semanaColectaId,
      numero_del_dia: numeroDelDia,
      semanas_cobradas: Math.max(...acuerdos.map((a) => a.semanas)),
      referencia: opciones.documento,
      ubicacion_id: opciones.ubicacionId,
      canal: 'presencial',
      caja_id: opciones.cajaId,
      monto_total_usd: totalUsd,
      monto_total_bs: totalBs,
      tasa_cambio: tasa,
      tarifa_ahorro_usd: opciones.tarifas.ahorro_usd,
      tarifa_funeraria_usd: opciones.tarifas.funeraria_usd,
      tarifa_salud_usd: opciones.tarifas.salud_usd,
      observaciones: opciones.concepto,
      pago_masivo_id: opciones.pagoMasivoId,
    },
  });

  for (const { a, montoUsd, montoBs } of renglones) {
    // Se relee dentro de la transacción, con el socio ya bloqueado
    const acuerdo = await tx.acuerdoSalud.findUniqueOrThrow({ where: { id: a.acuerdo_id } });
    const antes = coberturaDe(acuerdo, actual);
    if (!antes) continue;
    const despues = sumarSemanas(antes, a.semanas);
    const restantes = semanasSinPagoDerivadas(despues, actual);
    const reactivar = acuerdo.estado === 'suspendido' && restantes === 0;
    const quedoSuspendido =
      acuerdo.estado === 'suspendido' && !reactivar ? (acuerdo.fecha_suspension ?? new Date()) : null;

    await tx.movimientoSalud.create({
      data: {
        acuerdo_id: acuerdo.id,
        tipo_movimiento: 'pago',
        monto_usd: montoUsd,
        monto_bs: montoBs,
        tasa_cambio: tasa,
        semanas_pagadas: a.semanas,
        ano_cobertura: despues.ano,
        semana_cobertura: despues.semana,
        colecta_id: colecta.id,
        concepto: opciones.concepto,
        fecha_suspension: quedoSuspendido,
        ubicacion_id: opciones.ubicacionId,
      },
    });
    await tx.acuerdoSalud.update({
      where: { id: acuerdo.id },
      data: {
        semanas_sin_pago: restantes,
        ano_pagado_hasta: despues.ano,
        semana_pagada_hasta: despues.semana,
        fecha_ultimo_pago: new Date(),
        ...(reactivar ? { estado: 'activo' as const, fecha_suspension: null } : {}),
      },
    });
    await tx.detalleColecta.create({
      data: {
        colecta_id: colecta.id,
        servicio: 'salud',
        referencia_id: acuerdo.id,
        monto_usd: montoUsd,
        monto_bs: montoBs,
        semanas: a.semanas,
        tarifa_unitaria_usd: a.tarifa_usd,
        cobertura_ano_antes: antes.ano,
        cobertura_semana_antes: antes.semana,
        cobertura_ano_despues: despues.ano,
        cobertura_semana_despues: despues.semana,
        fecha_suspension_antes: acuerdo.estado === 'suspendido' ? (acuerdo.fecha_suspension ?? new Date()) : null,
        concepto: opciones.concepto,
      },
    });
  }

  return { colecta_id: colecta.id };
}
