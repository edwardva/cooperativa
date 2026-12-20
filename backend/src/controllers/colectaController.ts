// ============================================
// COOPERATIVA EL TRIUNFO - CONTROLLER
// Colecta (cobro unificado) y cierre de caja
// ============================================
//
// Rediseño respecto al sistema viejo:
//
//   Antes: el cajero entraba por NÚMERO DE CUENTA (01-08-00-121753) en una
//   pantalla por servicio, cada una en un iframe distinto. Un socio que pagaba
//   ahorro + funeraria + salud obligaba a repetir la búsqueda tres veces.
//
//   Ahora: se busca UNA vez por cédula o expediente y se devuelve todo lo
//   cobrable del socio. El cobro se registra en UNA transacción: una Colecta
//   con N detalles, y cada detalle impacta su servicio.

import type { Request, Response } from 'express';
import { Prisma, type IngresoConciliacion } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { z } from 'zod';
import { logger } from '../utils/logger';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../middleware/errorHandler';
import { exigirReversoDelDia } from '../utils/reversoDelDia';
import { normalizarCedula } from '../utils/cedula';
import { distribuirAbono } from '../utils/amortizacion';
import { resolverTasa, resolverTasaSemanal } from '../services/tasaCambioService';
import { tramosPorAno } from '../utils/archivoFuneraria';
import {
  NOMBRE_MEDIO,
  MEDIOS_CONCILIACION,
  desgloseDeColectas,
  ingresosAbiertos,
  monedaDelMedio,
  totalizarFisico,
} from '../services/conciliacionCajaService';
import { movimientosDeCaja, recalcularCierre } from '../services/cierreCajaService';
import { cierreAccesible, exigirJustificacion, MODULO_AUDITORIA_CIERRE } from './cierreCajaController';
import {
  diferenciaSemanas,
  esAnterior,
  formatearPeriodo,
  normalizarPeriodo,
  semanaActual,
  semanasEnAno,
  type Periodo,
} from '../utils/calendarioSemanal';
import {
  aplicarPago,
  calcularSituacion,
  coberturaDe,
  semanasSinPagoDerivadas,
} from '../services/coberturaService';
import {
  armarPaquete,
  repartirBs,
  resumirServicio,
  semanasParaPonerseAlDia,
  semanasMinimasSocioNuevo,
  tarifaDeAcuerdo,
  validarIntegridadDelPaquete,
  type AcuerdoCobrable,
} from '../services/cobroSemanalService';
import { obtenerTarifas, tipoCuentaAhorroObligatorio } from '../services/tarifasService';
import { registrarAuditoria } from '../services/auditoriaService';
import { bloquearSocio, bloquearSocios } from '../utils/bloqueos';
import { aplicarPagoDeSocio, montoBsDePrevia, previaPagoMasivo } from '../services/pagoMasivoFeriaService';
import { etiquetaFeria } from '../services/trabajadoresService';
import {
  ajustarGarantias,
  sincronizarCuotas,
} from '../services/abonosPrestamoService';
import { ponerInteresAlDia, saldosAlDia, usaInteresDiario } from '../services/interesPrestamoService';
import { idsSociosPorTexto } from '../services/busquedaSociosService';
import { fechaDia, hoyDia, textoDia } from '../utils/fechaDia';
import { nombreEnMayusculas } from '../utils/reportes';
import {
  correoConfigurado,
  enviarAvisoReversoEnSegundoPlano,
  enviarDetalleColectaEnSegundoPlano,
} from '../services/correoService';
import { totalesPorDia } from '../services/totalesPorDiaService';

/** Búsqueda por nombre en la caja */
const MINIMO_LETRAS_NOMBRE = 3;
const LIMITE_RESULTADOS = 20;

/**
 * Dias enteros transcurridos desde una fecha, contando por DIA y no por horas:
 * un abono de ayer a las 23:00 es 1 dia, no 0. El plazo de los 21 dias se
 * cuenta en dias de calendario, como lo cuenta la cooperativa.
 *
 * La fecha se lee en UTC a proposito. `fecha_desembolso` es una columna DATE y
 * Prisma la devuelve como medianoche UTC; leerla con los captadores locales la
 * corria un dia hacia atras y el aviso saltaba antes de tiempo. `hoyDia()`
 * pone el hoy en esa misma base, que es la convencion del resto del sistema.
 */
const diasDesde = (fecha: Date | null): number | null => {
  if (!fecha) return null;
  const desde = Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate());
  return Math.max(0, Math.round((hoyDia().getTime() - desde) / 86_400_000));
};

// ============================================
// SCHEMAS DE VALIDACIÓN
// ============================================

const detalleColectaSchema = z.object({
  servicio: z.enum(['ahorro', 'funeraria', 'salud', 'prestamo']),
  /** Id de la cuenta de ahorro o del acuerdo, según el servicio */
  referencia_id: z.number().int().positive(),
  monto_usd: z.number().min(0),
  /**
   * Monto en bolívares, sólo para el ahorro. El ahorro adicional se escribe en
   * Bs (`Adic:`, como en el sistema actual) y se cobra tal cual: el monto en
   * dólares sale de aquí, y no al revés, para no mover los bolívares al
   * redondear. En los demás servicios se ignora.
   */
  monto_bs: z.number().min(0).optional(),
  /**
   * Cuántas semanas cubre ESTE renglón. Normalmente es el mismo valor global
   * de `semanas`, pero se admite por renglón para casos excepcionales.
   */
  semanas: z.number().int().positive().optional(),

  /**
   * Reintegro: cargo por reactivar un acuerdo suspendido. NO cubre semanas
   * (no baja el atraso), suma al total y reactiva el acuerdo. En el sistema
   * viejo son los campos `reintegro` / `reintegro_sal`, con sus propias
   * cuentas contables (09 REINT-FUN, 10 REINT-SALUD).
   */
  es_reintegro: z.boolean().optional().default(false),

  concepto: z.string().max(300).optional().nullable(),
}).refine(
  (d) =>
    d.monto_usd > 0 ||
    (d.servicio === 'ahorro' && (d.monto_bs ?? 0) > 0) ||
    // Salud se cobra una vez por grupo familiar: el resto de las personas
    // viaja en 0 para que su cobertura avance con el mismo pago
    (d.servicio === 'salud' && !d.es_reintegro),
  {
    message: 'El monto debe ser mayor a cero',
    path: ['monto_usd'],
  }
);

const registrarColectaSchema = z.object({
  socio_id: z.number().int().positive(),

  /**
   * Semanas a cobrar: el driver de todo el cobro. En el sistema viejo es el
   * campo `sem`, que multiplica por igual ahorro, funeraria y salud.
   *
   * Puede ser 0: el socio deposita solo ahorro adicional en Bs, sin pagar
   * semanas (observación de la cooperativa, 07/11). Entonces no se cubre
   * ningún servicio.
   */
  semanas: z.number().int().min(0).max(104).default(1),

  /** Periodo cobrado (campos sem_cob / ano_cob del formulario original) */
  semana_cobro: z.number().int().min(1).max(53).optional(),
  ano_cobro: z.number().int().min(2000).max(2100).optional(),

  /** Numero de recibo o comprobante */
  referencia: z.string().max(50).optional().nullable(),

  /**
   * Asamblea a la que asistio el socio. La caja es donde se ve al socio, asi
   * que es el momento natural para registrar la asistencia (el sistema viejo
   * tiene el campo "Asistio a la Asamblea" en esta misma pantalla).
   */
  asamblea_id: z.number().int().positive().optional().nullable(),
  /** Sí (true, por defecto) o No (false): el "No" queda como inasistencia en su historial */
  asistio_asamblea: z.boolean().optional().default(true),

  /**
   * Oficina y canal del cobro. El cuadre se pide por oficina, por colector y
   * por canal, además del consolidado general (req. 9).
   */
  ubicacion_id: z.number().int().positive().optional().nullable(),
  canal: z.enum(['presencial', 'digital']).optional().default('presencial'),

  /**
   * Permite saltarse la advertencia de adelanto. No salta el bloqueo cuando la
   * cooperativa lo activa por parámetro: eso es una regla, no un aviso.
   */
  confirmar_advertencias: z.boolean().optional().default(false),

  detalles: z.array(detalleColectaSchema).min(1, 'Agregue al menos un cobro'),
  observaciones: z.string().max(500).optional().nullable(),
});

const reversarColectaSchema = z.object({
  motivo: z.string().min(5, 'Explique el motivo del reverso').max(500),
});

const cerrarCajaSchema = z.object({
  observaciones: z.string().max(500).optional().nullable(),
});

// ============================================
// HELPERS
// ============================================

/**
 * Tasa del DÍA, más la semana de colecta si hay una activa.
 *
 * En Colecta sólo se usa para los préstamos (y la conciliación): ahorro,
 * funeraria y salud van con la tasa de la semana, `resolverTasaSemanal` (17/12).
 *
 * Manda la tasa del día de Parámetros (la que se sincroniza con el BCV). La
 * cooperativa lo pidió el 15/12: la semana de colecta heredaba la tasa de la
 * semana anterior y Colecta seguía cobrando a 820,10 con el dólar en 939,32.
 * La tasa propia de la semana sólo se usa si el parámetro no existe.
 *
 * La semana NO es un requisito: en el sistema viejo la pantalla de Colecta
 * Global trae la tasa y lleva la semana como un campo del formulario.
 */
async function obtenerTasaActual(): Promise<{ tasa: number; semanaId: number | null; origen: string }> {
  const semana = await prisma.semanaColecta.findFirst({
    where: { estado: true },
    orderBy: { created_at: 'desc' },
  });

  const resuelta = await resolverTasa();
  if (resuelta.origen === 'parametro' || !semana || !(Number(semana.tasa_usd_bs) > 0)) {
    return { tasa: resuelta.tasa, semanaId: semana?.id ?? null, origen: resuelta.origen };
  }

  return {
    tasa: Number(semana.tasa_usd_bs),
    semanaId: semana.id,
    origen: `semana ${semana.semana}/${semana.ano}`,
  };
}

const redondear = (valor: number): number => Math.round(valor * 100) / 100;

type DetalleCobro = z.infer<typeof registrarColectaSchema>['detalles'][number];

/**
 * Bs de los renglones semanales, con el mismo reparto del cálculo previo: lo que
 * se cobra es, al céntimo, lo que vio el cajero. El ahorro que trae sus Bs
 * exactos cuenta con su parte obligatoria, que es la que entra en el reparto.
 * Los reintegros y los préstamos no son del paquete: se redondean solos.
 */
function bsDeRenglonesSemanales(
  detalles: DetalleCobro[],
  ahorroObligatorioUsd: number,
  tasa: number
): Map<DetalleCobro, number> {
  const semanales = detalles.filter((d) => d.servicio !== 'prestamo' && !d.es_reintegro);
  const bs = repartirBs(
    semanales.map((d) =>
      d.servicio === 'ahorro' && (d.monto_bs ?? 0) > 0
        ? Math.min(redondear(ahorroObligatorioUsd), redondear(d.monto_usd))
        : redondear(d.monto_usd)
    ),
    tasa
  );
  return new Map(semanales.map((d, i) => [d, bs[i]!]));
}

/**
 * Acuerdos vigentes del socio con su situación ya calculada.
 *
 * Lo usan el cobro (para validar que el paquete esté completo) y el cálculo
 * previo del importe, así que ambos ven exactamente lo mismo.
 */
async function cargarAcuerdosDelSocio(
  socioId: number,
  tarifas: Awaited<ReturnType<typeof obtenerTarifas>>,
  actual: Periodo
): Promise<AcuerdoCobrable[]> {
  const beneficiarios = await prisma.beneficiario.findMany({
    where: { socio_id: socioId },
    include: {
      acuerdos_funeraria: {
        where: { estado: { in: ['activo', 'suspendido'] } },
        include: { tipo_acuerdo: true },
      },
      acuerdos_salud: {
        where: { estado: { in: ['activo', 'suspendido'] } },
        include: { tipo_acuerdo: true },
      },
    },
  });

  return beneficiarios.flatMap((b) => [
    ...b.acuerdos_funeraria.map((a) => ({
      servicio: 'funeraria' as const,
      referencia_id: a.id,
      titulo: a.tipo_acuerdo.nombre,
      detalle: `${b.nombre} ${b.apellido}`,
      numero_acuerdo: a.numero_acuerdo,
      monto_plan_usd: Number(a.tipo_acuerdo.monto_usd),
      situacion: calcularSituacion(a, tarifas.semanas_suspension_funeraria, actual),
    })),
    ...b.acuerdos_salud.map((a) => ({
      servicio: 'salud' as const,
      referencia_id: a.id,
      titulo: a.tipo_acuerdo.nombre,
      detalle: `${b.nombre} ${b.apellido}`,
      numero_acuerdo: a.numero_acuerdo,
      monto_plan_usd: Number(a.tipo_acuerdo.monto_usd),
      situacion: calcularSituacion(a, tarifas.semanas_suspension_salud, actual),
    })),
  ]);
}

const responderError = (res: Response, error: unknown, mensaje: string): void => {
  if (
    error instanceof BadRequestError ||
    error instanceof ConflictError ||
    error instanceof ForbiddenError ||
    error instanceof NotFoundError
  ) {
    res.status(error.statusCode).json({
      success: false,
      error: { code: error.code, message: error.message },
    });
    return;
  }
  logger.error(`${mensaje}:`, error);
  res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: mensaje } });
};

// ============================================
// BÚSQUEDA UNIFICADA DEL SOCIO
// ============================================

/**
 * GET /api/colecta/buscar?termino=12345678
 *
 * Núcleo del rediseño: una sola búsqueda devuelve al socio con TODO lo que se
 * le puede cobrar hoy — cuentas de ahorro, acuerdos de funeraria y de salud —
 * ya con los montos sugeridos calculados.
 *
 * El término se interpreta solo: dígitos = cédula, cualquier otra cosa = expediente.
 */
