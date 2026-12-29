/**
 * ============================================
 * SERVICE: COLECTA
 * ============================================
 * Cobro unificado: una busqueda por socio devuelve todo lo cobrable
 * (ahorro, funeraria, salud) y el cobro se registra en una sola transaccion.
 */

import apiClient from './api'

export type ServicioColecta = 'ahorro' | 'funeraria' | 'salud' | 'prestamo'

/** El par (anio, semana) con el que se mide la cobertura de un servicio */
export interface Periodo {
  ano: number
  semana: number
}

export interface MovimientoAhorroReciente {
  /** Correlativo dentro de la libreta */
  item: number
  id: number
  tipo: string
  monto_usd: number
  monto_bs: number
  /** Saldo con el que quedo la cuenta despues del movimiento */
  saldo_usd: number
  saldo_bs: number
  moneda: string
  canal: string
  /** CAJ_DIG cuando vino del cajero digital, como en el sistema actual */
  documento: string
  concepto: string | null
  referencia: string | null
  fecha: string
}

export interface Cobrable {
  tipo: ServicioColecta
  referencia_id: number
  titulo: string
  detalle: string
  saldo_usd: number | null
  saldo_bs: number | null
  semanas_sin_pago: number | null
  monto_sugerido_usd: number | null
  monto_semanal_usd?: number
  estado: string
  /** Hasta que (anio, semana) esta pagado el servicio */
  pagado_hasta?: Periodo | null
  pagado_hasta_texto?: string
  /** Cuando se cobro, que es OTRO dato distinto de hasta cuando cubre */
  fecha_ultimo_pago?: string | null
  semanas_adelantadas?: number
  /** Solo en cuentas de ahorro */
  codigo_tipo?: string
  /** Moneda del tipo de cuenta: 'bs' (a la vista) o 'usd' (divisas) */
  moneda_cuenta?: string
  bloqueado_usd?: number
  disponible_usd?: number
  movimientos_recientes?: MovimientoAhorroReciente[]
  /** Solo en prestamos: se muestran las dos monedas a la vez */
  categoria?: string
  numero_pagare?: string
  /** Moneda de otorgamiento (BS o USD), aparte de la categoria */
  moneda?: string
  fecha_desembolso?: string
  fecha_ultimo_abono?: string | null
  /** Dias sin recibir un abono. Si nunca abono, desde el desembolso */
  dias_sin_abonar?: number | null
  monto_original_usd?: number
  monto_original_bs?: number
  abonado_usd?: number
  abonado_bs?: number
  saldo_capital_usd?: number
  saldo_interes_usd?: number
  /** Interés corrido + mora que se suma al monto del abono (0 en los préstamos viejos) */
  interes_a_cobrar_usd?: number
  /** % mensual que corre por día; null en los préstamos viejos */
  tasa_interes_mensual?: number | null
  saldo_mora_usd?: number
  cuota_semanal_usd?: number
  cuota_semanal_bs?: number
}

/** Resumen POR SERVICIO para la cabecera: una fila por servicio, no por semana */
export interface ResumenServicio {
  servicio: 'funeraria' | 'salud'
  referencia_id: number
  titulo: string
  detalle: string
  numero_acuerdo: string | null
  tarifa_semanal_usd: number
  fecha_ultimo_pago: string | null
  pagado_hasta: Periodo | null
  pagado_hasta_texto: string
  /** Fecha (domingo) hasta la que cubre esa semana */
  pagado_hasta_fecha: string | null
  semanas_pendientes: number
  semanas_adelantadas: number
  estado: string
  estado_calculado: 'vigente' | 'atrasado' | 'suspendido'
  /** El estado guardado no coincide con lo que dice la cobertura */
  requiere_revision: boolean
  monto_al_dia_usd: number
}

/** Tarifas de SOLO LECTURA: la pantalla las muestra, no las edita */
export interface TarifasColecta {
  ahorro_usd: number
  funeraria_usd: number
  salud_usd: number
  max_semanas_adelanto: number
  bloquear_adelanto_excedido: boolean
  semanas_suspension_funeraria: number
  semanas_suspension_salud: number
}

export interface RenglonPaquete {
  servicio: 'ahorro' | 'funeraria' | 'salud'
  referencia_id: number
  titulo: string
  semanas: number
  tarifa_unitaria_usd: number
  monto_usd: number
  monto_bs: number
  cobertura_antes: Periodo | null
  cobertura_despues: Periodo | null
}

