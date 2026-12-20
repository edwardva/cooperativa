/**
 * ============================================
 * PAGE: REPORTES DE COLECTA
 * ============================================
 * Sustituye seis items sueltos del menu del sistema viejo (Colecta Ahorro,
 * Colecta Funeraria, Colecta Salud, Colecta Prestamos, Consolidada y Asiento
 * Contable) por una sola pantalla con filtro de servicio y de rango de fechas.
 *
 * El asiento contable reproduce la estructura del reporte original: una linea
 * por servicio con su cuenta contable, el monto en bolivares al haber, y la
 * contrapartida de caja al debe.
 */

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  CalendarDays,
  FileDown,
  Loader2,
  Calculator,
  ListFilter,
  AlertTriangle,
  Wallet,
  ShieldAlert,
  Users,
  Download,
  Shield,
  Search,
  Clock,
  RotateCcw,
} from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { FiltroFechas } from '../components/ui/FiltroFechas'
import { DesglosePorDia } from '../components/colecta/DesglosePorDia'
import { PrintableListado } from '../components/print/PrintableListado'
import * as colectaService from '../services/colectaService'
import authService from '../services/authService'
import type { Caja } from '../services/authService'
import type {
  AsientoContable,
  CorteCaja,
  CorteCuadre,
  ExportacionFuneraria,
  FilaReporte,
  ReporteCaja,
  ReportePorServicio,
} from '../services/colectaService'
import { getErrorMessage } from '../services/api'
import { hoyVenezuela, textoRango } from '../utils/rangoFechas'

type Vista = 'dia' | 'servicios' | 'caja' | 'funeraria' | 'asiento'

/** Filtro por periodo: dia/rango, o un mes completo */
type ModoPeriodo = 'rango' | 'mes'

const VISTAS: Vista[] = ['dia', 'servicios', 'caja', 'funeraria', 'asiento']

const hoyISO = (): string => hoyVenezuela()

const money = (valor: number): string =>
  valor.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const controlClass =
  'w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 outline-none transition-all focus:border-primary-500 focus:ring-2 focus:ring-primary-100'

const SERVICIOS = [
  { value: 'todos', label: 'Todos los servicios' },
  { value: 'ahorro', label: 'Ahorro' },
  { value: 'funeraria', label: 'Funeraria' },
  { value: 'salud', label: 'Salud' },
  { value: 'prestamo', label: 'Préstamos' },
]

/** Servicio y, si no es un cobro de colecta, de dónde salió el movimiento */
const etiquetaFila = (f: { servicio: string; tipo: string }): string =>
  f.tipo === 'deposito'
    ? 'Ahorro · depósito'
    : f.tipo === 'retiro'
      ? 'Ahorro · retiro'
      : f.tipo === 'abono'
        ? 'Préstamo · abono'
        : (etiquetaServicioFila[f.servicio] ?? f.servicio)

const etiquetaServicioFila: Record<string, string> = {
  ahorro: 'Ahorro',
  funeraria: 'Funeraria',
  salud: 'Salud',
  prestamo: 'Préstamo',
}

const hora = (fecha: string | null): string =>
  fecha ? new Date(fecha).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' }) : '—'

const fechaHora = (fecha: string, unSoloDia: boolean): string =>
  unSoloDia
    ? hora(fecha)
    : `${new Date(fecha).toLocaleDateString('es-VE')} ${hora(fecha)}`

const etiquetaMovimiento: Record<string, string> = {
  deposito_ahorro: 'Depósito ahorro',
  retiro_ahorro: 'Retiro ahorro',
  abono_prestamo: 'Abono préstamo',
}

const etiquetaServicio: Record<string, string> = {
  ahorro: 'Ahorro',
  funeraria: 'Funeraria',
  salud: 'Salud',
  prestamo: 'Préstamos',
}