export const buscarSocioParaColecta = async (req: Request, res: Response): Promise<void> => {
  try {
    const termino = String(req.query.termino ?? '').trim();
    if (!termino) {
      throw new BadRequestError('Indique una cédula, un número de expediente o un nombre');
    }

    const [{ tasa }, semanal, tarifas, codigoCuentaAhorro] = await Promise.all([
      obtenerTasaActual(),
      resolverTasaSemanal(),
      obtenerTarifas(),
      tipoCuentaAhorroObligatorio(),
    ]);
    const actual = semanaActual();

    // El cliente busca "por número de socio o expediente", y ambos son
    // numéricos: un término de sólo dígitos puede ser cualquiera de los dos.
    // Por eso se buscan LAS DOS COSAS en vez de decidir por el formato, que
    // dejaba fuera a los expedientes numéricos.
    // Tiene que haber al menos un dígito: sin eso "Eve" pasaba por cédula
    const soloDigitos = /\d/.test(termino) && /^[\dVvEe.\s-]+$/.test(termino);
    const cedulaNormalizada = soloDigitos ? normalizarCedula(termino).cedula : '';

    const alternativas: Prisma.SocioWhereInput[] = [{ codigo_socio: termino }];
    if (cedulaNormalizada) {
      alternativas.push({ cedula: cedulaNormalizada });
      // El expediente puede estar guardado con ceros a la izquierda o sin ellos
      alternativas.push({ codigo_socio: cedulaNormalizada });
      alternativas.push({ codigo_socio: termino.replace(/^0+/, '') });
    }

    // Por N° de acuerdo de funeraria o salud ("002903-0"), como "colecta
    // Simple Fun/Sal" del sistema viejo (29/11). Los ceros a la izquierda no
    // importan: el mismo acuerdo aparece como 2903-0 o 002903-0.
    const acuerdo = /^\s*(\d+)-(\w+)\s*$/.exec(termino);
    if (acuerdo) {
      const [, numero, sufijo] = acuerdo as unknown as [string, string, string];
      const filas = await prisma.$queryRaw<{ socio_id: number }[]>`
        SELECT b.socio_id FROM acuerdos_funeraria a JOIN beneficiarios b ON b.id = a.beneficiario_id
         WHERE ltrim(split_part(a.numero_acuerdo, '-', 1), '0') = ltrim(${numero}, '0')
           AND upper(split_part(a.numero_acuerdo, '-', 2)) LIKE upper(${sufijo}) || '%'
        UNION
        SELECT b.socio_id FROM acuerdos_salud a JOIN beneficiarios b ON b.id = a.beneficiario_id
         WHERE ltrim(split_part(a.numero_acuerdo, '-', 1), '0') = ltrim(${numero}, '0')
           AND upper(split_part(a.numero_acuerdo, '-', 2)) LIKE upper(${sufijo}) || '%'`;
      if (filas.length) alternativas.push({ id: { in: filas.map((f) => f.socio_id) } });
    }

    // Por nombre (RF-COL-02): cada palabra tiene que aparecer en el nombre o en
    // el apellido, así "maria perez" encuentra a "MARIA JOSE PEREZ DIAZ" sin
    // importar el orden. Mayúsculas da igual; los acentos no.
    const palabras = soloDigitos ? [] : termino.split(/\s+/).filter((p) => p.length > 0);
    if (palabras.length > 0) {
      if (palabras.join('').length < MINIMO_LETRAS_NOMBRE) {
        throw new BadRequestError(`Escriba al menos ${MINIMO_LETRAS_NOMBRE} letras del nombre`);
      }
      alternativas.push({ id: { in: await idsSociosPorTexto(prisma, termino, { campos: ['nombre', 'apellido'] }) } });
    }

    const where: Prisma.SocioWhereInput = { OR: alternativas };

    const socios = await prisma.socio.findMany({
      where,
      // Un apellido común trae cientos: se corta y se pide afinar la búsqueda
      take: LIMITE_RESULTADOS + 1,
      orderBy: [{ apellido: 'asc' }, { nombre: 'asc' }],
      include: {
        ubicacion: { select: { id: true, codigo: true, direccion: true } },
        // Historial de suspensiones. Pedido por la cooperativa: "muestra el
        // historial del socio si ha sido suspendido o no, con motivo de
        // suspension y fecha... para evaluar a la hora de dar prestamos". Se
        // ve aqui porque es donde el cajero ya tiene al socio delante.
        historial_estados: {
          orderBy: { fecha: 'desc' },
          take: 10,
          select: {
            id: true,
            estado_anterior: true,
            estado_nuevo: true,
            motivo: true,
            origen: true,
            semanas_atraso: true,
            suspendido_hasta: true,
            fecha: true,
          },
        },
        // Expediente de trabajador vigente de la misma persona: el cajero ve si
        // el ahorrista también trabaja en una feria
        persona: {
          select: {
            trabajadores: {
              where: { estado: { not: 'retirado' } },
              select: {
                codigo_trabajador: true,
                estado: true,
                ferias: { where: { fecha_fin: null }, select: { feria: { select: { codigo: true, nombre: true, direccion: true } } } },
              },
            },
          },
        },
        cuentas_ahorro: {
          where: { estado: true },
          include: {
            tipo_cuenta: { select: { id: true, codigo: true, nombre: true, moneda: true } },
            // Movimientos recientes en la pantalla principal: el cliente pidió
            // no tener que abrir otra ventana para verlos (req. 4). Son 5: con 8
            // el panel crecía y había que bajar para ver el monto (07/11)
            // Total de movimientos: el item que se muestra es el de la
            // libreta (1 = el primero de la cuenta), no un contador de pantalla
            _count: { select: { movimientos: true } },
            movimientos: {
              // Mismo orden que la libreta impresa, al reves
              orderBy: [{ fecha_movimiento: 'desc' }, { id: 'desc' }],
              take: 5,
              select: {
                id: true,
                tipo_movimiento: true,
                monto_usd: true,
                monto_bs: true,
                // La libreta del sistema actual muestra el saldo despues de
                // cada movimiento, no solo el importe
                saldo_nuevo_usd: true,
                saldo_nuevo_bs: true,
                moneda: true,
                canal: true,
                concepto: true,
                referencia: true,
                fecha_movimiento: true,
              },
            },
          },
          orderBy: { numero_cuenta: 'asc' },
        },
        beneficiarios: {
          include: {
            acuerdos_funeraria: {
              where: { estado: { in: ['activo', 'suspendido'] } },
              include: { tipo_acuerdo: true },
            },
            acuerdos_salud: {
              where: { estado: { in: ['activo', 'suspendido'] } },
              include: { tipo_acuerdo: true },
            },
          },
        },
      },
    });

    const truncado = socios.length > LIMITE_RESULTADOS;
    if (truncado) socios.pop();

    if (socios.length === 0) {
      // Misma forma que la respuesta con resultados: si no, la pantalla se
      // queda sin tarifas ni semana en curso tras una búsqueda fallida.
      res.json({
        success: true,
        data: {
          encontrados: [],
          tasa,
          tasa_semanal: semanal.tasa,
          tasa_semanal_configurada: semanal.configurada,
          tasa_semanal_actualizada_el: semanal.actualizada_el,
          asambleas: [],
          tarifas,
          semana_actual: actual,
          semana_actual_texto: formatearPeriodo(actual),
        },
      });
      return;
    }

    // Asambleas sobre las que la caja marca Sí/No. Confirmado el 23/10: todas
    // son en marzo, así que antes de la primera del año se marca la del año
    // anterior, y desde esa fecha la del año en curso. Sólo las ya hechas.
    const hoyAsamblea = new Date();
    const anoActual = hoyAsamblea.getFullYear();
    const yaEmpezoElAno = await prisma.asamblea.count({
      where: { ano: anoActual, estado: true, fecha: { lte: hoyAsamblea } },
    });
    const anoAsamblea = yaEmpezoElAno > 0 ? anoActual : anoActual - 1;
    const asambleas = await prisma.asamblea.findMany({
      where: { ano: anoAsamblea, estado: true, fecha: { lte: hoyAsamblea } },
      orderBy: { fecha: 'desc' },
      select: { id: true, titulo: true, fecha: true, tipo: true },
    });

    // A cuáles fue cada socio y en cuáles la caja ya marcó "No"
    const asistencias = await prisma.asistenciaAsamblea.findMany({
      where: { socio_id: { in: socios.map((s) => s.id) }, asamblea: { ano: anoAsamblea } },
      select: { socio_id: true, asamblea_id: true, asistio: true },
    });

    // Cuantas veces ha estado suspendido CADA socio, contando todo su historial.
    // Va aparte del historial que se muestra —que trae solo los ultimos diez—
    // porque este numero es el que pesa al decidir un prestamo y tiene que ser
    // el real, no el de la ventana que se enseña.
    const suspensiones = await prisma.historialEstadoSocio.groupBy({
      by: ['socio_id'],
      where: { socio_id: { in: socios.map((s) => s.id) }, estado_nuevo: 'suspendido' },
      _count: { _all: true },
    });
    const vecesSuspendido = new Map(suspensiones.map((f) => [f.socio_id, f._count._all]));

    // Socios con algún cobro de semanas ya registrado (uno de sólo ahorro
    // adicional no cuenta): los que no tienen ninguno y se inscribieron hace
    // poco siguen la regla del socio nuevo (15/12)
    const conCobros = new Set(
      (
        await prisma.colecta.groupBy({
          by: ['socio_id'],
          where: { socio_id: { in: socios.map((s) => s.id) }, reversada: false, semanas_cobradas: { gt: 0 } },
        })
      ).map((f) => f.socio_id)
    );

    // Cuántos movimientos lleva hoy cada socio, sin los reversados
    const inicioHoy = new Date();
    inicioHoy.setHours(0, 0, 0, 0);
    const movimientosHoy = await prisma.colecta.groupBy({
      by: ['socio_id'],
      where: { socio_id: { in: socios.map((s) => s.id) }, fecha_colecta: { gte: inicioHoy }, reversada: false },
      _count: { _all: true },
    });
    const movimientosHoyPorSocio = new Map(movimientosHoy.map((f) => [f.socio_id, f._count._all]));

    // Préstamos vigentes: son el cuarto servicio cobrable en caja
    const prestamos = await prisma.prestamo.findMany({
      where: { socio_id: { in: socios.map((s) => s.id) }, estado: { in: ['activo', 'moroso'] } },
      include: { tipo_prestamo: { select: { nombre: true } } },
    });
    const prestamosPorSocio = new Map<number, typeof prestamos>();
    for (const p of prestamos) {
      const lista = prestamosPorSocio.get(p.socio_id) ?? [];
      lista.push(p);
      prestamosPorSocio.set(p.socio_id, lista);
    }

    // Lo abonado hasta hoy en cada prestamo. El sistema actual lo muestra como
    // columna propia (Abo / Abo$) junto al monto y al saldo.
    const abonos = prestamos.length
      ? await prisma.abonoPrestamo.groupBy({
          by: ['prestamo_id'],
          where: { prestamo_id: { in: prestamos.map((p) => p.id) }, reversado: false },
          _sum: { monto_usd: true, monto_bs: true },
        })
      : [];
    const abonosPorPrestamo = new Map(
      abonos.map((a) => [
        a.prestamo_id,
        { usd: Number(a._sum.monto_usd ?? 0), bs: Number(a._sum.monto_bs ?? 0) },
      ])
    );

    // Se arma una vista plana de "cobrables" para que el frontend no tenga que
    // recorrer beneficiarios ni calcular montos
    const encontrados = socios.map((socio) => {
      const cuentas = socio.cuentas_ahorro.map((cuenta) => ({
        tipo: 'ahorro' as const,
        referencia_id: cuenta.id,
        titulo: cuenta.tipo_cuenta.nombre,
        codigo_tipo: cuenta.tipo_cuenta.codigo,
        // La moneda del producto: el panel de Colecta sólo lista la de bolívares
        moneda_cuenta: cuenta.tipo_cuenta.moneda,
        detalle: cuenta.numero_cuenta,
        saldo_usd: Number(cuenta.saldo_usd),
        saldo_bs: Number(cuenta.saldo_bs),
        bloqueado_usd: Number(cuenta.monto_bloqueado_usd),
        // Lo que realmente puede retirar: el resto está comprometido como fianza
        disponible_usd: redondear(Number(cuenta.saldo_usd) - Number(cuenta.monto_bloqueado_usd)),
        semanas_sin_pago: null as number | null,
        monto_sugerido_usd: null as number | null,
        estado: 'activo',
        // La libreta se lee de arriba hacia abajo: fecha, documento, importe y
        // el saldo con el que quedo la cuenta. El sistema actual marca el
        // cajero digital con el documento CAJ_DIG; aqui es un campo propio.
        // De arriba hacia abajo, del más viejo al más reciente, como se lee la
        // libreta: la cooperativa pidió que los items suban hacia abajo (07/11)
        movimientos_recientes: [...cuenta.movimientos].reverse().map((m, indice, todos) => ({
          // El mismo numero de item que trae la libreta impresa
          item: cuenta._count.movimientos - (todos.length - 1 - indice),
          id: m.id,
          tipo: m.tipo_movimiento,
          monto_usd: Number(m.monto_usd),
          monto_bs: Number(m.monto_bs),
          saldo_usd: Number(m.saldo_nuevo_usd),
          // El guardado manda; sólo se deriva si el movimiento es anterior a
          // que se empezara a guardar
          saldo_bs:
            m.saldo_nuevo_bs !== null
              ? Number(m.saldo_nuevo_bs)
              : redondear(Number(m.saldo_nuevo_usd) * tasa),
          moneda: m.moneda,
          canal: m.canal,
          documento: m.canal === 'digital' ? 'CAJ_DIG' : (m.referencia ?? '—'),
          concepto: m.concepto,
          referencia: m.referencia,
          fecha: m.fecha_movimiento,
        })),
      }));

      // Cuenta que recibe el ahorro obligatorio: la del tipo configurado, y si
      // no existe, la primera activa. El cajero no arma códigos a mano.
      const cuentaAhorro =
        cuentas.find((c) => c.codigo_tipo === codigoCuentaAhorro) ?? cuentas[0] ?? null;

      // --- Acuerdos, con su situación calculada desde la cobertura ---
      const acuerdosFuneraria: AcuerdoCobrable[] = socio.beneficiarios.flatMap((b) =>
        b.acuerdos_funeraria.map((acuerdo) => ({
          servicio: 'funeraria' as const,
          referencia_id: acuerdo.id,
          titulo: acuerdo.tipo_acuerdo.nombre,
          detalle: `${b.nombre} ${b.apellido}`,
          numero_acuerdo: acuerdo.numero_acuerdo,
          monto_plan_usd: Number(acuerdo.tipo_acuerdo.monto_usd),
          situacion: calcularSituacion(acuerdo, tarifas.semanas_suspension_funeraria, actual),
        }))
      );

      const acuerdosSalud: AcuerdoCobrable[] = socio.beneficiarios.flatMap((b) =>
        b.acuerdos_salud.map((acuerdo) => ({
          servicio: 'salud' as const,
          referencia_id: acuerdo.id,
          titulo: acuerdo.tipo_acuerdo.nombre,
          detalle: `${b.nombre} ${b.apellido}`,
          numero_acuerdo: acuerdo.numero_acuerdo,
          monto_plan_usd: Number(acuerdo.tipo_acuerdo.monto_usd),
          situacion: calcularSituacion(acuerdo, tarifas.semanas_suspension_salud, actual),
        }))
      );

      const acuerdos = [...acuerdosFuneraria, ...acuerdosSalud];

      // Resumen POR SERVICIO, no una fila por semana adeudada (req. 1)
      const servicios = acuerdos.map((a) => resumirServicio(a, tarifas));

      // --- Préstamos ---
      // El sistema actual muestra cada prestamo con monto, abono y saldo en LAS
      // DOS monedas a la vez, y la moneda de otorgamiento aparte de la
      // categoria. Se replica, porque el personal cuadra con ambas cifras.
      const prestamos = (prestamosPorSocio.get(socio.id) ?? []).map((p) => {
        // El interés corre por día sobre el saldo: se muestra el de hoy, no el
        // guardado la última vez que abonó (03/12). Es el mismo que se aplica
        // al cobrar, porque el cobro lo pone al día antes de repartir.
        const alDia = saldosAlDia(p);
        const interesHoy = alDia.saldo_interes_usd;
        const saldoUsd = redondear(Number(p.saldo_capital_usd) + interesHoy + Number(p.saldo_mora_usd));
        const saldoBs = redondear(
          Number(p.saldo_capital_bs) +
            Number(p.saldo_interes_bs) +
            alDia.interes_nuevo_usd * Number(p.tasa_cambio_inicial) +
            Number(p.saldo_mora_bs)
        );
        // La cuota a pagar hoy: su capital más el interés corrido y la mora. El
        // socio puede abonar otro monto: lo que pase de esto va al capital.
        const cuotaHoy = redondear(
          Math.min(Number(p.cuota_semanal_usd), Number(p.saldo_capital_usd)) + interesHoy + Number(p.saldo_mora_usd)
        );
        // Lo que se suma al monto que escribe el cajero (17/12): ese monto va al
        // capital y el interés corrido se cobra encima. Los préstamos viejos, con
        // el interés de todo el plazo prefijado, no: ahí el saldo de interés no
        // es lo que toca pagar hoy.
        const interesACobrar = usaInteresDiario(p) ? redondear(interesHoy + Number(p.saldo_mora_usd)) : 0;
        const abonado = abonosPorPrestamo.get(p.id);

        return {
          tipo: 'prestamo' as const,
          referencia_id: p.id,
          titulo: p.tipo_prestamo.nombre,
          // Categoria, pagare y moneda, cada uno en su campo en vez de
          // amontonados en una sola celda
          categoria: p.tipo_prestamo.nombre,
          numero_pagare: p.numero_prestamo,
          moneda: p.moneda,
          detalle: `${p.numero_prestamo} · cuota $${Number(p.cuota_semanal_usd).toFixed(2)}`,

          monto_original_usd: Number(p.monto_original_usd),
          monto_original_bs: Number(p.monto_original_bs),
          abonado_usd: redondear(abonado?.usd ?? 0),
          abonado_bs: redondear(abonado?.bs ?? 0),
          saldo_usd: saldoUsd,
          saldo_bs: saldoBs,
          saldo_capital_usd: Number(p.saldo_capital_usd),
          saldo_interes_usd: interesHoy,
          interes_a_cobrar_usd: interesACobrar,
          saldo_mora_usd: Number(p.saldo_mora_usd),

          fecha_desembolso: p.fecha_desembolso,
          // El dato que hoy obliga a abrir otra pantalla (req. 5)
          fecha_ultimo_abono: p.fecha_ultimo_abono,
          // Dias sin abonar, para el aviso de los 21 dias. Si nunca abono se
          // cuentan desde el desembolso: el plazo corre igual desde que se
          // llevo el dinero.
          dias_sin_abonar: diasDesde(p.fecha_ultimo_abono ?? p.fecha_desembolso),
          cuota_semanal_usd: Number(p.cuota_semanal_usd),
          cuota_semanal_bs: Number(p.cuota_semanal_bs),

          semanas_sin_pago: null as number | null,
          monto_sugerido_usd: cuotaHoy,
          monto_semanal_usd: Number(p.cuota_semanal_usd),
          estado: p.estado,
        };
      });

      // --- Cobrables: se conserva la forma que ya consume el frontend ---
      const cobrablesServicio = acuerdos.map((a) => {
        const tarifa = tarifaDeAcuerdo(a, tarifas);
        return {
          tipo: a.servicio,
          referencia_id: a.referencia_id,
          titulo: a.titulo,
          detalle: `${a.detalle}${a.numero_acuerdo ? ` · ${a.numero_acuerdo}` : ''}`,
          saldo_usd: null as number | null,
          saldo_bs: null as number | null,
          semanas_sin_pago: a.situacion.semanas_pendientes,
          monto_sugerido_usd: redondear(tarifa * Math.max(a.situacion.semanas_pendientes, 1)),
          monto_semanal_usd: tarifa,
          estado: a.situacion.estado_registrado,
          pagado_hasta: a.situacion.cobertura,
          pagado_hasta_texto: formatearPeriodo(a.situacion.cobertura),
          fecha_ultimo_pago: a.situacion.fecha_ultimo_pago,
          semanas_adelantadas: a.situacion.semanas_adelantadas,
        };
      });

      // Semanas sugeridas: las que hacen falta para dejar TODO al día
      const pendientes = semanasParaPonerseAlDia(acuerdos);
      // Socio nuevo: la semana en curso y al menos una más (15/12)
      const semanasMinimas = semanasMinimasSocioNuevo({
        fechaInscripcion: socio.fecha_inscripcion,
        tieneCobros: conCobros.has(socio.id),
        pendientes,
        actual,
      });

      // Los tres indicadores que el sistema actual pone junto al campo de
      // semanas: hasta que semana esta cubierto, cuanto debe y si esta
      // suspendido (`ult_sem`, `atraso`, `suspendido` del formulario original).
      const coberturas = acuerdos
        .map((a) => a.situacion.cobertura)
        .filter((c): c is NonNullable<typeof c> => c !== null);

      // La MENOR cobertura manda: es la que decide cuanto hay que cobrar para
      // dejar al socio al dia en todos sus servicios.
      const ultimaSemana =
        coberturas.length > 0
          ? coberturas.reduce((menor, c) => (esAnterior(c, menor) ? c : menor))
          : null;

      // Paquete de una semana, para que la pantalla muestre el desglose al abrir
      const paqueteSugerido = armarPaquete({
        semanas: Math.max(pendientes, semanasMinimas, 1),
        acuerdos,
        tarifas,
        tasa: semanal.tasa,
        cuentaAhorroId: cuentaAhorro?.referencia_id ?? null,
      });

      return {
        id: socio.id,
        codigo_socio: socio.codigo_socio,
        cedula: socio.cedula,
        nombre: socio.nombre,
        apellido: socio.apellido,
        estado: socio.estado,
        // Derivado del expediente de trabajador de la persona, no de la columna
        // vieja `socios.es_trabajador`, que nadie actualiza
        es_trabajador: (socio.persona?.trabajadores.length ?? 0) > 0,
        movimientos_hoy: movimientosHoyPorSocio.get(socio.id) ?? 0,
        // Empleado de la cooperativa: distinto del trabajador de feria de arriba
        es_trabajador_triunfo: socio.es_trabajador_triunfo,
        trabajador: socio.persona?.trabajadores[0]
          ? {
              codigo: socio.persona.trabajadores[0].codigo_trabajador,
              estado: socio.persona.trabajadores[0].estado,
              feria: socio.persona.trabajadores[0].ferias[0]
                ? etiquetaFeria(socio.persona.trabajadores[0].ferias[0].feria)
                : null,
            }
          : null,
        telefono: socio.telefono,
        ubicacion: socio.ubicacion,

        cobrables: [...cuentas, ...cobrablesServicio, ...prestamos],

        // Vistas ya resueltas para la pantalla principal
        cuentas_ahorro: cuentas,
        cuenta_ahorro_obligatorio_id: cuentaAhorro?.referencia_id ?? null,
        servicios,
        prestamos,
        // Con la regla del socio nuevo, lo sugerido es su mínimo
        semanas_para_ponerse_al_dia: Math.max(pendientes, semanasMinimas),
        socio_nuevo: semanasMinimas > 0,
        semanas_minimas: semanasMinimas,
        paquete_sugerido: paqueteSugerido,

        // Cabecera del cobro
        ultima_semana_pagada: ultimaSemana,
        ultima_semana_pagada_texto: formatearPeriodo(ultimaSemana),
        atraso: pendientes,
        suspendido: acuerdos.filter((a) => a.situacion.estado_registrado === 'suspendido').length,

        // Cantidad de acuerdos por servicio: en el sistema viejo son nu_fun y
        // nu_sal, los multiplicadores del subtotal
        cantidad_funeraria: acuerdosFuneraria.length,
        // Salud cuenta ACUERDOS, no personas: un acuerdo lo comparten el
        // titular y sus beneficiarios (observacion del 07/11)
        cantidad_salud: new Set(
          acuerdosSalud.map((a) => a.numero_acuerdo ?? `sin-numero-${a.referencia_id}`)
        ).size,
        cuota_funeraria_usd: Math.max(
          0,
          ...acuerdosFuneraria.map((a) => tarifaDeAcuerdo(a, tarifas))
        ),
        cuota_salud_usd: Math.max(0, ...acuerdosSalud.map((a) => tarifaDeAcuerdo(a, tarifas))),
        mayor_atraso: pendientes,
        asambleas_asistidas: asistencias
          .filter((a) => a.socio_id === socio.id && a.asistio)
          .map((a) => a.asamblea_id),
        // Donde la caja ya dejó registrado que NO fue
        asambleas_no_asistidas: asistencias
          .filter((a) => a.socio_id === socio.id && !a.asistio)
          .map((a) => a.asamblea_id),

        // Historial de estados, del mas reciente al mas viejo. `veces_suspendido`
        // es el dato que la cooperativa pidio para decidir un prestamo: no tanto
        // si hoy esta suspendido, sino cuantas veces lo ha estado.
        historial_estados: socio.historial_estados.map((h) => ({
          id: h.id,
          estado_anterior: h.estado_anterior,
          estado_nuevo: h.estado_nuevo,
          motivo: h.motivo,
          origen: h.origen,
          semanas_atraso: h.semanas_atraso,
          suspendido_hasta: h.suspendido_hasta,
          fecha: h.fecha,
        })),
        veces_suspendido: vecesSuspendido.get(socio.id) ?? 0,
        alertas: {
          // Se avisa, no se bloquea: la decisión es del cajero
          socio_retirado: socio.estado === 'retirado',
          // Confirmado el 23/10: si se retiró por faltar a las asambleas, se le
          // dice así cuando vuelve a hacer cualquier movimiento
          motivo_retiro:
            socio.estado === 'retirado'
              ? (socio.historial_estados.find((h) => h.estado_nuevo === 'retirado')?.motivo ?? null)
              : null,
          acuerdos_suspendidos: acuerdos.filter(
            (a) => a.situacion.estado_registrado === 'suspendido'
          ).length,
          // Acuerdos cuyo estado guardado no coincide con lo que dice la
          // cobertura: es el caso que el personal marcó como mal calculado
          servicios_a_revisar: servicios.filter((sv) => sv.requiere_revision).length,
          // Fianzas que comprometen su ahorro (req. 5)
          ahorro_bloqueado_usd: redondear(
            cuentas.reduce((total, c) => total + c.bloqueado_usd, 0)
          ),
        },

        // Aviso de los 21 dias. Confirmado por la cooperativa: "cada 21 dias el
        // socio debe ir a abonar a los prestamos, de lo contrario entra en
        // morosidad; el mensaje de advertencia se debe mostrar a partir del dia
        // 18 para ir informando". Se avisa, no se bloquea: quien decide si le
        // cobra o no es el cajero, como con el resto de las alertas.
        //
        // Los dos umbrales son parametros, no numeros escritos en el codigo:
        // la cooperativa ya cambio otras reglas parecidas.
        aviso_abono_prestamo: (() => {
          const conPlazo = prestamos
            .map((p) => p.dias_sin_abonar)
            .filter((d): d is number => d !== null);
          if (conPlazo.length === 0) return null;

          // El peor de sus prestamos manda: si uno vencio, el socio ya esta en
          // morosidad aunque los demas esten al dia
          const dias = Math.max(...conPlazo);
          if (dias < tarifas.dias_aviso_abono_prestamo) return null;

          return {
            dias_sin_abonar: dias,
            dias_limite: tarifas.dias_abono_prestamo,
            dias_aviso: tarifas.dias_aviso_abono_prestamo,
            vencido: dias >= tarifas.dias_abono_prestamo,
            /** Cuantos dias le quedan; 0 o menos significa que ya vencio */
            dias_restantes: tarifas.dias_abono_prestamo - dias,
            prestamos_afectados: prestamos.filter(
              (p) => p.dias_sin_abonar !== null && p.dias_sin_abonar >= tarifas.dias_aviso_abono_prestamo
            ).length,
          };
        })(),
      };
    });

    res.json({
      success: true,
      data: {
        encontrados,
        truncado,
        // Del día: préstamos. De la semana: ahorro, funeraria y salud (17/12)
        tasa,
        tasa_semanal: semanal.tasa,
        tasa_semanal_configurada: semanal.configurada,
        tasa_semanal_actualizada_el: semanal.actualizada_el,
        asambleas,
        // Tarifas de SÓLO LECTURA: la pantalla las muestra, no las edita (req. 2)
        tarifas,
        semana_actual: actual,
        semana_actual_texto: formatearPeriodo(actual),
      },
    });
  } catch (error) {
    responderError(res, error, 'Error al buscar el socio');
  }
};

