// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Tarifas y reglas de la colecta
// ============================================
//
// Requisito 2 de la reunión: los importes unitarios NO se editan en la pantalla
// de cobro y NO viven en el código. Vienen de parámetros, porque la cooperativa
// los cambia por acuerdo de asamblea.
//
// Valores de referencia que dio el cliente (a confirmar antes de producción,
// la transcripción tiene cifras con errores):
//
//   Ahorro     USD 0,03 por semana
//   Funeraria  USD 0,75 por semana
//   Salud      USD 0,96 por semana
//
// Se cargan como parámetro editable, nunca como constante.

import { prisma } from '../lib/prisma';
import { logger } from '../utils/logger';

// ============================================
// CLAVES Y VALORES POR DEFECTO
// ============================================

/**
 * Cada regla configurable, con el valor que se usa si el parámetro todavía no
 * está cargado. El sistema nunca se queda sin un valor con el que operar.
 */
export const PARAMETROS_COLECTA = {
  TARIFA_AHORRO_SEMANAL_USD: {
    porDefecto: 0.03,
    descripcion: 'Aporte semanal de ahorro obligatorio, en USD',
  },
  TARIFA_FUNERARIA_SEMANAL_USD: {
    porDefecto: 0.75,
    descripcion: 'Cuota semanal del servicio de funeraria, en USD',
  },
  TARIFA_SALUD_SEMANAL_USD: {
    porDefecto: 0.96,
    descripcion: 'Cuota semanal del servicio de salud, en USD',
  },
  // La escribe la cooperativa cada semana (17/12). En 0 se usa la del día.
  TASA_SEMANAL_USD_BS: {
    porDefecto: 0,
    descripcion:
      'Tasa de la semana (Bs/USD) para cobrar ahorro, funeraria, salud y salud por feria (0 = usar la tasa del día)',
  },
  MAX_SEMANAS_ADELANTO: {
    porDefecto: 10,
    descripcion: 'Semanas que se pueden adelantar antes de advertir al cajero',
  },
  BLOQUEAR_ADELANTO_EXCEDIDO: {
    // Confirmado: se pagan todas las semanas atrasadas y se adelantan hasta 10
    porDefecto: 1,
    descripcion:
      'Si vale 1, pasar del máximo de adelanto se rechaza; si vale 0, sólo se advierte',
  },
  DIAS_ABONO_PRESTAMO: {
    // Confirmado por la cooperativa: "cada 21 dias el socio debe ir a abonar a
    // los prestamos, de lo contrario entra en morosidad"
    porDefecto: 21,
    descripcion: 'Dias que pueden pasar sin abonar a un prestamo antes de caer en morosidad',
  },
  DIAS_AVISO_ABONO_PRESTAMO: {
    // "el mensaje de advertencia se debe mostrar a partir del dia 18 para ir
    // informando": son tres dias de margen para que el socio reaccione
    porDefecto: 18,
    descripcion: 'Dia a partir del cual se avisa al cajero de que el abono esta por vencer',
  },
  SEMANAS_SUSPENSION_FUNERARIA: {
    porDefecto: 6,
    descripcion: 'Semanas de atraso que suspenden el servicio de funeraria',
  },
  SEMANAS_SUSPENSION_SALUD: {
    porDefecto: 6,
    descripcion: 'Semanas de atraso que suspenden el servicio de salud',
  },
  // No son de colecta, pero se siembran y se leen igual. Reglas de la
  // funeraria confirmadas por la cooperativa.
  EDAD_MAXIMA_TITULAR_FUNERARIA: {
    porDefecto: 60,
    descripcion: 'Edad máxima para adquirir la funeraria como titular',
  },
  EDAD_MAXIMA_BENEFICIARIO_FUNERARIA: {
    porDefecto: 75,
    descripcion: 'Edad máxima de un beneficiario de funeraria para disfrutar del servicio (desde 0 años)',
  },
  DIAS_ESPERA_FUNERARIA: {
    porDefecto: 60,
    descripcion: 'Días de espera desde el inicio del acuerdo antes de poder usar la funeraria',
  },
  SEMANAS_ADELANTO_SALUD_FERIA: {
    porDefecto: 10,
    descripcion: 'Semanas que una feria puede pagar por adelantado en el pago de salud',
  },
  // Pedido del 15/10: el socio que no va a ninguna asamblea sectorial del año
  // paga una multa. La cooperativa fija el monto cada año. 0 = sin configurar.
  MULTA_INASISTENCIA_ASAMBLEA_USD: {
    porDefecto: 0,
    descripcion: 'Multa por no asistir a ninguna asamblea sectorial del año, en USD (0 = sin configurar)',
  },
  // En 0 no se puede registrar ningún pago de salud por feria (confirmado: 0,96)
  TARIFA_SALUD_TRABAJADOR_USD: {
    porDefecto: 0,
    descripcion: 'Salud por trabajador y semana que paga la feria, en USD (0 = sin configurar)',
  },
  // Gastos médicos a un socio que no es trabajador (15/12): qué parte del
  // préstamo debe quedar respaldada. Sólo el admin edita Parámetros.
  PORCENTAJE_FIANZA_GASTOS_MEDICOS_SOCIO: {
    porDefecto: 50,
    descripcion:
      'Porcentaje del préstamo de gastos médicos a un socio no trabajador que debe quedar respaldado (ahorro propio + fiadores)',
  },
} as const;

