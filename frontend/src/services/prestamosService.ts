/**
 * ============================================
 * SERVICE: PRESTAMOS
 * ============================================
 * Amortizacion con cuota fija semanal. Los abonos se aplican en el orden
 * mora -> interes -> capital.
 */

import apiClient from './api'

export type EstadoPrestamo =
  | 'solicitado'
  | 'aprobado'
  | 'activo'
  | 'saldado'
  | 'moroso'
  | 'refinanciado'
  | 'cancelado'
export type EstadoCuota = 'pendiente' | 'pagada' | 'vencida'

export interface TipoPrestamo {
  id: number
  codigo: string
  nombre: string
  descripcion?: string | null
  tasa_interes_anual: string | number
  tasa_interes_mensual?: string | number
  _count?: { prestamos: number }
  tasa_mora_mensual: string | number
  plazo_maximo_semanas: number
  requiere_fiadores: boolean
  /** Moneda de la categoría: en divisas no se paga la inicial en bolívares */
  moneda?: 'BS' | 'USD'
  /** Sin inicial: lo cubre entero el ahorro (gastos médicos, divisas, efectivo) */
  sin_inicial?: boolean
  /** Préstamo en divisas: sólo respaldan las cuentas en divisas (03/12) */
  respaldo_divisas?: boolean
  /** Línea blanca no lleva fiadores: para eso da la inicial (03/12) */
  permite_fiadores?: boolean
  /** Divisas, efectivo y línea blanca: los respalda el aval de retiro del trabajador (04/12) */
  admite_aval_retiro?: boolean
  /** Gastos médicos y medicamentos: al trabajador se le da directo, sin fianza (04/12) */
  trabajador_sin_fianza?: boolean
  /** Gastos médicos del socio no trabajador: respaldo de sólo un porcentaje (15/12) */
  respaldo_parcial?: boolean
  estado: boolean
}

export interface CuotaPlan {
  id?: number
  numero_cuota: number
  fecha_vencimiento: string
  monto_capital_usd: string | number
  /** El plan guardado trae el interes estimado en monto_interes_usd */
  monto_interes_usd?: string | number
  monto_total_usd?: string | number
  /** La simulacion los devuelve asi: el interes real depende del dia de pago */
  monto_interes_estimado_usd?: number
  monto_total_estimado_usd?: number
  estado?: EstadoCuota
  fecha_pago?: string | null
}

/** Condiciones del monto segun la tabla de la cooperativa */
export interface Simulacion {
  tipo_prestamo: { id: number; codigo: string; nombre: string; moneda?: 'BS' | 'USD' }
  /** Sin inicial: el ahorro respalda el 100% */
  sin_inicial?: boolean
  /** Sólo respaldan las cuentas en divisas */
  respaldo_divisas?: boolean
  permite_fiadores?: boolean
  /** Qué parte de lo que debe tiene que quedar respaldada (100 salvo respaldo parcial) */
  porcentaje_respaldo?: number
  respaldo_exigido_usd?: number
  monto_usd: number
  cuotas: number
  dias_por_cuota: number
  cuota_capital_usd: number
  cuota_capital_bs: number
  /** Se paga al llevarse el producto, aparte de las cuotas */
  inicial_usd: number
  inicial_bs: number
  inicial_porcentaje: number
  tasa_interes_mensual: number
  tasa_cambio: number
  requiere_fiadores: boolean
  /** Lo que se paga en cuotas: el monto menos la inicial */
  saldo_deudor_usd?: number
  /** Interés del mes sobre el saldo deudor y el del día (el del mes entre 30) */
  interes_mensual_usd?: number
  interes_diario_usd?: number
  /** Interés de la primera cuota: 21 veces el diario */
  interes_primera_cuota_usd?: number
  total_interes_estimado_usd: number
  total_a_pagar_estimado_usd: number
  plan: CuotaPlan[]
}

export interface SocioResumen {
  id: number
  codigo_socio: string
  cedula: string
  nombre: string
  apellido: string
  telefono?: string | null
  /** Viene en la ficha del prestamo: va en el encabezado de la libreta */
  fecha_inscripcion?: string | null
}

export interface Fiador {
  id: number
  socio_id: number
  monto_garantizado_usd: string | number
  monto_bloqueado_usd: string | number
  estado: 'activo' | 'liberado'
  fecha_liberacion?: string | null
  /** Orden en que se libera: primero el 1 */
  orden?: number
  socio: SocioResumen
}