// ============================================
// CÁLCULO DEL PAQUETE SEMANAL
// ============================================

const calcularPaqueteSchema = z.object({
  socio_id: z.coerce.number().int().positive(),
  // 0 = solo ahorro adicional, sin semanas (ver registrarColectaSchema)
  semanas: z.coerce.number().int().min(0).max(104).default(1),
  ahorro_adicional_usd: z.coerce.number().min(0).default(0),
  /** Lo que escribe el cajero en `Adic:`: bolívares. Si viene, manda sobre el de USD */
  ahorro_adicional_bs: z.coerce.number().min(0).default(0),
});

/**
 * GET /api/colecta/calcular?socio_id=&semanas=&ahorro_adicional_bs=
 *
 * El cajero escribe cuántas semanas paga el socio y esto devuelve el importe:
 * ahorro obligatorio más cada servicio contratado, con su desglose y el total
 * en USD y en bolívares.
 *
 * Las tarifas vienen de parámetros y salen como SÓLO LECTURA. Lo único que se
 * decide en la pantalla de cobro es la cantidad de semanas (req. 1 y 2).
 */
export const calcularPaquete = async (req: Request, res: Response): Promise<void> => {
  try {
    const validacion = calcularPaqueteSchema.safeParse(req.query);
    if (!validacion.success) {
      throw new BadRequestError('Indique el socio y la cantidad de semanas');
    }
    const { socio_id, semanas, ahorro_adicional_usd, ahorro_adicional_bs } = validacion.data;

    const [{ tasa }, tarifas, codigoCuenta] = await Promise.all([
      resolverTasaSemanal(),
      obtenerTarifas(),
      tipoCuentaAhorroObligatorio(),
    ]);
    const actual = semanaActual();

    const socio = await prisma.socio.findUnique({ where: { id: socio_id } });
    if (!socio) throw new NotFoundError('Socio no encontrado');

    const acuerdos = await cargarAcuerdosDelSocio(socio_id, tarifas, actual);

    const cuentas = await prisma.cuentaAhorro.findMany({
      where: { socio_id, estado: true },
      include: { tipo_cuenta: { select: { codigo: true } } },
      orderBy: { numero_cuenta: 'asc' },
    });
    const cuentaAhorro =
      cuentas.find((c) => c.tipo_cuenta.codigo === codigoCuenta) ?? cuentas[0] ?? null;

    // Sólo se cobran los acuerdos activos: los suspendidos requieren reintegro,
    // que es una decisión aparte del cajero.
    const activos = acuerdos.filter((a) => a.situacion.estado_registrado === 'activo');

    const paquete = armarPaquete({
      semanas,
      acuerdos: activos,
      tarifas,
      tasa,
      cuentaAhorroId: cuentaAhorro?.id ?? null,
      ahorroAdicionalUsd: ahorro_adicional_usd,
      ahorroAdicionalBs: ahorro_adicional_bs,
    });

    const pendientes = semanasParaPonerseAlDia(acuerdos);

    res.json({
      success: true,
      data: {
        ...paquete,
        tarifas,
        semana_actual: actual,
        semana_actual_texto: formatearPeriodo(actual),
        // Pendientes y adelantadas se suman: "una pendiente más diez
        // adelantadas equivale a pagar once semanas"
        semanas_pendientes: pendientes,
        semanas_adelantadas: Math.max(0, semanas - pendientes),
        acuerdos_suspendidos: acuerdos.length - activos.length,
      },
    });
  } catch (error) {
    responderError(res, error, 'Error al calcular el cobro');
  }
};

// ============================================
// REGISTRO DE LA COLECTA
// ============================================

/**
 * POST /api/colecta
 *
 * Registra el cobro completo en UNA transacción: la Colecta, sus detalles y el
 * movimiento correspondiente en cada servicio. Si algo falla, no queda nada a
 * medias — que es justo el riesgo del flujo viejo, donde cada servicio se
 * cobraba por separado y podía quedar la mitad hecha.
 */
