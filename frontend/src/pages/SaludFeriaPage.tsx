/**
 * ============================================
 * PAGE: PAGO DE SALUD POR FERIA
 * ============================================
 * RF-SAL-01 a 15, HU-07 a HU-10 y HU-19. La feria descuenta la salud a sus
 * trabajadores y la paga junta. Se calcula por semana y la feria suele pagar
 * varias semanas de una vez (8, 9, 10...):
 *
 *   1. Se elige feria, semana inicial y cantidad de semanas: aparece quien
 *      debe, que semanas y cuanto (HU-07). Se cobra lo que la feria debe y se
 *      adelantan semanas, hasta el tope de SEMANAS_ADELANTO_SALUD_FERIA.
 *   2. Se cargan los datos del pago y se confirma viendo cuantos movimientos
 *      individuales se van a generar (RF-SAL-10).
 *   3. El backend recalcula todo en una transaccion: si la deuda cambio entre
 *      medio, rechaza y se vuelve a mostrar.
 *
 * Periodicidad (semanal) y monto por trabajador vienen de Parametros.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Ban, CheckCircle2, FileSpreadsheet, FileText, HeartPulse, Loader2, Printer, Search, X } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { esReversableHoy } from '../utils/reversoDelDia'
import { Badge } from '../components/ui/Badge'
import { Drawer } from '../components/ui/Drawer'
import { PrintableListado } from '../components/print/PrintableListado'
import { BotonImprimirListado, type HojaListado } from '../components/print/BotonImprimirListado'
import { FiltroFechas } from '../components/ui/FiltroFechas'
import { todasLasPaginas } from '../utils/todasLasPaginas'
import { textoRango } from '../utils/rangoFechas'
import { PagoMasivoSalud } from '../components/salud/PagoMasivoSalud'
import { getErrorMessage } from '../services/api'
import { usePermissions } from '../store/authStore'
import { useEnterNavigation } from '../hooks/useEnterNavigation'
import * as saludFeriaService from '../services/saludFeriaService'
import * as feriasService from '../services/feriasService'
import * as reportesService from '../services/reportesService'
import type {
  Configuracion,
  Deuda,
  FeriasPendientes,
  PagoDetalle,
  PagoResumen,
} from '../services/saludFeriaService'
import type { Ubicacion } from '../services/feriasService'

type Pestana = 'masivo' | 'registrar' | 'pendientes' | 'historial'

const controlClass =
  'w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 outline-none transition-all focus:border-primary-500 focus:ring-2 focus:ring-primary-100'

// Mismo diseño de combo que el formulario de Socios
const selectClass = `${controlClass} appearance-none bg-[url('data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2020%2020%22%20fill%3D%22none%22%3E%3Cpath%20d%3D%22M7%207l3%203%203-3%22%20stroke%3D%22%239CA3AF%22%20stroke-width%3D%221.5%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E')] bg-[length:1.25rem] bg-[center_right_0.5rem] bg-no-repeat pr-10`
const labelClass = 'block text-sm font-medium text-neutral-700'

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']

const METODOS: Record<string, string> = {
  transferencia: 'Transferencia',
  pago_movil: 'Pago movil',
  deposito: 'Deposito',
  efectivo: 'Efectivo',
  otro: 'Otro',
}

const pad = (n: number) => String(n).padStart(2, '0')
const hoyISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const dia = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—')
const money = (v: number | string | null | undefined) =>
  Number(v ?? 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const redondear = (v: number) => Math.round(v * 100) / 100
/** Las ferias se nombran por su dirección, igual que en el resto del sistema */
const nombreFeria = (f: { codigo: string; nombre: string; direccion?: string | null }) =>
  f.direccion?.trim() || f.nombre || f.codigo

const badgeEstadoFeria = (estado: string) => {
  if (estado === 'pagada') return <Badge variant="success">Pagada</Badge>
  if (estado === 'parcial') return <Badge variant="warning">Parcial</Badge>
  if (estado === 'pendiente') return <Badge variant="error">Pendiente</Badge>
  return <Badge variant="neutral">Sin trabajadores</Badge>
}

const parametrosPagos = (f: Record<'feria_id' | 'estado' | 'referencia' | 'trabajador' | 'desde' | 'hasta', string>) => ({
  feria_id: f.feria_id ? Number(f.feria_id) : undefined,
  estado: f.estado || undefined,
  referencia: f.referencia.trim() || undefined,
  trabajador: f.trabajador.trim() || undefined,
  desde: f.desde || undefined,
  hasta: f.hasta || undefined,
})

