// ============================================
// COOPERATIVA EL TRIUNFO - REGLA
// Revertir un traspaso de acuerdo (Funeraria o Salud)
// ============================================
//
// Regla de la cooperativa (02/12/2026): si el traspaso se hizo por error, se
// puede deshacer y el acuerdo vuelve a quedar como estaba antes, pero SOLO el
// mismo día (hora de Venezuela) en que se hizo. Los de días anteriores no se
// revierten.
//
// Al traspasar se guarda en `traspasos_acuerdo` lo que cambió (ficha del
// titular, número, renglones de beneficiarios, fichas copiadas o corregidas,
// notas de los expedientes). Revertir usa eso y es todo o nada.
//
// No se revierte si después del traspaso el acuerdo tuvo otros cambios
// (beneficiarios agregados o retirados, pagos en Salud, otro traspaso...):
// habría que deshacer primero esos cambios. Así nunca se pisa trabajo hecho
// después.

import type { Prisma, EstadoBeneficiario, TraspasoAcuerdo } from '@prisma/client';
import { ErrorTraspaso } from './traspasoAcuerdo';
import { esDeDiaAnterior } from './reversoDelDia';

type Cliente = Prisma.TransactionClient;

/** Cómo estaba una ficha que el traspaso reutilizó y corrigió (parentesco, fallecimiento) */
export interface FichaAntes {
  id: number;
  parentesco: string;
  estado: EstadoBeneficiario;
  fecha_fallecimiento: string | null;
}

export interface NotaTraspaso {
  socio_id: number;
  texto: string;
}

export interface DeshacerFuneraria {
  tipo: 'funeraria';
  acuerdo: { beneficiario_id: number; numero_acuerdo: string | null };
  /** Ficha titular del nuevo socio, a la que quedó enlazado el acuerdo */
  ficha_titular_nuevo: number;
  /** Renglones de beneficiarios que el traspaso cerró (se vuelven a abrir) */
  membresias_retiradas: number[];
  /** Renglones que el traspaso abrió en el expediente nuevo (se borran) */
  membresias_creadas: number[];
  fichas_creadas: number[];
  fichas_modificadas: FichaAntes[];
  notas: NotaTraspaso[];
}

/** Datos de una fila de salud que el traspaso puede cambiar */
export interface FilaSaludGuardada {
  id: number;
  beneficiario_id: number;
  numero_acuerdo: string | null;
  parentesco: string | null;
  estado: string;
  fecha_retiro: string | null;
  motivo_retiro: string | null;
  tipo_acuerdo_id: number;
  numero_contrato: string | null;
  ano_pagado_hasta: number | null;
  semana_pagada_hasta: number | null;
  fecha_ultimo_pago: string | null;
  semanas_sin_pago: number;
  fecha_suspension: string | null;
  fecha_inicio: string;
}

export interface DeshacerSalud {
  tipo: 'salud';
  /** Todas las filas del acuerdo antes del traspaso */
  filas_antes: FilaSaludGuardada[];
  /** Fila titular nueva que creó el traspaso (se borra), o null si reutilizó una */
  fila_creada: number | null;
  /** Cómo quedaron las filas: si hoy no coinciden, el acuerdo cambió después */
  filas_despues: FilaSaludGuardada[];
  fichas_creadas: number[];
  fichas_modificadas: FichaAntes[];
  notas: NotaTraspaso[];
}

const fechaJson = (fecha: Date | null): string | null => (fecha ? fecha.toISOString() : null);
export const fechaDeJson = (fecha: string | null): Date | null => (fecha ? new Date(fecha) : null);

export const fichaAntes = (b: {
  id: number;
  parentesco: string;
  estado: EstadoBeneficiario;
  fecha_fallecimiento: Date | null;
}): FichaAntes => ({
  id: b.id,
  parentesco: b.parentesco,
  estado: b.estado,
  fecha_fallecimiento: fechaJson(b.fecha_fallecimiento),
});

export const filaSaludGuardada = (f: {
  id: number;
  beneficiario_id: number;
  numero_acuerdo: string | null;
  parentesco: string | null;
  estado: string;
  fecha_retiro: Date | null;
  motivo_retiro: string | null;
  tipo_acuerdo_id: number;
  numero_contrato: string | null;
  ano_pagado_hasta: number | null;
  semana_pagada_hasta: number | null;
  fecha_ultimo_pago: Date | null;
  semanas_sin_pago: number;
  fecha_suspension: Date | null;
  fecha_inicio: Date;
}): FilaSaludGuardada => ({
  id: f.id,
  beneficiario_id: f.beneficiario_id,
  numero_acuerdo: f.numero_acuerdo,
  parentesco: f.parentesco,
  estado: f.estado,
  fecha_retiro: fechaJson(f.fecha_retiro),
  motivo_retiro: f.motivo_retiro,
  tipo_acuerdo_id: f.tipo_acuerdo_id,
  numero_contrato: f.numero_contrato,
  ano_pagado_hasta: f.ano_pagado_hasta,
  semana_pagada_hasta: f.semana_pagada_hasta,
  fecha_ultimo_pago: fechaJson(f.fecha_ultimo_pago),
  semanas_sin_pago: f.semanas_sin_pago,
  fecha_suspension: fechaJson(f.fecha_suspension),
  fecha_inicio: f.fecha_inicio.toISOString(),
});