/**
 * Código del tipo de cuenta que recibe el ahorro obligatorio de la colecta.
 *
 * En el sistema viejo es la cuenta `01` (ahorro en bolívares); la `12` es la de
 * divisas y la `02` el acumulado histórico. El cliente todavía debe confirmar
 * cuáles siguen operativos, así que va por parámetro y no fijo en el código.
 */
export const CLAVE_TIPO_CUENTA_AHORRO = 'TIPO_CUENTA_AHORRO_OBLIGATORIO';
const TIPO_CUENTA_AHORRO_POR_DEFECTO = '01';

/**
 * Periodicidad del pago de salud por feria: 'mensual' o 'semanal'. La
 * cooperativa no la confirmó (pendiente 2); mensual es el mínimo que pide el
 * requerimiento. Cada período guardado lleva su tipo, así que cambiarla no
 * altera los pagos ya hechos.
 */
export const CLAVE_PERIODICIDAD_SALUD_FERIA = 'PERIODICIDAD_SALUD_FERIA';

export async function periodicidadSaludFeria(): Promise<'mensual' | 'semanal'> {
  try {
    const p = await prisma.parametroSistema.findUnique({ where: { clave: CLAVE_PERIODICIDAD_SALUD_FERIA } });
    // Confirmado por la cooperativa: la salud de los trabajadores se calcula por semana
    return p?.valor?.trim().toLowerCase() === 'mensual' ? 'mensual' : 'semanal';
  } catch {
    return 'semanal';
  }
}

/**
 * Sectores cuyos socios no pagan el ahorro obligatorio (USD 0,03 por semana)
 * en la colecta: los trabajadores de El Triunfo, sector 01-06. Pedido de la
 * cooperativa el 2026-10-21. Códigos de ubicación separados por coma.
 */
export const CLAVE_SECTORES_SIN_AHORRO = 'SECTORES_SIN_AHORRO_OBLIGATORIO';
const SECTORES_SIN_AHORRO_POR_DEFECTO = '01-06';

export async function sectoresSinAhorroObligatorio(): Promise<string[]> {
  let valor = SECTORES_SIN_AHORRO_POR_DEFECTO;
  try {
    const p = await prisma.parametroSistema.findUnique({ where: { clave: CLAVE_SECTORES_SIN_AHORRO } });
    if (p) valor = p.valor ?? '';
  } catch {
    // Sin parámetro legible vale el de por defecto
  }
  return valor
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);
}

