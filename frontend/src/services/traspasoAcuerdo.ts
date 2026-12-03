/**
 * ============================================
 * TIPOS: TRASPASO DE ACUERDO A OTRO SOCIO
 * ============================================
 * Compartidos por Funeraria y Salud. Cada módulo tiene sus propias llamadas
 * (funerariaService / saludService); las reglas están en el backend
 * (utils/traspasoAcuerdo.ts).
 */

export const MOTIVOS_TRASPASO = ['Fallecimiento', 'Migración', 'Otro'] as const
export type MotivoTraspaso = (typeof MOTIVOS_TRASPASO)[number]

export type AccionPersonaTraspaso = 'pasa' | 'reutiliza' | 'otro_expediente' | 'es_nuevo_titular' | 'excluida'

export interface PersonaTraspaso {
  clave: number
  cedula: string
  nombre: string
  apellido: string
  estado: string
  parentesco_actual: string
  accion: AccionPersonaTraspaso
  nota: string | null
  requiere_parentesco: boolean
}

export interface SocioTraspaso {
  id: number
  expediente: string
  nombre: string
  apellido: string
  cedula: string
  telefono?: string | null
}

export interface VistaPreviaTraspaso {
  acuerdo: { id?: number; numero_acuerdo: string | null; estado: string; fecha_inicio: string }
  titular_anterior: SocioTraspaso
  nuevo_titular: SocioTraspaso
  otros_acuerdos: number
  numero_final: string | null
  personas: PersonaTraspaso[]
}

export interface ConfirmarTraspasoData {
  expediente: string
  motivo: MotivoTraspaso
  detalle?: string
  parentescos: Array<{ clave: number; parentesco: string }>
}

export interface ResultadoTraspaso {
  /** Para revertirlo (solo el mismo día) */
  traspaso_id: number
  numero_anterior: string | null
  numero_acuerdo: string | null
  nuevo_titular: SocioTraspaso
  pasan: number
  excluidas: string[]
}

/** Traspaso de hoy que todavía se puede revertir (regla 02/12: solo el mismo día) */
export interface TraspasoDeHoy {
  id: number
  numero_original: string | null
  numero_final: string | null
  motivo: string
  fecha: string
  titular_anterior: { id: number; expediente: string; nombre: string; apellido: string }
  nuevo_titular: { id: number; expediente: string; nombre: string; apellido: string }
}

export interface ResultadoReversion {
  numero_acuerdo: string | null
  titular: { codigo_socio: string; nombre: string; apellido: string } | null
  /** Fichas copiadas que no se borraron porque ya se usan en otro acuerdo */
  fichas_conservadas: number
}
