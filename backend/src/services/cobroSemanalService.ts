// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Paquete semanal de la colecta
// ============================================
//
// Requisitos 1 y 2 de la reunión.
//
// La regla que el cliente repitió: la colecta semanal es UN paquete. El cajero
// escribe cuántas semanas paga el socio y el sistema calcula el importe de todo
// lo que tiene contratado más el ahorro obligatorio:
//
//   - con funeraria y salud  ->  ahorro + funeraria + salud
//   - con un solo servicio   ->  ahorro + ese servicio
//
//   "No permitir seleccionar únicamente uno de los servicios contratados para
//    pagar esa semana."
//
// Las tarifas NO se editan aquí: vienen de parámetros y llegan a la pantalla
// como sólo lectura. Lo único que el cajero decide es la cantidad de semanas.

import { aplicarPago, calcularSituacion, type SituacionServicio } from './coberturaService';
import type { TarifasColecta } from './tarifasService';
import {
  type Periodo,
  diferenciaSemanas,
  formatearPeriodo,
  rangoDeSemana,
  semanaDeFecha,
} from '../utils/calendarioSemanal';

/** Redondeo a céntimos, el mismo criterio en todo el módulo de colecta. */
export const redondear = (valor: number): number => Math.round(valor * 100) / 100;

/**
 * Bolívares de cada renglón en dólares, de forma que SUMEN el total en dólares
 * por la tasa.
 *
 * Redondear cada renglón por su lado inventaba un céntimo: 0,03 + 0,75 + 0,96 a
 * 939,56 daba 1.634,84 en Colecta y 1.634,83 (1,74 x 939,56) en Parámetros
 * (17/12). Se redondea el acumulado, así que cada renglón se mueve a lo sumo un
 * céntimo y el total queda exacto. Lo usan el cálculo previo y el cobro.
 */
export function repartirBs(montosUsd: number[], tasa: number): number[] {
  let acumuladoUsd = 0;
  let acumuladoBs = 0;
  return montosUsd.map((usd) => {
    acumuladoUsd = redondear(acumuladoUsd + usd);
    const hasta = redondear(acumuladoUsd * tasa);
    const bs = redondear(hasta - acumuladoBs);
    acumuladoBs = hasta;
    return bs;
  });
}

export type ServicioColecta = 'ahorro' | 'funeraria' | 'salud';

/** Un acuerdo cobrable, ya resuelto desde la base. */
export interface AcuerdoCobrable {
  servicio: 'funeraria' | 'salud';
  referencia_id: number;
  titulo: string;
  detalle: string;
  numero_acuerdo: string | null;
  /** Tarifa propia del plan; si es 0 se usa la tarifa general del parámetro */
  monto_plan_usd: number;
  situacion: SituacionServicio;
}

/** Un renglón del paquete: qué se cobra, por cuántas semanas y a qué tarifa. */
export interface RenglonPaquete {
  servicio: ServicioColecta;
  referencia_id: number;
  titulo: string;
  semanas: number;
  tarifa_unitaria_usd: number;
  monto_usd: number;
  monto_bs: number;
  /** Cobertura del acuerdo antes y después de este renglón */
  cobertura_antes: Periodo | null;
  cobertura_despues: Periodo | null;
}

export interface PaqueteSemanal {
  semanas: number;
  tasa: number;
  renglones: RenglonPaquete[];
  totales: {
    ahorro_usd: number;
    funeraria_usd: number;
    salud_usd: number;
    total_usd: number;
    ahorro_bs: number;
    funeraria_bs: number;
    salud_bs: number;
    total_bs: number;
  };
  /** Cosas que el cajero debe ver pero que no impiden cobrar */
  advertencias: string[];
}