export default function SaludFeriaPage() {
  // Toda impresion pasa por la vista previa (pedido de la cooperativa, 16/11)
  const [vistaPrevia, setVistaPrevia] = useState(false)
  const { hasPermission } = usePermissions()
  const puedeRegistrar = hasPermission('salud_feria', 'create')
  const puedeAnular = hasPermission('salud_feria', 'delete')
  const puedeExportar = hasPermission('reportes', 'export')
  const [exportando, setExportando] = useState<'excel' | 'pdf' | null>(null)
  const alEnter = useEnterNavigation()

  const [pestana, setPestana] = useState<Pestana>('masivo')
  const [config, setConfig] = useState<Configuracion | null>(null)
  const [ferias, setFerias] = useState<Ubicacion[]>([])
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')

  // Periodo compartido por las pestañas de registro y pendientes
  const [anio, setAnio] = useState(new Date().getFullYear())
  const [numero, setNumero] = useState(new Date().getMonth() + 1)
  const tipo = config?.periodicidad ?? 'semanal'
  const unidad = tipo === 'mensual' ? { singular: 'mes', plural: 'meses' } : { singular: 'semana', plural: 'semanas' }

  // --- Registrar ---
  const [feriaId, setFeriaId] = useState('')
  // Periodos seguidos desde anio/numero que cubre el pago
  const [cantidad, setCantidad] = useState(1)
  const [deuda, setDeuda] = useState<Deuda | null>(null)
  const [cargandoDeuda, setCargandoDeuda] = useState(false)
  const [pago, setPago] = useState({
    fecha_pago: hoyISO(),
    moneda: 'BS' as 'BS' | 'USD',
    monto_recibido: '',
    metodo_pago: 'transferencia',
    referencia: '',
    observaciones: '',
  })
  const [confirmando, setConfirmando] = useState(false)
  const [aceptarDiferencia, setAceptarDiferencia] = useState(false)
  const [registrando, setRegistrando] = useState(false)
  const [errorPago, setErrorPago] = useState('')

  // --- Pendientes ---
  const [pendientes, setPendientes] = useState<FeriasPendientes | null>(null)
  const [cargandoPendientes, setCargandoPendientes] = useState(false)

  // --- Historial ---
  const [filtros, setFiltros] = useState({ feria_id: '', estado: '', referencia: '', trabajador: '', desde: '', hasta: '' })
  const [filtrosAplicados, setFiltrosAplicados] = useState(filtros)
  const [pagos, setPagos] = useState<PagoResumen[]>([])
  const [totalPagos, setTotalPagos] = useState(0)
  const [paginaPagos, setPaginaPagos] = useState(1)
  const [paginasPagos, setPaginasPagos] = useState(1)
  const [cargandoPagos, setCargandoPagos] = useState(false)
  const [detallePago, setDetallePago] = useState<PagoDetalle | null>(null)
  const [anulacion, setAnulacion] = useState<string | null>(null)
  const [errorAnulacion, setErrorAnulacion] = useState('')
  const [anulando, setAnulando] = useState(false)

  useEffect(() => {
    void (async () => {
      try {
        const [c, f] = await Promise.all([saludFeriaService.obtenerConfiguracion(), feriasService.obtenerUbicaciones('feria')])
        setConfig(c.data)
        setAnio(c.data.periodo_actual.anio)
        setNumero(c.data.periodo_actual.numero)
        if (f.success && f.data) setFerias(f.data)
      } catch (err) {
        setError(getErrorMessage(err) || 'No fue posible cargar la configuracion')
      }
    })()
  }, [])


  // Elegir feria y mes dispara dos consultas seguidas. Si la primera responde
  // después, mostraría la deuda de OTRO período con el mes nuevo seleccionado:
  // sólo se aplica la respuesta del último pedido.
  const pedidoDeuda = useRef(0)
  const pedidoPendientes = useRef(0)
  const pedidoPagos = useRef(0)

  const cargarDeuda = useCallback(async () => {
    const pedido = ++pedidoDeuda.current
    if (!feriaId || !config) {
      setDeuda(null)
      return
    }
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > config.max_periodos) {
      setDeuda(null)
      setErrorPago(`La cantidad de ${unidad.plural} debe estar entre 1 y ${config.max_periodos}.`)
      return
    }
    setCargandoDeuda(true)
    setErrorPago('')
    try {
      const r = await saludFeriaService.obtenerDeuda(Number(feriaId), { tipo, anio, numero, cantidad })
      if (pedido !== pedidoDeuda.current) return
      setDeuda(r.data)
    } catch (err) {
      if (pedido !== pedidoDeuda.current) return
      setDeuda(null)
      setErrorPago(getErrorMessage(err) || 'No fue posible calcular la deuda')
    } finally {
      if (pedido === pedidoDeuda.current) setCargandoDeuda(false)
    }
  }, [feriaId, config, tipo, anio, numero, cantidad, unidad.plural])

  useEffect(() => {
    void cargarDeuda()
  }, [cargarDeuda])

  const esperadoUsd = deuda?.resumen.monto_pendiente_usd ?? 0
  const esperadoEnMoneda = deuda ? (pago.moneda === 'USD' ? esperadoUsd : deuda.monto_pendiente_bs) : 0

  // El monto recibido arranca en el esperado de la moneda elegida
  useEffect(() => {
    setPago((p) => ({ ...p, monto_recibido: esperadoEnMoneda ? String(esperadoEnMoneda) : '' }))
  }, [esperadoEnMoneda])

  const diferencia = redondear(Number(pago.monto_recibido || 0) - esperadoEnMoneda)
  const hayDiferencia = Math.abs(diferencia) > 0.009

  const cargarPendientes = useCallback(async () => {
    if (!config) return
    const pedido = ++pedidoPendientes.current
    setCargandoPendientes(true)
    try {
      const r = await saludFeriaService.obtenerFeriasPendientes({ tipo, anio, numero })
      if (pedido !== pedidoPendientes.current) return
      setPendientes(r.data)
    } catch (err) {
      if (pedido !== pedidoPendientes.current) return
      setError(getErrorMessage(err) || 'No fue posible calcular las ferias pendientes')
    } finally {
      if (pedido === pedidoPendientes.current) setCargandoPendientes(false)
    }
  }, [config, tipo, anio, numero])

  useEffect(() => {
    if (pestana === 'pendientes') void cargarPendientes()
  }, [pestana, cargarPendientes])

  /** Todos los pagos del filtro, no sólo la página que se ve */
  const prepararPagos = async (): Promise<HojaListado> => {
    const todos = await todasLasPaginas((page) =>
      saludFeriaService.listarPagos({ ...parametrosPagos(filtrosAplicados), page, limit: 100 })
    )
    const vigentes = todos.filter((p) => p.estado === 'vigente')
    const recibido = (moneda: 'BS' | 'USD') =>
      vigentes.filter((p) => p.moneda === moneda).reduce((t, p) => t + Number(p.monto_recibido), 0)
    const feria = ferias.find((f) => String(f.id) === filtrosAplicados.feria_id)
    return {
      titulo: 'Pagos de salud por feria',
      subtitulo: `Pagos: ${textoRango(filtrosAplicados)}`,
      filtros: [
        { label: 'Fechas', value: textoRango(filtrosAplicados) },
        { label: 'Feria', value: feria ? nombreFeria(feria) : 'Todas' },
        ...(filtrosAplicados.estado ? [{ label: 'Estado', value: filtrosAplicados.estado }] : []),
        ...(filtrosAplicados.referencia.trim() ? [{ label: 'Referencia', value: filtrosAplicados.referencia.trim() }] : []),
        ...(filtrosAplicados.trabajador.trim() ? [{ label: 'Trabajador', value: filtrosAplicados.trabajador.trim() }] : []),
      ],
      resumenes: [
        { label: 'Pagos vigentes', value: String(vigentes.length) },
        { label: 'Recibido en Bs', value: money(recibido('BS')) },
        { label: 'Recibido en $', value: money(recibido('USD')) },
      ],
      columnas: ['Fecha', 'Feria', 'Periodo', 'Trabajadores', 'Esperado', 'Recibido', 'Referencia', 'Estado'],
      filas: todos.map((p) => [
        dia(p.fecha_pago),
        nombreFeria(p.feria),
        p.etiqueta_periodos,
        String(p.cantidad_trabajadores),
        `$${money(p.monto_esperado_usd)}`,
        `${p.moneda === 'USD' ? '$' : 'Bs '}${money(p.monto_recibido)}`,
        p.referencia ?? '—',
        p.estado === 'vigente' ? 'Vigente' : 'Anulado',
      ]),
    }
  }

  const cargarPagos = useCallback(async () => {
    const pedido = ++pedidoPagos.current
    setCargandoPagos(true)
    try {
      const r = await saludFeriaService.listarPagos({ ...parametrosPagos(filtrosAplicados), page: paginaPagos, limit: 20 })
      if (pedido !== pedidoPagos.current) return
      setPagos(r.data)
      setTotalPagos(r.meta?.total ?? r.data.length)
      setPaginasPagos(Math.max(1, r.meta?.totalPages ?? 1))
    } catch (err) {
      setError(getErrorMessage(err) || 'No fue posible cargar el historial')
    } finally {
      setCargandoPagos(false)
    }
  }, [filtrosAplicados, paginaPagos])

  useEffect(() => {
    if (pestana === 'historial') void cargarPagos()
  }, [pestana, cargarPagos])

  const abrirPago = async (id: number) => {
    try {
      const r = await saludFeriaService.obtenerPago(id)
      setDetallePago(r.data)
    } catch (err) {
      setError(getErrorMessage(err) || 'No fue posible abrir el pago')
    }
  }

  // ================= REGISTRO =================

  const pedirConfirmacion = () => {
    if (!deuda) return
    if (!(Number(pago.monto_recibido) > 0)) return setErrorPago('Indique el monto recibido.')
    if (!pago.fecha_pago) return setErrorPago('Indique la fecha del pago.')
    setErrorPago('')
    setAceptarDiferencia(false)
    setConfirmando(true)
  }

  const confirmarPago = async () => {
    if (!deuda) return
    setRegistrando(true)
    setErrorPago('')
    try {
      const r = await saludFeriaService.registrarPago({
        feria_id: deuda.feria.id,
        tipo,
        anio,
        numero,
        cantidad,
        fecha_pago: pago.fecha_pago,
        moneda: pago.moneda,
        monto_recibido: Number(pago.monto_recibido),
        metodo_pago: pago.metodo_pago,
        referencia: pago.referencia.trim() || null,
        observaciones: pago.observaciones.trim() || null,
        esperado: {
          cantidad_trabajadores: deuda.resumen.trabajadores_con_pendiente,
          cantidad_renglones: deuda.resumen.renglones_pendientes,
          monto_usd: esperadoUsd,
        },
        aceptar_diferencia: aceptarDiferencia,
      })
      setConfirmando(false)
      setAviso(
        `Pago registrado: ${r.data.cantidad_trabajadores} trabajador(es) de ${nombreFeria(r.data.feria)} en ${r.data.etiqueta_periodos}, ` +
          `${r.data.detalles.length} movimiento(s) individual(es).`
      )
      setPago((p) => ({ ...p, referencia: '', observaciones: '' }))
      await cargarDeuda()
      setDetallePago(r.data)
    } catch (err) {
      const mensaje = getErrorMessage(err) || 'No fue posible registrar el pago'
      setConfirmando(false)
      setErrorPago(mensaje)
      // Si otro usuario pago o cambio un trabajador, se muestra la deuda real
      if (/deuda cambió|no tiene trabajadores pendientes/.test(mensaje)) await cargarDeuda()
    } finally {
      setRegistrando(false)
    }
  }

  const confirmarAnulacion = async () => {
    if (!detallePago || anulacion === null) return
    if (anulacion.trim().length < 5) return setErrorAnulacion('Explique el motivo (minimo 5 caracteres).')
    setAnulando(true)
    setErrorAnulacion('')
    try {
      const r = await saludFeriaService.anularPago(detallePago.id, anulacion.trim())
      setDetallePago(r.data)
      setAnulacion(null)
      setAviso(`Pago #${r.data.id} anulado. Sus ${r.data.detalles.length} movimientos vuelven a pendiente.`)
      if (pestana === 'historial') await cargarPagos()
      await cargarDeuda()
    } catch (err) {
      setErrorAnulacion(getErrorMessage(err) || 'No fue posible anular el pago')
    } finally {
      setAnulando(false)
    }
  }

  // ================= VISTA =================

  const selectorPeriodo = (inicial: boolean) => (
    <>
      <label className={labelClass}>
        <span className="mb-1.5 block">Año</span>
        {/* Deshabilitados hasta leer la configuración: si no, el período en curso pisa lo que el usuario ya eligió */}
        <input type="number" min={2000} max={2100} value={anio} onChange={(e) => setAnio(Number(e.target.value))} disabled={!config} className={controlClass} />
      </label>
      {tipo === 'mensual' ? (
        <label className={labelClass}>
          <span className="mb-1.5 block">{inicial ? 'Desde el mes' : 'Mes'}</span>
          <select value={numero} onChange={(e) => setNumero(Number(e.target.value))} disabled={!config} className={selectClass}>
            {MESES.map((m, i) => (
              <option key={m} value={i + 1}>{m}</option>
            ))}
          </select>
        </label>
      ) : (
        <label className={labelClass}>
          <span className="mb-1.5 block">{inicial ? 'Desde la semana' : 'Semana'}</span>
          <input type="number" min={1} max={53} value={numero} onChange={(e) => setNumero(Number(e.target.value))} disabled={!config} className={controlClass} />
        </label>
      )}
    </>
  )

  const adelantadas = deuda?.adelantadas ?? 0
  const excedeAdelanto = !!deuda && adelantadas > deuda.max_adelanto
  const puedePagar =
    !!deuda && puedeRegistrar && deuda.resumen.renglones_pendientes > 0 && deuda.tarifa_configurada && !excedeAdelanto

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold text-neutral-900">
            <HeartPulse className="h-6 w-6 text-primary-600" />
            Pago de Salud por Feria
          </h1>
          <p className="mt-1 text-sm text-neutral-500">
            La feria paga la salud de sus trabajadores por {unidad.singular} y puede pagar varias {unidad.plural} juntas
            {config ? ` ($${money(config.tarifa_usd)} por trabajador por ${unidad.singular})` : ''}.
          </p>
        </div>
      </div>

      {config && !config.tarifa_configurada && (
        <div role="alert" className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0" />
          <p>
            El monto de salud por trabajador no esta configurado. Hasta cargarlo en Parametros
            (TARIFA_SALUD_TRABAJADOR_USD) se puede consultar, pero no registrar pagos.
          </p>
        </div>
      )}
      {aviso && (
        <div role="status" className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-5 w-5 flex-shrink-0" />
          <p className="flex-1">{aviso}</p>
          <button onClick={() => setAviso('')} aria-label="Cerrar aviso"><X className="h-4 w-4" /></button>
        </div>
      )}
      {error && (
        <div role="alert" className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0" />
          <p className="flex-1">{error}</p>
          <button onClick={() => setError('')} aria-label="Cerrar error"><X className="h-4 w-4" /></button>
        </div>
      )}

      <div className="flex gap-1 border-b border-neutral-200" role="tablist">
        {([['masivo', 'Pago masivo por ubicación'], ['registrar', 'Pago por trabajadores'], ['pendientes', 'Ferias pendientes'], ['historial', 'Historial de pagos']] as const).map(([id, texto]) => (
          <button
            key={id}
            role="tab"
            aria-selected={pestana === id}
            onClick={() => setPestana(id)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium transition ${pestana === id ? 'border-primary-600 text-primary-700' : 'border-transparent text-neutral-500 hover:text-neutral-800'}`}
          >
            {texto}
          </button>
        ))}
      </div>

      {/* ============ PAGO MASIVO POR UBICACIÓN (15/12) ============ */}
      {pestana === 'masivo' && <PagoMasivoSalud puedeRegistrar={hasPermission('colecta', 'create')} />}

      {/* ================= REGISTRAR ================= */}
      {pestana === 'registrar' && (
        <div className="space-y-5">
          <Card className="p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" onKeyDown={alEnter}>
              <label className={labelClass}>
                <span className="mb-1.5 block">Feria *</span>
                <select value={feriaId} onChange={(e) => setFeriaId(e.target.value)} className={selectClass} autoFocus>
                  <option value="">Seleccione la feria</option>
                  {ferias.map((f) => (
                    <option key={f.id} value={f.id}>{nombreFeria(f)}{f.estado ? '' : ' (inactiva)'}</option>
                  ))}
                </select>
              </label>
              {selectorPeriodo(true)}
              <label className={labelClass}>
                <span className="mb-1.5 block">Cantidad de {unidad.plural}</span>
                <input
                  type="number"
                  min={1}
                  max={config?.max_periodos ?? 52}
                  value={cantidad}
                  onChange={(e) => setCantidad(Number(e.target.value))}
                  disabled={!config}
                  className={controlClass}
                />
              </label>
            </div>
          </Card>

          {cargandoDeuda && <Loader2 className="mx-auto h-6 w-6 animate-spin text-neutral-400" />}

          {deuda && !cargandoDeuda && (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                {[
                  ['Trabajadores', deuda.resumen.trabajadores],
                  [unidad.plural[0]!.toUpperCase() + unidad.plural.slice(1), deuda.resumen.periodos],
                  ['Movimientos pendientes', deuda.resumen.renglones_pendientes],
                  [`Monto por ${unidad.singular}`, `$${money(deuda.resumen.monto_individual_usd)}`],
                  ['Total pendiente', `$${money(deuda.resumen.monto_pendiente_usd)} · Bs ${money(deuda.monto_pendiente_bs)}`],
                ].map(([titulo, valor]) => (
                  <Card key={titulo} className="p-4">
                    <p className="text-xs uppercase tracking-wide text-neutral-500">{titulo}</p>
                    <p className="mt-1 text-lg font-semibold text-neutral-900">{valor}</p>
                  </Card>
                ))}
              </div>

              {deuda.pagan_aparte.length > 0 && (
                <p className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-neutral-700">
                  {deuda.pagan_aparte.length} trabajador(es) no entran en este pago porque ya pagan su salud como socios:{' '}
                  {deuda.pagan_aparte.map((t) => `${t.nombre} (${t.codigo_trabajador})`).join(' · ')}.
                </p>
              )}
              {adelantadas > 0 && (
                <p className={`rounded-lg border px-4 py-3 text-sm ${excedeAdelanto ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-sky-200 bg-sky-50 text-sky-900'}`}>
                  {excedeAdelanto
                    ? `El rango adelanta ${adelantadas} ${unidad.plural} y el tope es ${deuda.max_adelanto}: reduzca la cantidad para poder registrar el pago.`
                    : `Incluye ${adelantadas} ${adelantadas === 1 ? unidad.singular : unidad.plural} por adelantado (tope ${deuda.max_adelanto}).`}
                </p>
              )}

              <Card padding="none">
                <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
                  <p className="text-sm font-medium text-neutral-800">
                    {nombreFeria(deuda.feria)} · {deuda.etiqueta} ({dia(deuda.desde.inicio)} al {dia(deuda.hasta.fin)})
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500">
                      <tr>
                        <th className="px-4 py-2">Identificacion</th>
                        <th className="px-4 py-2">Trabajador</th>
                        <th className="px-4 py-2">Codigo</th>
                        <th className="px-4 py-2">{unidad.plural[0]!.toUpperCase() + unidad.plural.slice(1)}</th>
                        <th className="px-4 py-2 text-right">Pendientes</th>
                        <th className="px-4 py-2 text-right">Monto pendiente</th>
                        <th className="px-4 py-2">Estado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {deuda.filas.length === 0 ? (
                        <tr><td colSpan={7} className="px-4 py-8 text-center text-neutral-500">La feria no tuvo trabajadores en {cantidad > 1 ? `estas ${unidad.plural}` : `esta ${unidad.singular}`}</td></tr>
                      ) : (
                        deuda.filas.map((f) => (
                          <tr key={f.trabajador_id}>
                            <td className="px-4 py-2 text-neutral-700">{f.identificacion}</td>
                            <td className="px-4 py-2 font-medium text-neutral-900">
                              {f.nombre}
                              {f.estado_trabajador === 'retirado' && <span className="ml-2 text-xs text-neutral-500">(retirado)</span>}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2 font-mono">{f.codigo_trabajador}</td>
                            <td className="px-4 py-2">
                              {/* Verde: pagada (abre el pago). Ambar: pendiente */}
                              <div className="flex max-w-md flex-wrap gap-1">
                                {f.periodos.map((p) =>
                                  p.estado === 'pagado' ? (
                                    <button
                                      key={p.etiqueta}
                                      onClick={() => p.pago_id && void abrirPago(p.pago_id)}
                                      title={`Pagada · pago #${p.pago_id}`}
                                      className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-xs text-emerald-700 hover:underline"
                                    >
                                      {p.etiqueta}
                                    </button>
                                  ) : (
                                    <span key={p.etiqueta} title="Pendiente" className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-xs text-amber-800">
                                      {p.etiqueta}
                                    </span>
                                  )
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-2 text-right">{f.pendientes} de {f.periodos.length}</td>
                            <td className="px-4 py-2 text-right">${money(f.monto_pendiente_usd)}</td>
                            <td className="px-4 py-2">
                              {f.estado === 'pagado' ? (
                                <Badge variant="success">Pagado</Badge>
                              ) : f.estado === 'parcial' ? (
                                <Badge variant="info">Parcial</Badge>
                              ) : (
                                <Badge variant="warning">Pendiente</Badge>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </Card>

              {puedePagar && (
                <Card className="p-4">
                  <p className="mb-3 text-sm font-semibold text-neutral-800">Datos del pago recibido</p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" onKeyDown={alEnter}>
                    <label className={labelClass}>
                      <span className="mb-1.5 block">Fecha del pago *</span>
                      <input type="date" max={hoyISO()} value={pago.fecha_pago} onChange={(e) => setPago({ ...pago, fecha_pago: e.target.value })} className={controlClass} />
                    </label>
                    <label className={labelClass}>
                      <span className="mb-1.5 block">Moneda</span>
                      <select value={pago.moneda} onChange={(e) => setPago({ ...pago, moneda: e.target.value as 'BS' | 'USD' })} className={selectClass}>
                        <option value="BS">Bolivares</option>
                        <option value="USD">Dolares</option>
                      </select>
                    </label>
                    <label className={labelClass}>
                      <span className="mb-1.5 block">Monto recibido * (esperado {money(esperadoEnMoneda)})</span>
                      <input type="number" step="0.01" min={0} value={pago.monto_recibido} onChange={(e) => setPago({ ...pago, monto_recibido: e.target.value })} className={controlClass} />
                    </label>
                    <label className={labelClass}>
                      <span className="mb-1.5 block">Metodo *</span>
                      <select value={pago.metodo_pago} onChange={(e) => setPago({ ...pago, metodo_pago: e.target.value })} className={selectClass}>
                        {(config?.metodos_pago ?? Object.keys(METODOS)).map((m) => (
                          <option key={m} value={m}>{METODOS[m] ?? m}</option>
                        ))}
                      </select>
                    </label>
                    <label className={labelClass}>
                      <span className="mb-1.5 block">Referencia</span>
                      <input value={pago.referencia} onChange={(e) => setPago({ ...pago, referencia: e.target.value })} maxLength={60} className={controlClass} />
                    </label>
                    <label className={labelClass}>
                      <span className="mb-1.5 block">Observaciones</span>
                      <textarea value={pago.observaciones} onChange={(e) => setPago({ ...pago, observaciones: e.target.value })} rows={1} className={controlClass} />
                    </label>
                  </div>
                  {hayDiferencia && (
                    <p className="mt-3 flex items-center gap-2 text-sm text-amber-800">
                      <AlertTriangle className="h-4 w-4" />
                      El monto recibido difiere del esperado en {money(diferencia)} {pago.moneda}.
                    </p>
                  )}
                  {errorPago && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{errorPago}</p>}
                  <div className="mt-4 flex justify-end">
                    <Button onClick={pedirConfirmacion}>
                      Registrar pago de {deuda.resumen.trabajadores_con_pendiente} trabajador(es) · {deuda.resumen.renglones_pendientes} movimiento(s)
                    </Button>
                  </div>
                </Card>
              )}
              {!puedePagar && errorPago && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{errorPago}</p>}
            </>
          )}
        </div>
      )}

      {/* ================= FERIAS PENDIENTES (HU-19) ================= */}
      {pestana === 'pendientes' && (
        <div className="space-y-5">
          <Card className="p-4">
            <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto]">
              {selectorPeriodo(false)}
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => setVistaPrevia(true)} disabled={!pendientes}>
                  <Printer className="h-4 w-4" />
                  Imprimir
                </Button>
                {puedeExportar &&
                  (['excel', 'pdf'] as const).map((formato) => (
                    <Button
                      key={formato}
                      variant="outline"
                      disabled={exportando !== null}
                      onClick={() => {
                        setExportando(formato)
                        reportesService
                          .exportarReporte('ferias-pendientes', formato, { tipo, anio: String(anio), numero: String(numero) })
                          .catch((err) => setError(getErrorMessage(err) || 'No fue posible exportar'))
                          .finally(() => setExportando(null))
                      }}
                    >
                      {exportando === formato ? <Loader2 className="h-4 w-4 animate-spin" /> : formato === 'excel' ? <FileSpreadsheet className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                      {formato === 'excel' ? 'Excel' : 'PDF'}
                    </Button>
                  ))}
              </div>
            </div>
          </Card>

          {cargandoPendientes && <Loader2 className="mx-auto h-6 w-6 animate-spin text-neutral-400" />}

          {pendientes && !cargandoPendientes && (
            <>
              <PrintableListado
                vistaPrevia={vistaPrevia}
                onCerrarVistaPrevia={() => setVistaPrevia(false)}
                titulo={`Ferias pendientes de pago de salud · ${pendientes.periodo.etiqueta}`}
                subtitulo={`$${money(pendientes.tarifa_usd)} por trabajador · tasa ${money(pendientes.tasa)}`}
                filtros={[{ label: 'Periodo', value: pendientes.periodo.etiqueta }]}
                columnas={['Feria', 'Responsable', 'Trabajadores', 'Pagados', 'Pendientes', 'Pendiente USD', 'Pendiente Bs', 'Estado']}
                filas={pendientes.ferias.map((f) => [
                  nombreFeria(f.feria),
                  f.feria.responsable ?? '-',
                  String(f.total),
                  String(f.pagados),
                  String(f.pendientes),
                  money(f.monto_pendiente_usd),
                  money(f.monto_pendiente_bs),
                  f.estado,
                ])}
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Card className="p-4"><p className="text-xs uppercase text-neutral-500">Ferias con deuda</p><p className="mt-1 text-lg font-semibold">{pendientes.totales.ferias_con_deuda}</p></Card>
                <Card className="p-4"><p className="text-xs uppercase text-neutral-500">Trabajadores pendientes</p><p className="mt-1 text-lg font-semibold">{pendientes.totales.trabajadores_pendientes}</p></Card>
                <Card className="p-4"><p className="text-xs uppercase text-neutral-500">Monto pendiente</p><p className="mt-1 text-lg font-semibold">${money(pendientes.totales.monto_pendiente_usd)}</p></Card>
              </div>
              <Card padding="none">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500">
                      <tr>
                        <th className="px-4 py-2">Feria</th>
                        <th className="px-4 py-2">Responsable</th>
                        <th className="px-4 py-2 text-right">Trabajadores</th>
                        <th className="px-4 py-2 text-right">Pagados</th>
                        <th className="px-4 py-2 text-right">Pendientes</th>
                        <th className="px-4 py-2 text-right">Pendiente</th>
                        <th className="px-4 py-2">Estado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {pendientes.ferias.map((f) => (
                        <tr
                          key={f.feria.id}
                          className="cursor-pointer hover:bg-primary-50/40"
                          onClick={() => { setFeriaId(String(f.feria.id)); setCantidad(1); setPestana('registrar') }}
                        >
                          <td className="px-4 py-2 font-medium text-neutral-900">{nombreFeria(f.feria)}</td>
                          <td className="px-4 py-2 text-neutral-600">{f.feria.responsable ?? '—'}{f.feria.telefono ? ` · ${f.feria.telefono}` : ''}</td>
                          <td className="px-4 py-2 text-right">{f.total}</td>
                          <td className="px-4 py-2 text-right">{f.pagados}</td>
                          <td className="px-4 py-2 text-right">{f.pendientes}</td>
                          <td className="px-4 py-2 text-right">${money(f.monto_pendiente_usd)}<span className="block text-xs text-neutral-500">Bs {money(f.monto_pendiente_bs)}</span></td>
                          <td className="px-4 py-2">{badgeEstadoFeria(f.estado)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </>
          )}
        </div>
      )}

      {/* ================= HISTORIAL (RF-SAL-14) ================= */}
      {pestana === 'historial' && (
        <div className="space-y-5">
          <Card className="p-4">
            <div
              className="grid grid-cols-1 items-end gap-3 sm:grid-cols-5"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
                  e.preventDefault()
                  setPaginaPagos(1)
                  setFiltrosAplicados(filtros)
                }
              }}
            >
              <label className={labelClass}>
                <span className="mb-1.5 block">Feria</span>
                <select value={filtros.feria_id} onChange={(e) => setFiltros({ ...filtros, feria_id: e.target.value })} className={selectClass}>
                  <option value="">Todas</option>
                  {ferias.map((f) => <option key={f.id} value={f.id}>{nombreFeria(f)}</option>)}
                </select>
              </label>
              <label className={labelClass}>
                <span className="mb-1.5 block">Estado</span>
                <select value={filtros.estado} onChange={(e) => setFiltros({ ...filtros, estado: e.target.value })} className={selectClass}>
                  <option value="">Todos</option>
                  <option value="vigente">Vigentes</option>
                  <option value="anulado">Anulados</option>
                </select>
              </label>
              <label className={labelClass}>
                <span className="mb-1.5 block">Referencia</span>
                <input value={filtros.referencia} onChange={(e) => setFiltros({ ...filtros, referencia: e.target.value })} className={controlClass} />
              </label>
              <label className={labelClass}>
                <span className="mb-1.5 block">Trabajador</span>
                <input value={filtros.trabajador} onChange={(e) => setFiltros({ ...filtros, trabajador: e.target.value })} placeholder="Codigo, cedula o apellido" className={controlClass} />
              </label>
              <Button onClick={() => { setPaginaPagos(1); setFiltrosAplicados(filtros) }}>
                <Search className="h-4 w-4" />
                Buscar
              </Button>
            </div>
            <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
              <FiltroFechas
                etiqueta="Pagado"
                valor={filtros}
                permiteTodas
                onCambiar={(r) => {
                  const nuevos = { ...filtros, ...r }
                  setFiltros(nuevos)
                  setPaginaPagos(1)
                  setFiltrosAplicados(nuevos)
                }}
              />
              <BotonImprimirListado disabled={totalPagos === 0} preparar={prepararPagos} />
            </div>
          </Card>

          <Card padding="none">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500">
                  <tr>
                    <th className="px-4 py-2">Fecha</th>
                    <th className="px-4 py-2">Feria</th>
                    <th className="px-4 py-2">Periodo</th>
                    <th className="px-4 py-2 text-right">Trabajadores</th>
                    <th className="px-4 py-2 text-right">Esperado</th>
                    <th className="px-4 py-2 text-right">Recibido</th>
                    <th className="px-4 py-2">Referencia</th>
                    <th className="px-4 py-2">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {cargandoPagos ? (
                    <tr><td colSpan={8} className="px-4 py-8 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-neutral-400" /></td></tr>
                  ) : pagos.length === 0 ? (
                    <tr><td colSpan={8} className="px-4 py-8 text-center text-neutral-500">No hay pagos con estos filtros</td></tr>
                  ) : (
                    pagos.map((p) => (
                      <tr key={p.id} className="cursor-pointer hover:bg-primary-50/40" onClick={() => void abrirPago(p.id)}>
                        <td className="px-4 py-2">{dia(p.fecha_pago)}</td>
                        <td className="px-4 py-2 font-medium text-neutral-900">{nombreFeria(p.feria)}</td>
                        <td className="px-4 py-2 whitespace-nowrap">{p.etiqueta_periodos}</td>
                        <td className="px-4 py-2 text-right">{p.cantidad_trabajadores}</td>
                        <td className="px-4 py-2 text-right">${money(p.monto_esperado_usd)}</td>
                        <td className="px-4 py-2 text-right">{p.moneda === 'USD' ? '$' : 'Bs '}{money(p.monto_recibido)}</td>
                        <td className="px-4 py-2 text-neutral-600">{p.referencia ?? '—'}</td>
                        <td className="px-4 py-2">{p.estado === 'vigente' ? <Badge variant="success">Vigente</Badge> : <Badge variant="error">Anulado</Badge>}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 px-4 py-3 text-sm text-neutral-600">
              <span>{totalPagos} pago(s)</span>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={paginaPagos <= 1} onClick={() => setPaginaPagos((x) => x - 1)}>Anterior</Button>
                <span>Pagina {paginaPagos} de {paginasPagos}</span>
                <Button variant="outline" size="sm" disabled={paginaPagos >= paginasPagos} onClick={() => setPaginaPagos((x) => x + 1)}>Siguiente</Button>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* ================= CONFIRMACION (RF-SAL-10) ================= */}
      {confirmando && deuda && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <Card padding="none" className="w-full max-w-md overflow-hidden border-neutral-200">
            <div className="border-b border-neutral-200 px-6 py-4">
              <h2 className="text-xl font-semibold text-neutral-900">Confirmar pago de salud</h2>
            </div>
            <div className="space-y-3 px-6 py-5 text-sm">
              <dl className="grid grid-cols-2 gap-2">
                <dt className="text-neutral-500">Feria</dt><dd className="font-medium">{nombreFeria(deuda.feria)}</dd>
                <dt className="text-neutral-500">{unidad.plural[0]!.toUpperCase() + unidad.plural.slice(1)}</dt><dd className="font-medium">{deuda.etiqueta}</dd>
                <dt className="text-neutral-500">Trabajadores</dt><dd className="font-medium">{deuda.resumen.trabajadores_con_pendiente}</dd>
                <dt className="text-neutral-500">Movimientos</dt><dd className="font-medium">{deuda.resumen.renglones_pendientes}</dd>
                {adelantadas > 0 && (<><dt className="text-neutral-500">Adelantadas</dt><dd className="font-medium">{adelantadas} {adelantadas === 1 ? unidad.singular : unidad.plural}</dd></>)}
                <dt className="text-neutral-500">Monto total</dt><dd className="font-medium">${money(esperadoUsd)} · Bs {money(deuda.monto_pendiente_bs)}</dd>
                <dt className="text-neutral-500">Recibido</dt><dd className="font-medium">{pago.moneda === 'USD' ? '$' : 'Bs '}{money(pago.monto_recibido)}</dd>
              </dl>
              <p className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sky-900">
                <HeartPulse className="mt-0.5 h-4 w-4 flex-shrink-0" />
                Esta por registrar {deuda.resumen.renglones_pendientes} pago(s) individual(es) por un monto de ${money(esperadoUsd)}. Se genera un movimiento de salud por cada trabajador en cada {unidad.singular} pendiente.
              </p>
              {hayDiferencia && (
                <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
                  <input type="checkbox" checked={aceptarDiferencia} onChange={(e) => setAceptarDiferencia(e.target.checked)} className="mt-0.5" />
                  El recibido difiere del esperado en {money(diferencia)} {pago.moneda}. Registrarlo con esa diferencia.
                </label>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-neutral-200 px-6 py-4">
              <Button variant="ghost" onClick={() => setConfirmando(false)} disabled={registrando}>Cancelar</Button>
              <Button onClick={() => void confirmarPago()} disabled={registrando || (hayDiferencia && !aceptarDiferencia)}>
                {registrando ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Confirmar
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* ================= DETALLE DEL PAGO (HU-10) ================= */}
      <Drawer
        open={!!detallePago}
        onClose={() => { setDetallePago(null); setAnulacion(null) }}
        title={detallePago ? `Pago #${detallePago.id} · ${nombreFeria(detallePago.feria)}` : ''}
        description={detallePago ? `${detallePago.etiqueta_periodos} · pagado el ${dia(detallePago.fecha_pago)}` : undefined}
        width="xl"
        footer={
          detallePago && detallePago.estado === 'vigente' && puedeAnular && esReversableHoy(detallePago.created_at) && anulacion === null ? (
            <div className="flex justify-end">
              <Button variant="danger" onClick={() => { setErrorAnulacion(''); setAnulacion('') }}>
                <Ban className="h-4 w-4" />
                Anular pago
              </Button>
            </div>
          ) : undefined
        }
      >
        {detallePago && (
          <div className="space-y-5 text-sm">
            {detallePago.estado === 'anulado' && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-red-800">
                Anulado el {dia(detallePago.fecha_anulacion)} por {detallePago.anulado_por_usuario?.nombre_completo ?? '—'}: {detallePago.motivo_anulacion}
              </div>
            )}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
              <div><dt className="text-xs uppercase text-neutral-500">Trabajadores</dt><dd className="font-medium">{detallePago.cantidad_trabajadores} · {detallePago.detalles.length} movimiento(s)</dd></div>
              <div><dt className="text-xs uppercase text-neutral-500">Esperado</dt><dd className="font-medium">${money(detallePago.monto_esperado_usd)} · Bs {money(detallePago.monto_esperado_bs)}</dd></div>
              <div><dt className="text-xs uppercase text-neutral-500">Recibido</dt><dd className="font-medium">{detallePago.moneda === 'USD' ? '$' : 'Bs '}{money(detallePago.monto_recibido)}</dd></div>
              <div><dt className="text-xs uppercase text-neutral-500">Metodo</dt><dd>{METODOS[detallePago.metodo_pago] ?? detallePago.metodo_pago}</dd></div>
              <div><dt className="text-xs uppercase text-neutral-500">Referencia</dt><dd>{detallePago.referencia ?? '—'}</dd></div>
              <div><dt className="text-xs uppercase text-neutral-500">Registrado por</dt><dd>{detallePago.registrado_por?.nombre_completo ?? '—'}</dd></div>
            </dl>
            {detallePago.observaciones && <p className="whitespace-pre-line text-neutral-700">{detallePago.observaciones}</p>}
            <p className={`flex items-center gap-2 ${detallePago.cuadra ? 'text-emerald-700' : 'text-red-700'}`}>
              {detallePago.cuadra ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
              Suma de los renglones: ${money(detallePago.suma_detalles_usd)} {detallePago.cuadra ? 'coincide con el total' : 'NO coincide con el total'}
            </p>
            <div className="overflow-x-auto rounded-lg border border-neutral-200">
              <table className="w-full">
                <thead className="bg-neutral-50 text-left text-xs text-neutral-500">
                  <tr><th className="px-3 py-2">Codigo</th><th className="px-3 py-2">Trabajador</th><th className="px-3 py-2">Identificacion</th><th className="px-3 py-2">Periodo</th><th className="px-3 py-2 text-right">Monto</th><th className="px-3 py-2">Estado</th></tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {detallePago.detalles.map((d) => (
                    <tr key={d.id}>
                      <td className="px-3 py-2 font-mono">{d.trabajador.codigo_trabajador}</td>
                      <td className="px-3 py-2">{d.trabajador.persona.apellidos}, {d.trabajador.persona.nombres}</td>
                      <td className="px-3 py-2">{d.trabajador.persona.tipo_identificacion}-{d.trabajador.persona.numero_identificacion}</td>
                      <td className="px-3 py-2 font-mono">{d.periodo.etiqueta}</td>
                      <td className="px-3 py-2 text-right">${money(d.monto_usd)}</td>
                      <td className="px-3 py-2">{d.estado === 'vigente' ? <Badge variant="success">Pagado</Badge> : <Badge variant="error">Anulado</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {anulacion !== null && (
              <div className="space-y-3 rounded-lg border border-red-200 bg-red-50/50 p-4">
                <p className="flex items-start gap-2 font-medium text-red-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                  Se anulan el pago y sus {detallePago.detalles.length} movimientos individuales. Esos trabajadores vuelven a quedar pendientes en {detallePago.etiqueta_periodos}. Nada se borra.
                </p>
                <label className={labelClass}>
                  <span className="mb-1.5 block">Motivo de la anulacion *</span>
                  <textarea value={anulacion} onChange={(e) => setAnulacion(e.target.value)} rows={3} maxLength={500} autoFocus className={controlClass} />
                </label>
                {errorAnulacion && <p role="alert" className="text-red-700">{errorAnulacion}</p>}
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setAnulacion(null)} disabled={anulando}>Cancelar</Button>
                  <Button variant="danger" onClick={() => void confirmarAnulacion()} disabled={anulando || anulacion.trim().length < 5}>
                    {anulando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                    Confirmar anulacion
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  )
}