export interface AbonoPrestamo {
  id: number
  monto_usd: string | number
  monto_bs: string | number
  aplicado_capital_usd: string | number
  aplicado_interes_usd: string | number
  aplicado_mora_usd: string | number
  /** En bolivares, a la tasa del abono: los imprime la libreta */
  aplicado_capital_bs?: string | number
  aplicado_interes_bs?: string | number
  aplicado_mora_bs?: string | number
  concepto: string | null
  fecha_abono: string
  /** Colecta que lo cobró: esos abonos se reversan reversando la colecta */
  colecta_id: number | null
  reversado: boolean
  fecha_reverso: string | null
  motivo_reverso: string | null
}

export interface Prestamo {
  id: number
  numero_prestamo: string
  /** Con qué ahorro se respalda: se fija al crearlo (29/12) */
  respaldo_divisas?: boolean
  socio_id: number
  monto_original_usd: string | number
  /** Tasa del dia en que se otorgo: la fila 0 de la libreta va a esta tasa */
  tasa_cambio_inicial?: string | number
  cuota_semanal_usd: string | number
  saldo_capital_usd: string | number
  saldo_interes_usd: string | number
  saldo_mora_usd: string | number
  plazo_semanas: number
  cantidad_cuotas?: number
  dias_por_cuota?: number
  tasa_interes: string | number
  tasa_interes_mensual?: string | number
  inicial_usd?: string | number
  inicial_ahorro_usd?: string | number
  inicial_efectivo_usd?: string | number
  /** Aval de retiro del trabajador que lo respalda (04/12) */
  aval_retiro_usd?: string | number
  /** Ahorro propio bloqueado como garantía (desde la solicitud, 04/12) */
  garantia_propia_usd?: string | number
  /** Lo que la cooperativa escribió para bloquear del ahorro (29/12); null = automático */
  bloqueo_pedido_usd?: string | number | null
  /** Bolívares que entrega contabilidad (29/12); null = el monto a la tasa */
  monto_entrega_bs?: string | number | null
  estado: EstadoPrestamo
  fecha_solicitud?: string | null
  fecha_aprobacion?: string | null
  fecha_desembolso: string
  fecha_vencimiento: string
  socio: SocioResumen
  tipo_prestamo: {
    codigo: string
    nombre: string
    moneda?: 'BS' | 'USD'
    sin_inicial?: boolean
    respaldo_divisas?: boolean
    permite_fiadores?: boolean
  }
  _count?: { abonos: number; fiadores: number }
}

/**
 * Lo que se esta cobrando de mas por los cambios de la tasa. Sale de los abonos
 * YA cobrados, cada uno a la tasa a la que se cobro: no es una estimacion con
 * la tasa de hoy, asi que el numero no se mueve al volver a mirarlo.
 */
export interface DiferencialCambiario {
  prestamo_id: number
  numero_prestamo: string
  tasa_inicial: number
  prestado_usd: number
  prestado_bs: number
  abonado_usd: number
  abonado_bs: number
  /** Lo que se habria cobrado si la tasa no hubiera cambiado */
  abonado_a_tasa_inicial_bs: number
  /** El monto que va sumando. Negativo si la tasa bajo */
  diferencial_bs: number
  diferencial_usd: number
  variacion_tasa_pct: number
  abonos: {
    abono_id: number
    fecha: string
    monto_usd: number
    monto_bs: number
    tasa_cambio: number
    equivalente_inicial_bs: number
    diferencial_bs: number
  }[]
}

export interface PrestamoDetalle extends Prestamo {
  fiadores: Fiador[]
  plan_pagos: CuotaPlan[]
  abonos: AbonoPrestamo[]
  /** Null si el prestamo no se encontro al calcularlo */
  diferencial_cambiario: DiferencialCambiario | null
  resumen: {
    cuotas_totales: number
    cuotas_pagadas: number
    cuotas_vencidas: number
    total_abonado_usd: number
    /** Lo que se financió: va en la fila de entrega de la libreta y en el pagaré */
    monto_deudor_usd?: number
    deuda_total_usd: number
    avance_porcentaje: number
    /** Lo que corre hoy sobre el saldo: el interés del mes entre 30 */
    interes_mensual_usd?: number
    interes_diario_usd?: number
    /** Próxima cuota con el interés a su fecha de vencimiento */
    proxima_cuota?: {
      numero: number
      fecha_vencimiento: string
      capital_usd: number
      interes_usd: number
      mora_usd: number
      total_usd: number
      /** Si se paga hoy */
      total_hoy_usd: number
    }
  }
}