/**
 * Tarifa semanal que aplica a un acuerdo.
 *
 * Manda la tarifa GENERAL del parámetro. La cooperativa cobra una sola cuota
 * por servicio. Funeraria la multiplica por la cantidad de acuerdos del socio
 * (`bs_fun` x `nu_fun` en el sistema actual); salud NO: es una cuota por grupo
 * familiar, sin importar cuántas personas tenga (ver `armarPaquete`).
 *
 * El `monto_usd` del tipo de acuerdo queda como respaldo, por si el parámetro
 * llegara vacío o en cero. Antes tenía precedencia, y eso cobraba de más: el
 * catálogo trae valores de relleno (USD 5,00 en funeraria) frente a los USD
 * 0,75 que cobra la cooperativa de verdad.
 */
export function tarifaDeAcuerdo(acuerdo: AcuerdoCobrable, tarifas: TarifasColecta): number {
  const general = acuerdo.servicio === 'funeraria' ? tarifas.funeraria_usd : tarifas.salud_usd;
  if (general > 0) return general;
  return acuerdo.monto_plan_usd;
}

/**
 * Semanas que se sugieren cobrar para dejar al socio al día.
 *
 * Es el mayor atraso entre sus servicios: pagar menos dejaría alguno atrasado y
 * pagar esa cantidad los pone a todos al corriente.
 */
export function semanasParaPonerseAlDia(acuerdos: AcuerdoCobrable[]): number {
  return Math.max(0, ...acuerdos.map((a) => a.situacion.semanas_pendientes));
}

/**
 * Semanas que la cooperativa da por "nuevo" a un socio inscrito: dentro de este
 * margen, y sin ningún cobro todavía, su primer cobro sigue la regla del socio
 * nuevo. El margen deja fuera a los socios migrados del sistema viejo, que
 * tampoco tienen cobros en este sistema pero no son nuevos.
 */
export const SEMANAS_SOCIO_NUEVO = 8;

/**
 * Mínimo de semanas del primer cobro de un socio nuevo, o 0 si no aplica.
 *
 * Regla de la cooperativa (15/12): la semana va de lunes a domingo, y al socio
 * NUEVO se le cobra la semana en curso, aunque haya abierto el expediente un
 * viernes, más al menos una semana adicional. Si ya debe más de la semana en
 * curso, se suma una a lo que debe.
 */
export function semanasMinimasSocioNuevo(opciones: {
  fechaInscripcion: Date | null;
  tieneCobros: boolean;
  pendientes: number;
  actual: Periodo;
}): number {
  const { fechaInscripcion, tieneCobros, pendientes, actual } = opciones;
  if (tieneCobros || !fechaInscripcion) return 0;
  // Es una fecha sin hora (medianoche UTC): se toma el día tal cual, sin zona
  const inscripcion = semanaDeFecha(
    new Date(fechaInscripcion.getUTCFullYear(), fechaInscripcion.getUTCMonth(), fechaInscripcion.getUTCDate())
  );
  if (diferenciaSemanas(inscripcion, actual) > SEMANAS_SOCIO_NUEVO) return 0;
  return Math.max(pendientes, 1) + 1;
}

/**
 * Arma el paquete de cobro.
 *
 * `semanas` es el driver único: multiplica por igual el ahorro y cada servicio
 * contratado. No se calcula un subtotal por semana adeudada — el cliente pidió
 * expresamente un resumen por servicio, no una fila por semana.
 */
