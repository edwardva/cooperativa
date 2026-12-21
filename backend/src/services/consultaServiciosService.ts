// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Consulta de salud y funeraria (rol consultor)
// ============================================
//
// Pedido de la cooperativa (17/12): en las oficinas de salud alguien entra al
// sistema sólo a verificar el socio titular, sus beneficiarios y hasta qué
// semana tienen pagado; en funeraria, lo mismo por expediente.
//
// Sólo lee, y devuelve sólo eso: nada de ahorro, préstamos, montos ni teléfonos.

import type { Prisma, PrismaClient } from '@prisma/client';
import { BadRequestError, NotFoundError } from '../middleware/errorHandler';
import { calcularSituacion, type SituacionServicio } from './coberturaService';
import { obtenerTarifas } from './tarifasService';
import { idsSociosPorTexto } from './busquedaSociosService';
import { formatearPeriodo, rangoDeSemana, semanaActual, type Periodo } from '../utils/calendarioSemanal';
import { normalizarCedula } from '../utils/cedula';
import { esParentescoTitular } from '../utils/miembrosFuneraria';

type Db = PrismaClient | Prisma.TransactionClient;

const LIMITE = 20;
const MINIMO_LETRAS = 3;

export interface PagadoHasta {
  texto: string;
  /** Domingo en que termina la última semana pagada */
  fecha: string | null;
  semanas_pendientes: number;
  semanas_adelantadas: number;
}

export interface PersonaConsulta {
  cedula: string;
  nombre: string;
  parentesco: string;
  es_titular: boolean;
  /** activo | suspendido | retirado | fallecido | inactivo, en ESTE acuerdo */
  estado: string;
  /** Sólo en salud: cada persona lleva su propia cobertura */
  pagado_hasta: PagadoHasta | null;
}

export interface AcuerdoConsulta {
  numero_acuerdo: string | null;
  estado: string;
  fecha_ultimo_pago: Date | null;
  pagado_hasta: PagadoHasta;
  personas: PersonaConsulta[];
}

const aPagadoHasta = (s: SituacionServicio): PagadoHasta => ({
  texto: formatearPeriodo(s.cobertura),
  fecha: s.cobertura ? rangoDeSemana(s.cobertura).fin : null,
  semanas_pendientes: s.semanas_pendientes,
  semanas_adelantadas: s.semanas_adelantadas,
});

/** Si la persona falleció o salió, eso dice más que el estado del acuerdo */
const estadoDePersona = (persona: string, acuerdo: string): string => (persona === 'activo' ? acuerdo : persona);

// El titular primero y los que ya no están, al final
const porTitularYVigencia = (a: PersonaConsulta, b: PersonaConsulta): number =>
  Number(b.es_titular) - Number(a.es_titular) ||
  Number(a.estado === 'retirado') - Number(b.estado === 'retirado') ||
  a.nombre.localeCompare(b.nombre, 'es');

const ORDEN_ESTADO: Record<string, number> = { activo: 0, suspendido: 1, retirado: 2 };
const porEstado = (a: AcuerdoConsulta, b: AcuerdoConsulta): number =>
  (ORDEN_ESTADO[a.estado] ?? 3) - (ORDEN_ESTADO[b.estado] ?? 3) ||
  (a.numero_acuerdo ?? '').localeCompare(b.numero_acuerdo ?? '');

/**
 * Socios titulares que coinciden con el término: expediente, cédula (la del
 * titular o la de un beneficiario), N° de acuerdo o nombre del titular.
 */
