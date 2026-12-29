/**
 * ============================================
 * SERVICE: TRABAJADORES DE FERIA
 * ============================================
 * Expediente de trabajador: separado del de ahorrista, con historial de ferias.
 * Feria actual y salud los calcula el backend.
 */

import apiClient from './api'
import type { DatosPersona, ExpedienteAhorrista, TipoIdentificacion } from './personasService'

export type EstadoTrabajador = 'activo' | 'suspendido' | 'retirado' | 'inactivo'

export interface FeriaResumen {
  id: number
  codigo: string
  nombre: string
  direccion: string | null
}

export interface FeriaActual extends FeriaResumen {
  desde: string
}

export interface AsociacionFeria {
  id: number
  feria_id: number
  fecha_inicio: string
  fecha_fin: string | null
  motivo_cambio: string | null
  feria: FeriaResumen
}

export interface SaludTrabajador {
  asignada: boolean
  detalle: string
}

export interface Trabajador {
  id: number
  persona_id: number
  codigo_trabajador: string
  fecha_ingreso: string
  estado: EstadoTrabajador
  fecha_salida: string | null
  motivo_salida: string | null
  observaciones: string | null
  persona: {
    id: number
    tipo_identificacion: TipoIdentificacion
    numero_identificacion: string
    nombres: string
    apellidos: string
    telefono: string | null
  }
  ferias: AsociacionFeria[]
  feria_actual: FeriaActual | null
  salud: SaludTrabajador
}

export interface TrabajadorDetalle extends Trabajador {
  ahorrista: {
    expedientes: ExpedienteAhorrista[]
    tiene_expediente_activo: boolean
  }
}

export interface NuevoTrabajador {
  persona_id?: number
  persona?: DatosPersona
  codigo_trabajador?: string | null
  feria_id: number
  fecha_ingreso: string
  observaciones?: string | null
}

/**
 * Renglón del listado: el trabajador de feria, o el socio marcado en Socios
 * como trabajador de El Triunfo (sin expediente de feria ni fecha de ingreso)
 */
export interface TrabajadorListado {
  origen: 'feria' | 'triunfo'
  /** También el de feria, si además trabaja en El Triunfo */
  es_trabajador_triunfo: boolean
  /** Del expediente de trabajador, o del socio si `origen` es triunfo */
  id: number
  persona_id: number | null
  codigo_trabajador: string
  fecha_ingreso: string | null
  estado: EstadoTrabajador
  persona: Omit<Trabajador['persona'], 'id'> & { id: number | null }
  feria_actual: FeriaResumen | null
  salud: SaludTrabajador
}

interface Respuesta<T> {
  success: boolean
  data: T
  message?: string
  meta?: { total: number; page: number; totalPages: number }
}

export const listarTrabajadores = async (params: {
  tipo?: string
  busqueda?: string
  feria_id?: number
  estado?: string
  ingreso_desde?: string
  ingreso_hasta?: string
  page?: number
  limit?: number
}): Promise<Respuesta<TrabajadorListado[]>> => {
  const response = await apiClient.get('/trabajadores', { params })
  return response.data
}

export const obtenerTrabajador = async (id: number): Promise<Respuesta<TrabajadorDetalle>> => {
  const response = await apiClient.get(`/trabajadores/${id}`)
  return response.data
}

export const crearTrabajador = async (datos: NuevoTrabajador): Promise<Respuesta<TrabajadorDetalle>> => {
  const response = await apiClient.post('/trabajadores', datos)
  return response.data
}

export const trasladarTrabajador = async (
  id: number,
  datos: { feria_id: number; fecha: string; motivo: string }
): Promise<Respuesta<TrabajadorDetalle>> => {
  const response = await apiClient.post(`/trabajadores/${id}/traslado-feria`, datos)
  return response.data
}

export const retirarTrabajador = async (
  id: number,
  datos: { fecha_salida: string; motivo: string }
): Promise<Respuesta<TrabajadorDetalle>> => {
  const response = await apiClient.post(`/trabajadores/${id}/retiro`, datos)
  return response.data
}

// ============================================
// MONTOS DE LOS SOCIOS TRABAJADORES DE EL TRIUNFO (29/12)
// ============================================

/** Una cuenta de ahorro, en su propia moneda */
export interface CuentaTrabajadorTriunfo {
  id: number
  numero_cuenta: string
  tipo: string
  moneda: 'bs' | 'usd'
  saldo: number
  bloqueado: number
  disponible: number
}

export interface MontosTrabajadorTriunfo {
  socio_id: number
  codigo_socio: string
  cedula: string
  nombre: string
  estado: string
  /** Desde cuándo trabaja en El Triunfo; se anota en Socios */
  fecha_ingreso_trabajo: string | null
  cuentas: CuentaTrabajadorTriunfo[]
  ahorro_bs: { saldo: number; bloqueado: number; disponible: number }
  ahorro_usd: { saldo: number; bloqueado: number; disponible: number }
  aval: { acumulado_usd: number; bloqueado_usd: number; disponible_usd: number; actualizado_at: string | null }
  prestamos: { numero_prestamo: string; tipo: string; estado: string; saldo_usd: number; ahorro_bloqueado_usd: number }[]
  deuda_usd: number
  /** Última vez que se escribieron saldos según contabilidad */
  actualizado_contabilidad_at: string | null
}

export const montosTriunfo = async (): Promise<{ success: boolean; data: MontosTrabajadorTriunfo[] }> =>
  (await apiClient.get('/trabajadores/triunfo/montos')).data

export const actualizarMontosTriunfo = async (
  socioId: number,
  datos: { cuentas: { cuenta_id: number; saldo: number }[]; aval_retiro_usd?: number | null; nota?: string | null }
): Promise<{ success: boolean; data: MontosTrabajadorTriunfo }> =>
  (await apiClient.put(`/trabajadores/triunfo/${socioId}/montos`, datos)).data