export const registrarColecta = async (req: Request, res: Response): Promise<void> => {
  try {
    const validacion = registrarColectaSchema.safeParse(req.body);
    if (!validacion.success) {
      res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Datos inválidos', details: validacion.error.errors },
      });
      return;
    }

    const datos = validacion.data;
    const [{ tasa: tasaDia, semanaId }, { tasa: tasaSemanal }, tarifas] = await Promise.all([
      obtenerTasaActual(),
      resolverTasaSemanal(),
      obtenerTarifas(),
    ]);
    // Los préstamos van a la tasa del día; ahorro, funeraria y salud, a la que
    // la cooperativa fija cada semana (17/12)
    const tasaDe = (servicio: string): number => (servicio === 'prestamo' ? tasaDia : tasaSemanal);
    const actual = semanaActual();

    const socio = await prisma.socio.findUnique({ where: { id: datos.socio_id } });
    if (!socio) {
      throw new NotFoundError('Socio no encontrado');
    }

    // ------------------------------------------------------------------
    // Integridad del paquete, ANTES de escribir nada.
    //
    // "No permitir seleccionar únicamente uno de los servicios contratados
    //  para pagar esa semana." Se valida aquí y no sólo en la pantalla: es una
    // regla del negocio y no puede depender de que el cliente HTTP se porte
    // bien.
    // ------------------------------------------------------------------
    const acuerdosDelSocio = await cargarAcuerdosDelSocio(datos.socio_id, tarifas, actual);

    const cobrados = datos.detalles
      .filter((d) => (d.servicio === 'funeraria' || d.servicio === 'salud') && !d.es_reintegro)
      .map((d) => ({
        servicio: d.servicio as 'funeraria' | 'salud',
        referencia_id: d.referencia_id,
        semanas: d.semanas ?? datos.semanas,
      }));

    // Con 0 semanas solo entra dinero voluntario (ahorro adicional, abonos a
    // préstamo, reintegros): un servicio cobrado sin semanas no cubriría nada
    if (datos.semanas === 0 && cobrados.length > 0) {
      throw new BadRequestError(
        'Con 0 semanas a cobrar solo se registra ahorro adicional: indique las semanas para cobrar los servicios'
      );
    }

    // Socio nuevo (15/12): su primer cobro lleva la semana en curso y al menos
    // una más. Con 0 semanas (sólo ahorro adicional) no se cobra nada de
    // servicios y no aplica.
    if (datos.semanas > 0) {
      const minimas = semanasMinimasSocioNuevo({
        fechaInscripcion: socio.fecha_inscripcion,
        tieneCobros: (await prisma.colecta.count({ where: { socio_id: socio.id, reversada: false, semanas_cobradas: { gt: 0 } } })) > 0,
        pendientes: semanasParaPonerseAlDia(acuerdosDelSocio),
        actual,
      });
      if (datos.semanas < minimas) {
        throw new BadRequestError(
          `Socio nuevo: se cobra la semana en curso y al menos una semana más (mínimo ${minimas} semanas).`
        );
      }
    }

    const problemas = validarIntegridadDelPaquete({
      acuerdosDelSocio,
      cobrados,
      tarifas,
      semanasSolicitadas: datos.semanas,
    });

    if (problemas.length > 0) {
      throw new BadRequestError(problemas.map((p) => p.mensaje).join(' '));
    }

    const resultado = await prisma.$transaction(async (tx) => {
      // Candado del socio ANTES de leer cuentas, acuerdos y préstamos: otro
      // cajero cobrando al mismo socio espera aquí, y cuando entra ya ve la
      // cobertura que dejó este cobro (ver utils/bloqueos.ts)
      await bloquearSocio(tx, datos.socio_id);
      // Si alguien está confirmando el cierre del año (52 o 53), el cobro
      // espera a que termine de re-rotular las semanas
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext('calendario_colecta'))`;

      // Movimiento N° del socio hoy: con el candado del socio tomado, dos cobros
      // simultáneos no pueden sacar el mismo número
      const inicioDia = new Date();
      inicioDia.setHours(0, 0, 0, 0);
      const numeroDelDia =
        (await tx.colecta.count({
          where: { socio_id: datos.socio_id, fecha_colecta: { gte: inicioDia } },
        })) + 1;

      let totalUsd = 0;
      let totalBs = 0;

      // Se valida TODO antes de escribir nada
      const preparados = [];
      const bsDelPaquete = bsDeRenglonesSemanales(datos.detalles, tarifas.ahorro_usd * datos.semanas, tasaSemanal);
      for (const detalle of datos.detalles) {
        const tasa = tasaDe(detalle.servicio);
        // El ahorro puede venir en bolívares exactos (el adicional se escribe
        // en Bs): entonces los Bs mandan y los dólares salen de ellos
        const enBs = detalle.servicio === 'ahorro' && (detalle.monto_bs ?? 0) > 0;
        const montoBs = enBs
          ? redondear(detalle.monto_bs!)
          : (bsDelPaquete.get(detalle) ?? redondear(redondear(detalle.monto_usd) * tasa));
        const montoUsd = enBs ? redondear(montoBs / tasa) : redondear(detalle.monto_usd);

        if (detalle.servicio === 'ahorro') {
          const cuenta = await tx.cuentaAhorro.findUnique({ where: { id: detalle.referencia_id } });
          if (!cuenta) throw new NotFoundError(`Cuenta de ahorro ${detalle.referencia_id} no encontrada`);
          if (cuenta.socio_id !== datos.socio_id) {
            throw new BadRequestError(`La cuenta ${cuenta.numero_cuenta} no pertenece a este socio`);
          }
          preparados.push({ detalle, montoUsd, montoBs, cuenta });
        } else if (detalle.servicio === 'prestamo') {
          const prestamo = await tx.prestamo.findUnique({ where: { id: detalle.referencia_id } });
          if (!prestamo) throw new NotFoundError(`Préstamo ${detalle.referencia_id} no encontrado`);
          if (prestamo.socio_id !== datos.socio_id) {
            throw new BadRequestError(`El préstamo ${prestamo.numero_prestamo} no pertenece a este socio`);
          }
          if (prestamo.estado === 'saldado' || prestamo.estado === 'cancelado') {
            throw new BadRequestError(`El préstamo ${prestamo.numero_prestamo} está ${prestamo.estado}`);
          }
          preparados.push({ detalle, montoUsd, montoBs, prestamo });
        } else {
          const acuerdo =
            detalle.servicio === 'funeraria'
              ? await tx.acuerdoFuneraria.findUnique({
                  where: { id: detalle.referencia_id },
                  include: { tipo_acuerdo: true, beneficiario: true },
                })
              : await tx.acuerdoSalud.findUnique({
                  where: { id: detalle.referencia_id },
                  include: { tipo_acuerdo: true, beneficiario: true },
                });

          if (!acuerdo) throw new NotFoundError(`Acuerdo ${detalle.referencia_id} no encontrado`);
          if (acuerdo.beneficiario.socio_id !== datos.socio_id) {
            throw new BadRequestError('El acuerdo no pertenece a este socio');
          }
          preparados.push({ detalle, montoUsd, montoBs, acuerdo });
        }

        totalUsd += montoUsd;
        totalBs += montoBs;
      }

      totalUsd = redondear(totalUsd);
      // Suma de los renglones: con el ahorro en Bs exactos, totalUsd * tasa
      // ya no daría lo que se cobró
      totalBs = redondear(totalBs);

      const colecta = await tx.colecta.create({
        data: {
          socio_id: datos.socio_id,
          usuario_id: req.user!.userId,
          semana_colecta_id: semanaId, // opcional: puede no haber semana cargada
          semanas_cobradas: datos.semanas,
          semana_cobro: datos.semana_cobro ?? null,
          ano_cobro: datos.ano_cobro ?? null,
          numero_del_dia: numeroDelDia,
          referencia: datos.referencia ?? null,
          ubicacion_id: datos.ubicacion_id ?? socio.ubicacion_id ?? null,
          canal: datos.canal,
          // La caja que eligió el cajero al entrar: el cuadre por caja sale de aquí
          caja_id: req.user!.cajaId ?? null,
          monto_total_usd: totalUsd,
          monto_total_bs: totalBs,
          // La de la semana si cobró algo semanal. Con préstamos en el mismo
          // cobro, la tasa de cada abono queda en el abono.
          tasa_cambio: datos.detalles.some((d) => d.servicio !== 'prestamo') ? tasaSemanal : tasaDia,
          // Tarifas congeladas: cambiarlas mañana no altera lo ya cobrado
          tarifa_ahorro_usd: tarifas.ahorro_usd,
          tarifa_funeraria_usd: tarifas.funeraria_usd,
          tarifa_salud_usd: tarifas.salud_usd,
          observaciones: datos.observaciones ?? null,
        },
      });

      // Ahora sí se impacta cada servicio.
      //
      // El renglón de servicio se resuelve primero (para saber adónde queda la
      // cobertura) y el detalle se escribe con ese dato: es lo que permite que
      // el reverso devuelva la cobertura exacta sin tener que adivinarla.
      for (const item of preparados) {
        const { detalle, montoUsd, montoBs } = item;
        const tasa = tasaDe(detalle.servicio);

        let datosDetalle: {
          semanas: number | null;
          tarifa_unitaria_usd: number | null;
          cobertura_ano_antes: number | null;
          cobertura_semana_antes: number | null;
          cobertura_ano_despues: number | null;
          cobertura_semana_despues: number | null;
          fecha_suspension_antes?: Date | null;
        } = {
          semanas: null,
          tarifa_unitaria_usd: null,
          cobertura_ano_antes: null,
          cobertura_semana_antes: null,
          cobertura_ano_despues: null,
          cobertura_semana_despues: null,
        };

        if (detalle.servicio === 'ahorro') {
          const cuenta = (item as any).cuenta;
          const saldoAnterior = Number(cuenta.saldo_usd);
          const saldoNuevo = redondear(saldoAnterior + montoUsd);
          // Cada moneda se mueve por su propio monto. Antes el saldo en
          // bolivares se recalculaba como saldo_usd * tasa del dia, y lo que se
          // habia depositado a otra tasa cambiaba de valor solo: un deposito de
          // 123,02 Bs sobre 100 Bs dejaba 221,43 en vez de 223,02 (20/11)
          const saldoNuevoBs = redondear(Number(cuenta.saldo_bs) + montoBs);

          await tx.movimientoAhorro.create({
            data: {
              cuenta_id: cuenta.id,
              tipo_movimiento: 'deposito',
              monto_usd: montoUsd,
              monto_bs: montoBs,
              tasa_cambio: tasa,
              saldo_anterior_usd: saldoAnterior,
              saldo_nuevo_usd: saldoNuevo,
              // En bolívares tal cual, sin pasar por los dólares: ese ida y
              // vuelta pierde céntimos y descuadra la libreta
              saldo_nuevo_bs: saldoNuevoBs,
              // El cuadre necesita saber si entraron bolívares o divisas, y si
              // fue presencial o por el cajero digital (req. 4 y 9)
              moneda: 'BS' as const,
              canal: datos.canal,
              concepto: detalle.concepto ?? 'Colecta',
              referencia: `COL-${colecta.id}`,
            },
          });

          await tx.cuentaAhorro.update({
            where: { id: cuenta.id },
            data: { saldo_usd: saldoNuevo, saldo_bs: saldoNuevoBs },
          });
        } else if (detalle.servicio === 'prestamo') {
          const prestamo = (item as any).prestamo;

          // El interés corre por día: se suma lo que va hasta hoy antes de repartir
          const { saldo_interes_usd: saldoInteres } = await ponerInteresAlDia(tx, prestamo);

          // Mismo orden que en el módulo de préstamos: mora, interés, capital
          const reparto = distribuirAbono(
            montoUsd,
            Number(prestamo.saldo_mora_usd),
            saldoInteres,
            Number(prestamo.saldo_capital_usd)
          );

          if (reparto.sobrante > 0) {
            throw new BadRequestError(
              `El abono al préstamo ${prestamo.numero_prestamo} excede la deuda en $${reparto.sobrante}`
            );
          }

          await tx.abonoPrestamo.create({
            data: {
              prestamo_id: prestamo.id,
              monto_usd: montoUsd,
              monto_bs: montoBs,
              tasa_cambio: tasa,
              aplicado_capital_usd: reparto.capital,
              aplicado_capital_bs: redondear(reparto.capital * tasa),
              aplicado_interes_usd: reparto.interes,
              aplicado_interes_bs: redondear(reparto.interes * tasa),
              aplicado_mora_usd: reparto.mora,
              aplicado_mora_bs: redondear(reparto.mora * tasa),
              concepto: detalle.concepto ?? `Colecta #${colecta.id}`,
              colecta_id: colecta.id,
            },
          });

          const capital = redondear(Number(prestamo.saldo_capital_usd) - reparto.capital);
          const interes = redondear(saldoInteres - reparto.interes);
          const mora = redondear(Number(prestamo.saldo_mora_usd) - reparto.mora);
          const saldado = capital <= 0 && interes <= 0 && mora <= 0;

          await tx.prestamo.update({
            where: { id: prestamo.id },
            data: {
              saldo_capital_usd: Math.max(capital, 0),
              saldo_capital_bs: redondear(Math.max(capital, 0) * tasa),
              saldo_interes_usd: Math.max(interes, 0),
              saldo_interes_bs: redondear(Math.max(interes, 0) * tasa),
              saldo_mora_usd: Math.max(mora, 0),
              saldo_mora_bs: redondear(Math.max(mora, 0) * tasa),
              // El dato que hoy obliga a abrir otra pantalla para saber cuándo
              // pagó por última vez (req. 5)
              fecha_ultimo_abono: new Date(),
              ...(saldado ? { estado: 'saldado' as const } : {}),
            },
          });

          // Mismo efecto que el abono directo: marca cuotas y va liberando las
          // garantías de a un fiador, en el orden elegido al otorgar el préstamo
          await sincronizarCuotas(tx, prestamo.id);
          await ajustarGarantias(tx, prestamo.id, tasa);
        } else {
          const acuerdo = (item as any).acuerdo;
          // Misma precedencia que en el calculo previo: manda la tarifa
          // general del parametro, el catalogo es solo respaldo.
          const general =
            detalle.servicio === 'funeraria' ? tarifas.funeraria_usd : tarifas.salud_usd;
          const tarifaUnitaria = general > 0 ? general : Number(acuerdo.tipo_acuerdo.monto_usd);

          // El reintegro es el cargo por reactivar: suma al total pero NO
          // mueve la cobertura, porque no cubre ninguna semana.
          const semanasPagadas = detalle.es_reintegro
            ? 0
            : (detalle.semanas ??
              datos.semanas ??
              (tarifaUnitaria > 0 ? Math.floor(montoUsd / tarifaUnitaria) : 0));

          // -----------------------------------------------------------
          // Cobertura: aquí es donde el pago se traduce a "hasta cuándo".
          //
          // Es una suma sobre el calendario, así que un pago de diciembre que
          // se pasa a enero no necesita ningún caso especial, y adelantar más
          // allá del año en curso tampoco.
          // -----------------------------------------------------------
          const coberturaAntes = coberturaDe(acuerdo, actual);
          const coberturaDespues =
            coberturaAntes && semanasPagadas > 0
              ? aplicarPago(coberturaAntes, semanasPagadas)
              : coberturaAntes;

          datosDetalle = {
            semanas: semanasPagadas,
            tarifa_unitaria_usd: tarifaUnitaria,
            cobertura_ano_antes: coberturaAntes?.ano ?? null,
            cobertura_semana_antes: coberturaAntes?.semana ?? null,
            cobertura_ano_despues: coberturaDespues?.ano ?? null,
            cobertura_semana_despues: coberturaDespues?.semana ?? null,
            // Para que el reverso pueda volver a suspenderlo si este cobro lo reactivó
            fecha_suspension_antes:
              acuerdo.estado === 'suspendido' ? (acuerdo.fecha_suspension ?? new Date()) : null,
          };

          const datosMovimiento = {
            acuerdo_id: acuerdo.id,
            tipo_movimiento: detalle.es_reintegro ? 'reintegro' : 'pago',
            monto_usd: montoUsd,
            monto_bs: montoBs,
            tasa_cambio: tasa,
            semanas_pagadas: semanasPagadas,
            // Hasta cuándo dejó cubierto el acuerdo ESTE movimiento
            ano_cobertura: coberturaDespues?.ano ?? null,
            semana_cobertura: coberturaDespues?.semana ?? null,
            // De qué cobro vino: es lo que permite deshacerlo con precisión
            colecta_id: colecta.id,
            concepto: detalle.concepto ?? (detalle.es_reintegro ? 'Reintegro' : 'Colecta'),
          };

          // `semanas_sin_pago` pasa a ser un valor derivado: se recalcula desde
          // la cobertura en vez de restarse a ciegas. Se sigue escribiendo
          // porque lo leen funeraria, salud y los reportes.
          const semanasRestantes = coberturaDespues
            ? semanasSinPagoDerivadas(coberturaDespues, actual)
            : Math.max(acuerdo.semanas_sin_pago - semanasPagadas, 0);

          // Se reactiva al pagar el reintegro, o al quedar sin atraso
          const reactivar =
            acuerdo.estado === 'suspendido' && (detalle.es_reintegro || semanasRestantes === 0);

          const datosAcuerdo = {
            semanas_sin_pago: semanasRestantes,
            ...(coberturaDespues
              ? {
                  ano_pagado_hasta: coberturaDespues.ano,
                  semana_pagada_hasta: coberturaDespues.semana,
                }
              : {}),
            // Cuándo se cobró, que es OTRO dato distinto de hasta cuándo cubre
            ...(semanasPagadas > 0 ? { fecha_ultimo_pago: new Date() } : {}),
            ...(reactivar ? { estado: 'activo' as const, fecha_suspension: null } : {}),
          };

          // Cómo quedó el acuerdo: el historial muestra si sigue suspendido
          const quedoSuspendido =
            acuerdo.estado === 'suspendido' && !reactivar ? (acuerdo.fecha_suspension ?? new Date()) : null;

          if (detalle.servicio === 'funeraria') {
            await tx.movimientoFuneraria.create({
              data: { ...datosMovimiento, fecha_suspension: quedoSuspendido },
            });
            await tx.acuerdoFuneraria.update({ where: { id: acuerdo.id }, data: datosAcuerdo });
          } else {
            await tx.movimientoSalud.create({
              data: {
                ...datosMovimiento,
                fecha_suspension: quedoSuspendido,
                ubicacion_id: datos.ubicacion_id ?? socio.ubicacion_id ?? null,
              },
            });
            await tx.acuerdoSalud.update({ where: { id: acuerdo.id }, data: datosAcuerdo });
          }
        }

        // El detalle se escribe al final, ya con la cobertura resuelta
        await tx.detalleColecta.create({
          data: {
            colecta_id: colecta.id,
            servicio: detalle.servicio,
            referencia_id: detalle.referencia_id,
            monto_usd: montoUsd,
            monto_bs: montoBs,
            es_reintegro: detalle.es_reintegro,
            concepto: detalle.concepto ?? null,
            ...datosDetalle,
          },
        });
      }

      // La caja es donde se ve al socio: si el cajero marca que asistio, la
      // asistencia queda registrada junto con el cobro. Si ya estaba marcada,
      // el indice unico la ignora sin romper la transaccion.
      if (datos.asamblea_id) {
        const asamblea = await tx.asamblea.findUnique({ where: { id: datos.asamblea_id } });
        if (!asamblea) throw new NotFoundError('Asamblea no encontrada');

        const previa = await tx.asistenciaAsamblea.findUnique({
          where: { asamblea_id_socio_id: { asamblea_id: datos.asamblea_id, socio_id: datos.socio_id } },
          select: { id: true, asistio: true },
        });
        const observacion = `${datos.asistio_asamblea ? 'Asistencia' : 'Inasistencia'} registrada en colecta #${colecta.id}`;
        if (!previa) {
          await tx.asistenciaAsamblea.create({
            data: {
              asamblea_id: datos.asamblea_id,
              socio_id: datos.socio_id,
              asistio: datos.asistio_asamblea,
              registrado_por: req.user!.userId,
              observacion,
            },
          });
        } else if (previa.asistio !== datos.asistio_asamblea && datos.asistio_asamblea) {
          // Un "No" anterior se corrige a "Sí"; una asistencia ya registrada no
          // se borra desde la caja
          await tx.asistenciaAsamblea.update({
            where: { id: previa.id },
            data: { asistio: true, registrado_por: req.user!.userId, observacion },
          });
        }
      }

      await registrarAuditoria(tx, {
        req,
        accion: 'COLECTA',
        modulo: 'colecta',
        registro_id: colecta.id,
        despues: { total_usd: totalUsd, detalles: datos.detalles.length },
      });

      return colecta;
    });

    const completa = await prisma.colecta.findUnique({
      where: { id: resultado.id },
      include: {
        detalles: true,
        socio: { select: { codigo_socio: true, cedula: true, nombre: true, apellido: true, email: true } },
        usuario: { select: { username: true, nombre_completo: true } },
      },
    });

    logger.info(`Colecta ${resultado.id} registrada: ${resultado.monto_total_usd} USD`);

    // El detalle le llega al socio por correo, sin hacer esperar a la caja
    const correoA = correoConfigurado() && completa?.socio.email?.trim() ? completa.socio.email.trim() : null;
    if (correoA) enviarDetalleColectaEnSegundoPlano(resultado.id);

    res.status(201).json({ success: true, data: { ...completa, correo_enviado_a: correoA } });
  } catch (error) {
    responderError(res, error, 'Error al registrar la colecta');
  }
};

/** GET /api/colecta/:id — para reimprimir el recibo */
export const obtenerColecta = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) throw new BadRequestError('ID inválido');

    const colecta = await prisma.colecta.findUnique({
      where: { id },
      include: {
        detalles: true,
        socio: { select: { codigo_socio: true, cedula: true, nombre: true, apellido: true } },
        usuario: { select: { username: true, nombre_completo: true } },
        semana_colecta: { select: { semana: true, ano: true } },
      },
    });

    if (!colecta) throw new NotFoundError('Colecta no encontrada');
    res.json({ success: true, data: colecta });
  } catch (error) {
    responderError(res, error, 'Error al obtener la colecta');
  }
};

/**
 * GET /api/colecta?fecha=YYYY-MM-DD&solo_mias=true&socio_id=
 * Colectas del día; por defecto las del cajero autenticado.
 */
export const listarColectas = async (req: Request, res: Response): Promise<void> => {
  try {
    const fecha = req.query.fecha ? new Date(String(req.query.fecha)) : new Date();
    if (isNaN(fecha.getTime())) throw new BadRequestError('Fecha inválida');

    const desde = new Date(fecha);
    desde.setHours(0, 0, 0, 0);
    const hasta = new Date(fecha);
    hasta.setHours(23, 59, 59, 999);

    const soloMias = String(req.query.solo_mias ?? 'true') === 'true';
    // El reverso desde la pantalla de cobro muestra solo al socio que se esta
    // atendiendo, no todo lo cobrado en el dia (observacion del 07/11)
    const socioId = req.query.socio_id ? Number(req.query.socio_id) : null;
    if (socioId !== null && (!Number.isInteger(socioId) || socioId <= 0)) {
      throw new BadRequestError('Socio inválido');
    }

    const where: Prisma.ColectaWhereInput = {
      fecha_colecta: { gte: desde, lte: hasta },
      // Las reversadas no suman: su efecto ya fue deshecho
      reversada: false,
      ...(soloMias ? { usuario_id: req.user!.userId } : {}),
      ...(socioId ? { socio_id: socioId } : {}),
    };

    const [colectas, agregado] = await Promise.all([
      prisma.colecta.findMany({
        where,
        orderBy: { fecha_colecta: 'desc' },
        include: {
          detalles: true,
          socio: { select: { codigo_socio: true, cedula: true, nombre: true, apellido: true } },
          usuario: { select: { username: true } },
        },
      }),
      prisma.colecta.aggregate({
        where,
        _sum: { monto_total_usd: true, monto_total_bs: true },
        _count: true,
      }),
    ]);

    res.json({
      success: true,
      data: {
        colectas,
        resumen: {
          cantidad: agregado._count,
          total_usd: Number(agregado._sum.monto_total_usd ?? 0),
          total_bs: Number(agregado._sum.monto_total_bs ?? 0),
        },
      },
    });
  } catch (error) {
    responderError(res, error, 'Error al listar las colectas');
  }
};

// ============================================
// CIERRE DE CAJA
// ============================================