/** Desglose del cobro semanal: ahorro + servicios contratados */
export interface PaqueteSemanal {
  semanas: number
  tasa: number
  renglones: RenglonPaquete[]
  totales: {
    ahorro_usd: number
    funeraria_usd: number
    salud_usd: number
    total_usd: number
    ahorro_bs: number
    funeraria_bs: number
    salud_bs: number
    total_bs: number
  }
  /** Avisos que el cajero debe ver pero que no impiden cobrar */
  advertencias: string[]
  tarifas?: TarifasColecta
  semana_actual?: Periodo
  semana_actual_texto?: string
  semanas_pendientes?: number
  semanas_adelantadas?: number
  acuerdos_suspendidos?: number
}

export interface AsambleaOpcion {
  id: number
  titulo: string
  fecha: string
  tipo: string
}

/**
 * El socio tiene que abonar a sus prestamos cada cierto numero de dias o entra
 * en morosidad. Se avisa unos dias antes para que le de tiempo a venir.
 */
export interface AvisoAbonoPrestamo {
  /** Del prestamo que peor esta: si uno vencio, el socio ya esta en morosidad */
  dias_sin_abonar: number
  dias_limite: number
  dias_aviso: number
  vencido: boolean
  /** Dias que le quedan. Cero o menos significa que ya paso el plazo */
  dias_restantes: number
  prestamos_afectados: number
}

/** Un cambio de estado del socio: quien lo movio, por que y cuando */
export interface HistorialEstado {
  id: number
  estado_anterior: string
  estado_nuevo: string
  motivo: string
  /** 'automatico' (el proceso de morosidad) o 'manual' (alguien del sistema) */
  origen: string
  semanas_atraso: number | null
  suspendido_hasta: string | null
  fecha: string
}

export interface SocioColecta {
  id: number
  codigo_socio: string
  cedula: string
  nombre: string
  apellido: string
  estado: string
  telefono: string | null
  ubicacion: { id: number; codigo: string; direccion: string | null } | null
  es_trabajador?: boolean
  /** Empleado de la cooperativa El Triunfo (no el trabajador de feria) */
  es_trabajador_triunfo?: boolean
  /** Cobros que lleva hoy, sin los reversados */
  movimientos_hoy?: number
  /** Expediente de trabajador vigente de la misma persona, si lo tiene */
  trabajador?: { codigo: string; estado: string; feria: string | null } | null
  cobrables: Cobrable[]

  /** Vistas ya resueltas por el backend para la pantalla principal */
  cuentas_ahorro: Cobrable[]
  cuenta_ahorro_obligatorio_id: number | null
  servicios: ResumenServicio[]
  prestamos: Cobrable[]
  semanas_para_ponerse_al_dia: number
  /** Inscrito hace poco y sin cobros: semana en curso y al menos una más (15/12) */
  socio_nuevo?: boolean
  /** Mínimo del primer cobro de un socio nuevo; 0 si no aplica */
  semanas_minimas?: number
  paquete_sugerido: PaqueteSemanal

  /** Indicadores de cabecera: ult_sem, atraso y suspendido */
  ultima_semana_pagada: Periodo | null
  ultima_semana_pagada_texto: string
  atraso: number
  suspendido: number

  /** Multiplicadores del subtotal: nu_fun y nu_sal del sistema viejo */
  cantidad_funeraria: number
  cantidad_salud: number
  cuota_funeraria_usd: number
  cuota_salud_usd: number
  /** Mayor atraso entre sus acuerdos: sugiere cuantas semanas cobrar */
  mayor_atraso: number
  asambleas_asistidas: number[]
  /** Asambleas donde la caja ya registró que NO fue */
  asambleas_no_asistidas?: number[]

  /**
   * Aviso de los 21 dias para abonar a los prestamos. Null cuando no hay nada
   * que avisar: sin prestamos, o todos dentro de plazo.
   */
  aviso_abono_prestamo: AvisoAbonoPrestamo | null

  /** Cambios de estado del socio, del mas reciente al mas viejo (ultimos 10) */
  historial_estados: HistorialEstado[]
  /** Cuantas veces ha estado suspendido en TODO su historial, no solo en los 10 */
  veces_suspendido: number

  alertas: {
    socio_retirado: boolean
    /** Motivo del último retiro (p. ej. "Retiro: Inasistencia a asambleas ...") */
    motivo_retiro?: string | null
    acuerdos_suspendidos: number
    servicios_a_revisar: number
    ahorro_bloqueado_usd: number
  }
}

export interface ResultadoBusqueda {
  encontrados: SocioColecta[]
  /** La búsqueda por nombre se corta en 20: hay más coincidencias que no se muestran */
  truncado?: boolean
  /** Tasa del día: préstamos */
  tasa: number
  /** Tasa de la semana, la que escriben en Parámetros: ahorro, funeraria y salud */
  tasa_semanal: number
  /** false: nadie la ha cargado y se usa la del día */
  tasa_semanal_configurada: boolean
  tasa_semanal_actualizada_el: string | null
  asambleas: AsambleaOpcion[]
  tarifas: TarifasColecta
  semana_actual: Periodo
  semana_actual_texto: string
}