export interface FilaCartera {
  id: number
  numero_prestamo: string
  codigo_socio: string
  cedula: string
  socio: string
  telefono: string | null
  tipo: string
  monto_original_usd: number
  saldo_capital_usd: number
  saldo_mora_usd: number
  deuda_total_usd: number
  cuotas_pagadas: number
  cuotas_vencidas: number
  cuotas_totales: number
  estado: EstadoPrestamo
  fecha_desembolso: string
  fecha_vencimiento: string
}

/** Un abono cobrado, con cuánto fue a cada cosa */
export interface CobroPrestamo {
  id: number
  prestamo_id: number
  fecha: string
  numero_prestamo: string
  tipo: string
  codigo_socio: string
  cedula: string
  socio: string
  colecta_id: number | null
  /** 'fondo': lo pagó el Fondo de trabajadores y no entró por caja */
  origen: 'colecta' | 'prestamos' | 'fondo'
  cajero: string
  capital_bs: number
  interes_bs: number
  mora_bs: number
  monto_bs: number
  capital_usd: number
  interes_usd: number
  mora_usd: number
  monto_usd: number
}

export interface ReporteCartera {
  vista: string
  filas: FilaCartera[]
  resumen: { cantidad: number; otorgado_usd: number; por_cobrar_usd: number; mora_usd: number }
}

interface Respuesta<T> {
  success: boolean
  data: T
  error?: { code: string; message: string }
  meta?: {
    total: number
    page: number
    totalPages: number
    totales: { otorgado_usd: number; capital_usd: number; interes_usd: number; mora_usd: number }
  }
}

// ============================================
// CONSULTAS
// ============================================

export const listarPrestamos = async (params?: {
  estado?: string
  socio_id?: number
  busqueda?: string
  page?: number
  limit?: number
}): Promise<Respuesta<Prestamo[]>> => {
  const response = await apiClient.get('/prestamos', { params })
  return response.data
}

export const obtenerPrestamo = async (id: number): Promise<Respuesta<PrestamoDetalle>> => {
  const response = await apiClient.get(`/prestamos/${id}`)
  return response.data
}

export const prestamosPorSocio = async (socioId: number): Promise<Respuesta<Prestamo[]>> => {
  const response = await apiClient.get(`/prestamos/socio/${socioId}`)
  return response.data
}

export const obtenerCartera = async (
  vista: string,
  rango: { desde: string; hasta: string }
): Promise<Respuesta<ReporteCartera>> => {
  const response = await apiClient.get('/prestamos/reportes/cartera', {
    params: { vista, desde: rango.desde || undefined, hasta: rango.hasta || undefined },
  })
  return response.data
}

/** Los abonos cobrados entre dos días, de la colecta y de Préstamos */
export const obtenerCobros = async (rango: {
  desde: string
  hasta: string
}): Promise<Respuesta<{ desde: string; hasta: string; filas: CobroPrestamo[] }>> => {
  const response = await apiClient.get('/prestamos/reportes/cobros', { params: rango })
  return response.data
}

// ============================================
// OPERACIONES
// ============================================

export const simular = async (params: {
  tipo_prestamo_id: number
  monto_usd: number
  fecha_desembolso?: string
  /** Cómo se paga la inicial: lo de su bolsillo se descuenta, lo de ahorro no */
  inicial_ahorro_usd?: number
  inicial_efectivo_usd?: number
  inicial_efectivo_bs?: number
}): Promise<Respuesta<Simulacion>> => {
  const response = await apiClient.get('/prestamos/simular', { params })
  return response.data
}

export const crearPrestamo = async (datos: {
  socio_id: number
  tipo_prestamo_id: number
  monto_usd: number
  /** Fecha de entrega del producto */
  fecha_desembolso: string
  fiadores: { socio_id: number; monto_garantizado_usd: number }[]
  /** Inicial: con ahorro en divisas, en bolivares, o mezclando */
  inicial_ahorro_usd?: number
  inicial_efectivo_usd?: number
  inicial_efectivo_bs?: number
  /** Aval de retiro del trabajador que lo respalda (04/12) */
  aval_retiro_usd?: number
  /** Cuánto bloquear del ahorro del socio, inicial incluida; sin enviar = automático */
  bloqueo_ahorro_usd?: number | null
  monto_entrega_bs?: number | null
  observaciones?: string | null
}): Promise<Respuesta<PrestamoDetalle>> => {
  const response = await apiClient.post('/prestamos', datos)
  return response.data
}