/**
 * Suma lo cobrado por un cajero desde su último cierre hasta ahora,
 * desglosado por servicio. Es la base tanto de la vista previa como del cierre.
 */
async function calcularTotalesPendientes(usuarioId: number) {
  const ultimoCierre = await prisma.cierreCaja.findFirst({
    where: { usuario_id: usuarioId },
    orderBy: { fecha_cierre: 'desc' },
  });

  // Desde el último cierre; si nunca cerró, desde el inicio
  const desde = ultimoCierre ? ultimoCierre.fecha_cierre : new Date(0);
  const hasta = new Date();

  const colectas = await prisma.colecta.findMany({
    where: { usuario_id: usuarioId, fecha_colecta: { gt: desde, lte: hasta }, reversada: false },
    include: { detalles: true },
  });

  const totales = {
    ahorro_usd: 0, funeraria_usd: 0, salud_usd: 0, prestamos_usd: 0,
    ahorro_bs: 0, funeraria_bs: 0, salud_bs: 0, prestamos_bs: 0,
  };

  for (const colecta of colectas) {
    for (const d of colecta.detalles) {
      const usd = Number(d.monto_usd);
      const bs = Number(d.monto_bs);
      if (d.servicio === 'ahorro') { totales.ahorro_usd += usd; totales.ahorro_bs += bs; }
      else if (d.servicio === 'funeraria') { totales.funeraria_usd += usd; totales.funeraria_bs += bs; }
      else if (d.servicio === 'salud') { totales.salud_usd += usd; totales.salud_bs += bs; }
      else if (d.servicio === 'prestamo') { totales.prestamos_usd += usd; totales.prestamos_bs += bs; }
    }
  }

  const totalUsd = redondear(totales.ahorro_usd + totales.funeraria_usd + totales.salud_usd + totales.prestamos_usd);
  const totalBs = redondear(totales.ahorro_bs + totales.funeraria_bs + totales.salud_bs + totales.prestamos_bs);

  return {
    desde,
    hasta,
    cantidad_transacciones: colectas.length,
    colecta_ids: colectas.map((c) => c.id),
    totales: {
      ahorro_usd: redondear(totales.ahorro_usd),
      funeraria_usd: redondear(totales.funeraria_usd),
      salud_usd: redondear(totales.salud_usd),
      prestamos_usd: redondear(totales.prestamos_usd),
      ahorro_bs: redondear(totales.ahorro_bs),
      funeraria_bs: redondear(totales.funeraria_bs),
      salud_bs: redondear(totales.salud_bs),
      prestamos_bs: redondear(totales.prestamos_bs),
      total_usd: totalUsd,
      total_bs: totalBs,
    },
  };
}

/**
 * GET /api/colecta/cierre/previo
 * Vista previa del cierre: qué se va a cerrar, antes de confirmarlo.
 */
export const previoCierreCaja = async (req: Request, res: Response): Promise<void> => {
  try {
    const { colecta_ids: _ids, ...resumen } = await calcularTotalesPendientes(req.user!.userId);
    res.json({ success: true, data: resumen });
  } catch (error) {
    responderError(res, error, 'Error al calcular el cierre');
  }
};

/** POST /api/colecta/cierre */
export const cerrarCaja = async (req: Request, res: Response): Promise<void> => {
  try {
    const validacion = cerrarCajaSchema.safeParse(req.body);
    if (!validacion.success) {
      res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Datos inválidos', details: validacion.error.errors },
      });
      return;
    }

    const resumen = await calcularTotalesPendientes(req.user!.userId);

    if (resumen.cantidad_transacciones === 0) {
      throw new ConflictError('No hay colectas pendientes de cierre');
    }

    // Lo contado en físico (conciliación, 15/12) queda unido a este cierre
    const { tasa } = await obtenerTasaActual();
    const ingresos = await ingresosAbiertos(prisma, req.user!.userId);
    const fisico = ingresos.length > 0 ? totalizarFisico(ingresos, tasa) : null;

    const cierre = await prisma.$transaction(async (tx) => {
      const creado = await tx.cierreCaja.create({
        data: {
          total_fisico_bs: fisico?.total_bs ?? null,
          diferencia_bs: fisico ? redondear(fisico.total_bs - resumen.totales.total_bs) : null,
          tasa_conciliacion: fisico ? tasa : null,
          usuario_id: req.user!.userId,
          caja_id: req.user!.cajaId ?? null,
          // El mismo instante hasta el que se sumó: un cobro que entre mientras
          // se cierra queda para el próximo cierre, no en el aire entre los dos
          fecha_cierre: resumen.hasta,
          fecha_inicio_operacion: resumen.desde,
          fecha_fin_operacion: resumen.hasta,
          total_ahorro_usd: resumen.totales.ahorro_usd,
          total_funeraria_usd: resumen.totales.funeraria_usd,
          total_salud_usd: resumen.totales.salud_usd,
          total_prestamos_usd: resumen.totales.prestamos_usd,
          total_general_usd: resumen.totales.total_usd,
          total_ahorro_bs: resumen.totales.ahorro_bs,
          total_funeraria_bs: resumen.totales.funeraria_bs,
          total_salud_bs: resumen.totales.salud_bs,
          total_prestamos_bs: resumen.totales.prestamos_bs,
          total_general_bs: resumen.totales.total_bs,
          cantidad_transacciones: resumen.cantidad_transacciones,
          observaciones: validacion.data.observaciones ?? null,
        },
        include: { usuario: { select: { username: true, nombre_completo: true } } },
      });
      if (ingresos.length > 0) {
        await tx.ingresoConciliacion.updateMany({
          where: { id: { in: ingresos.map((i) => i.id) }, cierre_id: null },
          data: { cierre_id: creado.id },
        });
      }
      return creado;
    });

    logger.info(`Cierre de caja ${cierre.id}: ${cierre.total_general_usd} USD en ${cierre.cantidad_transacciones} transacciones`);
    res.status(201).json({ success: true, data: cierre });
  } catch (error) {
    responderError(res, error, 'Error al cerrar la caja');
  }
};

// ============================================
// CONCILIACIÓN DE CAJA (15/12)
// ============================================

const ingresoConciliacionSchema = z.object({
  medio: z.enum(MEDIOS_CONCILIACION),
  /** Sólo cuenta para "otro": los demás medios traen su moneda */
  moneda: z.enum(['BS', 'USD']).optional().nullable(),
  monto: z.number().positive('El monto debe ser mayor que cero').max(100_000_000_000),
  referencia: z.string().trim().max(100).optional().nullable(),
  justificacion: z.string().trim().max(1000).optional().nullable(),
});

/**
 * GET /api/colecta/conciliacion
 *
 * Lo cobrado desde el último cierre, por tipo, contra lo que el cajero anotó
 * en físico. Es lo mismo que va a cerrar el cierre de caja.
 */
export const obtenerConciliacion = async (req: Request, res: Response): Promise<void> => {
  try {
    const usuarioId = req.user!.userId;
    const [resumen, { tasa }, ingresos, usuario] = await Promise.all([
      calcularTotalesPendientes(usuarioId),
      obtenerTasaActual(),
      ingresosAbiertos(prisma, usuarioId),
      prisma.usuario.findUnique({ where: { id: usuarioId }, select: { username: true, nombre_completo: true } }),
    ]);
    const [sistema, movimientos] = await Promise.all([
      desgloseDeColectas(prisma, resumen.colecta_ids),
      movimientosDeCaja(prisma, usuarioId, resumen.desde, resumen.hasta),
    ]);
    const fisico = totalizarFisico(ingresos, tasa);

    res.json({
      success: true,
      data: {
        desde: resumen.desde,
        hasta: resumen.hasta,
        cajero: usuario?.nombre_completo || usuario?.username || '',
        tasa,
        cantidad_transacciones: resumen.cantidad_transacciones,
        sistema,
        total_sistema_usd: resumen.totales.total_usd,
        total_sistema_bs: resumen.totales.total_bs,
        movimientos,
        ingresos: ingresos.map((i) => ({ ...i, monto: Number(i.monto) })),
        fisico_por_medio: fisico.por_medio,
        total_fisico_bs: fisico.total_bs,
        // Positivo: sobra en caja; negativo: falta
        diferencia_bs: redondear(fisico.total_bs - resumen.totales.total_bs),
      },
    });
  } catch (error) {
    responderError(res, error, 'Error al preparar la conciliación');
  }
};

/**
 * El renglón tiene que ser de la caja abierta del cajero o de un cierre que
 * pueda corregir: desde el 19/12 lo contado se corrige también después de cerrar.
 */
async function ingresoEditable(req: Request) {
  const id = parseInt(String(req.params.id), 10);
  if (isNaN(id)) throw new BadRequestError('ID inválido');
  const ingreso = await prisma.ingresoConciliacion.findUnique({ where: { id } });
  if (!ingreso) throw new NotFoundError('Renglón no encontrado');
  if (ingreso.cierre_id !== null) await cierreAccesible(req, ingreso.cierre_id);
  else if (ingreso.usuario_id !== req.user!.userId) throw new NotFoundError('Renglón no encontrado');
  return ingreso;
}

/** "Efectivo bolívares Bs 1.500,00 — justificación", para el historial del cierre */
const describirIngreso = (i: IngresoConciliacion): string =>
  `${NOMBRE_MEDIO[i.medio as keyof typeof NOMBRE_MEDIO] ?? i.medio} ${i.moneda === 'USD' ? '$' : 'Bs'} ` +
  Number(i.monto).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
  (i.referencia ? ` · Ref. ${i.referencia}` : '') +
  (i.justificacion ? ` — ${i.justificacion}` : '');

/** Si el renglón es de un cierre ya hecho: rehace su diferencia y deja quién lo cambió */
async function anotarEnCierre(
  tx: Prisma.TransactionClient,
  req: Request,
  accion: 'CREATE' | 'UPDATE' | 'DELETE',
  antes: IngresoConciliacion | null,
  despues: IngresoConciliacion | null
): Promise<void> {
  const cierreId = (despues ?? antes)!.cierre_id;
  if (cierreId === null) return;
  await recalcularCierre(tx, cierreId);
  const detalle =
    accion === 'CREATE'
      ? `Agregó ${describirIngreso(despues!)}`
      : accion === 'DELETE'
        ? `Quitó ${describirIngreso(antes!)}`
        : `Cambió ${describirIngreso(antes!)} por ${describirIngreso(despues!)}`;
  await registrarAuditoria(tx, {
    req,
    accion,
    modulo: MODULO_AUDITORIA_CIERRE,
    registro_id: cierreId,
    antes,
    despues: { detalle, renglon: despues },
  });
}

/** POST /api/colecta/conciliacion/ingresos — con `cierre_id`, en un cierre ya hecho */
export const crearIngresoConciliacion = async (req: Request, res: Response): Promise<void> => {
  try {
    const v = ingresoConciliacionSchema.extend({ cierre_id: z.number().int().positive().optional().nullable() }).safeParse(req.body);
    if (!v.success) throw new BadRequestError(v.error.errors[0]?.message ?? 'Datos inválidos');
    const cierre = v.data.cierre_id ? await cierreAccesible(req, v.data.cierre_id) : null;
    if (cierre) exigirJustificacion(v.data.justificacion);
    const ingreso = await prisma.$transaction(async (tx) => {
      const creado = await tx.ingresoConciliacion.create({
        data: {
          // El dinero es de la caja que se cerró, aunque lo anote la supervisora
          usuario_id: cierre?.usuario_id ?? req.user!.userId,
          caja_id: cierre ? cierre.caja_id : (req.user!.cajaId ?? null),
          cierre_id: cierre?.id ?? null,
          medio: v.data.medio,
          moneda: monedaDelMedio(v.data.medio, v.data.moneda),
          monto: redondear(v.data.monto),
          referencia: v.data.referencia || null,
          justificacion: v.data.justificacion || null,
        },
      });
      await anotarEnCierre(tx, req, 'CREATE', null, creado);
      return creado;
    });
    res.status(201).json({ success: true, data: { ...ingreso, monto: Number(ingreso.monto) } });
  } catch (error) {
    responderError(res, error, 'Error al guardar el renglón');
  }
};

/** PUT /api/colecta/conciliacion/ingresos/:id */
export const actualizarIngresoConciliacion = async (req: Request, res: Response): Promise<void> => {
  try {
    const previo = await ingresoEditable(req);
    const v = ingresoConciliacionSchema.safeParse(req.body);
    if (!v.success) throw new BadRequestError(v.error.errors[0]?.message ?? 'Datos inválidos');
    if (previo.cierre_id !== null) exigirJustificacion(v.data.justificacion);
    const ingreso = await prisma.$transaction(async (tx) => {
      const cambiado = await tx.ingresoConciliacion.update({
        where: { id: previo.id },
        data: {
          medio: v.data.medio,
          moneda: monedaDelMedio(v.data.medio, v.data.moneda),
          monto: redondear(v.data.monto),
          referencia: v.data.referencia || null,
          justificacion: v.data.justificacion || null,
        },
      });
      await anotarEnCierre(tx, req, 'UPDATE', previo, cambiado);
      return cambiado;
    });
    res.json({ success: true, data: { ...ingreso, monto: Number(ingreso.monto) } });
  } catch (error) {
    responderError(res, error, 'Error al modificar el renglón');
  }
};

/** DELETE /api/colecta/conciliacion/ingresos/:id */
export const eliminarIngresoConciliacion = async (req: Request, res: Response): Promise<void> => {
  try {
    const previo = await ingresoEditable(req);
    await prisma.$transaction(async (tx) => {
      const quitado = await tx.ingresoConciliacion.delete({ where: { id: previo.id } });
      await anotarEnCierre(tx, req, 'DELETE', quitado, null);
    });
    res.json({ success: true, data: { id: previo.id } });
  } catch (error) {
    responderError(res, error, 'Error al quitar el renglón');
  }
};

// ============================================
// REVERSO DE COBRO
// ============================================

/**
 * POST /api/colecta/:id/reversar
 *
 * El cajero se equivoca y hay que deshacer el cobro. No se borra nada: se
 * marca la colecta como reversada y se crean movimientos espejo en cada
 * servicio, de modo que el historial del socio muestre el cobro y su reverso.
 *
 * Dos candados importantes:
 *  - No se reversa dos veces.
 *  - No se reversa una colecta ya incluida en un cierre de caja: los totales
 *    de ese cierre quedarían mintiendo. En ese caso hay que hacer un ajuste
 *    contable, no un reverso.
 */
export const reversarColecta = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseInt(String(req.params.id), 10);
    if (isNaN(id)) throw new BadRequestError('ID inválido');

    const validacion = reversarColectaSchema.safeParse(req.body);
    if (!validacion.success) {
      res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Datos inválidos', details: validacion.error.errors },
      });
      return;
    }

    const colecta = await prisma.colecta.findUnique({
      where: { id },
      include: { detalles: true },
    });

    if (!colecta) throw new NotFoundError('Colecta no encontrada');
    if (colecta.reversada) throw new ConflictError('Esta colecta ya fue reversada');

    // Sólo los cobros del día en curso; los de días anteriores no (01/12)
    exigirReversoDelDia(colecta.fecha_colecta);

    // ¿Quedó dentro de un cierre de caja ya hecho?
    const cierrePosterior = await prisma.cierreCaja.findFirst({
      where: { usuario_id: colecta.usuario_id, fecha_cierre: { gte: colecta.fecha_colecta } },
      orderBy: { fecha_cierre: 'asc' },
    });

    if (cierrePosterior) {
      throw new ConflictError(
        `La colecta ya está incluida en el cierre de caja #${cierrePosterior.id} ` +
          `del ${cierrePosterior.fecha_cierre.toISOString().slice(0, 10)}. ` +
          'Reversarla descuadraría ese cierre; corresponde un ajuste contable.'
      );
    }

    const tasa = Number(colecta.tasa_cambio);
    const actual = semanaActual();

    await prisma.$transaction(async (tx) => {
      // Dos reversos simultáneos pasaban los dos el chequeo de arriba y
      // devolvían la cobertura dos veces. Con el socio bloqueado se relee.
      await bloquearSocio(tx, colecta.socio_id);
      const vigente = await tx.colecta.findUnique({ where: { id }, select: { reversada: true } });
      if (vigente?.reversada) throw new ConflictError('Esta colecta ya fue reversada');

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
              concepto: `Reverso de colecta #${colecta.id}: ${validacion.data.motivo}`,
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
              motivo_reverso: validacion.data.motivo,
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
            concepto: `Reverso de colecta #${colecta.id}: ${validacion.data.motivo}`,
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
          motivo_reverso: validacion.data.motivo,
          reversada_por: req.user!.userId,
        },
      });

      await registrarAuditoria(tx, {
        req,
        accion: 'REVERSAR_COLECTA',
        modulo: 'colecta',
        registro_id: colecta.id,
        antes: { monto_total_usd: colecta.monto_total_usd },
        despues: { motivo: validacion.data.motivo },
      });
    });

    logger.info(`Colecta ${colecta.id} reversada por usuario ${req.user!.userId}`);

    // También se le avisa al socio por correo (pedido del 23/10)
    if (correoConfigurado()) enviarAvisoReversoEnSegundoPlano(colecta.id);

    res.json({ success: true, data: { id: colecta.id, reversada: true } });
  } catch (error) {
    responderError(res, error, 'Error al reversar la colecta');
  }
};

// ============================================
// REPORTES DE IMPRESIÓN
// ============================================

/**
 * Rango [desde, hasta] del período pedido, en hora local.
 *
 * Acepta `mes=YYYY-MM` además de `desde`/`hasta`. El cliente pidió el ingreso
 * mensual por concepto — el de salud en particular — sin tener que sumar a mano
 * los reportes diarios.
 */