export interface DetalleColectaEnvio {
  servicio: 'ahorro' | 'funeraria' | 'salud' | 'prestamo'
  referencia_id: number
  monto_usd: number
  /** Solo ahorro: bolivares exactos (el adicional se escribe en Bs) */
  monto_bs?: number
  semanas?: number
  /** Cargo por reactivar un acuerdo suspendido: no cubre semanas */
  es_reintegro?: boolean
  concepto?: string | null
}

export interface DetalleColecta {
  id: number
  servicio: ServicioColecta
  referencia_id: number | null
  monto_usd: string | number
  monto_bs: string | number
  concepto: string | null
  /** Semanas que cubrio el renglon (null en ahorro y prestamo) */
  semanas?: number | null
  es_reintegro?: boolean
  /** Hasta donde quedo cubierto el acuerdo con este cobro */
  cobertura_ano_despues?: number | null
  cobertura_semana_despues?: number | null
}

export interface FilaReporte {
  /** null en los movimientos hechos fuera de la colecta (Ahorro, Préstamos) */
  colecta_id: number | null
  fecha: string
  servicio: ServicioColecta
  /** cobro de colecta, o depósito/retiro desde Ahorro, o abono desde Préstamos */
  tipo: 'cobro' | 'deposito' | 'retiro' | 'abono'
  codigo_socio: string
  cedula: string
  socio: string
  /** Numero de acuerdo del servicio, que el cliente pidio ver en el listado */
  numero_acuerdo: string | null
  semanas: number | null
  /** Hasta que ano y semana quedo pagado con este cobro */
  pagado_hasta: Periodo | null
  pagado_hasta_texto: string
  es_reintegro: boolean
  concepto: string | null
  /** Interés cobrado en el abono (sólo préstamos) */
  interes_bs: number | null
  monto_usd: number
  monto_bs: number
  cajero: string
  cajero_nombre: string | null
  oficina: string | null
  sector_codigo: string | null
  sector: string | null
  canal: string
}

/** Cuadro por sector: total y personas, como en el sistema viejo */
export interface SectorReporte {
  codigo: string | null
  sector: string
  total_bs: number
  total_usd: number
  personas: number
  lineas: number
}

export interface ReversadoReporte {
  colecta_id: number
  fecha: string
  fecha_reverso: string | null
  servicio: ServicioColecta
  codigo_socio: string
  socio: string
  numero_acuerdo: string | null
  semanas: number | null
  monto_bs: number
  motivo: string | null
  reversada_por: string | null
}

export interface DesembolsoReporte {
  numero_prestamo: string
  fecha: string
  codigo_socio: string
  cedula: string
  socio: string
  monto_usd: number
  monto_bs: number
  estado: string
}

export interface MontoDia {
  bs: number
  usd: number
}

/** Lo recibido un día, por servicio. Los retiros de ahorro van en negativo */
export interface TotalesDia {
  fecha: string
  funeraria: MontoDia
  salud: MontoDia
  ahorro: MontoDia
  prestamo: MontoDia
  recibido: MontoDia
  retiros: MontoDia
  neto: MontoDia
  operaciones: number
  personas: number
}

export interface ReportePorServicio {
  desde: string
  hasta: string
  /** Vacío si se pidió `solo_totales` */
  filas: FilaReporte[]
  por_dia: TotalesDia[]
  por_sector: SectorReporte[]
  reversados: ReversadoReporte[]
  desembolsos: DesembolsoReporte[]
  resumen: {
    por_servicio: Record<string, { cantidad: number; personas: number; usd: number; bs: number }>
    cantidad: number
    /** Socios distintos, no operaciones */
    personas: number
    total_usd: number
    total_bs: number
  }
}

/** Totales de un corte del cuadre (una oficina, un colector, un canal) */
export interface TotalesCuadre {
  ahorro_usd: number
  funeraria_usd: number
  salud_usd: number
  prestamos_usd: number
  total_usd: number
  ahorro_bs: number
  funeraria_bs: number
  salud_bs: number
  prestamos_bs: number
  total_bs: number
  operaciones: number
  personas: number
}

export interface CorteCuadre {
  clave: string
  nombre: string
  totales: TotalesCuadre
}

export interface FilaDetalleCaja {
  colecta_id: number
  fecha: string
  codigo_socio: string
  socio: string
  oficina: string | null
  /** Caja desde donde se cobró (o 'Cajero Digital'); null si es anterior al 28/11 */
  caja: string | null
  colector: string
  canal: string
  semanas: number
  ahorro_bs: number
  funeraria_bs: number
  salud_bs: number
  prestamo_bs: number
  monto_usd: number
  monto_bs: number
  reversada: boolean
  fecha_reverso: string | null
  motivo_reverso: string | null
  reversada_por: string | null
}