/** Si el socio de esa ubicación queda fuera del ahorro obligatorio */
export const exentoDeAhorroObligatorio = (
  ubicacion: { codigo: string } | null | undefined,
  sectoresExentos: string[]
): boolean => !!ubicacion && sectoresExentos.includes(ubicacion.codigo.trim().toUpperCase());

/** Código del tipo de cuenta donde cae el ahorro obligatorio. */
export async function tipoCuentaAhorroObligatorio(): Promise<string> {
  try {
    const p = await prisma.parametroSistema.findUnique({ where: { clave: CLAVE_TIPO_CUENTA_AHORRO } });
    return p?.valor?.trim() || TIPO_CUENTA_AHORRO_POR_DEFECTO;
  } catch {
    return TIPO_CUENTA_AHORRO_POR_DEFECTO;
  }
}

export type ClaveParametroColecta = keyof typeof PARAMETROS_COLECTA;

// ============================================
// LECTURA
// ============================================

/**
 * Valor numérico de un parámetro. Si falta o está corrupto se usa el valor por
 * defecto y se deja aviso: una tarifa mal cargada no puede detener la caja,
 * pero tampoco puede pasar inadvertida.
 */
export async function leerParametroNumerico(clave: ClaveParametroColecta): Promise<number> {
  const { porDefecto } = PARAMETROS_COLECTA[clave];

  try {
    const parametro = await prisma.parametroSistema.findUnique({ where: { clave } });
    if (!parametro) return porDefecto;

    const valor = Number(parametro.valor);
    if (!isFinite(valor) || valor < 0) {
      logger.warn(`Parámetro ${clave} con valor inválido ("${parametro.valor}"); se usa ${porDefecto}`);
      return porDefecto;
    }
    return valor;
  } catch (error) {
    logger.error(`Error al leer el parámetro ${clave}; se usa ${porDefecto}`, error);
    return porDefecto;
  }
}

/** Las tres tarifas semanales y las reglas de cobro, en una sola lectura. */
export interface TarifasColecta {
  ahorro_usd: number;
  funeraria_usd: number;
  salud_usd: number;
  max_semanas_adelanto: number;
  bloquear_adelanto_excedido: boolean;
  semanas_suspension_funeraria: number;
  semanas_suspension_salud: number;
  /** Dias sin abonar tras los que el socio entra en morosidad */
  dias_abono_prestamo: number;
  /** Dia a partir del cual se avisa, antes de que venza */
  dias_aviso_abono_prestamo: number;
}

export async function obtenerTarifas(): Promise<TarifasColecta> {
  const claves = Object.keys(PARAMETROS_COLECTA) as ClaveParametroColecta[];
  const parametros = await prisma.parametroSistema.findMany({
    where: { clave: { in: claves } },
  });

  const mapa = new Map(parametros.map((p) => [p.clave, p.valor]));

  const leer = (clave: ClaveParametroColecta): number => {
    const crudo = mapa.get(clave);
    if (crudo === undefined) return PARAMETROS_COLECTA[clave].porDefecto;

    const valor = Number(crudo);
    if (!isFinite(valor) || valor < 0) {
      logger.warn(`Parámetro ${clave} con valor inválido ("${crudo}")`);
      return PARAMETROS_COLECTA[clave].porDefecto;
    }
    return valor;
  };

  return {
    ahorro_usd: leer('TARIFA_AHORRO_SEMANAL_USD'),
    funeraria_usd: leer('TARIFA_FUNERARIA_SEMANAL_USD'),
    salud_usd: leer('TARIFA_SALUD_SEMANAL_USD'),
    max_semanas_adelanto: leer('MAX_SEMANAS_ADELANTO'),
    bloquear_adelanto_excedido: leer('BLOQUEAR_ADELANTO_EXCEDIDO') === 1,
    semanas_suspension_funeraria: leer('SEMANAS_SUSPENSION_FUNERARIA'),
    semanas_suspension_salud: leer('SEMANAS_SUSPENSION_SALUD'),
    dias_abono_prestamo: leer('DIAS_ABONO_PRESTAMO'),
    dias_aviso_abono_prestamo: leer('DIAS_AVISO_ABONO_PRESTAMO'),
  };
}