function rangoFechas(req: Request): { desde: Date; hasta: Date } {
  const mes = req.query.mes ? String(req.query.mes) : '';
  if (mes) {
    if (!/^\d{4}-\d{2}$/.test(mes)) throw new BadRequestError('El mes debe tener el formato AAAA-MM');
    const [ano, numeroMes] = mes.split('-').map(Number) as [number, number];
    const desde = new Date(ano, numeroMes - 1, 1, 0, 0, 0, 0);
    // Día 0 del mes siguiente es el último del mes pedido, sin tabla de días
    const hasta = new Date(ano, numeroMes, 0, 23, 59, 59, 999);
    if (isNaN(desde.getTime())) throw new BadRequestError('Mes inválido');
    return { desde, hasta };
  }

  // El día de Venezuela: toISOString daba el día siguiente después de las 8 pm
  const hoy = textoDia(hoyDia());
  const desde = new Date(`${String(req.query.desde ?? hoy)}T00:00:00`);
  const hasta = new Date(`${String(req.query.hasta ?? req.query.desde ?? hoy)}T23:59:59.999`);

  if (isNaN(desde.getTime()) || isNaN(hasta.getTime())) {
    throw new BadRequestError('Fechas inválidas');
  }
  if (desde > hasta) throw new BadRequestError('La fecha desde no puede ser posterior a la fecha hasta');

  return { desde, hasta };
}

/**
 * GET /api/colecta/reportes/por-servicio?desde=&hasta=&servicio=&solo_mias=&solo_totales=
 *
 * Equivale a los reportes "Colecta Ahorro / Funeraria / Salud / Prestamos"
 * del sistema viejo, en UN endpoint con filtro de servicio. Verificado contra
 * esos reportes el 29/11; de ahí vienen:
 *   - el sector de cada cobro, para agrupar con subtotal y resumen por sector
 *     (total y personas), como el listado de funeraria y salud;
 *   - los cobros reversados del periodo ("Contratos Reversados");
 *   - en ahorro, la cuenta, y los depósitos y retiros hechos desde Ahorro;
 *   - en préstamos, los abonos hechos desde Préstamos, el interés cobrado y
 *     los préstamos desembolsados en el periodo.
 */
export const reportePorServicio = async (req: Request, res: Response): Promise<void> => {
  try {
    const { desde, hasta } = rangoFechas(req);
    const servicio = req.query.servicio ? String(req.query.servicio) : undefined;
    // El desglose por día de un mes no necesita los miles de renglones
    const soloTotales = String(req.query.solo_totales ?? 'false') === 'true';
    const soloMias = String(req.query.solo_mias ?? 'false') === 'true';
    const ubicacionId = req.query.ubicacion_id ? Number(req.query.ubicacion_id) : undefined;
    const canal = req.query.canal ? String(req.query.canal) : undefined;
    const incluye = (s: string) => !servicio || servicio === 'todos' || servicio === s;

    const todas = await prisma.colecta.findMany({
      where: {
        fecha_colecta: { gte: desde, lte: hasta },
        ...(soloMias ? { usuario_id: req.user!.userId } : {}),
        ...(ubicacionId ? { ubicacion_id: ubicacionId } : {}),
        ...(canal ? { canal } : {}),
      },
      orderBy: { fecha_colecta: 'asc' },
      include: {
        detalles: true,
        socio: { select: { codigo_socio: true, cedula: true, nombre: true, apellido: true } },
        usuario: { select: { username: true, nombre_completo: true } },
        ubicacion: { select: { id: true, codigo: true, nombre: true, direccion: true } },
      },
    });
    const colectas = todas.filter((c) => !c.reversada);

    // Número de acuerdo, cuenta de ahorro e interés del abono: en el detalle
    // sólo está el id. Se resuelven en pocas consultas en vez de una por fila.
    const ids = { funeraria: new Set<number>(), salud: new Set<number>(), ahorro: new Set<number>() };
    for (const colecta of todas) {
      for (const d of colecta.detalles) {
        if (!d.referencia_id) continue;
        if (d.servicio === 'funeraria' || d.servicio === 'salud' || d.servicio === 'ahorro') ids[d.servicio].add(d.referencia_id);
      }
    }

    const [acuerdosFun, acuerdosSal, cuentas, abonosDeColecta] = await Promise.all([
      ids.funeraria.size
        ? prisma.acuerdoFuneraria.findMany({ where: { id: { in: [...ids.funeraria] } }, select: { id: true, numero_acuerdo: true } })
        : [],
      ids.salud.size
        ? prisma.acuerdoSalud.findMany({ where: { id: { in: [...ids.salud] } }, select: { id: true, numero_acuerdo: true } })
        : [],
      ids.ahorro.size
        ? prisma.cuentaAhorro.findMany({ where: { id: { in: [...ids.ahorro] } }, select: { id: true, numero_cuenta: true } })
        : [],
      incluye('prestamo') && colectas.length
        ? prisma.abonoPrestamo.findMany({
            where: { colecta_id: { in: colectas.map((c) => c.id) } },
            select: { colecta_id: true, prestamo_id: true, aplicado_interes_bs: true, prestamo: { select: { numero_prestamo: true } } },
          })
        : [],
    ]);

    const referencia = new Map<string, string | null>([
      ...acuerdosFun.map((a) => [`funeraria-${a.id}`, a.numero_acuerdo] as const),
      ...acuerdosSal.map((a) => [`salud-${a.id}`, a.numero_acuerdo] as const),
      ...cuentas.map((c) => [`ahorro-${c.id}`, c.numero_cuenta] as const),
      ...abonosDeColecta.map((a) => [`prestamo-${a.prestamo_id}`, a.prestamo.numero_prestamo] as const),
    ]);
    const interesAbono = new Map(abonosDeColecta.map((a) => [`${a.colecta_id}-${a.prestamo_id}`, Number(a.aplicado_interes_bs)]));

    const sectorDe = (u: { codigo: string; nombre: string; direccion?: string | null } | null) =>
      u ? { sector_codigo: u.codigo, sector: etiquetaFeria(u) } : { sector_codigo: null, sector: null };

    // Una fila por detalle: es lo que se imprime
    const filas: Array<{
      colecta_id: number | null;
      fecha: Date;
      servicio: string;
      tipo: 'cobro' | 'deposito' | 'retiro' | 'abono';
      codigo_socio: string;
      cedula: string;
      socio: string;
      numero_acuerdo: string | null;
      semanas: number | null;
      pagado_hasta: { ano: number; semana: number } | null;
      pagado_hasta_texto: string;
      es_reintegro: boolean;
      concepto: string | null;
      interes_bs: number | null;
      monto_usd: number;
      monto_bs: number;
      cajero: string;
      cajero_nombre: string | null;
      oficina: string | null;
      sector_codigo: string | null;
      sector: string | null;
      canal: string;
    }> = colectas.flatMap((colecta) =>
      colecta.detalles
        .filter((d) => incluye(d.servicio))
        .map((d) => {
          const cubiertoHasta =
            d.cobertura_ano_despues !== null && d.cobertura_semana_despues !== null
              ? { ano: d.cobertura_ano_despues, semana: d.cobertura_semana_despues }
              : null;

          return {
            colecta_id: colecta.id,
            fecha: colecta.fecha_colecta,
            servicio: d.servicio,
            tipo: 'cobro' as const,
            codigo_socio: colecta.socio.codigo_socio,
            cedula: colecta.socio.cedula,
            socio: nombreEnMayusculas(`${colecta.socio.apellido}, ${colecta.socio.nombre}`),
            // N° de acuerdo, de cuenta o de préstamo, según el servicio
            numero_acuerdo: d.referencia_id ? (referencia.get(`${d.servicio}-${d.referencia_id}`) ?? null) : null,
            semanas: d.semanas,
            pagado_hasta: cubiertoHasta,
            pagado_hasta_texto: formatearPeriodo(cubiertoHasta),
            es_reintegro: d.es_reintegro,
            concepto: d.concepto,
            interes_bs: d.servicio === 'prestamo' && d.referencia_id ? (interesAbono.get(`${colecta.id}-${d.referencia_id}`) ?? null) : null,
            monto_usd: Number(d.monto_usd),
            monto_bs: Number(d.monto_bs),
            cajero: colecta.usuario.username,
            cajero_nombre: colecta.usuario.nombre_completo,
            oficina: colecta.ubicacion ? etiquetaFeria(colecta.ubicacion) : null,
            ...sectorDe(colecta.ubicacion),
            canal: colecta.canal,
          };
        })
    );

    // Lo que no pasa por la colecta: depósitos y retiros desde Ahorro y abonos
    // desde Préstamos. Sólo si no se filtró por sector o canal de la colecta.
    const fueraDeColecta = !ubicacionId && !canal;
    const filtroUsuario = soloMias ? { usuario_id: req.user!.userId } : { usuario_id: { not: null } };
    const [movimientosAhorro, abonosSueltos, desembolsos] = await Promise.all([
      fueraDeColecta && incluye('ahorro')
        ? prisma.movimientoAhorro.findMany({
            where: { fecha_movimiento: { gte: desde, lte: hasta }, ...filtroUsuario },
            include: {
              cuenta: {
                select: {
                  numero_cuenta: true,
                  socio: { select: { codigo_socio: true, cedula: true, nombre: true, apellido: true, ubicacion: { select: { codigo: true, nombre: true, direccion: true } } } },
                },
              },
              usuario: { select: { username: true, nombre_completo: true } },
            },
          })
        : [],
      fueraDeColecta && incluye('prestamo')
        ? prisma.abonoPrestamo.findMany({
            // El reintegro del Fondo no entra por caja: no es dinero recibido
            where: { fecha_abono: { gte: desde, lte: hasta }, colecta_id: null, fondo_grupo_id: null, reversado: false, ...filtroUsuario },
            include: {
              prestamo: {
                select: {
                  numero_prestamo: true,
                  socio: { select: { codigo_socio: true, cedula: true, nombre: true, apellido: true, ubicacion: { select: { codigo: true, nombre: true, direccion: true } } } },
                },
              },
              usuario: { select: { username: true, nombre_completo: true } },
            },
          })
        : [],
      fueraDeColecta && incluye('prestamo') && !soloMias
        ? prisma.prestamo.findMany({
            where: { fecha_desembolso: { gte: desde, lte: hasta } },
            orderBy: { numero_prestamo: 'asc' },
            select: {
              numero_prestamo: true,
              fecha_desembolso: true,
              monto_original_usd: true,
              monto_original_bs: true,
              estado: true,
              socio: { select: { codigo_socio: true, cedula: true, nombre: true, apellido: true } },
            },
          })
        : [],
    ]);

    for (const m of movimientosAhorro) {
      const s = m.cuenta.socio;
      const retiro = m.tipo_movimiento === 'retiro';
      filas.push({
        colecta_id: null,
        fecha: m.fecha_movimiento,
        servicio: 'ahorro',
        tipo: retiro ? 'retiro' : 'deposito',
        codigo_socio: s.codigo_socio,
        cedula: s.cedula,
        socio: nombreEnMayusculas(`${s.apellido}, ${s.nombre}`),
        numero_acuerdo: m.cuenta.numero_cuenta,
        semanas: null,
        pagado_hasta: null,
        pagado_hasta_texto: '—',
        es_reintegro: false,
        concepto: m.concepto,
        interes_bs: null,
        // Los retiros restan: el total es lo que quedó en caja
        monto_usd: retiro ? -Number(m.monto_usd) : Number(m.monto_usd),
        monto_bs: retiro ? -Number(m.monto_bs) : Number(m.monto_bs),
        cajero: m.usuario?.username ?? '',
        cajero_nombre: m.usuario?.nombre_completo ?? null,
        oficina: s.ubicacion ? etiquetaFeria(s.ubicacion) : null,
        ...sectorDe(s.ubicacion),
        canal: m.canal,
      });
    }
    for (const a of abonosSueltos) {
      const s = a.prestamo.socio;
      filas.push({
        colecta_id: null,
        fecha: a.fecha_abono,
        servicio: 'prestamo',
        tipo: 'abono',
        codigo_socio: s.codigo_socio,
        cedula: s.cedula,
        socio: nombreEnMayusculas(`${s.apellido}, ${s.nombre}`),
        numero_acuerdo: a.prestamo.numero_prestamo,
        semanas: null,
        pagado_hasta: null,
        pagado_hasta_texto: '—',
        es_reintegro: false,
        concepto: a.concepto,
        interes_bs: Number(a.aplicado_interes_bs),
        monto_usd: Number(a.monto_usd),
        monto_bs: Number(a.monto_bs),
        cajero: a.usuario?.username ?? '',
        cajero_nombre: a.usuario?.nombre_completo ?? null,
        oficina: s.ubicacion ? etiquetaFeria(s.ubicacion) : null,
        ...sectorDe(s.ubicacion),
        canal: 'presencial',
      });
    }
    filas.sort((x, y) => x.fecha.getTime() - y.fecha.getTime());

    // Cantidad de PERSONAS, no de operaciones: un socio que paga tres
    // servicios es una persona atendida, no tres.
    const personasPorServicio: Record<string, Set<string>> = {};
    const porServicio: Record<string, { cantidad: number; personas: number; usd: number; bs: number }> = {};

    for (const fila of filas) {
      const acc = (porServicio[fila.servicio] ??= { cantidad: 0, personas: 0, usd: 0, bs: 0 });
      acc.cantidad++;
      acc.usd += fila.monto_usd;
      acc.bs += fila.monto_bs;
      (personasPorServicio[fila.servicio] ??= new Set()).add(fila.codigo_socio);
    }

    for (const k of Object.keys(porServicio)) {
      porServicio[k]!.usd = redondear(porServicio[k]!.usd);
      porServicio[k]!.bs = redondear(porServicio[k]!.bs);
      porServicio[k]!.personas = personasPorServicio[k]!.size;
    }

    // Resumen por sector, como el cuadro "Distrito · Total · Num_Per" del
    // listado de funeraria y salud del sistema viejo
    const sectores = new Map<string, { codigo: string | null; sector: string; total_bs: number; total_usd: number; socios: Set<string>; lineas: number }>();
    for (const f of filas) {
      const clave = f.sector_codigo ?? 'sin';
      const e = sectores.get(clave) ?? { codigo: f.sector_codigo, sector: f.sector ?? 'Sin sector', total_bs: 0, total_usd: 0, socios: new Set(), lineas: 0 };
      e.total_bs += f.monto_bs;
      e.total_usd += f.monto_usd;
      e.socios.add(f.codigo_socio);
      e.lineas++;
      sectores.set(clave, e);
    }
    const por_sector = [...sectores.values()]
      .map((e) => ({ codigo: e.codigo, sector: e.sector, total_bs: redondear(e.total_bs), total_usd: redondear(e.total_usd), personas: e.socios.size, lineas: e.lineas }))
      .sort((x, y) => (x.codigo ?? '~').localeCompare(y.codigo ?? '~'));

    const usuariosReverso = new Map(
      (
        await prisma.usuario.findMany({
          where: { id: { in: [...new Set(todas.map((c) => c.reversada_por).filter((x): x is number => x !== null))] } },
          select: { id: true, username: true, nombre_completo: true },
        })
      ).map((u) => [u.id, u.nombre_completo || u.username])
    );
    const reversados = todas
      .filter((c) => c.reversada)
      .flatMap((c) =>
        c.detalles
          .filter((d) => incluye(d.servicio))
          .map((d) => ({
            colecta_id: c.id,
            fecha: c.fecha_colecta,
            fecha_reverso: c.fecha_reverso,
            servicio: d.servicio,
            codigo_socio: c.socio.codigo_socio,
            socio: nombreEnMayusculas(`${c.socio.apellido}, ${c.socio.nombre}`),
            numero_acuerdo: d.referencia_id ? (referencia.get(`${d.servicio}-${d.referencia_id}`) ?? null) : null,
            semanas: d.semanas,
            monto_bs: Number(d.monto_bs),
            motivo: c.motivo_reverso,
            reversada_por: c.reversada_por ? (usuariosReverso.get(c.reversada_por) ?? null) : null,
          }))
      );

    res.json({
      success: true,
      data: {
        desde,
        hasta,
        filas: soloTotales ? [] : filas,
        por_dia: totalesPorDia(filas),
        por_sector,
        reversados,
        desembolsos: desembolsos.map((p) => ({
          numero_prestamo: p.numero_prestamo,
          fecha: p.fecha_desembolso,
          codigo_socio: p.socio.codigo_socio,
          cedula: p.socio.cedula,
          socio: nombreEnMayusculas(`${p.socio.apellido}, ${p.socio.nombre}`),
          monto_usd: Number(p.monto_original_usd),
          monto_bs: Number(p.monto_original_bs),
          estado: p.estado,
        })),
        resumen: {
          por_servicio: porServicio,
          cantidad: filas.length,
          personas: new Set(filas.map((f) => f.codigo_socio)).size,
          total_usd: redondear(filas.reduce((a, f) => a + f.monto_usd, 0)),
          total_bs: redondear(filas.reduce((a, f) => a + f.monto_bs, 0)),
        },
      },
    });
  } catch (error) {
    responderError(res, error, 'Error al generar el reporte');
  }
};

// ============================================
// CUADRE DE CAJA POR OFICINA, COLECTOR Y CANAL
// ============================================

/** Totales por servicio de un conjunto de colectas, mas su cuenta de personas. */
interface TotalesCuadre {
  ahorro_usd: number;
  funeraria_usd: number;
  salud_usd: number;
  prestamos_usd: number;
  total_usd: number;
  ahorro_bs: number;
  funeraria_bs: number;
  salud_bs: number;
  prestamos_bs: number;
  total_bs: number;
  operaciones: number;
  personas: number;
}

const totalesVacios = (): TotalesCuadre => ({
  ahorro_usd: 0, funeraria_usd: 0, salud_usd: 0, prestamos_usd: 0, total_usd: 0,
  ahorro_bs: 0, funeraria_bs: 0, salud_bs: 0, prestamos_bs: 0, total_bs: 0,
  operaciones: 0, personas: 0,
});

