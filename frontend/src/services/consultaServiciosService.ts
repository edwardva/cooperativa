/** Consulta de salud y funeraria: titular, beneficiarios y semana pagada (sólo lectura) */

import apiClient from './api'

export interface TitularConsulta {
  id: number
  codigo_socio: string
  cedula: string
  nombre: string
  apellido: string
  estado: string
}

export interface PagadoHasta {
  /** "S52/2026" */
  texto: string
  fecha: string | null
  semanas_pendientes: number
  semanas_adelantadas: number
}

export interface AcuerdoConsulta {
  numero_acuerdo: string | null
  estado: string
  fecha_ultimo_pago: string | null
  pagado_hasta: PagadoHasta
  personas: {
    cedula: string
    nombre: string
    parentesco: string
    es_titular: boolean
    estado: string
    /** Sólo en salud: cada persona lleva su propia cobertura */
    pagado_hasta: PagadoHasta | null
  }[]
}

export interface ServiciosSocio {
  socio: TitularConsulta
  semana_actual: string
  salud: AcuerdoConsulta[]
  funeraria: AcuerdoConsulta[]
}

interface Respuesta<T> {
  success: boolean
  data: T
}

export const buscarTitulares = async (
  termino: string
): Promise<Respuesta<{ socios: TitularConsulta[]; truncado: boolean }>> =>
  (await apiClient.get('/consulta-servicios/buscar', { params: { termino } })).data

export const obtenerServicios = async (socioId: number): Promise<Respuesta<ServiciosSocio>> =>
  (await apiClient.get(`/consulta-servicios/socio/${socioId}`)).data