export async function buscarTitulares(db: Db, texto: string) {
  const termino = texto.trim();
  if (!termino) throw new BadRequestError('Indique un expediente, una cédula, un N° de acuerdo o un nombre');

  const o: Prisma.SocioWhereInput[] = [{ codigo_socio: { equals: termino, mode: 'insensitive' } }];
  const esNumero = /\d/.test(termino) && /^[\dVvEe.\s-]+$/.test(termino);

  if (esNumero) {
    const cedula = normalizarCedula(termino).cedula;
    const cedulas = [...new Set([termino, cedula].filter(Boolean))];
    o.push({ cedula: { in: cedulas } }, { codigo_socio: { in: [...cedulas, termino.replace(/^0+/, '')] } });
    o.push({ beneficiarios: { some: { cedula: { in: cedulas } } } });

    // En salud la persona puede estar en el acuerdo de un titular de OTRO expediente
    const ajenos = await db.acuerdoSalud.findMany({
      where: { parentesco: { not: null }, numero_acuerdo: { not: null }, beneficiario: { cedula: { in: cedulas } } },
      select: { numero_acuerdo: true },
    });
    if (ajenos.length > 0) {
      const numeros = ajenos.map((a) => a.numero_acuerdo!);
      o.push({ beneficiarios: { some: { acuerdos_salud: { some: { numero_acuerdo: { in: numeros }, parentesco: null } } } } });
    }
  } else {
    if (termino.replace(/\s/g, '').length < MINIMO_LETRAS) {
      throw new BadRequestError(`Escriba al menos ${MINIMO_LETRAS} letras del nombre`);
    }
    o.push({ id: { in: await idsSociosPorTexto(db, termino, { campos: ['nombre', 'apellido'] }) } });
  }

  // Por N° de acuerdo: "002903-0" y "2903-0" son el mismo
  const filas = await db.$queryRaw<{ socio_id: number }[]>`
    SELECT b.socio_id FROM acuerdos_funeraria a JOIN beneficiarios b ON b.id = a.beneficiario_id
     WHERE ltrim(upper(a.numero_acuerdo), '0') = ltrim(upper(${termino}), '0')
    UNION
    SELECT b.socio_id FROM acuerdos_salud a JOIN beneficiarios b ON b.id = a.beneficiario_id
     WHERE a.parentesco IS NULL AND ltrim(upper(a.numero_acuerdo), '0') = ltrim(upper(${termino}), '0')`;
  if (filas.length > 0) o.push({ id: { in: filas.map((f) => f.socio_id) } });

  const socios = await db.socio.findMany({
    where: { OR: o },
    take: LIMITE + 1,
    orderBy: [{ apellido: 'asc' }, { nombre: 'asc' }, { codigo_socio: 'asc' }],
    select: { id: true, codigo_socio: true, cedula: true, nombre: true, apellido: true, estado: true },
  });
  return { socios: socios.slice(0, LIMITE), truncado: socios.length > LIMITE };
}