/** 'dd/mm/aaaa' del día en Venezuela */
const fechaVenezuela = (fecha: Date) =>
  new Intl.DateTimeFormat('es-VE', { timeZone: 'America/Caracas', day: '2-digit', month: '2-digit', year: 'numeric' }).format(fecha);

/** Lee el traspaso y verifica que todavía se pueda revertir (de hoy y sin revertir) */
export async function traspasoParaRevertir(
  tx: Cliente,
  id: number,
  modulo: 'funeraria' | 'salud'
): Promise<TraspasoAcuerdo> {
  const traspaso = await tx.traspasoAcuerdo.findUnique({ where: { id } });
  if (!traspaso || traspaso.modulo !== modulo) {
    throw new ErrorTraspaso(404, 'TRASPASO_NOT_FOUND', 'No se encontró ese traspaso.');
  }
  if (traspaso.revertido_at) {
    throw new ErrorTraspaso(409, 'TRASPASO_YA_REVERTIDO', 'Ese traspaso ya fue revertido.');
  }
  if (esDeDiaAnterior(traspaso.created_at)) {
    throw new ErrorTraspaso(
      403,
      'TRASPASO_DE_OTRO_DIA',
      `El traspaso es del ${fechaVenezuela(traspaso.created_at)}. Solo se puede revertir el mismo día en que se hizo.`
    );
  }
  return traspaso;
}

export const errorCambiosPosteriores = (detalle: string) =>
  new ErrorTraspaso(
    409,
    'CAMBIOS_DESPUES_DEL_TRASPASO',
    `No se puede revertir: ${detalle} Deshaz primero esos cambios y vuelve a intentarlo.`
  );

/** Devuelve a las fichas reutilizadas el parentesco y estado que tenían */
export async function restaurarFichas(tx: Cliente, fichas: FichaAntes[]): Promise<void> {
  for (const f of fichas) {
    await tx.beneficiario.updateMany({
      where: { id: f.id },
      data: { parentesco: f.parentesco, estado: f.estado, fecha_fallecimiento: fechaDeJson(f.fecha_fallecimiento) },
    });
  }
}

/**
 * Borra las fichas que el traspaso copió al expediente nuevo, salvo las que
 * ya se usan en otro acuerdo (se dejan: quitarlas rompería ese acuerdo).
 * Devuelve cuántas se conservaron.
 */
export async function borrarFichasCreadas(tx: Cliente, ids: number[]): Promise<number> {
  let conservadas = 0;
  for (const id of ids) {
    const [salud, membresias, titularDe] = await Promise.all([
      tx.acuerdoSalud.count({ where: { beneficiario_id: id } }),
      tx.acuerdoFunerariaBeneficiario.count({ where: { beneficiario_id: id } }),
      tx.acuerdoFuneraria.count({ where: { beneficiario_id: id } }),
    ]);
    if (salud + membresias + titularDe > 0) {
      conservadas++;
      continue;
    }
    await tx.beneficiario.deleteMany({ where: { id } });
  }
  return conservadas;
}

/** Quita de los expedientes las notas que dejó el traspaso */
export async function quitarNotas(tx: Cliente, notas: NotaTraspaso[]): Promise<void> {
  for (const nota of notas) {
    const socio = await tx.socio.findUnique({ where: { id: nota.socio_id }, select: { notas: true } });
    if (!socio?.notas) continue;
    const lineas = socio.notas.split('\n');
    const i = lineas.lastIndexOf(nota.texto);
    if (i === -1) continue;
    lineas.splice(i, 1);
    const texto = lineas.join('\n').trim();
    await tx.socio.update({ where: { id: nota.socio_id }, data: { notas: texto || null } });
  }
}

/** Traspasos del módulo hechos hoy (hora de Venezuela) y todavía sin revertir */
export async function traspasosDeHoy(cliente: Cliente, modulo: 'funeraria' | 'salud') {
  // Venezuela es UTC-4 todo el año: con 30 horas atrás se cubre el día completo
  const desde = new Date(Date.now() - 30 * 60 * 60 * 1000);
  const traspasos = (
    await cliente.traspasoAcuerdo.findMany({
      where: { modulo, revertido_at: null, created_at: { gte: desde } },
      orderBy: { created_at: 'desc' },
    })
  ).filter((t) => !esDeDiaAnterior(t.created_at));

  const ids = [...new Set(traspasos.flatMap((t) => [t.socio_anterior_id, t.socio_nuevo_id]))];
  const socios = await cliente.socio.findMany({
    where: { id: { in: ids } },
    select: { id: true, codigo_socio: true, nombre: true, apellido: true },
  });
  const socioDe = new Map(socios.map((s) => [s.id, s]));
  const resumen = (id: number) => {
    const s = socioDe.get(id);
    return { id, expediente: s?.codigo_socio ?? '', nombre: s?.nombre ?? '', apellido: s?.apellido ?? '' };
  };

  return traspasos.map((t) => ({
    id: t.id,
    numero_original: t.numero_original,
    numero_final: t.numero_final,
    motivo: t.motivo,
    fecha: t.created_at,
    titular_anterior: resumen(t.socio_anterior_id),
    nuevo_titular: resumen(t.socio_nuevo_id),
  }));
}