const redondearTotales = (t: TotalesCuadre): TotalesCuadre => ({
  ...t,
  ahorro_usd: redondear(t.ahorro_usd),
  funeraria_usd: redondear(t.funeraria_usd),
  salud_usd: redondear(t.salud_usd),
  prestamos_usd: redondear(t.prestamos_usd),
  total_usd: redondear(t.total_usd),
  ahorro_bs: redondear(t.ahorro_bs),
  funeraria_bs: redondear(t.funeraria_bs),
  salud_bs: redondear(t.salud_bs),
  prestamos_bs: redondear(t.prestamos_bs),
  total_bs: redondear(t.total_bs),
});

/**
 * GET /api/colecta/reportes/caja?desde=&hasta=&ubicacion_id=&usuario_id=&canal=
 *
 * Requisito 9: el cuadre se pide por oficina, por colector y por canal, con el
 * detalle de cada uno Y un consolidado general. Antes habia que sumar a mano
 * los reportes diarios de cada oficina para saber lo del mes.
 *
 * "Cantidad de personas atendidas" cuenta SOCIOS DISTINTOS, no operaciones:
 * un socio que paga ahorro, funeraria y salud es una persona, no tres. (El
 * cliente aun debe confirmar este criterio.)
 */
export const reporteCaja = async (req: Request, res: Response): Promise<void> => {
  try {
    const { desde, hasta } = rangoFechas(req);

    // Filtro por la caja desde donde se cobró. "sin" son los anteriores a que
    // se guardara la caja (28/11); desde el 29/11 "Admin" cuenta como caja 1.
    // El Cajero Digital es una caja más, como la oficina 03 del sistema viejo
    // (29/11): son los cobros por el canal digital, los haya validado quien sea.
    const cajaParam = req.query.caja_id !== undefined ? String(req.query.caja_id) : '';
    let filtroCaja: { caja_id?: number | null; canal?: string | { not: string } } = {};
    let filtroCajaAbonos: { caja_id?: number | null; id?: number } = {};
    if (cajaParam === 'digital') {
      filtroCaja = { canal: 'digital' };
      filtroCajaAbonos = { id: -1 }; // los abonos sueltos no tienen canal digital
    } else if (cajaParam === 'sin') {
      filtroCaja = { caja_id: null, canal: { not: 'digital' } };
      filtroCajaAbonos = { caja_id: null };
    } else if (cajaParam) {
      const id = Number(cajaParam);
      if (!Number.isInteger(id)) throw new BadRequestError('Caja inválida');
      filtroCaja = { caja_id: id, canal: { not: 'digital' } };
      filtroCajaAbonos = { caja_id: id };
    }

    // Se traen también las reversadas: no suman, pero el detalle las muestra
    // para poder ubicar quién se equivocó y quién lo corrigió (28/11)
    const todas = await prisma.colecta.findMany({
      where: {
        fecha_colecta: { gte: desde, lte: hasta },
        ...(req.query.ubicacion_id ? { ubicacion_id: Number(req.query.ubicacion_id) } : {}),
        ...(req.query.usuario_id ? { usuario_id: Number(req.query.usuario_id) } : {}),
        ...(req.query.canal ? { canal: String(req.query.canal) } : {}),
        ...filtroCaja,
      },
      orderBy: { fecha_colecta: 'asc' },
      include: {
        detalles: true,
        socio: { select: { codigo_socio: true, nombre: true, apellido: true } },
        usuario: { select: { id: true, username: true, nombre_completo: true } },
        ubicacion: { select: { id: true, codigo: true, nombre: true, direccion: true } },
        caja: { select: { id: true, nombre: true } },
      },
    });
    const colectas = todas.filter((c) => !c.reversada);

    const reversores = new Map(
      (
        await prisma.usuario.findMany({
          where: { id: { in: [...new Set(todas.map((c) => c.reversada_por).filter((x): x is number => x !== null))] } },
          select: { id: true, username: true, nombre_completo: true },
        })
      ).map((u) => [u.id, u.nombre_completo || u.username])
    );

    // Lo que pasa por caja fuera de la colecta: depósitos y retiros hechos
    // desde Ahorro y abonos sueltos desde Préstamos. Sólo los que guardaron
    // quién los hizo; los de la colecta y las multas no lo llevan aquí.
    const filtroUsuario = req.query.usuario_id ? { usuario_id: Number(req.query.usuario_id) } : { usuario_id: { not: null } };
    const sinFiltrosDeColecta = !req.query.ubicacion_id && !req.query.canal;
    const [movimientosAhorro, abonosSueltos] = sinFiltrosDeColecta
      ? await Promise.all([
          prisma.movimientoAhorro.findMany({
            where: { fecha_movimiento: { gte: desde, lte: hasta }, ...filtroCaja, ...filtroUsuario },
            orderBy: { fecha_movimiento: 'asc' },
            include: {
              cuenta: { select: { numero_cuenta: true, socio: { select: { codigo_socio: true, nombre: true, apellido: true } } } },
              usuario: { select: { username: true, nombre_completo: true } },
              caja: { select: { id: true, nombre: true } },
            },
          }),
          prisma.abonoPrestamo.findMany({
            where: { fecha_abono: { gte: desde, lte: hasta }, colecta_id: null, fondo_grupo_id: null, ...filtroCajaAbonos, ...filtroUsuario },
            orderBy: { fecha_abono: 'asc' },
            include: {
              prestamo: { select: { numero_prestamo: true, socio: { select: { codigo_socio: true, nombre: true, apellido: true } } } },
              usuario: { select: { username: true, nombre_completo: true } },
              caja: { select: { id: true, nombre: true } },
            },
          }),
        ])
      : [[], []];

    // Un acumulador por cada corte pedido, alimentados en una sola pasada
    const porOficina = new Map<string, { clave: string; nombre: string; totales: TotalesCuadre; socios: Set<string> }>();
    const porColector = new Map<string, { clave: string; nombre: string; totales: TotalesCuadre; socios: Set<string> }>();
    const porCanal = new Map<string, { clave: string; nombre: string; totales: TotalesCuadre; socios: Set<string> }>();
    const consolidado = totalesVacios();
    const sociosTotales = new Set<string>();

    // Por caja: lo que la cooperativa mira durante el día para saber cuál
    // está llena y cuál suave, como en "Cierre caja oficina" del sistema viejo
    type CorteCaja = {
      clave: string;
      nombre: string;
      totales: TotalesCuadre;
      socios: Set<string>;
      reversadas: number;
      ahorro_depositos_bs: number;
      ahorro_depositos_usd: number;
      ahorro_retiros_bs: number;
      ahorro_retiros_usd: number;
      abonos_prestamo_bs: number;
      abonos_prestamo_usd: number;
      otros_movimientos: number;
      ultimo_movimiento: Date | null;
    };
    const porCaja = new Map<string, CorteCaja>();
    const cajaDe = (r: { canal?: string; caja: { id: number; nombre: string } | null }) =>
      r.canal === 'digital'
        ? { clave: 'digital', nombre: 'Cajero Digital' }
        : r.caja
          ? { clave: String(r.caja.id), nombre: r.caja.nombre }
          : { clave: 'sin', nombre: 'Sin caja (anteriores al 28/11)' };
    const corteCaja = (r: { canal?: string; caja: { id: number; nombre: string } | null }): CorteCaja => {
      const { clave, nombre } = cajaDe(r);
      let c = porCaja.get(clave);
      if (!c) {
        c = {
          clave,
          nombre,
          totales: totalesVacios(),
          socios: new Set(),
          reversadas: 0,
          ahorro_depositos_bs: 0,
          ahorro_depositos_usd: 0,
          ahorro_retiros_bs: 0,
          ahorro_retiros_usd: 0,
          abonos_prestamo_bs: 0,
          abonos_prestamo_usd: 0,
          otros_movimientos: 0,
          ultimo_movimiento: null,
        };
        porCaja.set(clave, c);
      }
      return c;
    };
    const marcarHora = (c: CorteCaja, fecha: Date) => {
      if (!c.ultimo_movimiento || fecha > c.ultimo_movimiento) c.ultimo_movimiento = fecha;
    };

    const acumular = (
      mapa: Map<string, { clave: string; nombre: string; totales: TotalesCuadre; socios: Set<string> }>,
      clave: string,
      nombre: string,
      colecta: (typeof colectas)[number]
    ) => {
      const entrada = mapa.get(clave) ?? { clave, nombre, totales: totalesVacios(), socios: new Set<string>() };
      sumarColecta(entrada.totales, colecta);
      entrada.socios.add(colecta.socio.codigo_socio);
      mapa.set(clave, entrada);
    };

    function sumarColecta(t: TotalesCuadre, colecta: (typeof colectas)[number]) {
      t.operaciones++;
      for (const d of colecta.detalles) {
        const usd = Number(d.monto_usd);
        const bs = Number(d.monto_bs);
        if (d.servicio === 'ahorro') { t.ahorro_usd += usd; t.ahorro_bs += bs; }
        else if (d.servicio === 'funeraria') { t.funeraria_usd += usd; t.funeraria_bs += bs; }
        else if (d.servicio === 'salud') { t.salud_usd += usd; t.salud_bs += bs; }
        else if (d.servicio === 'prestamo') { t.prestamos_usd += usd; t.prestamos_bs += bs; }
        t.total_usd += usd;
        t.total_bs += bs;
      }
    }

    for (const colecta of colectas) {
      acumular(porOficina, String(colecta.ubicacion_id ?? 'sin-oficina'),
        colecta.ubicacion ? etiquetaFeria(colecta.ubicacion) : 'Sin sector asignado', colecta);
      acumular(porColector, String(colecta.usuario.id),
        colecta.usuario.nombre_completo || colecta.usuario.username, colecta);
      acumular(porCanal, colecta.canal,
        colecta.canal === 'digital' ? 'Cajero digital' : 'Presencial', colecta);

      const c = corteCaja(colecta);
      sumarColecta(c.totales, colecta);
      c.socios.add(colecta.socio.codigo_socio);
      marcarHora(c, colecta.fecha_colecta);

      sumarColecta(consolidado, colecta);
      sociosTotales.add(colecta.socio.codigo_socio);
    }
    for (const colecta of todas) {
      if (!colecta.reversada) continue;
      const c = corteCaja(colecta);
      c.reversadas++;
      marcarHora(c, colecta.fecha_colecta);
    }
    for (const m of movimientosAhorro) {
      const c = corteCaja(m);
      const bs = Number(m.monto_bs);
      const usd = Number(m.monto_usd);
      if (m.tipo_movimiento === 'retiro') { c.ahorro_retiros_bs += bs; c.ahorro_retiros_usd += usd; }
      else { c.ahorro_depositos_bs += bs; c.ahorro_depositos_usd += usd; }
      c.otros_movimientos++;
      c.socios.add(m.cuenta.socio.codigo_socio);
      sociosTotales.add(m.cuenta.socio.codigo_socio);
      marcarHora(c, m.fecha_movimiento);
    }
    for (const a of abonosSueltos) {
      const c = corteCaja(a);
      if (!a.reversado) {
        c.abonos_prestamo_bs += Number(a.monto_bs);
        c.abonos_prestamo_usd += Number(a.monto_usd);
      }
      c.otros_movimientos++;
      c.socios.add(a.prestamo.socio.codigo_socio);
      sociosTotales.add(a.prestamo.socio.codigo_socio);
      marcarHora(c, a.fecha_abono);
    }

    const materializar = (
      mapa: Map<string, { clave: string; nombre: string; totales: TotalesCuadre; socios: Set<string> }>
    ) =>
      [...mapa.values()]
        .map((e) => ({
          clave: e.clave,
          nombre: e.nombre,
          totales: redondearTotales({ ...e.totales, personas: e.socios.size }),
        }))
        .sort((a, b) => b.totales.total_usd - a.totales.total_usd);

    const por_caja = [...porCaja.values()]
      .map((c) => ({
        clave: c.clave,
        nombre: c.nombre,
        totales: redondearTotales({ ...c.totales, personas: c.socios.size }),
        reversadas: c.reversadas,
        ahorro_depositos_bs: redondear(c.ahorro_depositos_bs),
        ahorro_depositos_usd: redondear(c.ahorro_depositos_usd),
        ahorro_retiros_bs: redondear(c.ahorro_retiros_bs),
        ahorro_retiros_usd: redondear(c.ahorro_retiros_usd),
        abonos_prestamo_bs: redondear(c.abonos_prestamo_bs),
        abonos_prestamo_usd: redondear(c.abonos_prestamo_usd),
        otros_movimientos: c.otros_movimientos,
        ultimo_movimiento: c.ultimo_movimiento,
      }))
      // Las cajas en su orden, luego el Cajero Digital y "sin caja" al final
      .sort((a, b) => {
        const orden = (k: string) => (k === 'sin' ? 1e9 : k === 'digital' ? 1e8 : Number(k));
        return orden(a.clave) - orden(b.clave);
      });

    // Detalle con NOMBRES: el cliente lo pidió para poder rastrear diferencias
    // en el consolidado sin tener que cruzar contra otro listado. Con la caja,
    // el cajero, la hora y los reversos, para ubicar quién hizo cada cobro.
    const detalle = todas.map((c) => {
      const servicio = (s: string) =>
        redondear(c.detalles.filter((d) => d.servicio === s).reduce((t, d) => t + Number(d.monto_bs), 0));
      return {
        colecta_id: c.id,
        fecha: c.fecha_colecta,
        codigo_socio: c.socio.codigo_socio,
        socio: nombreEnMayusculas(`${c.socio.apellido}, ${c.socio.nombre}`),
        oficina: c.ubicacion ? etiquetaFeria(c.ubicacion) : null,
        caja: cajaDe(c).clave === 'sin' ? null : cajaDe(c).nombre,
        colector: c.usuario.nombre_completo || c.usuario.username,
        canal: c.canal,
        semanas: c.semanas_cobradas,
        ahorro_bs: servicio('ahorro'),
        funeraria_bs: servicio('funeraria'),
        salud_bs: servicio('salud'),
        prestamo_bs: servicio('prestamo'),
        monto_usd: Number(c.monto_total_usd),
        monto_bs: Number(c.monto_total_bs),
        reversada: c.reversada,
        fecha_reverso: c.fecha_reverso,
        motivo_reverso: c.motivo_reverso,
        reversada_por: c.reversada_por ? (reversores.get(c.reversada_por) ?? null) : null,
      };
    });

    const otros_movimientos = [
      ...movimientosAhorro.map((m) => ({
        clave: `aho-${m.id}`,
        fecha: m.fecha_movimiento,
        tipo: m.tipo_movimiento === 'retiro' ? ('retiro_ahorro' as const) : ('deposito_ahorro' as const),
        referencia: m.cuenta.numero_cuenta,
        codigo_socio: m.cuenta.socio.codigo_socio,
        socio: nombreEnMayusculas(`${m.cuenta.socio.apellido}, ${m.cuenta.socio.nombre}`),
        caja: cajaDe(m).clave === 'sin' ? null : cajaDe(m).nombre,
        usuario: m.usuario ? m.usuario.nombre_completo || m.usuario.username : null,
        monto_usd: Number(m.monto_usd),
        monto_bs: Number(m.monto_bs),
        reversado: false,
      })),
      ...abonosSueltos.map((a) => ({
        clave: `abo-${a.id}`,
        fecha: a.fecha_abono,
        tipo: 'abono_prestamo' as const,
        referencia: a.prestamo.numero_prestamo,
        codigo_socio: a.prestamo.socio.codigo_socio,
        socio: nombreEnMayusculas(`${a.prestamo.socio.apellido}, ${a.prestamo.socio.nombre}`),
        caja: a.caja?.nombre ?? null,
        usuario: a.usuario ? a.usuario.nombre_completo || a.usuario.username : null,
        monto_usd: Number(a.monto_usd),
        monto_bs: Number(a.monto_bs),
        reversado: a.reversado,
      })),
    ].sort((x, y) => x.fecha.getTime() - y.fecha.getTime());

    res.json({
      success: true,
      data: {
        desde,
        hasta,
        por_caja,
        por_oficina: materializar(porOficina),
        por_colector: materializar(porColector),
        por_canal: materializar(porCanal),
        consolidado: redondearTotales({ ...consolidado, personas: sociosTotales.size }),
        detalle,
        otros_movimientos,
      },
    });
  } catch (error) {
    responderError(res, error, 'Error al generar el cuadre de caja');
  }
};

// ============================================
// EXPORTACIÓN DE PAGOS PARA LA FUNERARIA
// ============================================

/**
 * GET /api/colecta/reportes/funeraria.txt?desde=&hasta=&mes=
 *
 * Requisito 10: el archivo con los pagos de funeraria que el personal envía
 * por correo a la entidad externa para que actualice su sistema.
 *
 * El formato se tomó del sistema actual (`rep_colecta_txt.php`), comparado
 * byte a byte con su archivo del 09/12/2026: un registro por línea, cada campo
 * entre comillas simples, separados por coma, y el registro cerrado con `;`:
 *
 *   'socio','acuerdo','nombre','semana','monto','monto';
 *
 * Detalles que importan porque el receptor los espera así:
 *
 *   - Las líneas se separan con un retorno de carro solo (`\r`), como el
 *     sistema actual. El Bloc de notas de Windows las muestra una por renglón.
 *   - El número de acuerdo va en 8 caracteres, rellenado con espacios a la
 *     derecha ('13124-0 ').
 *   - El nombre va en mayúsculas, apellidos primero y SIN coma, porque la coma
 *     es el separador de campos.
 *   - La semana es la semana hasta la que quedó cubierto el acuerdo, en dos
 *     dígitos ('07'), sin el año.
 *   - Un pago que cruza de año va en DOS líneas: la del año que cierra, hasta su
 *     última semana, y la del año nuevo, cada una con el monto de sus semanas
 *     (3 semanas a 702,26 = '52','2106.78' y 7 más = '07','4915.82').
 *   - El monto va en bolívares y se repite en los dos últimos campos.
 *   - El archivo va en UTF-8: el del sistema actual trae la Ñ así.
 *
 * Se descarga; no se envía por correo. El cliente no pidió envío automático.
 */