/** Lo que pasa por caja fuera de la colecta: Ahorro y abonos sueltos */
export interface OtroMovimientoCaja {
  clave: string
  fecha: string
  tipo: 'deposito_ahorro' | 'retiro_ahorro' | 'abono_prestamo'
  referencia: string
  codigo_socio: string
  socio: string
  caja: string | null
  usuario: string | null
  monto_usd: number
  monto_bs: number
  reversado: boolean
}

/** Corte por caja: cuánto lleva cada una en el periodo */
export interface CorteCaja {
  clave: string
  nombre: string
  totales: TotalesCuadre
  reversadas: number
  ahorro_depositos_bs: number
  ahorro_depositos_usd: number
  ahorro_retiros_bs: number
  ahorro_retiros_usd: number
  abonos_prestamo_bs: number
  abonos_prestamo_usd: number
  otros_movimientos: number
  ultimo_movimiento: string | null
}

/** Cuadre por oficina, colector y canal, mas el consolidado general */
export interface ReporteCaja {
  desde: string
  hasta: string
  por_caja: CorteCaja[]
  por_oficina: CorteCuadre[]
  por_colector: CorteCuadre[]
  por_canal: CorteCuadre[]
  consolidado: TotalesCuadre
  detalle: FilaDetalleCaja[]
  otros_movimientos: OtroMovimientoCaja[]
}

export interface LineaAsiento {
  cuenta: string
  nombre: string
  debe: number
  haber: number
}

export interface AsientoContable {
  desde: string
  hasta: string
  lineas: LineaAsiento[]
  totales: { debe: number; haber: number }
  cuadra: boolean
  cantidad_colectas: number
}

export interface Colecta {
  id: number
  socio_id: number
  fecha_colecta: string
  monto_total_usd: string | number
  monto_total_bs: string | number
  tasa_cambio: string | number
  /** N° de recibo o comprobante */
  referencia?: string | null
  /** Movimiento N° del socio en el día (1, 2, 3...); se reinicia cada día */
  numero_del_dia?: number | null
  observaciones: string | null
  reversada?: boolean
  fecha_reverso?: string | null
  motivo_reverso?: string | null
  detalles: DetalleColecta[]
  socio?: { codigo_socio: string; cedula: string; nombre: string; apellido: string }
  usuario?: { username: string; nombre_completo: string }
  semana_colecta?: { semana: number; ano: number }
  /** Sólo al registrar: a qué correo se le mandó el detalle al socio, si se mandó */
  correo_enviado_a?: string | null
}

export interface ResumenDia {
  cantidad: number
  total_usd: number
  total_bs: number
}

export interface TotalesCierre {
  ahorro_usd: number
  funeraria_usd: number
  salud_usd: number
  prestamos_usd: number
  ahorro_bs: number
  funeraria_bs: number
  salud_bs: number
  prestamos_bs: number
  total_usd: number
  total_bs: number
}

export interface PrevioCierre {
  desde: string
  hasta: string
  cantidad_transacciones: number
  totales: TotalesCierre
}

export interface CierreCaja {
  id: number
  fecha_cierre: string
  cantidad_transacciones: number
  total_general_usd: string | number
  total_general_bs: string | number
  total_ahorro_usd: string | number
  total_funeraria_usd: string | number
  total_salud_usd: string | number
  observaciones: string | null
  usuario?: { username: string; nombre_completo: string }
}

interface Respuesta<T> {
  success: boolean
  data: T
  error?: { code: string; message: string }
}

// ============================================
// COBRO
// ============================================

export const buscarSocio = async (termino: string): Promise<Respuesta<ResultadoBusqueda>> => {
  const response = await apiClient.get('/colecta/buscar', { params: { termino } })
  return response.data
}

export const registrarColecta = async (datos: {
  socio_id: number
  /** Semanas a cobrar: multiplica por igual los tres servicios */
  semanas: number
  semana_cobro?: number
  ano_cobro?: number
  referencia?: string | null
  asamblea_id?: number | null
  /** Sí (true) o No (false) sobre esa asamblea */
  asistio_asamblea?: boolean
  ubicacion_id?: number | null
  canal?: 'presencial' | 'digital'
  detalles: DetalleColectaEnvio[]
  observaciones?: string | null
}): Promise<Respuesta<Colecta>> => {
  const response = await apiClient.post('/colecta', datos)
  return response.data
}

/**
 * Importe del paquete semanal.
 *
 * El cajero escribe cuantas semanas paga el socio y esto devuelve el desglose
 * de ahorro, funeraria y salud con el total en USD y en bolivares. Las tarifas
 * vienen de parametros: la pantalla las muestra, no las edita.
 */
