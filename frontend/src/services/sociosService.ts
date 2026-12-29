import apiClient from './api'

/** Sector: socio particular, con ahorro. Feria: socio de feria, sólo salud */
export type TipoUbicacion = 'sector' | 'feria'

export interface Ubicacion {
  id: number
  codigo: string
  nombre: string
  tipo: TipoUbicacion
  direccion: string | null
  descripcion?: string | null
}

export interface Socio {
  id: number
  codigo_socio: string
  cedula: string
  nombre: string
  apellido: string
  sexo: string | null
  fecha_nacimiento: string | null
  direccion: string | null
  telefono: string | null
  email: string | null
  fecha_inscripcion: string
  estado: 'activo' | 'suspendido' | 'retirado' | 'invalido'
  /** Desde y hasta cuando corren los dias de suspension por atraso */
  suspendido_desde?: string | null
  suspendido_hasta?: string | null
  es_delegado: boolean
  /** Empleado de la cooperativa El Triunfo (no el trabajador de feria) */
  es_trabajador_triunfo?: boolean
  /** Desde cuándo trabaja en El Triunfo (29/12) */
  fecha_ingreso_trabajo?: string | null
  /** Aval de retiro: prestaciones acumuladas que carga la oficina (04/12) */
  aval_retiro_usd?: string | number
  aval_retiro_actualizado_at?: string | null
  ubicacion_id: number | null
  autorizado_nombre: string | null
  autorizado_cedula: string | null
  codigo_social: string | null
  notas: string | null
  foto_url: string | null
  foto: string | null // Base64 de la foto
  ubicacion?: Ubicacion
  _count?: {
    beneficiarios: number
    cuentas_ahorro: number
    prestamos: number
  }
}

export interface SocioFormData {
  codigo_socio: string
  cedula: string
  nombre: string
  apellido: string
  sexo: string
  fecha_nacimiento: string
  direccion: string
  telefono: string
  email: string
  fecha_inscripcion: string
  ubicacion_id: number | null
  autorizado_nombre: string
  autorizado_cedula: string
  es_delegado: boolean
  es_trabajador_triunfo: boolean
  /** Sólo los trabajadores de El Triunfo; vacío = sin fecha */
  fecha_ingreso_trabajo?: string | null
  notas: string
  foto?: string // Base64 de la foto
  /** Sólo al editar a un trabajador del Triunfo */
  aval_retiro_usd?: number
}

/** Aval de retiro del trabajador: acumulado, bloqueado y disponible (04/12) */
export interface AvalRetiro {
  es_trabajador: boolean
  acumulado_usd: number
  bloqueado_usd: number
  disponible_usd: number
  actualizado_at: string | null
  prestamos: Array<{ id: number; numero_prestamo: string; tipo: string; aval_usd: number; bloqueado_usd: number }>
}

export const obtenerAvalRetiro = async (socioId: number) => {
  const response = await apiClient.get(`/socios/${socioId}/aval-retiro`)
  return response.data as { success: boolean; data: AvalRetiro }
}

export interface RetiroSocioData {
  fecha_retiro: string
  motivo_retiro: 'Fallecimiento' | 'Renuncia' | 'Pasividad' | 'Inasistencia a asambleas'
  /** Sólo por inasistencia: descontar del ahorro la multa que deba */
  descontar_multa?: boolean
}

export const PARENTESCOS_BENEFICIARIO = [
  'No tiene',
  'Esposo',
  'Esposa',
  'Hijo',
  'Hija',
  'Padre',
  'Madre',
  'Abuelo',
  'Abuela',
  'Hermano',
  'Hermana',
  'Nieto',
  'Nieta',
  'Bisnieto',
  'Cuñado',
  'Cuñada',
  'Suegro',
  'Suegra',
  'Sobrino',
  'Tio',
  'Tia',
  'Primo',
  'Prima',
  'Yerno',
  'Yerna',
  'Ahijado',
  'Otro',
] as const

// Parentescos que cubre la funeraria, confirmados por la cooperativa. Los
// beneficiarios se comparten con salud, que sigue aceptando la lista completa.
export const PARENTESCOS_FUNERARIA = [
  'Esposo',
  'Esposa',
  'Hijo',
  'Hija',
  'Hijo de crianza',
  'Hija de crianza',
  'Padre',
  'Madre',
  'Padrastro',
  'Madrastra',
  'Abuelo',
  'Abuela',
  'Hermano',
  'Hermana',
  'Nieto',
  'Nieta',
  'Sobrino',
  'Sobrina',
  'Suegro',
  'Suegra',
  'Tio',
  'Tia',
] as const