/** La reunion de los martes aprueba y entrega el prestamo que no cubre su ahorro */
/** La reunión no aprueba: queda cancelado y se libera el ahorro de los fiadores */
export const rechazarPrestamo = async (id: number, motivo: string) => {
  const response = await apiClient.post(`/prestamos/${id}/rechazar`, { motivo })
  return response.data as { success: boolean; data: PrestamoDetalle; message?: string }
}

export const aprobarPrestamo = async (
  id: number,
  datos: {
    fecha_entrega: string
    inicial_ahorro_usd?: number
    inicial_efectivo_usd?: number
    inicial_efectivo_bs?: number
    monto_entrega_bs?: number | null
    observaciones?: string | null
  }
): Promise<Respuesta<PrestamoDetalle>> => {
  const response = await apiClient.post(`/prestamos/${id}/aprobar`, datos)
  return response.data
}

export const registrarAbono = async (
  id: number,
  monto_usd: number,
  concepto?: string | null
): Promise<Respuesta<{ reparto: { mora: number; interes: number; capital: number }; saldado: boolean }>> => {
  const response = await apiClient.post(`/prestamos/${id}/abonos`, { monto_usd, concepto: concepto ?? null })
  return response.data
}

export const reversarAbono = async (
  prestamoId: number,
  abonoId: number,
  motivo: string
): Promise<Respuesta<{ id: number; reversado: boolean }>> => {
  const response = await apiClient.post(`/prestamos/${prestamoId}/abonos/${abonoId}/reversar`, { motivo })
  return response.data
}

export const obtenerTiposPrestamo = async (): Promise<Respuesta<TipoPrestamo[]>> => {
  const response = await apiClient.get('/tipos-prestamo')
  return response.data
}

export interface DatosTipoPrestamo {
  nombre: string
  descripcion?: string | null
  tasa_interes_mensual: number
  tasa_mora_mensual: number
}

export const crearTipoPrestamo = async (
  datos: DatosTipoPrestamo & {
    codigo: string
    sin_inicial: boolean
    permite_fiadores: boolean
    respaldo_divisas: boolean
  }
): Promise<Respuesta<TipoPrestamo>> => (await apiClient.post('/tipos-prestamo', datos)).data

export const actualizarTipoPrestamo = async (
  id: number,
  datos: Partial<DatosTipoPrestamo> & { estado?: boolean }
): Promise<Respuesta<TipoPrestamo>> => (await apiClient.put(`/tipos-prestamo/${id}`, datos)).data

/** Lo desactiva; con préstamos asociados el servidor no lo permite */
export const desactivarTipoPrestamo = async (id: number): Promise<void> => {
  await apiClient.delete(`/tipos-prestamo/${id}`)
}

/** Lo que se ve del fiador al agregarlo: datos, cuentas y lo disponible (01/12) */
export interface FichaFiador {
  socio: {
    id: number
    codigo_socio: string
    cedula: string
    nombre: string
    apellido: string
    nombre_completo: string
    fecha_nacimiento: string | null
    telefono: string | null
    email: string | null
    direccion: string | null
    estado: string
    es_trabajador_triunfo: boolean
    sector: string | null
  }
  cuentas: Array<{
    id: number
    numero_cuenta: string
    tipo: string
    moneda: 'bs' | 'usd'
    saldo_usd: number
    saldo_bs: number
    bloqueado_usd: number
    disponible_usd: number
    /** En un préstamo en divisas, las cuentas en bolívares no respaldan */
    cuenta_para_respaldo?: boolean
  }>
  totales: { saldo_usd: number; bloqueado_usd: number; disponible_usd: number }
  respalda_a: Array<{ numero_prestamo: string; estado: string; deudor: string; garantizado_usd: number; bloqueado_usd: number }>
  prestamos_propios: Array<{ numero_prestamo: string; tipo: string; estado: string; saldo_capital_usd: number }>
}

export const obtenerFichaFiador = async (socioId: number, soloDivisas = false) => {
  const response = await apiClient.get(`/prestamos/fiador/${socioId}`, {
    params: soloDivisas ? { solo_divisas: 1 } : undefined,
  })
  return response.data as { success: boolean; data: FichaFiador }
}