export const calcularPaquete = async (params: {
  socio_id: number
  semanas: number
  /** Lo que se escribe en `Adic:`: bolivares, como en el sistema actual */
  ahorro_adicional_bs?: number
}): Promise<Respuesta<PaqueteSemanal>> => {
  const response = await apiClient.get('/colecta/calcular', { params })
  return response.data
}

/** Libreta de ahorro para imprimir: "Act. Libreta" y "Enc. Libreta" del sistema actual */
export interface LibretaAhorro {
  encabezado: {
    socio: string
    cuenta: string
    tipo_cuenta: string
    /** usd: Ahorro en divisas, que se imprime en su propia libreta */
    moneda: 'bs' | 'usd'
    fecha_apertura: string | null
    fecha_ingreso: string | null
    apellidos: string
    nombres: string
    cedula: string
  }
  renglones: {
    item: number
    fecha: string
    /** Ape, Dep, Ret, Rev */
    tipo: string
    ahorro_bs: number
    saldo_bs: number
    ahorro_usd: number
    saldo_usd: number
    /** Retiro o reverso: baja el saldo */
    es_salida: boolean
    /** Ultima semana cubierta por el cobro, si vino de una colecta */
    semana: number | null
    funeraria_bs: number | null
    salud_bs: number | null
    /** Domingo de esa semana (YYYY-MM-DD) */
    hasta: string | null
    /** Desde cuando quedo suspendido el acuerdo tras el cobro (YYYY-MM-DD); nulo si quedo activo */
    susp_funeraria: string | null
    susp_salud: string | null
  }[]
}

export const obtenerLibretaAhorro = async (cuentaId: number): Promise<Respuesta<LibretaAhorro>> => {
  const response = await apiClient.get(`/colecta/libreta/${cuentaId}`)
  return response.data
}

export const obtenerColecta = async (id: number): Promise<Respuesta<Colecta>> => {
  const response = await apiClient.get(`/colecta/${id}`)
  return response.data
}

export const listarColectas = async (params?: {
  fecha?: string
  solo_mias?: boolean
  /** Solo los cobros de este socio: el reverso desde la pantalla de cobro */
  socio_id?: number
}): Promise<Respuesta<{ colectas: Colecta[]; resumen: ResumenDia }>> => {
  const response = await apiClient.get('/colecta', { params })
  return response.data
}

// ============================================
// CIERRE DE CAJA
// ============================================

export const obtenerPrevioCierre = async (): Promise<Respuesta<PrevioCierre>> => {
  const response = await apiClient.get('/colecta/cierre/previo')
  return response.data
}

export const cerrarCaja = async (observaciones?: string | null): Promise<Respuesta<CierreCaja>> => {
  const response = await apiClient.post('/colecta/cierre', { observaciones: observaciones ?? null })
  return response.data
}

// ============================================
// CONCILIACION DE CAJA (15/12)
// ============================================

export type MedioConciliacion =
  | 'efectivo_bs'
  | 'efectivo_usd'
  | 'transferencia'
  | 'pago_movil'
  | 'punto_venta'
  | 'deposito'
  | 'otro'

export const MEDIOS_CONCILIACION: { valor: MedioConciliacion; nombre: string }[] = [
  { valor: 'efectivo_bs', nombre: 'Efectivo bolívares' },
  { valor: 'efectivo_usd', nombre: 'Efectivo divisas' },
  { valor: 'transferencia', nombre: 'Transferencia bancaria' },
  { valor: 'pago_movil', nombre: 'Pago móvil' },
  { valor: 'punto_venta', nombre: 'Punto de venta' },
  { valor: 'deposito', nombre: 'Depósito bancario' },
  { valor: 'otro', nombre: 'Otro' },
]

/** Un renglón de lo que el cajero tiene en físico */
export interface IngresoConciliacion {
  id: number
  medio: MedioConciliacion
  moneda: 'BS' | 'USD'
  monto: number
  referencia: string | null
  justificacion: string | null
}

export interface IngresoConciliacionInput {
  medio: MedioConciliacion
  moneda?: 'BS' | 'USD' | null
  monto: number
  referencia?: string | null
  justificacion?: string | null
  /** Para agregarlo a un cierre ya hecho */
  cierre_id?: number | null
}

export interface MovimientoCierre {
  id: number
  fecha: string
  numero_del_dia: number | null
  socio: { codigo_socio: string; cedula: string; nombre: string }
  conceptos: { concepto: string; usd: number; bs: number }[]
  total_usd: number
  total_bs: number
  referencia: string | null
  observaciones: string | null
  reversada: boolean
}