/**
 * Deja creados los parámetros que falten, con su valor por defecto.
 *
 * Se llama al arrancar el servidor: así los valores aparecen en la pantalla de
 * Parámetros y el personal puede ajustarlos sin pedir una carga técnica, que es
 * justo lo que el cliente quiere dejar de necesitar.
 */
export async function sembrarParametrosColecta(): Promise<void> {
  for (const [clave, { porDefecto, descripcion }] of Object.entries(PARAMETROS_COLECTA)) {
    await prisma.parametroSistema.upsert({
      where: { clave },
      // No se pisa lo que la cooperativa haya configurado
      update: {},
      create: { clave, valor: String(porDefecto), descripcion, tipo_dato: 'number' },
    });
  }

  // Suspension automatica: apagada mientras el cliente no confirme cuantas
  // semanas suspenden. El job informa a cuantos alcanzaria sin aplicarlo.
  await prisma.parametroSistema.upsert({
    where: { clave: 'SUSPENSION_AUTOMATICA' },
    update: {},
    create: {
      clave: 'SUSPENSION_AUTOMATICA',
      valor: '0',
      descripcion:
        'Si vale 1, el job semanal suspende los acuerdos que alcancen el umbral de atraso',
      tipo_dato: 'number',
    },
  });

  await prisma.parametroSistema.upsert({
    where: { clave: CLAVE_TIPO_CUENTA_AHORRO },
    update: {},
    create: {
      clave: CLAVE_TIPO_CUENTA_AHORRO,
      valor: TIPO_CUENTA_AHORRO_POR_DEFECTO,
      descripcion: 'Código del tipo de cuenta que recibe el ahorro obligatorio de la colecta',
      tipo_dato: 'string',
    },
  });

  await prisma.parametroSistema.upsert({
    where: { clave: CLAVE_SECTORES_SIN_AHORRO },
    update: {},
    create: {
      clave: CLAVE_SECTORES_SIN_AHORRO,
      valor: SECTORES_SIN_AHORRO_POR_DEFECTO,
      descripcion:
        'Códigos de sector, separados por coma, cuyos socios no pagan el ahorro obligatorio en la colecta (01-06: trabajadores de El Triunfo)',
      tipo_dato: 'string',
    },
  });

  await prisma.parametroSistema.upsert({
    where: { clave: CLAVE_PERIODICIDAD_SALUD_FERIA },
    update: {},
    create: {
      clave: CLAVE_PERIODICIDAD_SALUD_FERIA,
      valor: 'semanal',
      descripcion: "Periodicidad del pago de salud por feria: 'semanal' (confirmada) o 'mensual'",
      tipo_dato: 'string',
    },
  });

  logger.info('Parámetros de colecta verificados');
}

/**
 * Porcentaje de respaldo del préstamo de gastos médicos a un socio que no es
 * trabajador (15/12). Entre 0 y 100: fuera de eso se usa el valor por defecto.
 */
export async function obtenerPorcentajeFianzaGastosMedicos(): Promise<number> {
  const clave = 'PORCENTAJE_FIANZA_GASTOS_MEDICOS_SOCIO';
  const { porDefecto } = PARAMETROS_COLECTA[clave];
  const parametro = await prisma.parametroSistema.findUnique({ where: { clave } });
  if (!parametro) return porDefecto;
  const valor = Number(parametro.valor);
  if (!isFinite(valor) || valor < 0 || valor > 100) {
    logger.warn(`Parámetro ${clave} fuera de rango ("${parametro.valor}"); se usa ${porDefecto}`);
    return porDefecto;
  }
  return valor;
}