export const exportarFuneraria = async (req: Request, res: Response): Promise<void> => {
  try {
    const { desde, hasta } = rangoFechas(req);

    const colectas = await prisma.colecta.findMany({
      where: { fecha_colecta: { gte: desde, lte: hasta }, reversada: false },
      orderBy: { fecha_colecta: 'asc' },
      include: {
        detalles: { where: { servicio: 'funeraria' } },
        socio: { select: { codigo_socio: true, nombre: true, apellido: true } },
      },
    });

    const ids = [
      ...new Set(
        colectas.flatMap((c) => c.detalles.map((d) => d.referencia_id).filter((x): x is number => x !== null))
      ),
    ];
    const acuerdos = ids.length
      ? await prisma.acuerdoFuneraria.findMany({
          where: { id: { in: ids } },
          select: { id: true, numero_acuerdo: true },
        })
      : [];
    const numeroPorAcuerdo = new Map(acuerdos.map((a) => [a.id, a.numero_acuerdo]));

    /** Comilla simple dentro de un campo rompería el formato del receptor. */
    const limpiar = (texto: string): string => texto.replace(/'/g, ' ').trim();

    const registros: string[] = [];
    const filas: {
      socio: string;
      acuerdo: string;
      nombre: string;
      semana: number | null;
      ano: number | null;
      monto_bs: number;
    }[] = [];

    for (const colecta of colectas) {
      for (const d of colecta.detalles) {
        // Los reintegros no son cobertura del servicio: no van en el archivo
        if (d.es_reintegro || !d.referencia_id) continue;

        const numeroAcuerdo = numeroPorAcuerdo.get(d.referencia_id) ?? '';
        // Apellidos primero y sin coma: la coma separa campos
        const nombre = limpiar(`${colecta.socio.apellido} ${colecta.socio.nombre}`).toUpperCase();

        for (const tramo of tramosPorAno(d)) {
          const montoBs = tramo.monto_bs.toFixed(2);
          registros.push(
            [
              colecta.socio.codigo_socio,
              // 8 caracteres, rellenado con espacios a la derecha
              numeroAcuerdo.padEnd(8, ' ').slice(0, 8),
              nombre,
              tramo.semana !== null ? String(tramo.semana).padStart(2, '0') : '',
              montoBs,
              montoBs,
            ]
              .map((campo) => `'${campo}'`)
              .join(',')
          );

          filas.push({
            socio: colecta.socio.codigo_socio,
            acuerdo: numeroAcuerdo,
            nombre,
            semana: tramo.semana,
            ano: tramo.ano,
            monto_bs: tramo.monto_bs,
          });
        }
      }
    }

    // Un registro por línea, separadas con `\r` como el sistema actual
    const contenido = registros.map((r) => `${r};\r`).join('');

    // `formato=json` devuelve las filas para poder previsualizarlas en pantalla
    // antes de descargar; el personal quiere ver qué va a enviar.
    if (String(req.query.formato ?? '') === 'json') {
      res.json({
        success: true,
        data: {
          desde,
          hasta,
          filas,
          cantidad: filas.length,
          total_bs: redondear(filas.reduce((a, f) => a + f.monto_bs, 0)),
          // Con saltos de línea normales para que la pantalla los muestre
          vista_previa: contenido.replace(/\r/g, '\n').slice(0, 500),
        },
      });
      return;
    }

    const nombreArchivo = `funeraria_${desde.toISOString().slice(0, 10)}_${hasta
      .toISOString()
      .slice(0, 10)}.txt`;

    // UTF-8, como el archivo que genera hoy el sistema actual (la Ñ va en dos bytes)
    res.setHeader('Content-Type', 'text/plain; charset=UTF-8');
    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo}"`);
    res.send(Buffer.from(contenido, 'utf8'));
  } catch (error) {
    responderError(res, error, 'Error al generar el archivo para la funeraria');
  }
};

/** Cuenta contable de cada servicio, configurable en Parámetros del sistema. */
const CUENTAS_CONTABLES: Record<string, { clave: string; porDefecto: string; nombre: string }> = {
  ahorro: { clave: 'CUENTA_CONTABLE_AHORRO', porDefecto: '21210702002', nombre: 'Colecta Ahorro' },
  funeraria: { clave: 'CUENTA_CONTABLE_FUNERARIA', porDefecto: '21210302001', nombre: 'Colecta Funeraria' },
  salud: { clave: 'CUENTA_CONTABLE_SALUD', porDefecto: '41110108008', nombre: 'Colecta Salud' },
  prestamo: { clave: 'CUENTA_CONTABLE_PRESTAMOS', porDefecto: '', nombre: 'Colecta Prestamos' },
  caja: { clave: 'CUENTA_CONTABLE_CAJA', porDefecto: '', nombre: 'Caja' },
};

/**
 * GET /api/colecta/reportes/asiento-contable?desde=&hasta=
 *
 * Reproduce el asiento del sistema viejo: una línea por servicio con su cuenta
 * contable, el monto al HABER, y la contrapartida de caja al DEBE por el total.
 * Los montos van en bolívares, como en el original.
 *
 * Los códigos de cuenta se leen de Parámetros del sistema; los valores por
 * defecto son los que usa hoy el sistema viejo.
 */
export const asientoContable = async (req: Request, res: Response): Promise<void> => {
  try {
    const { desde, hasta } = rangoFechas(req);

    const colectas = await prisma.colecta.findMany({
      where: { fecha_colecta: { gte: desde, lte: hasta }, reversada: false },
      include: { detalles: true },
    });

    const totales: Record<string, number> = {};
    for (const colecta of colectas) {
      for (const d of colecta.detalles) {
        totales[d.servicio] = (totales[d.servicio] ?? 0) + Number(d.monto_bs);
      }
    }

    const parametros = await prisma.parametroSistema.findMany({
      where: { clave: { in: Object.values(CUENTAS_CONTABLES).map((c) => c.clave) } },
    });
    const valorParametro = (clave: string, porDefecto: string): string =>
      parametros.find((p) => p.clave === clave)?.valor ?? porDefecto;

    const lineas = Object.entries(totales)
      .filter(([, monto]) => monto > 0)
      .map(([servicio, monto]) => {
        const config = CUENTAS_CONTABLES[servicio] ?? {
          clave: '',
          porDefecto: '',
          nombre: servicio,
        };
        return {
          cuenta: config.clave ? valorParametro(config.clave, config.porDefecto) : '',
          nombre: config.nombre,
          debe: 0,
          haber: redondear(monto),
        };
      })
      .sort((a, b) => a.cuenta.localeCompare(b.cuenta));

    const totalHaber = redondear(lineas.reduce((a, l) => a + l.haber, 0));

    // Contrapartida: la caja recibe el total
    const lineaCaja = {
      cuenta: valorParametro(CUENTAS_CONTABLES.caja!.clave, CUENTAS_CONTABLES.caja!.porDefecto),
      nombre: CUENTAS_CONTABLES.caja!.nombre,
      debe: totalHaber,
      haber: 0,
    };

    res.json({
      success: true,
      data: {
        desde,
        hasta,
        lineas: [lineaCaja, ...lineas],
        totales: { debe: totalHaber, haber: totalHaber },
        // El asiento cuadra por construcción; se expone para que el contador lo vea
        cuadra: true,
        cantidad_colectas: colectas.length,
      },
    });
  } catch (error) {
    responderError(res, error, 'Error al generar el asiento contable');
  }
};

// ============================================
// PAGO MASIVO DE SALUD DE UNA FERIA (15/12)
// ============================================
//
// "Gen. Pago Ferias" del sistema viejo: la feria descuenta la salud a sus
// socios trabajadores y la paga junta. Se elige la ubicación y hasta qué
// semana/año se paga; cada socio con salud activa o suspendida queda con su
// propia colecta (agrupadas por el encabezado del pago masivo).

const periodoMasivoSchema = z.object({
  ubicacion_id: z.coerce.number().int().positive('Seleccione la ubicación'),
  ano: z.coerce.number().int().min(2000).max(2100),
  semana: z.coerce.number().int().min(1).max(53),
});

const registrarPagoMasivoSchema = periodoMasivoSchema.extend({
  fecha_pago: z.string().min(1, 'Indique la fecha del pago'),
  documento: z.string().trim().min(1, 'Indique el documento o referencia').max(50),
  monto_recibido_bs: z.number().nonnegative().max(100_000_000_000),
  observaciones: z.string().trim().max(1000).optional().nullable(),
  /** Lo que vio el cajero: si cambió mientras confirmaba, se le avisa */
  esperado: z.object({ socios: z.number().int(), monto_usd: z.number() }),
  aceptar_diferencia: z.boolean().optional(),
});

const LIMITE_ADELANTO_MASIVO = 60; // semanas por delante de la actual

function validarHastaMasivo(hasta: Periodo, actual: Periodo): void {
  if (hasta.semana > semanasEnAno(hasta.ano)) {
    throw new BadRequestError(`El año ${hasta.ano} tiene ${semanasEnAno(hasta.ano)} semanas`);
  }
  if (diferenciaSemanas(actual, hasta) > LIMITE_ADELANTO_MASIVO) {
    throw new BadRequestError(`No se puede pagar más de ${LIMITE_ADELANTO_MASIVO} semanas por adelantado`);
  }
}

/** GET /api/colecta/masivo-feria/previo?ubicacion_id=&ano=&semana= */
export const previoPagoMasivoFeria = async (req: Request, res: Response): Promise<void> => {
  try {
    // Sin semana/año: hasta la semana en curso
    const actual = semanaActual();
    const v = periodoMasivoSchema.safeParse({ ano: actual.ano, semana: actual.semana, ...req.query });
    if (!v.success) throw new BadRequestError(v.error.errors[0]?.message ?? 'Datos inválidos');
    const hasta = { ano: v.data.ano, semana: v.data.semana };
    validarHastaMasivo(hasta, actual);

    const ubicacion = await prisma.ubicacion.findUnique({ where: { id: v.data.ubicacion_id } });
    if (!ubicacion) throw new NotFoundError('Ubicación no encontrada');
    const [{ tasa }, tarifas] = await Promise.all([resolverTasaSemanal(), obtenerTarifas()]);
    const previa = await previaPagoMasivo(prisma, { ubicacionId: ubicacion.id, hasta, tarifas, actual });

    res.json({
      success: true,
      data: {
        ...previa,
        ubicacion: { id: ubicacion.id, codigo: ubicacion.codigo, nombre: ubicacion.nombre },
        semana_actual: actual,
        semana_actual_texto: formatearPeriodo(actual),
        tasa,
        monto_bs: montoBsDePrevia(previa, tasa),
      },
    });
  } catch (error) {
    responderError(res, error, 'Error al calcular el pago masivo');
  }
};

/** POST /api/colecta/masivo-feria */
export const registrarPagoMasivoFeria = async (req: Request, res: Response): Promise<void> => {
  try {
    const v = registrarPagoMasivoSchema.safeParse(req.body);
    if (!v.success) throw new BadRequestError(v.error.errors[0]?.message ?? 'Datos inválidos');
    const d = v.data;
    const actual = semanaActual();
    const hasta = normalizarPeriodo({ ano: d.ano, semana: d.semana });
    validarHastaMasivo(hasta, actual);
    const fechaPago = fechaDia(d.fecha_pago, 'La fecha del pago');
    if (fechaPago > hoyDia()) throw new BadRequestError('La fecha del pago no puede ser posterior a hoy');

    const ubicacion = await prisma.ubicacion.findUnique({ where: { id: d.ubicacion_id } });
    if (!ubicacion) throw new NotFoundError('Ubicación no encontrada');
    const [{ semanaId }, { tasa }, tarifas] = await Promise.all([
      obtenerTasaActual(),
      resolverTasaSemanal(),
      obtenerTarifas(),
    ]);
    const concepto = `Pago masivo ${ubicacion.codigo} ${ubicacion.nombre} hasta ${formatearPeriodo(hasta)} · Doc. ${d.documento}`;

    const resultado = await prisma.$transaction(
      async (tx) => {
        // Se calcula con la lista de socios del momento y luego se bloquean
        // todos; con los candados puestos se recalcula: lo que se escribe es
        // lo que había ya bloqueado
        const inicial = await previaPagoMasivo(tx, { ubicacionId: ubicacion.id, hasta, tarifas, actual });
        await bloquearSocios(tx, inicial.socios.map((s) => s.socio_id));
        await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext('calendario_colecta'))`;
        const previa = await previaPagoMasivo(tx, { ubicacionId: ubicacion.id, hasta, tarifas, actual });

        const aPagar = previa.socios.filter((s) => s.semanas > 0);
        if (aPagar.length === 0) {
          throw new ConflictError(
            `Ningún socio de ${ubicacion.nombre} debe salud hasta la semana ${formatearPeriodo(hasta)}`
          );
        }
        const { socios, monto_usd: esperadoUsd } = previa.resumen;
        if (d.esperado.socios !== socios || Math.abs(d.esperado.monto_usd - esperadoUsd) > 0.009) {
          throw new ConflictError(
            `El pago cambió mientras se confirmaba: ahora son ${socios} socio(s) por $${esperadoUsd}. ` +
              'Revise el detalle y confirme de nuevo.'
          );
        }

        const esperadoBs = montoBsDePrevia(previa, tasa);
        const diferencia = redondear(d.monto_recibido_bs - esperadoBs);
        if (Math.abs(diferencia) > 0.009 && !d.aceptar_diferencia) {
          throw new ConflictError(
            `El monto recibido (Bs ${d.monto_recibido_bs}) difiere del calculado (Bs ${esperadoBs}) en Bs ${diferencia}. ` +
              'Confirme la diferencia para registrarlo.'
          );
        }

        const pago = await tx.pagoMasivoFeria.create({
          data: {
            ubicacion_id: ubicacion.id,
            ano: hasta.ano,
            semana: hasta.semana,
            fecha_pago: fechaPago,
            documento: d.documento,
            monto_recibido_bs: d.monto_recibido_bs,
            monto_calculado_usd: esperadoUsd,
            monto_calculado_bs: esperadoBs,
            tasa_cambio: tasa,
            cantidad_socios: socios,
            cantidad_acuerdos: previa.resumen.acuerdos,
            cantidad_semanas: previa.resumen.semanas,
            observaciones: d.observaciones || null,
            usuario_id: req.user!.userId,
            caja_id: req.user!.cajaId ?? null,
          },
        });

        for (const socio of aPagar) {
          await aplicarPagoDeSocio(tx, {
            socio,
            pagoMasivoId: pago.id,
            ubicacionId: ubicacion.id,
            usuarioId: req.user!.userId,
            cajaId: req.user!.cajaId ?? null,
            tasa,
            semanaColectaId: semanaId,
            tarifas,
            documento: d.documento,
            concepto,
            actual,
          });
        }

        await registrarAuditoria(tx, {
          req,
          accion: 'PAGO_MASIVO_FERIA',
          modulo: 'colecta',
          registro_id: pago.id,
          despues: {
            ubicacion: ubicacion.codigo,
            hasta: formatearPeriodo(hasta),
            socios,
            monto_usd: esperadoUsd,
            monto_recibido_bs: d.monto_recibido_bs,
            diferencia_bs: diferencia,
          },
        });

        return { id: pago.id, socios, monto_usd: esperadoUsd, monto_bs: esperadoBs, diferencia_bs: diferencia };
      },
      { timeout: 120_000, maxWait: 20_000 }
    );

    res.status(201).json({ success: true, data: resultado });
  } catch (error) {
    responderError(res, error, 'Error al registrar el pago masivo');
  }
};

/** GET /api/colecta/masivo-feria?ubicacion_id= — últimos pagos masivos */
export const listarPagosMasivosFeria = async (req: Request, res: Response): Promise<void> => {
  try {
    const ubicacionId = req.query.ubicacion_id ? parseInt(String(req.query.ubicacion_id), 10) : undefined;
    const pagos = await prisma.pagoMasivoFeria.findMany({
      where: ubicacionId ? { ubicacion_id: ubicacionId } : {},
      orderBy: { created_at: 'desc' },
      take: 100,
      include: { colectas: { select: { reversada: true } } },
    });
    const [ubicaciones, usuarios] = await Promise.all([
      prisma.ubicacion.findMany({
        where: { id: { in: [...new Set(pagos.map((p) => p.ubicacion_id))] } },
        select: { id: true, codigo: true, nombre: true },
      }),
      prisma.usuario.findMany({
        where: { id: { in: [...new Set(pagos.map((p) => p.usuario_id))] } },
        select: { id: true, username: true, nombre_completo: true },
      }),
    ]);
    res.json({
      success: true,
      data: pagos.map(({ colectas, ...p }) => {
        const u = ubicaciones.find((x) => x.id === p.ubicacion_id);
        const us = usuarios.find((x) => x.id === p.usuario_id);
        return {
          ...p,
          monto_recibido_bs: Number(p.monto_recibido_bs),
          monto_calculado_usd: Number(p.monto_calculado_usd),
          monto_calculado_bs: Number(p.monto_calculado_bs),
          tasa_cambio: Number(p.tasa_cambio),
          ubicacion: u ? `${u.codigo} ${u.nombre}` : String(p.ubicacion_id),
          usuario: us?.nombre_completo || us?.username || '',
          colectas_reversadas: colectas.filter((c) => c.reversada).length,
        };
      }),
    });
  } catch (error) {
    responderError(res, error, 'Error al listar los pagos masivos');
  }
};