export function armarPaquete(opciones: {
  semanas: number;
  acuerdos: AcuerdoCobrable[];
  tarifas: TarifasColecta;
  tasa: number;
  /** Cuenta que recibe el ahorro obligatorio; sin ella no se cobra ahorro */
  cuentaAhorroId: number | null;
  /** Ahorro voluntario que el socio agrega en el mismo cobro, en dólares */
  ahorroAdicionalUsd?: number;
  /**
   * El mismo ahorro voluntario, en bolívares. Es lo que escribe el cajero en
   * `Adic:` (como en el sistema actual). Se lleva tal cual al renglón: pasarlo
   * a dólares con dos decimales y volver a bolívares lo movería varios Bs.
   */
  ahorroAdicionalBs?: number;
}): PaqueteSemanal {
  const { semanas, acuerdos, tarifas, tasa, cuentaAhorroId } = opciones;
  const adicionalBs = redondear(Math.max(0, opciones.ahorroAdicionalBs ?? 0));
  const ahorroAdicional =
    adicionalBs > 0 && tasa > 0
      ? redondear(adicionalBs / tasa)
      : redondear(Math.max(0, opciones.ahorroAdicionalUsd ?? 0));

  const renglones: RenglonPaquete[] = [];
  const advertencias: string[] = [];

  // --- Ahorro obligatorio: va siempre que el socio tenga cuenta ---
  const ahorroObligatorio = redondear(tarifas.ahorro_usd * semanas);
  const montoAhorro = redondear(ahorroObligatorio + ahorroAdicional);
  const montoAhorroBs =
    adicionalBs > 0
      ? redondear(redondear(ahorroObligatorio * tasa) + adicionalBs)
      : redondear(montoAhorro * tasa);

  if (cuentaAhorroId === null) {
    if (ahorroObligatorio > 0) {
      advertencias.push(
        'El socio no tiene cuenta de ahorro activa: no se cobra el ahorro obligatorio'
      );
    }
  } else if (montoAhorro > 0 || montoAhorroBs > 0) {
    renglones.push({
      servicio: 'ahorro',
      referencia_id: cuentaAhorroId,
      titulo:
        semanas === 0
          ? 'Ahorro adicional'
          : ahorroAdicional > 0 || adicionalBs > 0
            ? 'Ahorro obligatorio + adicional'
            : 'Ahorro obligatorio',
      semanas,
      tarifa_unitaria_usd: tarifas.ahorro_usd,
      monto_usd: montoAhorro,
      monto_bs: montoAhorroBs,
      cobertura_antes: null,
      cobertura_despues: null,
    });
  }

  // --- Servicios contratados: todos, no una selección ---
  //
  // Salud se cobra POR CONTRATO (número de acuerdo), no por persona
  // (observación de la cooperativa, 03/11: "es 0,96 $ por el grupo
  // familiar"). En la base hay una fila por persona del contrato: con 8
  // personas y 3 semanas son 0,96 x 3, no 8 x 0,96 x 3. La tarifa va en la
  // primera persona de cada contrato; las demás siguen en el paquete con
  // monto 0 para que su cobertura avance igual.
  //
  // Quien tiene DOS contratos de salud paga 0,96 por cada uno, como funeraria
  // paga 0,75 por cada contrato (confirmado el 08/11: "tienes que multiplicar
  // el 0,96 de cada contrato y el 0,75 de cada contrato").
  //
  // Con 0 semanas no va ningún servicio: es un depósito de ahorro adicional en
  // Bs sin cobro de semanas (observación de la cooperativa, 07/11).
  const contratosSaludCobrados = new Set<string>();
  for (const acuerdo of semanas > 0 ? acuerdos : []) {
    const tarifaBase = tarifaDeAcuerdo(acuerdo, tarifas);
    // Sin número de acuerdo no se puede saber con quién comparte: va solo
    const contrato = acuerdo.numero_acuerdo ?? `sin-numero-${acuerdo.referencia_id}`;
    const yaCobrado = acuerdo.servicio === 'salud' && contratosSaludCobrados.has(contrato);
    const tarifa = yaCobrado ? 0 : tarifaBase;
    if (acuerdo.servicio === 'salud') contratosSaludCobrados.add(contrato);
    const monto = redondear(tarifa * semanas);
    const antes = acuerdo.situacion.cobertura;

    renglones.push({
      servicio: acuerdo.servicio,
      referencia_id: acuerdo.referencia_id,
      titulo: acuerdo.titulo,
      semanas,
      tarifa_unitaria_usd: tarifa,
      monto_usd: monto,
      monto_bs: redondear(monto * tasa),
      cobertura_antes: antes,
      // Adonde queda la cobertura si se cobra este renglon. El cruce de anio
      // sale solo: es una suma sobre el calendario, no sobre el numero de semana.
      cobertura_despues: antes ? aplicarPago(antes, semanas) : null,
    });
  }

  // --- Advertencia de adelanto ---
  // Confirmado por la cooperativa: se pagan todas las semanas atrasadas y se
  // adelantan hasta 10. Pasarse se rechaza (BLOQUEAR_ADELANTO_EXCEDIDO en 1).
  const pendientes = semanasParaPonerseAlDia(acuerdos);
  const adelantadas = Math.max(0, semanas - pendientes);
  if (adelantadas > tarifas.max_semanas_adelanto) {
    advertencias.push(
      `Se están adelantando ${adelantadas} semanas y la política admite ` +
        `${tarifas.max_semanas_adelanto} (${pendientes} pendiente(s) + ` +
        `${tarifas.max_semanas_adelanto} adelantadas = ` +
        `${pendientes + tarifas.max_semanas_adelanto} semanas)`
    );
  }

  const sumar = (servicio: ServicioColecta, campo: 'monto_usd' | 'monto_bs'): number =>
    redondear(renglones.filter((r) => r.servicio === servicio).reduce((a, r) => a + r[campo], 0));

  // Los Bs de todo lo semanal se reparten juntos para que el total no gane ni
  // pierda un céntimo. El adicional va aparte: son bolívares exactos.
  const llevaAhorro = renglones[0]?.servicio === 'ahorro';
  const bs = repartirBs(
    renglones.map((r, i) => (i === 0 && llevaAhorro && adicionalBs > 0 ? ahorroObligatorio : r.monto_usd)),
    tasa
  );
  renglones.forEach((r, i) => {
    r.monto_bs = redondear(bs[i]! + (i === 0 && llevaAhorro ? adicionalBs : 0));
  });

  const totalUsd = redondear(renglones.reduce((a, r) => a + r.monto_usd, 0));

  return {
    semanas,
    tasa,
    renglones,
    totales: {
      ahorro_usd: sumar('ahorro', 'monto_usd'),
      funeraria_usd: sumar('funeraria', 'monto_usd'),
      salud_usd: sumar('salud', 'monto_usd'),
      total_usd: totalUsd,
      ahorro_bs: sumar('ahorro', 'monto_bs'),
      funeraria_bs: sumar('funeraria', 'monto_bs'),
      salud_bs: sumar('salud', 'monto_bs'),
      // Suma de los renglones en Bs, no total_usd * tasa: el ahorro adicional
      // viene en bolívares exactos y así el total coincide con lo cobrado
      total_bs: redondear(renglones.reduce((a, r) => a + r.monto_bs, 0)),
    },
    advertencias,
  };
}