export interface Beneficiario {
  id: number
  socio_id: number
  cedula: string
  nombre: string
  apellido: string
  fecha_nacimiento: string | null
  fecha_ingreso: string | null
  parentesco: string
  telefono: string | null
  estado: 'activo' | 'inactivo' | 'retirado' | 'fallecido'
  fecha_fallecimiento: string | null
  /**
   * Acuerdos de funeraria en que figura (puede estar en varios a la vez).
   * Cada entrada es una vez que entró a un acuerdo; con fecha_retiro, ya salió.
   * Solo lo trae obtenerBeneficiarios.
   */
  membresias_funeraria?: MembresiaFuneraria[]
  created_at: string
  updated_at: string
}

export interface MembresiaFuneraria {
  id: number
  acuerdo_id: number
  fecha_ingreso: string
  fecha_retiro: string | null
}

/** Beneficiario visto dentro de UN acuerdo de funeraria */
export interface BeneficiarioEnAcuerdo extends Beneficiario {
  acuerdo_funeraria_id: number
  /** Retiro de ESTE acuerdo (propio de funeraria: no cambia `estado`, que es el de la persona) */
  fecha_retiro_funeraria: string | null
}

/**
 * Las personas que están o estuvieron en el acuerdo de funeraria, con su
 * situación en ESE acuerdo. Si salió y volvió a entrar, cuenta la vez vigente.
 */
export const beneficiariosEnAcuerdoFuneraria = (lista: Beneficiario[], acuerdoId: number): BeneficiarioEnAcuerdo[] =>
  lista.flatMap((b) => {
    const enEste = (b.membresias_funeraria ?? []).filter((m) => m.acuerdo_id === acuerdoId)
    if (enEste.length === 0) return []
    const actual = enEste.find((m) => m.fecha_retiro === null) ?? enEste[enEste.length - 1]!
    return [{ ...b, acuerdo_funeraria_id: acuerdoId, fecha_retiro_funeraria: actual.fecha_retiro }]
  })

/** Acuerdos de funeraria en que la persona está vigente hoy */
export const acuerdosFunerariaVigentes = (b: Beneficiario) =>
  (b.membresias_funeraria ?? []).filter((m) => m.fecha_retiro === null).map((m) => m.acuerdo_id)

export interface BeneficiarioFormData {
  cedula: string
  nombre: string
  apellido: string
  fecha_nacimiento: string
  fecha_ingreso: string
  parentesco: string
  telefono?: string | null
}

export interface EstadisticasSocios {
  totalSocios: number
  sociosActivos: number
  sociosSuspendidos: number
  sociosInactivos: number
  sociosRetirados: number
  totalBeneficiarios: number
}

interface PaginatedResponse<T> {
  success: boolean
  data: T[]
  meta: {
    total: number
    page: number
    limit: number
    totalPages: number
  }
}

interface SingleResponse<T> {
  success: boolean
  data: T
  /** Se guardo, pero hay algo que avisar: cedula de otra persona, trabajador en prueba */
  advertencias?: string[]
}

/**
 * Obtener todos los socios con paginación y búsqueda
 */
export const obtenerSocios = async (params?: {
  page?: number
  limit?: number
  search?: string
  estado?: string
  ubicacion_id?: number
  /** Sólo los delegados */
  es_delegado?: boolean
  /** Sólo los trabajadores de El Triunfo */
  es_trabajador_triunfo?: boolean
}): Promise<PaginatedResponse<Socio>> => {
  const response = await apiClient.get('/socios', { params })
  return response.data
}

/**
 * Todos los socios del filtro, sin paginar y sin foto, para el listado impreso.
 */
export const obtenerSociosParaImprimir = async (params: {
  search?: string
  estado?: string
  ubicacion_id?: number
  es_delegado?: boolean
  es_trabajador_triunfo?: boolean
}): Promise<PaginatedResponse<Socio>> => {
  const response = await apiClient.get('/socios', { params: { ...params, impresion: 1 } })
  return response.data
}

/**
 * Obtener un socio por ID
 */
/** Nombres y apellidos del CNE para una cedula (via cedula.com.ve) */
export interface DatosCne {
  nacionalidad: 'V' | 'E'
  cedula: string
  nombres: string
  apellidos: string
  rif: string | null
  estado: string | null
  municipio: string | null
  parroquia: string | null
  centro_electoral: string | null
}

/**
 * `disponible: false` si el servicio no esta configurado; `datos: null` si la
 * cedula no aparece o el servicio no respondio. Nunca debe trabar el alta.
 */
export const consultarCne = async (
  cedula: string
): Promise<SingleResponse<{ disponible: boolean; datos: DatosCne | null }>> => {
  const response = await apiClient.get(`/socios/cne/${encodeURIComponent(cedula)}`)
  return response.data
}