export default function ColectaReportesPage() {
  // Toda impresion pasa por la vista previa (pedido de la cooperativa, 16/11)
  const [vistaPrevia, setVistaPrevia] = useState(false)
  // Cierre por caja completa (29/11): el movimiento global de cada caja en el
  // periodo, sumando a todos los que atendieron en ella
  const [vistaCierre, setVistaCierre] = useState(false)
  const navegar = useNavigate()
  const [vista, setVista] = useState<Vista>('dia')
  const [modoPeriodo, setModoPeriodo] = useState<ModoPeriodo>('rango')
  const [desde, setDesde] = useState(hoyISO())
  const [hasta, setHasta] = useState(hoyISO())
  const [mes, setMes] = useState(() => hoyISO().slice(0, 7))
  const [servicio, setServicio] = useState('todos')
  // Cuadre por caja (28/11): la cooperativa mira durante el día cuánto lleva
  // cada caja para mover gente de una a otra, y busca quién hizo un cobro
  const [cajas, setCajas] = useState<Caja[]>([])
  const [cajaFiltro, setCajaFiltro] = useState<string>('')
  const [busquedaDetalle, setBusquedaDetalle] = useState('')
  const [actualizadoA, setActualizadoA] = useState<Date | null>(null)

  const [reporte, setReporte] = useState<ReportePorServicio | null>(null)
  const [porDia, setPorDia] = useState<ReportePorServicio | null>(null)
  const [busquedaServicios, setBusquedaServicios] = useState('')
  const [caja, setCaja] = useState<ReporteCaja | null>(null)
  const [funeraria, setFuneraria] = useState<ExportacionFuneraria | null>(null)
  const [asiento, setAsiento] = useState<AsientoContable | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState('')

  /**
   * El backend acepta `mes=AAAA-MM` o el par desde/hasta. El cliente pidio
   * poder ver el ingreso de un mes — el de salud sobre todo — sin sumar a mano
   * los reportes de cada dia.
   */
  const periodo = useMemo(
    () => (modoPeriodo === 'mes' ? { mes } : { desde, hasta }),
    [modoPeriodo, mes, desde, hasta]
  )

  // Se llega con la vista elegida desde Colecta: /colecta/reportes?vista=servicios.
  // La página queda montada en su pestaña, así que se mira cada vez que cambia.
  const [parametros, setParametros] = useSearchParams()
  useEffect(() => {
    const pedida = parametros.get('vista') as Vista | null
    if (!pedida) return
    if (VISTAS.includes(pedida)) setVista(pedida)
    setParametros({}, { replace: true })
  }, [parametros, setParametros])

  const verDia = (fecha: string) => {
    setModoPeriodo('rango')
    setDesde(fecha)
    setHasta(fecha)
    setServicio('todos')
    setBusquedaServicios('')
    setVista('servicios')
  }

  // Al cambiar de fecha rápido, una respuesta vieja puede llegar después de la
  // nueva y dejar en pantalla los montos de otro día
  const pedido = useRef(0)

  const cargar = useCallback(async () => {
    // Mientras se escribe una fecha el campo queda vacío: todavía no se busca
    if ('mes' in periodo ? !periodo.mes : !periodo.desde || !periodo.hasta) return
    const n = ++pedido.current
    const vigente = () => n === pedido.current
    setCargando(true)
    setError('')
    try {
      if (vista === 'dia') {
        const r = await colectaService.obtenerReportePorServicio({ ...periodo, solo_totales: true })
        if (r.success && vigente()) setPorDia(r.data)
      } else if (vista === 'servicios') {
        const r = await colectaService.obtenerReportePorServicio({ ...periodo, servicio })
        if (r.success && vigente()) setReporte(r.data)
      } else if (vista === 'caja') {
        const r = await colectaService.obtenerReporteCaja({
          ...periodo,
          ...(cajaFiltro
            ? { caja_id: cajaFiltro === 'sin' || cajaFiltro === 'digital' ? cajaFiltro : Number(cajaFiltro) }
            : {}),
        })
        if (r.success && vigente()) {
          setCaja(r.data)
          setActualizadoA(new Date())
        }
      } else if (vista === 'funeraria') {
        const r = await colectaService.obtenerExportacionFuneraria(periodo)
        if (r.success && vigente()) setFuneraria(r.data)
      } else {
        const r = await colectaService.obtenerAsientoContable(
          periodo as { desde: string; hasta: string }
        )
        if (r.success && vigente()) setAsiento(r.data)
      }
    } catch (err) {
      if (!vigente()) return
      // Con error no quedan a la vista los montos de otra fecha
      setPorDia(null)
      setReporte(null)
      setCaja(null)
      setFuneraria(null)
      setAsiento(null)
      setError(getErrorMessage(err) || 'Error al generar el reporte')
    } finally {
      if (vigente()) setCargando(false)
    }
  }, [vista, periodo, servicio, cajaFiltro])

  useEffect(() => {
    void cargar()
  }, [cargar])

  useEffect(() => {
    authService.cajas().then(setCajas).catch(() => setCajas([]))
  }, [])

  // Mientras se mira el día de hoy, el cuadre de caja se refresca solo cada
  // minuto: es para seguir en vivo cuánto lleva cada caja
  const incluyeHoy = modoPeriodo === 'rango' ? hasta >= hoyISO() : mes === hoyISO().slice(0, 7)
  useEffect(() => {
    if (vista !== 'caja' || !incluyeHoy) return
    const t = window.setInterval(() => void cargar(), 60_000)
    return () => window.clearInterval(t)
  }, [vista, incluyeHoy, cargar])

  const rango =
    modoPeriodo === 'mes' ? `mes ${mes.split('-').reverse().join('/')}` : textoRango({ desde, hasta })

  const filtrosImpresion = useMemo(
    () => [
      { label: 'Periodo', value: rango },
      { label: 'Servicio', value: SERVICIOS.find((s) => s.value === servicio)?.label ?? servicio },
      ...(busquedaServicios.trim() ? [{ label: 'Búsqueda', value: busquedaServicios.trim() }] : []),
    ],
    [rango, servicio, busquedaServicios]
  )

  const filasVistas = useMemo(() => {
    const q = busquedaServicios.trim().toLowerCase()
    const filas = reporte?.filas ?? []
    if (!q) return filas
    return filas.filter((f) =>
      [f.codigo_socio, f.cedula, f.socio, f.numero_acuerdo ?? '', f.cajero, f.colecta_id ? `#${f.colecta_id}` : ''].some((x) =>
        x.toLowerCase().includes(q)
      )
    )
  }, [reporte, busquedaServicios])

  // Los totales son siempre los de los renglones que se están viendo
  const resumen = useMemo(() => {
    const totalizar = (filas: FilaReporte[]) => ({
      cantidad: filas.length,
      personas: new Set(filas.map((f) => f.codigo_socio)).size,
      bs: filas.reduce((t, f) => t + f.monto_bs, 0),
      usd: filas.reduce((t, f) => t + f.monto_usd, 0),
    })
    return {
      total: totalizar(filasVistas),
      porServicio: ['funeraria', 'salud', 'ahorro', 'prestamo']
        .map((s) => ({ servicio: s, ...totalizar(filasVistas.filter((f) => f.servicio === s)) }))
        .filter((s) => s.cantidad > 0),
    }
  }, [filasVistas])

  // Agrupado por sector, con subtotal, como los listados de funeraria y salud
  // del sistema viejo (verificado el 29/11)
  const gruposServicio = useMemo(() => {
    const grupos = new Map<string, { clave: string; sector: string; filas: FilaReporte[]; bs: number; usd: number }>()
    for (const f of filasVistas) {
      const clave = f.sector_codigo ?? '~'
      const g = grupos.get(clave) ?? { clave, sector: f.sector ?? 'Sin sector', filas: [], bs: 0, usd: 0 }
      g.filas.push(f)
      g.bs += f.monto_bs
      g.usd += f.monto_usd
      grupos.set(clave, g)
    }
    return [...grupos.values()]
      .map((g) => ({ ...g, personas: new Set(g.filas.map((f) => f.codigo_socio)).size }))
      .sort((x, y) => x.clave.localeCompare(y.clave))
  }, [filasVistas])

  const filasServicios = useMemo(
    () =>
      gruposServicio.flatMap((g) => [
        ['', '', '', '', `${g.sector}`.toUpperCase(), '', '', '', '', '', '', ''],
        ...g.filas.map((f) => [
          new Date(f.fecha).toLocaleDateString('es-VE'),
          f.colecta_id ? String(f.colecta_id) : '—',
          etiquetaFila(f),
          f.codigo_socio,
          f.socio,
          f.cedula,
          f.numero_acuerdo ?? '—',
          f.es_reintegro ? 'reint.' : f.semanas != null ? String(f.semanas) : '—',
          f.pagado_hasta_texto,
          f.cajero,
          money(f.monto_bs),
          money(f.monto_usd),
        ]),
        ['', '', '', '', `Subtotal ${g.sector}`, '', '', '', '', '', money(g.bs), money(g.usd)],
      ]),
    [gruposServicio]
  )

  const unSoloDia = modoPeriodo === 'rango' && desde === hasta

  const detalleFiltrado = useMemo(() => {
    const q = busquedaDetalle.trim().toLowerCase()
    const filas = caja?.detalle ?? []
    if (!q) return filas
    return filas.filter(
      (d) =>
        d.codigo_socio.toLowerCase().includes(q) ||
        d.socio.toLowerCase().includes(q) ||
        d.colector.toLowerCase().includes(q)
    )
  }, [caja, busquedaDetalle])

  const filasAsiento = useMemo(
    () =>
      (asiento?.lineas ?? []).map((l) => [
        l.cuenta || '—',
        l.nombre,
        l.debe > 0 ? money(l.debe) : '0,00',
        l.haber > 0 ? money(l.haber) : '0,00',
      ]),
    [asiento]
  )

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold text-neutral-900">Reportes de colecta</h1>
          <p className="mt-1 text-sm text-neutral-600">
            Busque por fecha lo recibido cada día, sus movimientos, el cuadre de caja y el asiento contable.
          </p>
        </div>
        <div className="flex gap-2">
          {/* Pedido por la cooperativa: tener a mano desde colecta el listado de
              suspendidos. El reporte ya existe en Reportes con su motivo, feria
              y semanas sin pagar; se enlaza en vez de duplicarlo. */}
          <Button variant="outline" onClick={() => navegar('/reportes?reporte=socios-suspendidos')}>
            <ShieldAlert className="h-4 w-4" />
            Socios suspendidos
          </Button>
          <Button variant="outline" onClick={() => setVistaPrevia(true)}>
            <FileDown className="h-4 w-4" />
            Imprimir
          </Button>
        </div>
      </div>

      {/* Pestanas */}
      <div className="flex gap-2 border-b border-neutral-200">
        {([
          { id: 'dia' as const, label: 'Recibido por día', icon: CalendarDays },
          { id: 'servicios' as const, label: 'Movimientos por fecha', icon: ListFilter },
          { id: 'caja' as const, label: 'Cuadre de caja', icon: Wallet },
          { id: 'funeraria' as const, label: 'Envio a funeraria', icon: Shield },
          { id: 'asiento' as const, label: 'Asiento contable', icon: Calculator },
        ]).map((item) => {
          const activa = vista === item.id
          return (
            <button
              key={item.id}
              onClick={() => setVista(item.id)}
              className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                activa
                  ? 'border-primary-600 text-primary-700'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800'
              }`}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </button>
          )
        })}
      </div>

      {/* Filtros */}
      <Card className="p-5">
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-sm font-medium text-neutral-700">
            <span className="mb-1.5 block">Periodo</span>
            <select
              value={modoPeriodo}
              onChange={(e) => setModoPeriodo(e.target.value as ModoPeriodo)}
              className={controlClass}
            >
              <option value="rango">Dia o rango</option>
              <option value="mes">Mes completo</option>
            </select>
          </label>

          {modoPeriodo === 'mes' ? (
            <label className="text-sm font-medium text-neutral-700">
              <span className="mb-1.5 block">Mes</span>
              <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} className={controlClass} />
            </label>
          ) : (
            <FiltroFechas
              valor={{ desde, hasta }}
              onCambiar={(r) => {
                setDesde(r.desde)
                setHasta(r.hasta)
              }}
            />
          )}
          {vista === 'caja' && (
            <label className="text-sm font-medium text-neutral-700">
              <span className="mb-1.5 block">Caja</span>
              <select value={cajaFiltro} onChange={(e) => setCajaFiltro(e.target.value)} className={controlClass}>
                <option value="">Todas las cajas</option>
                {cajas.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
                <option value="digital">Cajero Digital</option>
                <option value="sin">Sin caja (anteriores al 28/11)</option>
              </select>
            </label>
          )}
          {vista === 'servicios' && (
            <label className="text-sm font-medium text-neutral-700">
              <span className="mb-1.5 block">Servicio</span>
              <select value={servicio} onChange={(e) => setServicio(e.target.value)} className={controlClass}>
                {SERVICIOS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Button onClick={() => void cargar()} disabled={cargando}>
            {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListFilter className="h-4 w-4" />}
            Actualizar
          </Button>
        </div>
      </Card>

      {error && (
        <div className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {/* VISTA: RECIBIDO POR DÍA */}
      {vista === 'dia' && (
        <DesglosePorDia
          dias={porDia?.por_dia ?? []}
          personas={porDia?.resumen.personas ?? 0}
          cargando={cargando}
          periodo={rango}
          onVerDia={verDia}
          vistaPrevia={vistaPrevia}
          onCerrarVistaPrevia={() => setVistaPrevia(false)}
        />
      )}

      {/* VISTA: POR SERVICIO */}
      {vista === 'servicios' && (
        <>
          {reporte && (
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
              {resumen.porServicio.map((datos) => (
                <Card key={datos.servicio} className="p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                    {etiquetaServicio[datos.servicio] ?? datos.servicio}
                  </p>
                  <p className="mt-1.5 text-2xl font-bold tabular-nums text-neutral-900">
                    {money(datos.bs)} Bs
                  </p>
                  <p className="text-sm tabular-nums text-emerald-600">${money(datos.usd)}</p>
                  <p className="text-xs tabular-nums text-neutral-500">
                    {datos.cantidad} movimiento(s) · {datos.personas} persona(s)
                  </p>
                </Card>
              ))}
              <Card className="border-primary-200 bg-primary-50/60 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-primary-700">Total</p>
                <p className="mt-1.5 text-2xl font-bold text-primary-900">
                  {money(resumen.total.bs)} Bs
                </p>
                <p className="text-sm tabular-nums text-emerald-600">${money(resumen.total.usd)}</p>
                <p className="text-xs tabular-nums text-primary-700">
                  {resumen.total.cantidad} movimiento(s) · {resumen.total.personas} persona(s)
                </p>
              </Card>
            </div>
          )}

          <Card padding="none" className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-4 py-3">
              <h3 className="text-sm font-semibold text-neutral-800">Movimientos ({filasVistas.length})</h3>
              <div className="relative w-full sm:w-96">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
                <input
                  value={busquedaServicios}
                  onChange={(e) => setBusquedaServicios(e.target.value)}
                  placeholder="Buscar expediente, cédula, socio, acuerdo o cajero"
                  className="h-10 w-full rounded-lg border border-neutral-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-primary-400 focus:ring-2 focus:ring-primary-100"
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-neutral-200">
                <thead className="bg-neutral-50">
                  <tr className="text-xs font-medium uppercase tracking-wider text-neutral-500">
                    <th className="px-3 py-3 text-left">Fecha</th>
                    <th className="px-3 py-3 text-left">Colecta</th>
                    <th className="px-3 py-3 text-left">Servicio</th>
                    <th className="px-3 py-3 text-left">Expediente</th>
                    <th className="px-3 py-3 text-left">Socio</th>
                    <th className="px-3 py-3 text-left">Cédula</th>
                    <th className="px-3 py-3 text-left">Acuerdo / cuenta</th>
                    <th className="px-3 py-3 text-center">Sem.</th>
                    <th className="px-3 py-3 text-left">Pagado hasta</th>
                    <th className="px-3 py-3 text-right">Interés Bs</th>
                    <th className="px-3 py-3 text-left">Cajero</th>
                    <th className="px-3 py-3 text-right">Bs</th>
                    <th className="px-3 py-3 text-right">USD</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 bg-white">
                  {cargando && !reporte ? (
                    <tr>
                      <td colSpan={13} className="px-6 py-12 text-center">
                        <div className="flex items-center justify-center gap-2 text-neutral-500">
                          <Loader2 className="h-5 w-5 animate-spin" />
                          <span>Generando...</span>
                        </div>
                      </td>
                    </tr>
                  ) : gruposServicio.length === 0 ? (
                    <tr>
                      <td colSpan={13} className="px-6 py-12 text-center text-neutral-500">
                        {busquedaServicios.trim() ? 'Nada coincide con la búsqueda en estas fechas' : 'No hay movimientos en estas fechas'}
                      </td>
                    </tr>
                  ) : (
                    gruposServicio.map((g) => (
                      <Fragment key={g.clave}>
                        <tr className="bg-primary-50/50">
                          <td colSpan={13} className="px-3 py-2 text-sm font-semibold uppercase text-primary-800">
                            {g.sector}
                          </td>
                        </tr>
                        {g.filas.map((f, i) => (
                          <tr key={`${g.clave}-${f.colecta_id ?? 'm'}-${i}`} className="hover:bg-neutral-50">
                            <td className="whitespace-nowrap px-3 py-2.5 text-sm text-neutral-600">
                              {new Date(f.fecha).toLocaleDateString('es-VE')}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 font-mono text-sm text-neutral-700">
                              {f.colecta_id ? `#${f.colecta_id}` : '—'}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-sm text-neutral-700">{etiquetaFila(f)}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 font-mono text-sm text-neutral-700">{f.codigo_socio}</td>
                            <td className="px-3 py-2.5 text-sm text-neutral-900">{f.socio}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-sm tabular-nums text-neutral-600">{f.cedula}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 font-mono text-sm text-neutral-600">{f.numero_acuerdo ?? '—'}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-center text-sm tabular-nums text-neutral-600">
                              {f.es_reintegro ? 'reint.' : (f.semanas ?? '—')}
                            </td>
                            {/* Ano y semana hasta los que quedo pagado: el cliente
                                lo pidio expresamente en el reporte de servicios */}
                            <td className="whitespace-nowrap px-3 py-2.5 text-sm font-medium text-neutral-700">{f.pagado_hasta_texto}</td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right text-sm tabular-nums text-neutral-600">
                              {f.interes_bs != null ? money(f.interes_bs) : '—'}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-sm text-neutral-600">{f.cajero}</td>
                            <td
                              className={`whitespace-nowrap px-3 py-2.5 text-right text-sm font-medium tabular-nums ${
                                f.monto_bs < 0 ? 'text-red-600' : 'text-neutral-900'
                              }`}
                            >
                              {money(f.monto_bs)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right text-sm tabular-nums text-emerald-600">
                              {money(f.monto_usd)}
                            </td>
                          </tr>
                        ))}
                        <tr className="bg-neutral-50">
                          <td colSpan={11} className="px-3 py-2 text-right text-sm font-semibold text-neutral-700">
                            Subtotal {g.sector}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right text-sm font-semibold tabular-nums">{money(g.bs)}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-right text-sm font-semibold tabular-nums text-emerald-600">{money(g.usd)}</td>
                        </tr>
                      </Fragment>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Resumen por sector: total y personas, como el cuadro
              "Distrito · Total · Num_Per" del sistema viejo */}
          {gruposServicio.length > 0 && (
            <Card padding="none" className="overflow-hidden">
              <div className="border-b border-neutral-200 bg-neutral-50 px-4 py-2.5">
                <h3 className="text-sm font-semibold text-neutral-800">Resumen por sector</h3>
              </div>
              <table className="min-w-full text-sm">
                <tbody className="divide-y divide-neutral-100">
                  {gruposServicio.map((x) => (
                    <tr key={x.clave}>
                      <td className="px-4 py-2 text-neutral-800">{x.sector}</td>
                      <td className="px-4 py-2 text-right tabular-nums text-neutral-600">{x.personas} persona(s)</td>
                      <td className="px-4 py-2 text-right font-semibold tabular-nums text-neutral-900">{money(x.bs)} Bs</td>
                    </tr>
                  ))}
                  <tr className="bg-neutral-50 font-semibold">
                    <td className="px-4 py-2">Total</td>
                    <td className="px-4 py-2 text-right tabular-nums">{resumen.total.personas} persona(s)</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(resumen.total.bs)} Bs</td>
                  </tr>
                </tbody>
              </table>
            </Card>
          )}

          {/* Préstamos desembolsados en el periodo, como la columna "Monto" del
              reporte "Colecta Prestamos" del sistema viejo */}
          {(reporte?.desembolsos ?? []).length > 0 && (
            <Card padding="none" className="overflow-hidden">
              <div className="border-b border-neutral-200 bg-neutral-50 px-4 py-2.5">
                <h3 className="text-sm font-semibold text-neutral-800">Préstamos desembolsados ({reporte!.desembolsos.length})</h3>
              </div>
              <table className="min-w-full text-sm">
                <thead className="text-xs uppercase tracking-wider text-neutral-500">
                  <tr>
                    <th className="px-4 py-2 text-left">Préstamo</th>
                    <th className="px-4 py-2 text-left">Expediente</th>
                    <th className="px-4 py-2 text-left">Socio</th>
                    <th className="px-4 py-2 text-left">Cédula</th>
                    <th className="px-4 py-2 text-right">USD</th>
                    <th className="px-4 py-2 text-right">Bs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {reporte!.desembolsos.map((p) => (
                    <tr key={p.numero_prestamo}>
                      <td className="px-4 py-2 font-mono">{p.numero_prestamo}</td>
                      <td className="px-4 py-2 font-mono">{p.codigo_socio}</td>
                      <td className="px-4 py-2">{p.socio}</td>
                      <td className="px-4 py-2 tabular-nums">{p.cedula}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(p.monto_usd)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{money(p.monto_bs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {/* Cobros reversados del periodo: no suman, como la sección
              "Contratos Reversados" del sistema viejo */}
          {(reporte?.reversados ?? []).length > 0 && (
            <Card padding="none" className="overflow-hidden border-red-200">
              <div className="border-b border-red-200 bg-red-50 px-4 py-2.5">
                <h3 className="text-sm font-semibold text-red-800">Reversados ({reporte!.reversados.length}) · no suman</h3>
              </div>
              <table className="min-w-full text-sm">
                <thead className="text-xs uppercase tracking-wider text-neutral-500">
                  <tr>
                    <th className="px-4 py-2 text-left">Colecta</th>
                    <th className="px-4 py-2 text-left">Servicio</th>
                    <th className="px-4 py-2 text-left">Socio</th>
                    <th className="px-4 py-2 text-left">Acuerdo / cuenta</th>
                    <th className="px-4 py-2 text-left">Reversado por</th>
                    <th className="px-4 py-2 text-left">Motivo</th>
                    <th className="px-4 py-2 text-right">Bs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {reporte!.reversados.map((r, i) => (
                    <tr key={`${r.colecta_id}-${i}`}>
                      <td className="px-4 py-2 font-mono">#{r.colecta_id}</td>
                      <td className="px-4 py-2">{etiquetaServicioFila[r.servicio] ?? r.servicio}</td>
                      <td className="px-4 py-2">{r.codigo_socio} · {r.socio}</td>
                      <td className="px-4 py-2 font-mono">{r.numero_acuerdo ?? '—'}</td>
                      <td className="px-4 py-2">{r.reversada_por ?? '—'}{r.fecha_reverso ? ` · ${new Date(r.fecha_reverso).toLocaleString('es-VE')}` : ''}</td>
                      <td className="px-4 py-2 text-neutral-600">{r.motivo ?? ''}</td>
                      <td className="px-4 py-2 text-right tabular-nums line-through">{money(r.monto_bs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          <PrintableListado
            vistaPrevia={vistaPrevia}
            onCerrarVistaPrevia={() => setVistaPrevia(false)}
            titulo="Movimientos de colecta"
            subtitulo={`Movimientos del ${rango}`}
            filtros={filtrosImpresion}
            resumenes={[
              ...resumen.porServicio.map((s) => ({
                label: etiquetaServicio[s.servicio] ?? s.servicio,
                value: `${money(s.bs)} Bs · ${s.personas} pers.`,
              })),
              ...(gruposServicio.length > 1
                ? gruposServicio.map((x) => ({ label: x.sector, value: `${money(x.bs)} Bs · ${x.personas} pers.` }))
                : []),
              { label: 'Personas', value: String(resumen.total.personas) },
              { label: 'Total Bs', value: money(resumen.total.bs) },
              { label: 'Total USD', value: `$${money(resumen.total.usd)}` },
            ]}
            columnas={['Fecha', 'Colecta', 'Servicio', 'Expediente', 'Socio', 'Cédula', 'Acuerdo / cuenta', 'Sem.', 'Pagado hasta', 'Cajero', 'Bs', 'USD']}
            columnasMayusculas={['Socio']}
            filas={filasServicios}
            totales={['TOTAL', '', '', '', '', '', '', '', '', '', money(resumen.total.bs), money(resumen.total.usd)]}
            nota={
              [
                (reporte?.desembolsos ?? []).length
                  ? `Préstamos desembolsados: ${reporte!.desembolsos.map((p) => `${p.numero_prestamo} ${p.socio} ${money(p.monto_bs)} Bs`).join('; ')}.`
                  : '',
                (reporte?.reversados ?? []).length
                  ? `Reversados (no suman): ${reporte!.reversados.map((r) => `#${r.colecta_id} ${r.codigo_socio} ${r.numero_acuerdo ?? ''} ${money(r.monto_bs)} Bs`).join('; ')}.`
                  : '',
              ]
                .filter(Boolean)
                .join(' ') || undefined
            }
          />
        </>
      )}

      {/* VISTA: CUADRE DE CAJA */}
      {vista === 'caja' && (
        <>
          {/*
            Por caja primero (28/11): es lo que la cooperativa mira durante el
            dia, como "Cierre caja oficina" del sistema viejo, para ver cual
            caja esta llena y cual suave. Tocar una caja filtra todo por ella.
          */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-neutral-900">Por caja</h2>
            <div className="flex flex-wrap items-center gap-3">
              <p className="flex items-center gap-1.5 text-xs text-neutral-500">
                <Clock className="h-3.5 w-3.5" />
                {actualizadoA ? `Actualizado a las ${hora(actualizadoA.toISOString())}` : '—'}
                {incluyeHoy && ' · se actualiza solo cada minuto'}
              </p>
              <Button
                variant="outline"
                size="sm"
                disabled={!caja || caja.por_caja.length === 0}
                onClick={() => setVistaCierre(true)}
              >
                <FileDown className="h-4 w-4" />
                Imprimir cierre por caja
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {(caja?.por_caja ?? []).length === 0 && (
              <Card className="p-6 text-center text-sm text-neutral-500 md:col-span-2 xl:col-span-3">
                Ninguna caja tiene movimientos en el periodo
              </Card>
            )}
            {(caja?.por_caja ?? []).map((c: CorteCaja) => {
              const elegida = cajaFiltro === c.clave
              return (
                <button
                  key={c.clave}
                  type="button"
                  onClick={() => setCajaFiltro(elegida ? '' : c.clave)}
                  className={`rounded-2xl border bg-white p-5 text-left shadow-sm transition hover:border-primary-300 ${
                    elegida ? 'border-primary-400 ring-2 ring-primary-100' : 'border-neutral-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-base font-semibold text-neutral-900">{c.nombre}</p>
                    <span className="flex items-center gap-1 whitespace-nowrap text-xs text-neutral-500">
                      <Clock className="h-3 w-3" />
                      último {hora(c.ultimo_movimiento)}
                    </span>
                  </div>
                  <div className="mt-3 flex items-end gap-6">
                    <div>
                      <p className="text-3xl font-bold tabular-nums text-neutral-900">{c.totales.personas}</p>
                      <p className="text-xs text-neutral-500">personas atendidas</p>
                    </div>
                    <div>
                      <p className="text-3xl font-bold tabular-nums text-neutral-900">
                        {c.totales.operaciones + c.otros_movimientos}
                      </p>
                      <p className="text-xs text-neutral-500">movimientos</p>
                    </div>
                    {c.reversadas > 0 && (
                      <div>
                        <p className="text-3xl font-bold tabular-nums text-red-600">{c.reversadas}</p>
                        <p className="text-xs text-red-600">reversado(s)</p>
                      </div>
                    )}
                  </div>
                  <dl className="mt-4 space-y-1 border-t border-neutral-100 pt-3 text-sm tabular-nums">
                    <div className="flex justify-between">
                      <dt className="text-neutral-600">Colecta ({c.totales.operaciones})</dt>
                      <dd className="font-semibold text-neutral-900">{money(c.totales.total_bs)} Bs</dd>
                    </div>
                    <div className="flex justify-between text-xs text-neutral-500">
                      <dt>Ahorro · Funeraria · Salud · Préstamo</dt>
                      <dd>
                        {money(c.totales.ahorro_bs)} · {money(c.totales.funeraria_bs)} · {money(c.totales.salud_bs)} ·{' '}
                        {money(c.totales.prestamos_bs)}
                      </dd>
                    </div>
                    {c.ahorro_depositos_bs > 0 && (
                      <div className="flex justify-between">
                        <dt className="text-neutral-600">Depósitos de ahorro</dt>
                        <dd className="text-neutral-900">{money(c.ahorro_depositos_bs)} Bs</dd>
                      </div>
                    )}
                    {c.ahorro_retiros_bs > 0 && (
                      <div className="flex justify-between">
                        <dt className="text-neutral-600">Retiros de ahorro</dt>
                        <dd className="text-red-600">−{money(c.ahorro_retiros_bs)} Bs</dd>
                      </div>
                    )}
                    {c.abonos_prestamo_bs > 0 && (
                      <div className="flex justify-between">
                        <dt className="text-neutral-600">Abonos a préstamos</dt>
                        <dd className="text-neutral-900">{money(c.abonos_prestamo_bs)} Bs</dd>
                      </div>
                    )}
                  </dl>
                </button>
              )
            })}
          </div>

          {caja && (
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
              {(
                [
                  ['Ahorro', caja.consolidado.ahorro_bs],
                  ['Funeraria', caja.consolidado.funeraria_bs],
                  ['Salud', caja.consolidado.salud_bs],
                  ['Prestamos', caja.consolidado.prestamos_bs],
                ] as const
              ).map(([titulo, monto]) => (
                <Card key={titulo} className="p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                    {titulo} en colecta
                  </p>
                  <p className="mt-1.5 text-xl font-bold tabular-nums text-neutral-900">{money(monto)} Bs</p>
                </Card>
              ))}
              <Card className="border-primary-200 bg-primary-50/60 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-primary-700">
                  Consolidado colecta
                </p>
                <p className="mt-1.5 text-xl font-bold tabular-nums text-primary-900">
                  {money(caja.consolidado.total_bs)} Bs
                </p>
                <p className="flex items-center gap-1 text-xs tabular-nums text-primary-700">
                  <Users className="h-3 w-3" />
                  {caja.consolidado.personas} persona(s) · {caja.consolidado.operaciones} cobro(s) · $
                  {money(caja.consolidado.total_usd)}
                </p>
              </Card>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {(
              [
                ['Por cajero', caja?.por_colector ?? []],
                ['Por sector del socio', caja?.por_oficina ?? []],
                ['Por canal', caja?.por_canal ?? []],
              ] as const
            ).map(([titulo, cortes]) => (
              <Card key={titulo} padding="none" className="overflow-hidden">
                <div className="border-b border-neutral-200 bg-neutral-50 px-4 py-2.5">
                  <h3 className="text-sm font-semibold text-neutral-800">{titulo}</h3>
                </div>
                <div className="max-h-72 divide-y divide-neutral-100 overflow-y-auto">
                  {cortes.length === 0 && (
                    <p className="px-4 py-6 text-center text-sm text-neutral-400">Sin movimientos</p>
                  )}
                  {(cortes as CorteCuadre[]).map((corte) => (
                    <div key={corte.clave} className="flex items-start justify-between gap-3 px-4 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-neutral-900">{corte.nombre}</p>
                        <p className="text-xs tabular-nums text-neutral-500">
                          {corte.totales.personas} persona(s) · {corte.totales.operaciones} cobro(s)
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-semibold tabular-nums text-neutral-900">
                          {money(corte.totales.total_bs)} Bs
                        </p>
                        <p className="text-xs tabular-nums text-neutral-500">${money(corte.totales.total_usd)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            ))}
          </div>

          {/* Detalle CON NOMBRES, caja, cajero y hora: para ubicar quien hizo
              un cobro cuando el socio reclama, y ver los reversos */}
          <Card padding="none" className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-4 py-3">
              <h3 className="text-sm font-semibold text-neutral-800">
                Cobros de colecta ({detalleFiltrado.length})
              </h3>
              <div className="relative w-full sm:w-80">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
                <input
                  value={busquedaDetalle}
                  onChange={(e) => setBusquedaDetalle(e.target.value)}
                  placeholder="Buscar expediente, socio o cajero"
                  className="h-10 w-full rounded-lg border border-neutral-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-primary-400 focus:ring-2 focus:ring-primary-100"
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-neutral-200">
                <thead className="bg-neutral-50">
                  <tr className="text-xs font-medium uppercase tracking-wider text-neutral-500">
                    <th className="px-3 py-3 text-left">{unSoloDia ? 'Hora' : 'Fecha'}</th>
                    <th className="px-3 py-3 text-left">Colecta</th>
                    <th className="px-3 py-3 text-left">Caja</th>
                    <th className="px-3 py-3 text-left">Cajero</th>
                    <th className="px-3 py-3 text-left">Expediente</th>
                    <th className="px-3 py-3 text-left">Socio</th>
                    <th className="px-3 py-3 text-right">Ahorro</th>
                    <th className="px-3 py-3 text-right">Funeraria</th>
                    <th className="px-3 py-3 text-right">Salud</th>
                    <th className="px-3 py-3 text-right">Préstamo</th>
                    <th className="px-3 py-3 text-right">Total Bs</th>
                    <th className="px-3 py-3 text-left">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 bg-white">
                  {cargando && !caja ? (
                    <tr>
                      <td colSpan={12} className="px-6 py-12 text-center">
                        <div className="flex items-center justify-center gap-2 text-neutral-500">
                          <Loader2 className="h-5 w-5 animate-spin" />
                          <span>Generando...</span>
                        </div>
                      </td>
                    </tr>
                  ) : detalleFiltrado.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="px-6 py-12 text-center text-neutral-500">
                        No hay cobros en el periodo seleccionado
                      </td>
                    </tr>
                  ) : (
                    detalleFiltrado.map((d) => (
                      <tr
                        key={d.colecta_id}
                        className={d.reversada ? 'bg-red-50/40 text-neutral-400' : 'hover:bg-neutral-50'}
                      >
                        <td className="whitespace-nowrap px-3 py-2.5 text-sm tabular-nums">
                          {fechaHora(d.fecha, unSoloDia)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-sm">#{d.colecta_id}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-sm">{d.caja ?? 'Sin caja'}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-sm">{d.colector}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-sm">{d.codigo_socio}</td>
                        <td className={`px-3 py-2.5 text-sm ${d.reversada ? '' : 'text-neutral-900'}`}>{d.socio}</td>
                        {[d.ahorro_bs, d.funeraria_bs, d.salud_bs, d.prestamo_bs].map((m, i) => (
                          <td key={i} className="whitespace-nowrap px-3 py-2.5 text-right text-sm tabular-nums">
                            {m ? money(m) : '—'}
                          </td>
                        ))}
                        <td
                          className={`whitespace-nowrap px-3 py-2.5 text-right text-sm font-semibold tabular-nums ${
                            d.reversada ? 'line-through' : 'text-neutral-900'
                          }`}
                        >
                          {money(d.monto_bs)}
                        </td>
                        <td className="px-3 py-2.5 text-sm">
                          {d.reversada ? (
                            <span
                              className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700"
                              title={d.motivo_reverso ?? undefined}
                            >
                              <RotateCcw className="h-3 w-3" />
                              Reversada{d.reversada_por ? ` por ${d.reversada_por}` : ''}
                              {d.fecha_reverso ? ` · ${hora(d.fecha_reverso)}` : ''}
                            </span>
                          ) : (
                            <span className="text-xs text-emerald-700">Cobrada</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Lo que paso por caja fuera de la colecta */}
          {(caja?.otros_movimientos ?? []).length > 0 && (
            <Card padding="none" className="overflow-hidden">
              <div className="border-b border-neutral-200 px-4 py-3">
                <h3 className="text-sm font-semibold text-neutral-800">
                  Ahorro y préstamos fuera de la colecta ({caja?.otros_movimientos.length})
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-neutral-200">
                  <thead className="bg-neutral-50">
                    <tr className="text-xs font-medium uppercase tracking-wider text-neutral-500">
                      <th className="px-3 py-3 text-left">{unSoloDia ? 'Hora' : 'Fecha'}</th>
                      <th className="px-3 py-3 text-left">Movimiento</th>
                      <th className="px-3 py-3 text-left">Caja</th>
                      <th className="px-3 py-3 text-left">Usuario</th>
                      <th className="px-3 py-3 text-left">Expediente</th>
                      <th className="px-3 py-3 text-left">Socio</th>
                      <th className="px-3 py-3 text-left">Cuenta / préstamo</th>
                      <th className="px-3 py-3 text-right">Bs</th>
                      <th className="px-3 py-3 text-right">USD</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 bg-white">
                    {(caja?.otros_movimientos ?? []).map((m) => (
                      <tr key={m.clave} className={m.reversado ? 'bg-red-50/40 text-neutral-400' : 'hover:bg-neutral-50'}>
                        <td className="whitespace-nowrap px-3 py-2.5 text-sm tabular-nums">{fechaHora(m.fecha, unSoloDia)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-sm">
                          {etiquetaMovimiento[m.tipo]}
                          {m.reversado && <span className="ml-1 text-xs text-red-600">(reversado)</span>}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-sm">{m.caja ?? 'Sin caja'}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-sm">{m.usuario ?? '—'}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-sm">{m.codigo_socio}</td>
                        <td className="px-3 py-2.5 text-sm">{m.socio}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-sm">{m.referencia}</td>
                        <td
                          className={`whitespace-nowrap px-3 py-2.5 text-right text-sm font-semibold tabular-nums ${
                            m.tipo === 'retiro_ahorro' ? 'text-red-600' : 'text-neutral-900'
                          }`}
                        >
                          {m.tipo === 'retiro_ahorro' ? '−' : ''}
                          {money(m.monto_bs)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-sm tabular-nums">{money(m.monto_usd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {vistaCierre ? (
            <PrintableListado
              vistaPrevia
              onCerrarVistaPrevia={() => setVistaCierre(false)}
              titulo="Cierre por caja"
              subtitulo={`Movimiento global de cada caja · ${rango}`}
              tituloFiltros="Periodo"
              filtros={[{ label: 'Periodo', value: rango }]}
              resumenes={[
                { label: 'Personas atendidas', value: String(caja?.consolidado.personas ?? 0) },
                { label: 'Cobros de colecta', value: String(caja?.consolidado.operaciones ?? 0) },
                { label: 'Total colecta Bs', value: money(caja?.consolidado.total_bs ?? 0) },
              ]}
              columnas={['Caja', 'Personas', 'Cobros', 'Reversados', 'Ahorro', 'Funeraria', 'Salud', 'Préstamo', 'Total colecta', 'Depósitos ahorro', 'Retiros ahorro', 'Abonos préstamo', 'Último mov.']}
              filas={(caja?.por_caja ?? []).map((c) => [
                c.nombre,
                String(c.totales.personas),
                String(c.totales.operaciones),
                String(c.reversadas),
                money(c.totales.ahorro_bs),
                money(c.totales.funeraria_bs),
                money(c.totales.salud_bs),
                money(c.totales.prestamos_bs),
                money(c.totales.total_bs),
                money(c.ahorro_depositos_bs),
                c.ahorro_retiros_bs ? `-${money(c.ahorro_retiros_bs)}` : money(0),
                money(c.abonos_prestamo_bs),
                hora(c.ultimo_movimiento),
              ])}
              nota="Montos en bolívares. Los reversados no suman. El detalle de cada movimiento está en la vista Cuadre de caja."
            />
          ) : (
          <PrintableListado
            vistaPrevia={vistaPrevia}
            onCerrarVistaPrevia={() => setVistaPrevia(false)}
            titulo="Cuadre de caja"
            subtitulo={`Consolidado del ${rango}`}
            filtros={[
              { label: 'Periodo', value: rango },
              {
                label: 'Caja',
                value:
                  cajaFiltro === ''
                    ? 'Todas'
                    : cajaFiltro === 'sin'
                      ? 'Sin caja (anteriores al 28/11)'
                      : cajaFiltro === 'digital'
                        ? 'Cajero Digital'
                        : (cajas.find((c) => String(c.id) === cajaFiltro)?.nombre ?? cajaFiltro),
              },
            ]}
            resumenes={[
              ...(caja?.por_caja ?? []).map((c) => ({
                label: c.nombre,
                value: `${c.totales.personas} pers. · ${money(c.totales.total_bs)} Bs`,
              })),
              { label: 'Personas', value: String(caja?.consolidado.personas ?? 0) },
              { label: 'Total colecta Bs', value: money(caja?.consolidado.total_bs ?? 0) },
            ]}
            columnas={[unSoloDia ? 'Hora' : 'Fecha', 'Colecta', 'Caja', 'Cajero', 'Expediente', 'Socio', 'Ahorro', 'Funeraria', 'Salud', 'Préstamo', 'Total Bs', 'Estado']}
            columnasMayusculas={['Socio']}
            filas={detalleFiltrado.map((d) => [
              fechaHora(d.fecha, unSoloDia),
              String(d.colecta_id),
              d.caja ?? 'Sin caja',
              d.colector,
              d.codigo_socio,
              d.socio,
              money(d.ahorro_bs),
              money(d.funeraria_bs),
              money(d.salud_bs),
              money(d.prestamo_bs),
              money(d.monto_bs),
              d.reversada ? 'Reversada' : 'Cobrada',
            ])}
          />
          )}
        </>
      )}

      {/* VISTA: ARCHIVO PARA LA FUNERARIA */}
      {vista === 'funeraria' && (
        <>
          {/*
            Requisito 10: el archivo con los pagos de funeraria que el personal
            envia por correo a la entidad externa. El formato se tomo del que
            genera hoy el sistema actual, campo por campo.

            Se muestra antes de descargar porque el personal quiere ver que va
            a enviar. No se envia el correo: el cliente no lo pidio.
          */}
          <Card className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-neutral-800">
                  Pagos de funeraria del {rango}
                </h3>
                <p className="mt-1 text-sm tabular-nums text-neutral-600">
                  {funeraria?.cantidad ?? 0} pago(s) · {money(funeraria?.total_bs ?? 0)} Bs
                </p>
              </div>
              <Button
                variant="outline"
                disabled={!funeraria || funeraria.cantidad === 0}
                onClick={() => {
                  window.location.href = colectaService.urlExportacionFuneraria(periodo)
                }}
              >
                <Download className="h-4 w-4" />
                Descargar archivo
              </Button>
            </div>

            {funeraria && funeraria.cantidad > 0 && (
              <div className="mt-4">
                <p className="text-[11px] uppercase tracking-wide text-neutral-500">
                  Asi se vera el archivo
                </p>
                <pre className="mt-1 overflow-x-auto rounded-lg bg-neutral-900 px-3 py-2 font-mono text-[11px] leading-relaxed text-neutral-100">
                  {funeraria.vista_previa}
                  {funeraria.vista_previa.length >= 500 ? '…' : ''}
                </pre>
              </div>
            )}

            <p className="mt-3 text-xs text-neutral-500">
              Mismo formato que la Colecta TXT del sistema actual: un pago por línea y, si el pago
              cruza de año, una línea por cada año.
            </p>
          </Card>

          <Card padding="none" className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-neutral-200">
                <thead className="bg-neutral-50">
                  <tr className="text-xs font-medium uppercase tracking-wider text-neutral-500">
                    <th className="px-4 py-3 text-left">Socio</th>
                    <th className="px-4 py-3 text-left">Acuerdo</th>
                    <th className="px-4 py-3 text-left">Nombre</th>
                    <th className="px-4 py-3 text-center">Semana</th>
                    <th className="px-4 py-3 text-right">Monto Bs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 bg-white">
                  {cargando ? (
                    <tr>
                      <td colSpan={5} className="px-6 py-12 text-center">
                        <div className="flex items-center justify-center gap-2 text-neutral-500">
                          <Loader2 className="h-5 w-5 animate-spin" />
                          <span>Generando...</span>
                        </div>
                      </td>
                    </tr>
                  ) : !funeraria || funeraria.filas.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-6 py-12 text-center text-neutral-500">
                        No hay pagos de funeraria en el periodo seleccionado
                      </td>
                    </tr>
                  ) : (
                    funeraria.filas.map((f, i) => (
                      <tr key={`${f.socio}-${i}`} className="hover:bg-neutral-50">
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-sm text-neutral-700">
                          {f.socio}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-sm text-neutral-700">
                          {f.acuerdo || <span className="text-amber-700">sin numero</span>}
                        </td>
                        <td className="px-4 py-2.5 text-sm text-neutral-900">{f.nombre}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-center text-sm tabular-nums text-neutral-700">
                          {f.semana != null ? `${String(f.semana).padStart(2, '0')}${f.ano ? `/${f.ano}` : ''}` : '—'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right text-sm font-medium tabular-nums text-neutral-900">
                          {money(f.monto_bs)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      {/* En esta pestaña el botón Imprimir no hacía nada */}
      {vista === 'funeraria' && vistaPrevia && (
        <PrintableListado
          vistaPrevia
          onCerrarVistaPrevia={() => setVistaPrevia(false)}
          titulo="Pagos de funeraria"
          subtitulo={`Pagos del ${rango}`}
          filtros={[{ label: 'Periodo', value: rango }]}
          resumenes={[
            { label: 'Pagos', value: String(funeraria?.cantidad ?? 0) },
            { label: 'Total Bs', value: money(funeraria?.total_bs ?? 0) },
          ]}
          columnas={['Socio', 'Acuerdo', 'Nombre', 'Semana', 'Monto Bs']}
          columnasMayusculas={['Nombre']}
          filas={(funeraria?.filas ?? []).map((f) => [
            f.socio,
            f.acuerdo || 'Sin número',
            f.nombre,
            f.semana != null ? `${String(f.semana).padStart(2, '0')}${f.ano ? `/${f.ano}` : ''}` : '—',
            money(f.monto_bs),
          ])}
          totales={['TOTAL', '', '', '', money(funeraria?.total_bs ?? 0)]}
        />
      )}

      {/* VISTA: ASIENTO CONTABLE */}
      {vista === 'asiento' && (
        <>
          <Card padding="none" className="overflow-hidden">
            <div className="border-b border-neutral-200 bg-neutral-50 px-5 py-3">
              <h3 className="text-sm font-semibold text-neutral-800">
                Asiento contable del {rango}
              </h3>
              <p className="text-xs text-neutral-500">
                Montos en bolivares · {asiento?.cantidad_colectas ?? 0} colecta(s)
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-neutral-200">
                <thead className="bg-white">
                  <tr className="text-xs font-medium uppercase tracking-wider text-neutral-500">
                    <th className="px-4 py-3 text-left">Cuenta</th>
                    <th className="px-4 py-3 text-left">Nombre</th>
                    <th className="px-4 py-3 text-right">Debe</th>
                    <th className="px-4 py-3 text-right">Haber</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 bg-white">
                  {cargando ? (
                    <tr>
                      <td colSpan={4} className="px-6 py-12 text-center">
                        <Loader2 className="mx-auto h-5 w-5 animate-spin text-neutral-400" />
                      </td>
                    </tr>
                  ) : !asiento || asiento.lineas.length <= 1 ? (
                    <tr>
                      <td colSpan={4} className="px-6 py-12 text-center text-neutral-500">
                        No hay movimientos en el periodo
                      </td>
                    </tr>
                  ) : (
                    asiento.lineas.map((l, i) => (
                      <tr key={`${l.cuenta}-${i}`}>
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-sm text-neutral-900">
                          {l.cuenta || '—'}
                        </td>
                        <td className="px-4 py-3 text-sm text-neutral-700">{l.nombre}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-sm text-neutral-900">
                          {l.debe > 0 ? money(l.debe) : '0,00'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-sm text-neutral-900">
                          {l.haber > 0 ? money(l.haber) : '0,00'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {asiento && asiento.lineas.length > 1 && (
                  <tfoot className="border-t-2 border-neutral-300 bg-neutral-50">
                    <tr>
                      <td colSpan={2} className="px-4 py-3 text-sm font-semibold text-neutral-800">
                        Totales
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-sm font-bold text-neutral-900">
                        {money(asiento.totales.debe)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-sm font-bold text-neutral-900">
                        {money(asiento.totales.haber)}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </Card>

          <p className="text-xs text-neutral-500">
            Los codigos de cuenta se configuran en Parametros del sistema
            (CUENTA_CONTABLE_AHORRO, CUENTA_CONTABLE_FUNERARIA, CUENTA_CONTABLE_SALUD,
            CUENTA_CONTABLE_CAJA). Sin configurar, se usan los del sistema anterior.
          </p>

          <PrintableListado

            vistaPrevia={vistaPrevia}

            onCerrarVistaPrevia={() => setVistaPrevia(false)}
            titulo="Asiento contable de colecta"
            subtitulo={`Periodo ${rango} · montos en bolivares`}
            filtros={[{ label: 'Periodo', value: rango }]}
            resumenes={[
              { label: 'Debe', value: money(asiento?.totales.debe ?? 0) },
              { label: 'Haber', value: money(asiento?.totales.haber ?? 0) },
            ]}
            columnas={['Cuenta', 'Nombre', 'Debe', 'Haber']}
            filas={filasAsiento}
          />
        </>
      )}
    </div>
  )
}