// ============================================
// INTEGRIDAD DEL PAQUETE
// ============================================

export interface ProblemaIntegridad {
  codigo: 'SERVICIO_FALTANTE' | 'ADELANTO_EXCEDIDO' | 'SEMANAS_DISPARES';
  mensaje: string;
}

/**
 * Comprueba que lo que llega a cobrarse sea un paquete completo.
 *
 * Es una validación de BACKEND a propósito: la pantalla ya no deja armar un
 * cobro parcial, pero la regla es del negocio y no puede depender de que el
 * cliente HTTP se porte bien.
 */
export function validarIntegridadDelPaquete(opciones: {
  /** Acuerdos vigentes del socio */
  acuerdosDelSocio: AcuerdoCobrable[];
  /** Renglones de servicio que llegaron a cobrar, sin contar reintegros */
  cobrados: { servicio: 'funeraria' | 'salud'; referencia_id: number; semanas: number }[];
  tarifas: TarifasColecta;
  semanasSolicitadas: number;
}): ProblemaIntegridad[] {
  const { acuerdosDelSocio, cobrados, tarifas, semanasSolicitadas } = opciones;
  const problemas: ProblemaIntegridad[] = [];

  // Si no se cobra ningún servicio, no hay paquete que validar: puede ser un
  // depósito de ahorro suelto o un abono a préstamo, que son voluntarios.
  if (cobrados.length === 0) return problemas;

  const cobradosIds = new Set(cobrados.map((c) => `${c.servicio}-${c.referencia_id}`));

  // Un acuerdo suspendido puede quedar fuera: reactivarlo es otra decisión
  const exigibles = acuerdosDelSocio.filter((a) => a.situacion.estado_registrado === 'activo');

  const faltantes = exigibles.filter((a) => !cobradosIds.has(`${a.servicio}-${a.referencia_id}`));
  if (faltantes.length > 0) {
    const nombres = faltantes.map((f) => `${f.servicio} (${f.detalle})`).join(', ');
    problemas.push({
      codigo: 'SERVICIO_FALTANTE',
      mensaje:
        `El socio tiene contratado ${nombres} y no se está cobrando. ` +
        'Los servicios contratados se pagan juntos en la colecta semanal.',
    });
  }

  // Todos los renglones de servicio cubren las mismas semanas
  const dispares = cobrados.filter((c) => c.semanas !== semanasSolicitadas);
  if (dispares.length > 0) {
    problemas.push({
      codigo: 'SEMANAS_DISPARES',
      mensaje: `Todos los servicios deben cubrir las mismas ${semanasSolicitadas} semana(s) del cobro`,
    });
  }

  // Adelanto por encima de la política: sólo bloquea si está configurado así
  if (tarifas.bloquear_adelanto_excedido) {
    const pendientes = semanasParaPonerseAlDia(acuerdosDelSocio);
    const adelantadas = Math.max(0, semanasSolicitadas - pendientes);
    if (adelantadas > tarifas.max_semanas_adelanto) {
      problemas.push({
        codigo: 'ADELANTO_EXCEDIDO',
        mensaje:
          `No se pueden adelantar ${adelantadas} semanas: la política admite ` +
          `${tarifas.max_semanas_adelanto}`,
      });
    }
  }

  return problemas;
}