/** Titular, beneficiarios y semana pagada de cada acuerdo de salud y de funeraria */
export async function serviciosDelSocio(db: Db, socioId: number, hoy: Periodo = semanaActual()) {
  const socio = await db.socio.findUnique({
    where: { id: socioId },
    select: { id: true, codigo_socio: true, cedula: true, nombre: true, apellido: true, estado: true },
  });
  if (!socio) throw new NotFoundError('Socio no encontrado');

  const tarifas = await obtenerTarifas();
  const persona = {
    select: { cedula: true, nombre: true, apellido: true, parentesco: true, estado: true },
  } as const;

  // Sus acuerdos de salud son los de su familia (sin parentesco propio en la
  // fila); con `parentesco` es beneficiario del acuerdo de otro titular.
  const propias = await db.acuerdoSalud.findMany({
    where: { parentesco: null, beneficiario: { socio_id: socioId } },
    select: { id: true, numero_acuerdo: true },
  });
  const filasSalud = await db.acuerdoSalud.findMany({
    where: {
      OR: [
        { numero_acuerdo: { in: propias.flatMap((p) => (p.numero_acuerdo ? [p.numero_acuerdo] : [])) } },
        { id: { in: propias.filter((p) => !p.numero_acuerdo).map((p) => p.id) } },
      ],
    },
    include: { beneficiario: persona },
    orderBy: { id: 'asc' },
  });

  // En salud hay una fila por persona: el acuerdo es el grupo con el mismo número
  const grupos = new Map<string, typeof filasSalud>();
  for (const f of filasSalud) {
    const clave = f.numero_acuerdo ?? `sin-numero-${f.id}`;
    grupos.set(clave, [...(grupos.get(clave) ?? []), f]);
  }

  const salud: AcuerdoConsulta[] = [...grupos.values()].map((filas) => {
    const situaciones = filas.map((f) => ({
      f,
      s: calcularSituacion(f, tarifas.semanas_suspension_salud, hoy),
    }));
    // Del grupo manda la persona más atrasada de las que siguen en el acuerdo,
    // igual que en Colecta: así no se esconde una deuda
    const vigentes = situaciones.filter(({ f }) => f.estado !== 'retirado');
    const base = vigentes.length > 0 ? vigentes : situaciones;
    const peor = base.reduce((p, x) => (desfase(x.s) > desfase(p.s) ? x : p));
    const estado =
      vigentes.length === 0 ? 'retirado' : vigentes.some(({ f }) => f.estado === 'suspendido') ? 'suspendido' : 'activo';

    return {
      numero_acuerdo: filas[0]!.numero_acuerdo,
      estado,
      fecha_ultimo_pago: peor.s.fecha_ultimo_pago,
      pagado_hasta: aPagadoHasta(peor.s),
      personas: situaciones
        .map(({ f, s }) => ({
          cedula: f.beneficiario.cedula,
          nombre: `${f.beneficiario.apellido} ${f.beneficiario.nombre}`.trim(),
          parentesco: f.parentesco ?? f.beneficiario.parentesco,
          es_titular: f.parentesco === null && esParentescoTitular(f.beneficiario.parentesco),
          estado: f.estado === 'retirado' ? 'retirado' : estadoDePersona(f.beneficiario.estado, f.estado),
          pagado_hasta: aPagadoHasta(s),
        }))
        .sort(porTitularYVigencia),
    };
  });

  const filasFuneraria = await db.acuerdoFuneraria.findMany({
    where: { beneficiario: { socio_id: socioId } },
    include: {
      beneficiario: persona,
      miembros: { include: { beneficiario: persona }, orderBy: { id: 'asc' } },
    },
  });

  const funeraria: AcuerdoConsulta[] = filasFuneraria.map((a) => {
    const s = calcularSituacion(a, tarifas.semanas_suspension_funeraria, hoy);
    // Quien salió y volvió tiene dos renglones: cuenta el vigente
    const porPersona = new Map<number, (typeof a.miembros)[number]>();
    for (const m of a.miembros) {
      if (m.beneficiario_id === a.beneficiario_id) continue;
      const previo = porPersona.get(m.beneficiario_id);
      if (!previo || previo.fecha_retiro !== null) porPersona.set(m.beneficiario_id, m);
    }
    const aPersona = (b: typeof a.beneficiario, esTitular: boolean, retirado: boolean): PersonaConsulta => ({
      cedula: b.cedula,
      nombre: `${b.apellido} ${b.nombre}`.trim(),
      parentesco: b.parentesco,
      es_titular: esTitular,
      estado: retirado ? 'retirado' : estadoDePersona(b.estado, a.estado),
      pagado_hasta: null,
    });
    return {
      numero_acuerdo: a.numero_acuerdo,
      estado: a.estado,
      fecha_ultimo_pago: s.fecha_ultimo_pago,
      pagado_hasta: aPagadoHasta(s),
      personas: [
        aPersona(a.beneficiario, true, false),
        ...[...porPersona.values()].map((m) => aPersona(m.beneficiario, false, m.fecha_retiro !== null)),
      ].sort(porTitularYVigencia),
    };
  });

  return {
    socio,
    semana_actual: formatearPeriodo(hoy),
    salud: salud.sort(porEstado),
    funeraria: funeraria.sort(porEstado),
  };
}

/** Semanas de atraso; negativo si tiene semanas adelantadas */
const desfase = (s: SituacionServicio): number => s.semanas_pendientes - s.semanas_adelantadas;