export const obtenerSocioPorId = async (id: number): Promise<SingleResponse<Socio>> => {
  const response = await apiClient.get(`/socios/${id}`)
  return response.data
}

/**
 * Buscar socio por cédula (retorna TODOS los socios con esa cédula)
 */
export const buscarSocioPorCedula = async (cedula: string): Promise<SingleResponse<Socio[]>> => {
  const response = await apiClient.get(`/socios/buscar/${cedula}`)
  return response.data
}

/**
 * Crear un nuevo socio
 */
export const crearSocio = async (data: SocioFormData): Promise<SingleResponse<Socio>> => {
  const response = await apiClient.post('/socios', data)
  return response.data
}

/**
 * Actualizar un socio existente
 */
export const actualizarSocio = async (id: number, data: Partial<SocioFormData>): Promise<SingleResponse<Socio>> => {
  const response = await apiClient.put(`/socios/${id}`, data)
  return response.data
}

/**
 * Retirar un socio con fecha y motivo
 */
export const retirarSocio = async (id: number, data: RetiroSocioData): Promise<SingleResponse<Socio>> => {
  const response = await apiClient.post(`/socios/${id}/retiro`, data)
  return response.data
}

/** Devolver a activo a un retirado, con el motivo que evaluó la oficina. Sólo admin. */
export const reactivarSocioRetirado = async (id: number, motivo: string): Promise<SingleResponse<Socio>> => {
  const response = await apiClient.post(`/socios/${id}/reactivar-retirado`, { motivo })
  return response.data
}

/**
 * Actualizar únicamente el código de programas sociales de un socio
 */
/**
 * Marcar al socio como trabajador de El Triunfo (sólo marca).
 * Lo puede hacer el cajero (socios:marcar_trabajador, acuerdo del 29/12/2026).
 */
export const marcarTrabajadorTriunfo = async (id: number): Promise<SingleResponse<Socio>> => {
  const response = await apiClient.patch(`/socios/${id}/trabajador-triunfo`)
  return response.data
}

export const actualizarCodigoSocial = async (
  id: number,
  codigo_social: string
): Promise<SingleResponse<Socio>> => {
  const response = await apiClient.patch(`/socios/${id}/codigo-social`, { codigo_social })
  return response.data
}

/**
 * Buscar socio por número de expediente (código de socio) exacto
 */
export const buscarSocioPorExpediente = async (codigo: string): Promise<SingleResponse<Socio>> => {
  const response = await apiClient.get(`/socios/expediente/${codigo}`)
  return response.data
}

/**
 * Obtener estadísticas generales de socios
 */
export const obtenerEstadisticasSocios = async (): Promise<SingleResponse<EstadisticasSocios>> => {
  const response = await apiClient.get('/socios/estadisticas')
  return response.data
}

/**
 * Obtener ubicaciones (para el select de ubicación)
 */
export const obtenerUbicaciones = async (): Promise<SingleResponse<Ubicacion[]>> => {
  const response = await apiClient.get('/ubicaciones')
  return response.data
}

/**
 * Obtener beneficiarios de un socio
 * @param incluirRetirados Si es true, incluye beneficiarios retirados/fallecidos
 */
export const obtenerBeneficiarios = async (
  socioId: number,
  incluirRetirados = false
): Promise<SingleResponse<Beneficiario[]>> => {
  const response = await apiClient.get(`/socios/${socioId}/beneficiarios`, {
    params: incluirRetirados ? { incluirRetirados: 'true' } : undefined,
  })
  return response.data
}

/**
 * Agregar un beneficiario a un socio
 */
export const crearBeneficiario = async (
  socioId: number,
  data: BeneficiarioFormData & { acuerdo_funeraria_id?: number }
): Promise<SingleResponse<Beneficiario & { reingreso: boolean }>> => {
  // reingreso: la persona ya había estado registrada y se volvió a registrar con su misma ficha
  const response = await apiClient.post(`/socios/${socioId}/beneficiarios`, data)
  return response.data
}

/**
 * Actualizar un beneficiario (datos, estado, fecha de fallecimiento)
 */
export const actualizarBeneficiario = async (
  socioId: number,
  beneficiarioId: number,
  data: Partial<BeneficiarioFormData> & { estado?: Beneficiario['estado']; fecha_fallecimiento?: string | null }
): Promise<SingleResponse<Beneficiario>> => {
  const response = await apiClient.put(`/socios/${socioId}/beneficiarios/${beneficiarioId}`, data)
  return response.data
}

/**
 * Eliminar (retirar) un beneficiario
 */
export const eliminarBeneficiario = async (
  socioId: number,
  beneficiarioId: number
): Promise<SingleResponse<Beneficiario>> => {
  const response = await apiClient.delete(`/socios/${socioId}/beneficiarios/${beneficiarioId}`)
  return response.data
}