/**
 * Resumen por servicio para la cabecera del socio.
 *
 * "Mostrar un resumen por servicio, aunque existan varias semanas pendientes.
 *  No es necesario generar una fila por cada semana adeudada."
 */
export function resumirServicio(acuerdo: AcuerdoCobrable, tarifas: TarifasColecta) {
  const tarifa = tarifaDeAcuerdo(acuerdo, tarifas);
  const s = acuerdo.situacion;

  return {
    servicio: acuerdo.servicio,
    referencia_id: acuerdo.referencia_id,
    titulo: acuerdo.titulo,
    detalle: acuerdo.detalle,
    numero_acuerdo: acuerdo.numero_acuerdo,
    tarifa_semanal_usd: tarifa,
    // Los dos datos que el cliente pidió no confundir
    fecha_ultimo_pago: s.fecha_ultimo_pago,
    pagado_hasta: s.cobertura,
    pagado_hasta_texto: formatearPeriodo(s.cobertura),
    // El sistema actual muestra la semana Y la fecha hasta la que cubre
    // ("Sem 35 / 2026" junto a "Hasta 30/08/2026"). Son el mismo dato dicho de
    // dos formas, y el personal usa las dos: la semana para el calculo y la
    // fecha para explicarsela al socio.
    pagado_hasta_fecha: s.cobertura ? rangoDeSemana(s.cobertura).fin : null,
    semanas_pendientes: s.semanas_pendientes,
    semanas_adelantadas: s.semanas_adelantadas,
    estado: s.estado_registrado,
    estado_calculado: s.estado_calculado,
    requiere_revision: s.requiere_revision,
    // Lo que costaría ponerse al día ahora mismo
    monto_al_dia_usd: redondear(tarifa * s.semanas_pendientes),
  };
}

export { calcularSituacion };