export interface Conciliacion {
  desde: string
  hasta: string
  cajero: string
  tasa: number
  cantidad_transacciones: number
  /** Lo cobrado por tipo: ahorro, funeraria, salud, reintegros, capital e interés */
  sistema: { clave: string; concepto: string; cantidad: number; usd: number; bs: number }[]
  total_sistema_usd: number
  total_sistema_bs: number
  /** Cobro por cobro, incluidos los reversados (no suman) */
  movimientos: MovimientoCierre[]
  ingresos: IngresoConciliacion[]
  fisico_por_medio: { medio: MedioConciliacion; nombre: string; moneda: 'BS' | 'USD'; monto: number; bs: number }[]
  total_fisico_bs: number
  /** Positivo: sobra en caja; negativo: falta */
  diferencia_bs: number
  /** Sólo si es de una caja ya cerrada (19/12) */
  cierre?: {
    id: number
    fecha_cierre: string
    caja: string | null
    observaciones: string | null
    editable: boolean
    /** Qué se le corrigió después de cerrar, del más reciente al más viejo */
    cambios: { id: number; fecha: string; usuario: string; detalle: string }[]
  }
}

export const obtenerConciliacion = async (): Promise<Respuesta<Conciliacion>> => {
  const response = await apiClient.get('/colecta/conciliacion')
  return response.data
}

export const crearIngresoConciliacion = async (
  data: IngresoConciliacionInput
): Promise<Respuesta<IngresoConciliacion>> => {
  const response = await apiClient.post('/colecta/conciliacion/ingresos', data)
  return response.data
}

export const actualizarIngresoConciliacion = async (
  id: number,
  data: IngresoConciliacionInput
): Promise<Respuesta<IngresoConciliacion>> => {
  const response = await apiClient.put(`/colecta/conciliacion/ingresos/${id}`, data)
  return response.data
}

export const eliminarIngresoConciliacion = async (id: number): Promise<Respuesta<{ id: number }>> => {
  const response = await apiClient.delete(`/colecta/conciliacion/ingresos/${id}`)
  return response.data
}

export interface ListaCierres {
  cierres: {
    id: number
    fecha_cierre: string
    cajero: string
    caja: string | null
    cantidad_transacciones: number
    total_usd: number
    total_bs: number
    total_fisico_bs: number | null
    /** null: cerró sin contar el dinero */
    diferencia_bs: number | null
  }[]
  /** Cobrado ese día y todavía sin cerrar */
  sin_cerrar: { cajero: string; cantidad: number; total_usd: number; total_bs: number }[]
}

/** Cierres de una fecha (AAAA-MM-DD) o, sin fecha, los últimos */
export const listarCierres = async (fecha?: string): Promise<Respuesta<ListaCierres>> => {
  const response = await apiClient.get('/colecta/cierres', { params: fecha ? { fecha } : {} })
  return response.data
}

export const obtenerCierre = async (id: number): Promise<Respuesta<Conciliacion>> => {
  const response = await apiClient.get(`/colecta/cierres/${id}`)
  return response.data
}

export const guardarObservacionesCierre = async (id: number, observaciones: string | null): Promise<void> => {
  await apiClient.put(`/colecta/cierres/${id}`, { observaciones })
}

export interface CobrosParaReversar {
  socio: { id: number; codigo_socio: string; cedula: string; nombre: string; apellido: string }
  /** `cierre_id`: ya entró en ese cierre de caja y no se puede reversar */
  cobros: (Colecta & { cierre_id: number | null })[]
  /** Cobros de hoy del socio hechos por otro cajero, que este no puede reversar */
  en_otra_caja: number
}

/** Cobros de hoy del socio con ese expediente */
export const cobrosParaReversar = async (expediente: string): Promise<Respuesta<CobrosParaReversar>> => {
  const response = await apiClient.get('/colecta/reverso', { params: { expediente } })
  return response.data
}

// ============================================
// REVERSO
// ============================================

export const reversarColecta = async (
  id: number,
  motivo: string
): Promise<Respuesta<{ id: number; reversada: boolean }>> => {
  const response = await apiClient.post(`/colecta/${id}/reversar`, { motivo })
  return response.data
}

// ============================================
// REPORTES
// ============================================

export const obtenerReportePorServicio = async (params: {
  desde?: string
  hasta?: string
  /** AAAA-MM: el ingreso del mes sin tener que sumar los reportes diarios */
  mes?: string
  servicio?: string
  solo_mias?: boolean
  /** Sin los renglones: sólo los totales por día y por servicio */
  solo_totales?: boolean
  ubicacion_id?: number
  canal?: string
}): Promise<Respuesta<ReportePorServicio>> => {
  const response = await apiClient.get('/colecta/reportes/por-servicio', { params })
  return response.data
}

/** Una linea del archivo que se envia a la funeraria externa */
export interface FilaFuneraria {
  socio: string
  acuerdo: string
  nombre: string
  semana: number | null
  /** Año de esa semana: un pago que cruza de año sale en dos lineas */
  ano: number | null
  monto_bs: number
}

