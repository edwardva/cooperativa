/**
 * Historial de pagos masivos: por día, semana, mes o fechas, por feria, estado
 * y texto. Se vuelve a pedir cada vez que se muestra (`version`), para que lo
 * recién registrado siempre esté (observación del 20/12).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { FiltroFechas } from '../ui/FiltroFechas'
import { BotonImprimirListado, type HojaListado } from '../print/BotonImprimirListado'
import { getErrorMessage } from '../../services/api'
import * as colectaService from '../../services/colectaService'
import type { PagoMasivoResumen } from '../../services/colectaService'
import type { Ubicacion } from '../../services/feriasService'
import { todasLasPaginas } from '../../utils/todasLasPaginas'
import { textoRango } from '../../utils/rangoFechas'
import { DetallePagoMasivo } from './DetallePagoMasivo'
import { dia, diaYHora, money, semanaYFecha } from './pagoMasivoComun'

const control =
  'w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100'

const ESTADOS = [
  { value: '', label: 'Todos' },
  { value: 'vigente', label: 'Vigentes' },
  { value: 'por_cobrar', label: 'Por cobrar' },
  { value: 'sin_referencia', label: 'Sin referencia' },
  { value: 'reversado', label: 'Reversados' },
]

const textoEstado = (p: PagoMasivoResumen) =>
  p.reversado ? 'Reversado' : p.por_cobrar ? 'Por cobrar' : p.colectas_reversadas > 0 ? `${p.colectas_reversadas} cobro(s) reversado(s)` : 'Vigente'

interface Props {
  ubicaciones: Ubicacion[]
  version: string
  puedeEditar: boolean
  puedeReversar: boolean
  onCambio: () => void
}

type Totales = Awaited<ReturnType<typeof colectaService.listarPagosMasivosFeria>>['totales']

export const HistorialPagosMasivos = ({ ubicaciones, version, puedeEditar, puedeReversar, onCambio }: Props) => {
  const [f, setF] = useState({ ubicacion: '', estado: '', busqueda: '', desde: '', hasta: '' })
  const [aplicada, setAplicada] = useState('')
  const [pagina, setPagina] = useState(1)
  const [pagos, setPagos] = useState<PagoMasivoResumen[]>([])
  const [totales, setTotales] = useState<Totales | null>(null)
  const [meta, setMeta] = useState({ total: 0, totalPages: 1 })
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [abierto, setAbierto] = useState<number | null>(null)

  const cambiar = (parte: Partial<typeof f>) => {
    setF((x) => ({ ...x, ...parte }))
    setPagina(1)
  }
  // Busca al dejar de escribir, o enseguida con Enter
  useEffect(() => {
    const espera = setTimeout(() => setAplicada(f.busqueda.trim()), 350)
    return () => clearTimeout(espera)
  }, [f.busqueda])

  const parametros = useCallback(
    () => ({
      ubicacion_id: f.ubicacion ? Number(f.ubicacion) : undefined,
      estado: f.estado || undefined,
      desde: f.desde || undefined,
      hasta: f.hasta || undefined,
      busqueda: aplicada || undefined,
    }),
    [f.ubicacion, f.estado, f.desde, f.hasta, aplicada]
  )

  const pedido = useRef(0)
  const cargar = useCallback(async () => {
    const este = ++pedido.current
    setCargando(true)
    try {
      const r = await colectaService.listarPagosMasivosFeria({ ...parametros(), page: pagina, limit: 20 })
      if (este !== pedido.current) return
      setPagos(r.data ?? [])
      setTotales(r.totales)
      setMeta(r.meta)
      setError('')
    } catch (e) {
      if (este === pedido.current) setError(getErrorMessage(e))
    } finally {
      if (este === pedido.current) setCargando(false)
    }
  }, [parametros, pagina])
  useEffect(() => {
    void cargar()
  }, [cargar, version])

  const preparar = async (): Promise<HojaListado> => {
    let suma = totales
    const todos = await todasLasPaginas(async (page) => {
      const r = await colectaService.listarPagosMasivosFeria({ ...parametros(), page, limit: 100 })
      suma = r.totales
      return { data: r.data ?? [], meta: r.meta }
    })
    const feria = ubicaciones.find((u) => String(u.id) === f.ubicacion)
    return {
      titulo: 'Historial de pagos masivos de salud',
      subtitulo: `Registrados: ${textoRango(f)}`,
      filtros: [
        { label: 'Fechas', value: textoRango(f) },
        { label: 'Feria', value: feria ? feria.direccion?.trim() || feria.nombre : 'Todas' },
        { label: 'Estado', value: ESTADOS.find((e) => e.value === f.estado)!.label },
        ...(aplicada ? [{ label: 'Búsqueda', value: aplicada }] : []),
      ],
      resumenes: [
        { label: 'Pagos vigentes', value: String(suma?.pagos ?? 0) },
        { label: 'Socios pagados', value: String(suma?.socios ?? 0) },
        { label: 'Total Bs', value: money(suma?.calculado_bs) },
        { label: 'Total $', value: money(suma?.calculado_usd) },
        { label: 'Por cobrar Bs', value: money(suma?.por_cobrar_bs) },
      ],
      columnas: ['N°', 'Registrado', 'Feria', 'Pagado hasta', 'Socios', 'Total Bs', 'Recibido Bs', 'Fecha de pago', 'Referencia', 'Estado'],
      filas: todos.map((p) => [
        String(p.id),
        diaYHora(p.created_at),
        p.feria,
        semanaYFecha(p.semana, p.hasta_fecha),
        String(p.cantidad_socios),
        money(p.monto_calculado_bs),
        money(p.monto_recibido_bs),
        dia(p.fecha_pago),
        p.por_cobrar ? 'Por cobrar' : (p.documento ?? 'Pendiente'),
        textoEstado(p),
      ]),
      nota: 'Los totales no incluyen lo reversado.',
    }
  }

  return (
    <div className="space-y-5">
      <Card className="space-y-4 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="text-sm font-medium text-neutral-700">
            <span className="mb-1.5 block">Buscar</span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
              <input
                value={f.busqueda}
                onChange={(e) => cambiar({ busqueda: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && setAplicada(f.busqueda.trim())}
                placeholder="Referencia, expediente, cédula o socio"
                className={`${control} pl-9`}
              />
            </div>
          </label>
          <label className="text-sm font-medium text-neutral-700">
            <span className="mb-1.5 block">Feria</span>
            <select value={f.ubicacion} onChange={(e) => cambiar({ ubicacion: e.target.value })} className={control}>
              <option value="">Todas</option>
              {ubicaciones.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.codigo} · {u.direccion?.trim() || u.nombre}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm font-medium text-neutral-700">
            <span className="mb-1.5 block">Estado</span>
            <select value={f.estado} onChange={(e) => cambiar({ estado: e.target.value })} className={control}>
              {ESTADOS.map((e) => (
                <option key={e.value} value={e.value}>
                  {e.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <FiltroFechas valor={f} onCambiar={cambiar} etiqueta="Registrado" permiteTodas />
          <BotonImprimirListado disabled={meta.total === 0} preparar={preparar} />
        </div>
      </Card>

      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      )}

      {totales && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {(
            [
              ['Pagos vigentes', String(totales.pagos), ''],
              ['Socios pagados', String(totales.socios), ''],
              ['Total calculado', `Bs ${money(totales.calculado_bs)}`, `$${money(totales.calculado_usd)}`],
              ['Total recibido', `Bs ${money(totales.recibido_bs)}`, ''],
              ['Por cobrar', `Bs ${money(totales.por_cobrar_bs)}`, `$${money(totales.por_cobrar_usd)}`],
            ] as const
          ).map(([t, v, verde]) => (
            <Card key={t} className="p-3">
              <p className="text-xs text-neutral-500">{t}</p>
              <p className="text-lg font-semibold text-neutral-900">{v}</p>
              {verde && <p className="text-xs text-emerald-600">{verde}</p>}
            </Card>
          ))}
        </div>
      )}

      <Card padding="none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs uppercase text-neutral-500">
              <tr>
                <th className="px-4 py-2">N°</th>
                <th className="px-4 py-2">Registrado</th>
                <th className="px-4 py-2">Feria</th>
                <th className="px-4 py-2">Pagado hasta</th>
                <th className="px-4 py-2 text-right">Socios</th>
                <th className="px-4 py-2 text-right">Total Bs</th>
                <th className="px-4 py-2">Referencia</th>
                <th className="px-4 py-2">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {pagos.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-neutral-500">
                    {cargando ? <Loader2 className="mx-auto h-5 w-5 animate-spin" /> : 'No hay pagos masivos con estos filtros.'}
                  </td>
                </tr>
              )}
              {pagos.map((p) => (
                <tr
                  key={p.id}
                  tabIndex={0}
                  title="Clic para ver el detalle, el recibo, la referencia o reversarlo"
                  onClick={() => setAbierto(p.id)}
                  onKeyDown={(e) => e.key === 'Enter' && setAbierto(p.id)}
                  className={`cursor-pointer hover:bg-primary-50/40 focus:bg-primary-50/40 focus:outline-none ${p.reversado ? 'text-neutral-400' : 'text-neutral-700'}`}
                >
                  <td className="px-4 py-2 font-mono">{p.id}</td>
                  <td className="whitespace-nowrap px-4 py-2">{diaYHora(p.created_at)}</td>
                  <td className="px-4 py-2">{p.feria}</td>
                  <td className="whitespace-nowrap px-4 py-2">{semanaYFecha(p.semana, p.hasta_fecha)}</td>
                  <td className="px-4 py-2 text-right">{p.cantidad_socios}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-right">
                    {money(p.monto_calculado_bs)}
                    <span className="block text-xs text-emerald-600">${money(p.monto_calculado_usd)}</span>
                  </td>
                  <td className="px-4 py-2">{p.documento ?? (p.por_cobrar ? '—' : <Badge variant="warning">Pendiente</Badge>)}</td>
                  <td className="px-4 py-2">
                    <Badge variant={p.reversado ? 'error' : p.por_cobrar || p.colectas_reversadas > 0 ? 'warning' : 'success'}>{textoEstado(p)}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 px-4 py-3 text-sm text-neutral-600">
          <span>{meta.total} pago(s)</span>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={pagina <= 1} onClick={() => setPagina((p) => p - 1)}>
              Anterior
            </Button>
            <span>
              Página {pagina} de {meta.totalPages}
            </span>
            <Button variant="outline" size="sm" disabled={pagina >= meta.totalPages} onClick={() => setPagina((p) => p + 1)}>
              Siguiente
            </Button>
          </div>
        </div>
      </Card>

      <DetallePagoMasivo
        id={abierto}
        puedeEditar={puedeEditar}
        puedeReversar={puedeReversar}
        onCerrar={() => setAbierto(null)}
        onCambio={() => {
          onCambio()
          void cargar()
        }}
      />
    </div>
  )
}