export interface ExportacionFuneraria {
  desde: string
  hasta: string
  filas: FilaFuneraria[]
  cantidad: number
  total_bs: number
  /** Primeros caracteres del archivo tal cual se va a enviar */
  vista_previa: string
}

/**
 * Vista previa del archivo de pagos de funeraria. El personal quiere ver que
 * va a enviar antes de descargarlo.
 */
export const obtenerExportacionFuneraria = async (params: {
  desde?: string
  hasta?: string
  mes?: string
}): Promise<Respuesta<ExportacionFuneraria>> => {
  const response = await apiClient.get('/colecta/reportes/funeraria', {
    params: { ...params, formato: 'json' },
  })
  return response.data
}

/** URL de descarga del archivo. Va por el mismo origen, con la sesion activa. */
export const urlExportacionFuneraria = (params: {
  desde?: string
  hasta?: string
  mes?: string
}): string => {
  const q = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v) as [string, string][]
  )
  return `/api/colecta/reportes/funeraria?${q.toString()}`
}

/**
 * Cuadre de caja: detalle por oficina, por colector y por canal, mas el
 * consolidado general. Evita sumar a mano los reportes diarios de cada oficina.
 */
export const obtenerReporteCaja = async (params: {
  desde?: string
  hasta?: string
  mes?: string
  ubicacion_id?: number
  usuario_id?: number
  canal?: string
  /** Id de la caja, 'digital' para el Cajero Digital o 'sin' para lo anterior al 28/11 */
  caja_id?: number | 'sin' | 'digital'
}): Promise<Respuesta<ReporteCaja>> => {
  const response = await apiClient.get('/colecta/reportes/caja', { params })
  return response.data
}

export const obtenerAsientoContable = async (params: {
  desde: string
  hasta: string
}): Promise<Respuesta<AsientoContable>> => {
  const response = await apiClient.get('/colecta/reportes/asiento-contable', { params })
  return response.data
}

// ============================================
// HISTORIAL RÁPIDO (ventanita desde la colecta, 09/11)
// ============================================

export type ServicioHistorial = 'prestamo' | 'ahorro' | 'funeraria' | 'salud'

export interface MovimientoHistorial {
  fecha: string
  tipo: string
  detalle: string | null
  monto_usd: number
  monto_bs: number
  saldo_bs: number | null
  saldo_usd: number | null
  cubre_hasta: string | null
  /** Funeraria y salud: si el acuerdo quedó suspendido, desde qué fecha */
  suspension: string | null
  /** Funeraria y salud, como la libreta del sistema viejo: año y semana pagados, domingo en que vence y atraso */
  ano: number | null
  semana: number | null
  hasta: string | null
  atraso: number | null
  reversado: boolean
}

export interface HistorialRapido {
  servicio: ServicioHistorial
  titulo: string
  resumen: string
  /** Ahorro: la cuenta en divisas muestra el saldo en $ */
  moneda?: 'bs' | 'usd'
  movimientos: MovimientoHistorial[]
}

/** Últimos 8 movimientos de un préstamo, cuenta de ahorro o acuerdo */
export const obtenerHistorialRapido = async (
  servicio: ServicioHistorial,
  id: number
): Promise<Respuesta<HistorialRapido>> => {
  const response = await apiClient.get(`/colecta/historial/${servicio}/${id}`)
  return response.data
}

// ============================================
// PAGO MASIVO DE SALUD DE UNA FERIA (15/12)
// ============================================

export interface AcuerdoPagoMasivo {
  acuerdo_id: number
  numero_acuerdo: string | null
  beneficiario: string
  estado: string
  cobertura_texto: string
  /** Último día de esa semana */
  cobertura_fecha: string | null
  semanas: number
  tarifa_usd: number
  monto_usd: number
  monto_bs: number
}

export interface SocioPagoMasivo {
  socio_id: number
  codigo_socio: string
  cedula: string
  nombre: string
  acuerdos: AcuerdoPagoMasivo[]
  semanas: number
  monto_usd: number
}

export interface PreviaPagoMasivo {
  ubicacion: { id: number; codigo: string; nombre: string }
  hasta: { ano: number; semana: number }
  hasta_texto: string
  hasta_fecha: string
  semana_actual: { ano: number; semana: number }
  semana_actual_texto: string
  tasa: number
  tarifa_salud_usd: number
  socios: SocioPagoMasivo[]
  socios_sin_salud: number
  resumen: { socios: number; acuerdos: number; semanas: number; monto_usd: number }
  monto_bs: number
}

export interface PagoMasivoResumen {
  id: number
  ubicacion_id: number
  /** "50-00 · Feria del Este" */
  ubicacion: string
  feria: string
  ano: number
  semana: number
  /** Último día de la semana pagada */
  hasta_fecha: string
  fecha_pago: string
  /** Vacío hasta que salud avisa con qué movimiento pagó */
  documento: string | null
  monto_recibido_bs: number
  monto_calculado_usd: number
  monto_calculado_bs: number
  tasa_cambio: number
  cantidad_socios: number
  cantidad_acuerdos: number
  cantidad_semanas: number
  observaciones: string | null
  usuario: string
  created_at: string
  colectas_reversadas: number
  /** No le queda ningún cobro vigente */
  reversado: boolean
  fecha_reverso: string | null
  motivo_reverso: string | null
  reversado_por: string
  /** Registrado sin que la feria haya pagado todavía (21/12) */
  por_cobrar: boolean
  fecha_cobro: string | null
  cobrado_por: string
  vigente_bs: number
  vigente_usd: number
}

export interface RenglonPagoMasivo {
  id: number
  codigo_socio: string
  cedula: string
  socio: string
  acuerdo: string
  pagado_hasta: string | null
  semanas: number
  monto_usd: number
  monto_bs: number
  reversado: boolean
}

export type PagoMasivoDetalle = PagoMasivoResumen & { renglones: RenglonPagoMasivo[] }

export interface FeriaPorPagar {
  ubicacion_id: number
  codigo: string
  feria: string
  responsable: string | null
  socios: number
  al_dia: number
  deben: number
  semanas: number
  monto_usd: number
  monto_bs: number
  ultimo_pago: string | null
  /** Pagos ya registrados que salud no ha pagado */
  por_cobrar_bs: number
}

export interface FeriasPorPagar {
  hasta: { ano: number; semana: number }
  hasta_fecha: string
  tasa: number
  ferias: FeriaPorPagar[]
  totales: { ferias_con_deuda: number; deben: number; monto_usd: number; monto_bs: number; por_cobrar_bs: number }
}

export const previoPagoMasivoFeria = async (params: {
  ubicacion_id: number
  /** Sin semana/año el servidor usa la semana en curso */
  ano?: number
  semana?: number
}): Promise<Respuesta<PreviaPagoMasivo>> => {
  const response = await apiClient.get('/colecta/masivo-feria/previo', { params })
  return response.data
}

export const registrarPagoMasivoFeria = async (datos: {
  ubicacion_id: number
  ano: number
  semana: number
  fecha_pago: string
  documento?: string | null
  monto_recibido_bs: number
  por_cobrar?: boolean
  observaciones?: string | null
  esperado: { socios: number; monto_usd: number }
  aceptar_diferencia?: boolean
}): Promise<Respuesta<{ id: number; socios: number; monto_usd: number; monto_bs: number; diferencia_bs: number }>> => {
  const response = await apiClient.post('/colecta/masivo-feria', datos)
  return response.data
}

export interface FiltrosPagosMasivos {
  ubicacion_id?: number
  desde?: string
  hasta?: string
  estado?: string
  busqueda?: string
  page?: number
  limit?: number
}

export const listarPagosMasivosFeria = async (
  params: FiltrosPagosMasivos = {}
): Promise<
  Respuesta<PagoMasivoResumen[]> & {
    totales: { pagos: number; socios: number; calculado_bs: number; calculado_usd: number; recibido_bs: number; por_cobrar_bs: number; por_cobrar_usd: number }
    meta: { total: number; page: number; totalPages: number }
  }
> => (await apiClient.get('/colecta/masivo-feria', { params })).data

export const obtenerPagoMasivoFeria = async (id: number): Promise<Respuesta<PagoMasivoDetalle>> =>
  (await apiClient.get(`/colecta/masivo-feria/${id}`)).data

export const guardarReferenciaPagoMasivo = async (
  id: number,
  datos: { documento: string; fecha_pago?: string }
): Promise<Respuesta<PagoMasivoDetalle>> => (await apiClient.put(`/colecta/masivo-feria/${id}`, datos)).data

export const cobrarPagoMasivoFeria = async (
  id: number,
  datos: { documento?: string | null; fecha_pago: string; monto_recibido_bs: number; aceptar_diferencia?: boolean }
): Promise<Respuesta<PagoMasivoDetalle>> => (await apiClient.post(`/colecta/masivo-feria/${id}/cobrar`, datos)).data

export const reversarPagoMasivoFeria = async (id: number, motivo: string): Promise<Respuesta<PagoMasivoDetalle>> =>
  (await apiClient.post(`/colecta/masivo-feria/${id}/reversar`, { motivo })).data

export const feriasPorPagarSalud = async (params: { ano?: number; semana?: number }): Promise<Respuesta<FeriasPorPagar>> =>
  (await apiClient.get('/colecta/masivo-feria/pendientes', { params })).data
