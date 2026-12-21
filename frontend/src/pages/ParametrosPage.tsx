/**
 * ============================================
 * PAGINA: PARAMETROS DEL SISTEMA
 * ============================================
 * Configuraciones operativas de la cooperativa.
 *
 * La tasa de cambio tiene panel propio porque no es un parametro cualquiera:
 * mueve todo el dinero del sistema (colecta, ahorro, prestamos) y se sincroniza
 * sola desde el BCV. Aca se ve si esta al dia y se puede forzar la actualizacion.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Search,
  Edit2,
  Save,
  X,
  RefreshCw,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  TrendingUp,
  Printer,
} from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Badge } from '../components/ui/Badge'
import { PrintableListado } from '../components/print/PrintableListado'
import * as parametrosService from '../services/parametrosService'
import type { EstadoTasa, Parametro } from '../services/parametrosService'
import { getErrorMessage } from '../services/api'
import { formatearFechaCorta } from '../utils/formatters'
import { usePermissions } from '../store/authStore'

const controlClass =
  'w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-900 outline-none transition-all focus:border-primary-500 focus:ring-2 focus:ring-primary-100'

const money = (v: number | string | null | undefined, dec = 4): string =>
  Number(v ?? 0).toLocaleString('es-VE', { minimumFractionDigits: dec, maximumFractionDigits: dec })

const fechaHora = (iso: string | null): string =>
  iso ? new Date(iso).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' }) : '—'

/** Tasa que la cooperativa escribe cada semana para cobrar los servicios (17/12) */
const CLAVE_TASA_SEMANAL = 'TASA_SEMANAL_USD_BS'

export const ParametrosPage = () => {
  // Toda impresion pasa por la vista previa (pedido de la cooperativa, 16/11)
  const [vistaPrevia, setVistaPrevia] = useState(false)
  const { hasPermission } = usePermissions()
  const puedeEditar = hasPermission('parametros', 'update')

  const [parametros, setParametros] = useState<Parametro[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [busqueda, setBusqueda] = useState('')

  const [editando, setEditando] = useState<number | null>(null)
  const [valorEditado, setValorEditado] = useState('')
  const [guardando, setGuardando] = useState(false)

  const [tasa, setTasa] = useState<EstadoTasa | null>(null)
  const [cargandoTasa, setCargandoTasa] = useState(true)
  const [sincronizando, setSincronizando] = useState(false)
  const [avisoTasa, setAvisoTasa] = useState<{ tipo: 'ok' | 'aviso'; texto: string } | null>(null)

  const cargar = useCallback(async () => {
    setCargando(true)
    setError('')
    try {
      const r = await parametrosService.obtenerParametros()
      if (r.success) setParametros(r.data)
    } catch (err) {
      setError(getErrorMessage(err) || 'Error al cargar los parametros')
    } finally {
      setCargando(false)
    }
  }, [])

  const cargarTasa = useCallback(async () => {
    setCargandoTasa(true)
    try {
      const r = await parametrosService.obtenerEstadoTasa()
      if (r.success) setTasa(r.data)
    } catch {
      // El panel de tasa es informativo; su fallo no bloquea la pantalla
    } finally {
      setCargandoTasa(false)
    }
  }, [])

  useEffect(() => {
    void cargar()
    void cargarTasa()
  }, [cargar, cargarTasa])

  const sincronizar = async (forzar = false) => {
    setSincronizando(true)
    setAvisoTasa(null)
    try {
      const r = await parametrosService.sincronizarTasa(forzar)
      if (r.success) {
        setAvisoTasa({ tipo: r.data.aplicada ? 'ok' : 'aviso', texto: r.data.motivo })
        await Promise.all([cargarTasa(), cargar()])
      }
    } catch (err) {
      setAvisoTasa({ tipo: 'aviso', texto: getErrorMessage(err) || 'Error al sincronizar' })
    } finally {
      setSincronizando(false)
    }
  }

  const guardar = async (id: number) => {
    setGuardando(true)
    try {
      const r = await parametrosService.actualizarParametro(id, { valor: valorEditado })
      if (!r.success) throw new Error('No fue posible guardar')
      setEditando(null)
      await cargar()
      await cargarTasa()
    } catch (err) {
      window.alert(getErrorMessage(err) || 'Error al guardar el parametro')
    } finally {
      setGuardando(false)
    }
  }

  const filtrados = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    if (!q) return parametros
    return parametros.filter(
      (p) =>
        p.clave.toLowerCase().includes(q) ||
        p.valor.toLowerCase().includes(q) ||
        (p.descripcion ?? '').toLowerCase().includes(q)
    )
  }, [parametros, busqueda])

  const parametroSemanal = parametros.find((p) => p.clave === CLAVE_TASA_SEMANAL)
  const tasaSemanal = Number(parametroSemanal?.valor ?? 0) || 0

  const filasImpresion = filtrados.map((p) => [
    p.clave,
    p.valor,
    p.descripcion || '-',
    p.tipo_dato,
    formatearFechaCorta(p.updated_at),
  ])

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold text-neutral-900">Parametros del sistema</h1>
          <p className="mt-1 text-sm text-neutral-600">
            Configuraciones operativas de la cooperativa.
          </p>
        </div>
        <Button variant="outline" onClick={() => setVistaPrevia(true)}>
          <Printer className="h-4 w-4" />
          Imprimir
        </Button>
      </div>

      {/* ================= TASA DE CAMBIO ================= */}
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-primary-100">
              <TrendingUp className="h-5 w-5 text-primary-600" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                Tasa de cambio BCV (del día)
              </p>
              {cargandoTasa ? (
                <Loader2 className="mt-2 h-5 w-5 animate-spin text-neutral-400" />
              ) : (
                <>
                  <p className="mt-1 text-3xl font-bold text-neutral-900">
                    {money(tasa?.vigente)} <span className="text-lg font-normal text-neutral-500">Bs/USD</span>
                  </p>
                  <p className="mt-1 text-sm text-neutral-500">
                    Actualizada {fechaHora(tasa?.actualizada_el ?? null)}
                  </p>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-col items-end gap-2">
            {puedeEditar && (
              <Button onClick={() => void sincronizar(false)} disabled={sincronizando}>
                {sincronizando ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                Sincronizar ahora
              </Button>
            )}
            <p className="text-xs text-neutral-500">Se sincroniza sola cada 6 horas</p>
          </div>
        </div>

        {/* Comparacion con la fuente en vivo */}
        {tasa?.en_vivo && (
          <div
            className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 ${
              tasa.desactualizada
                ? 'border-amber-200 bg-amber-50'
                : 'border-emerald-200 bg-emerald-50'
            }`}
          >
            <div className="flex items-start gap-2">
              {tasa.desactualizada ? (
                <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0 text-amber-600" />
              ) : (
                <CheckCircle2 className="mt-0.5 h-5 w-5 flex-shrink-0 text-emerald-600" />
              )}
              <div>
                <p
                  className={`text-sm font-medium ${
                    tasa.desactualizada ? 'text-amber-900' : 'text-emerald-900'
                  }`}
                >
                  {tasa.desactualizada
                    ? `La fuente reporta ${money(tasa.en_vivo.tasa)} — difiere ${tasa.diferencia_porcentaje}%`
                    : 'La tasa esta al dia con la fuente'}
                </p>
                <p
                  className={`text-xs ${tasa.desactualizada ? 'text-amber-800' : 'text-emerald-800'}`}
                >
                  {tasa.en_vivo.fuente}
                  {tasa.en_vivo.fecha_valor && ` · fecha valor ${tasa.en_vivo.fecha_valor}`}
                </p>
              </div>
            </div>
          </div>
        )}

        {avisoTasa && (
          <div
            className={`mt-3 rounded-lg border px-4 py-3 text-sm ${
              avisoTasa.tipo === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-amber-200 bg-amber-50 text-amber-800'
            }`}
          >
            <p>{avisoTasa.texto}</p>
            {/* Si la salvaguarda del 15% freno el cambio, se ofrece forzarlo */}
            {avisoTasa.tipo === 'aviso' && avisoTasa.texto.includes('varia') && puedeEditar && (
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => void sincronizar(true)}
                disabled={sincronizando}
              >
                Confirmar y aplicar de todos modos
              </Button>
            )}
          </div>
        )}

        {/* Ultimos cambios */}
        {tasa && tasa.historico.length > 0 && (
          <div className="mt-4 border-t border-neutral-200 pt-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
              Ultimos cambios
            </p>
            <div className="flex flex-wrap gap-2">
              {tasa.historico.slice(0, 6).map((h, i) => (
                <span
                  key={i}
                  className="rounded-full bg-neutral-100 px-3 py-1 text-xs text-neutral-700"
                >
                  {money(h.tasa, 2)} · {formatearFechaCorta(h.created_at)}
                </span>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* ================= TASA DE LA SEMANA ================= */}
      <TasaSemanal
        parametro={parametroSemanal}
        tasaDia={Number(tasa?.vigente ?? 0)}
        puedeEditar={puedeEditar}
        onGuardado={() => void cargar()}
      />

      {/* ================= COBRO SEMANAL ================= */}
      <CobroSemanal
        parametros={parametros}
        tasa={tasaSemanal > 0 ? tasaSemanal : Number(tasa?.vigente ?? 0)}
        puedeEditar={puedeEditar}
        onGuardado={() => void cargar()}
      />

      {/* ================= BUSQUEDA ================= */}
      <Card className="p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por clave, valor o descripcion..."
            className="w-full rounded-xl border border-neutral-200 bg-white py-2.5 pl-10 pr-3 text-sm outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
          />
        </div>
      </Card>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* ================= TABLA ================= */}
      <Card padding="none" className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-neutral-200">
            <thead className="bg-neutral-50">
              <tr className="text-xs font-medium uppercase tracking-wider text-neutral-500">
                <th className="px-4 py-3 text-left">Clave</th>
                <th className="px-4 py-3 text-left">Valor</th>
                <th className="px-4 py-3 text-left">Descripcion</th>
                <th className="px-4 py-3 text-center">Tipo</th>
                <th className="px-4 py-3 text-left">Actualizado</th>
                <th className="px-2 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 bg-white">
              {cargando ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center">
                    <div className="flex items-center justify-center gap-2 text-neutral-500">
                      <Loader2 className="h-5 w-5 animate-spin" />
                      <span>Cargando parametros...</span>
                    </div>
                  </td>
                </tr>
              ) : filtrados.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-12 text-center text-neutral-500">
                    {parametros.length === 0
                      ? 'No hay parametros registrados'
                      : 'Ninguno coincide con la busqueda'}
                  </td>
                </tr>
              ) : (
                filtrados.map((p) => {
                  const enEdicion = editando === p.id
                  return (
                    <tr key={p.id} className="transition-colors hover:bg-primary-50/40">
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className="font-mono text-sm font-semibold text-neutral-900">
                          {p.clave}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {enEdicion ? (
                          <input
                            value={valorEditado}
                            onChange={(e) => setValorEditado(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && void guardar(p.id)}
                            autoFocus
                            className={controlClass}
                          />
                        ) : (
                          <span className="font-mono text-sm text-neutral-900">{p.valor}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-sm text-neutral-600">{p.descripcion || '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-center">
                        <Badge variant="neutral">{p.tipo_dato}</Badge>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-sm text-neutral-500">
                        {formatearFechaCorta(p.updated_at)}
                      </td>
                      <td className="whitespace-nowrap px-2 py-3 text-right">
                        {puedeEditar &&
                          (enEdicion ? (
                            <div className="flex justify-end gap-1">
                              <button
                                onClick={() => void guardar(p.id)}
                                disabled={guardando}
                                className="rounded-lg p-2 text-emerald-600 transition hover:bg-emerald-50"
                                title="Guardar"
                              >
                                {guardando ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Save className="h-4 w-4" />
                                )}
                              </button>
                              <button
                                onClick={() => setEditando(null)}
                                className="rounded-lg p-2 text-neutral-500 transition hover:bg-neutral-100"
                                title="Cancelar"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => {
                                setEditando(p.id)
                                setValorEditado(p.valor)
                              }}
                              className="rounded-lg p-2 text-neutral-500 transition hover:bg-neutral-100 hover:text-primary-600"
                              title="Editar"
                            >
                              <Edit2 className="h-4 w-4" />
                            </button>
                          ))}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <PrintableListado

        vistaPrevia={vistaPrevia}

        onCerrarVistaPrevia={() => setVistaPrevia(false)}
        titulo="Parametros del sistema"
        subtitulo="Configuraciones operativas"
        filtros={[{ label: 'Busqueda', value: busqueda || 'Sin busqueda' }]}
        resumenes={[
          { label: 'Parametros', value: String(filtrados.length) },
          { label: 'Tasa vigente', value: money(tasa?.vigente, 2) },
        ]}
        columnas={['Clave', 'Valor', 'Descripcion', 'Tipo', 'Actualizado']}
        filas={filasImpresion}
      />
    </div>
  )
}

/**
 * Tasa de la semana (17/12).
 *
 * La cooperativa la escribe, normalmente los lunes, y con ella se cobran ahorro,
 * funeraria, salud y salud por feria. No vence: vale hasta que escriban otra. El
 * resto de los movimientos sigue con la tasa del día, que se sincroniza sola.
 */
const TasaSemanal = ({
  parametro,
  tasaDia,
  puedeEditar,
  onGuardado,
}: {
  parametro: Parametro | undefined
  tasaDia: number
  puedeEditar: boolean
  onGuardado: () => void
}) => {
  const [escrito, setEscrito] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)

  if (!parametro) return null

  const vigente = Number(parametro.valor) || 0
  const nueva = Number(escrito ?? '')
  const valida = escrito !== null && Number.isFinite(nueva) && nueva > 0

  const guardar = async () => {
    if (!valida || guardando) return
    // Un dígito de más o de menos cobraría mal a todos los socios
    const variacion = tasaDia > 0 ? Math.abs(nueva - tasaDia) / tasaDia : 0
    if (
      variacion > 0.15 &&
      !window.confirm(
        `La tasa ${money(nueva)} se aleja ${Math.round(variacion * 100)}% de la del día (${money(tasaDia)}). ¿Guardarla?`
      )
    )
      return

    setGuardando(true)
    setAviso(null)
    try {
      const r = await parametrosService.actualizarParametro(parametro.id, { valor: String(nueva) })
      if (!r.success) throw new Error('No fue posible guardar la tasa')
      setEscrito(null)
      setAviso({ tipo: 'ok', texto: 'Tasa de la semana guardada: vale desde el próximo cobro.' })
      onGuardado()
    } catch (err) {
      setAviso({ tipo: 'error', texto: getErrorMessage(err) || 'No fue posible guardar la tasa' })
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Tasa de la semana</p>
          {vigente > 0 ? (
            <>
              <p className="mt-1 text-3xl font-bold text-neutral-900">
                {money(vigente)} <span className="text-lg font-normal text-neutral-500">Bs/USD</span>
              </p>
              <p className="mt-1 text-sm text-neutral-500">Cargada {fechaHora(parametro.updated_at)}</p>
            </>
          ) : (
            <p className="mt-1 text-sm font-medium text-amber-700">
              Sin cargar: por ahora se cobra con la tasa del día.
            </p>
          )}
          <p className="mt-2 text-sm text-neutral-600">
            Con ella se cobran ahorro, funeraria, salud y salud por feria. Vale hasta que se escriba otra.
            Préstamos y demás movimientos usan la tasa del día.
          </p>
        </div>
        {puedeEditar && (
          <div className="flex items-end gap-2">
            <label className="text-xs font-medium text-neutral-600">
              <span className="mb-1 block">Nueva tasa (Bs/USD)</span>
              <input
                type="number"
                min={0}
                step="0.0001"
                value={escrito ?? ''}
                onChange={(e) => setEscrito(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void guardar()}
                placeholder={tasaDia > 0 ? String(tasaDia) : ''}
                className={`${controlClass} max-w-[10rem] text-right tabular-nums`}
              />
            </label>
            <Button onClick={() => void guardar()} disabled={!valida || guardando}>
              {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Guardar
            </Button>
          </div>
        )}
      </div>
      {aviso && (
        <p
          className={`mt-3 rounded-lg border px-3 py-2 text-sm ${
            aviso.tipo === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {aviso.texto}
        </p>
      )}
    </Card>
  )
}

/**
 * Cobro semanal por socio, desglosado (pedido del 15/12).
 *
 * Lo que paga el socio cada semana por funeraria y salud lo fijan esas
 * entidades y cambia seguido. Las tarifas ya eran parámetros, pero sueltas en
 * la tabla con su clave técnica: aquí se ven juntas, en $ y en Bs a la tasa de
 * la semana, con el total que suman. Colecta las lee al cobrar, así que un cambio
 * vale desde el próximo cobro.
 */
const RENGLONES_COBRO = [
  { clave: 'TARIFA_AHORRO_SEMANAL_USD', nombre: 'Ahorro obligatorio' },
  { clave: 'TARIFA_FUNERARIA_SEMANAL_USD', nombre: 'Funeraria' },
  { clave: 'TARIFA_SALUD_SEMANAL_USD', nombre: 'Salud' },
] as const

const CobroSemanal = ({
  parametros,
  tasa,
  puedeEditar,
  onGuardado,
}: {
  parametros: Parametro[]
  tasa: number
  puedeEditar: boolean
  onGuardado: () => void
}) => {
  const [borrador, setBorrador] = useState<Record<string, string>>({})
  const [guardando, setGuardando] = useState(false)
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null)

  const renglones = RENGLONES_COBRO.map((r) => {
    const parametro = parametros.find((p) => p.clave === r.clave)
    const guardado = Number(parametro?.valor ?? 0) || 0
    const escrito = borrador[r.clave]
    const usd = escrito !== undefined ? Number(escrito.replace(',', '.')) || 0 : guardado
    return { ...r, parametro, guardado, escrito, usd }
  })
  const totalUsd = renglones.reduce((a, r) => a + r.usd, 0)
  const cambiados = renglones.filter((r) => r.escrito !== undefined && Math.abs(r.usd - r.guardado) > 0.00001)
  const invalido = renglones.some(
    (r) => r.escrito !== undefined && (r.escrito.trim() === '' || !Number.isFinite(Number(r.escrito.replace(',', '.'))) || r.usd < 0)
  )

  const guardar = async () => {
    setGuardando(true)
    setAviso(null)
    try {
      for (const r of cambiados) {
        if (!r.parametro) continue
        await parametrosService.actualizarParametro(r.parametro.id, { valor: String(r.usd) })
      }
      setBorrador({})
      setAviso({ tipo: 'ok', texto: 'Tarifas guardadas: valen desde el próximo cobro de Colecta.' })
      onGuardado()
    } catch (err) {
      setAviso({ tipo: 'error', texto: getErrorMessage(err) || 'No fue posible guardar las tarifas' })
    } finally {
      setGuardando(false)
    }
  }

  if (parametros.length === 0) return null

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Cobro semanal por socio</p>
          <p className="mt-1 text-sm text-neutral-600">
            Lo que paga el socio cada semana, por servicio. Funeraria y salud se cobran por cada acuerdo que tenga.
          </p>
        </div>
        {puedeEditar && cambiados.length > 0 && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setBorrador({})} disabled={guardando}>
              <X className="h-4 w-4" />
              Descartar
            </Button>
            <Button size="sm" onClick={() => void guardar()} disabled={guardando || invalido}>
              {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Guardar
            </Button>
          </div>
        )}
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-neutral-200 text-xs uppercase tracking-wide text-neutral-500">
              <th className="py-2 pr-4 text-left font-medium">Servicio</th>
              <th className="py-2 pr-4 text-right font-medium">USD por semana</th>
              <th className="py-2 text-right font-medium">Bs a la tasa de la semana</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {renglones.map((r) => (
              <tr key={r.clave}>
                <td className="py-2 pr-4 text-neutral-800">{r.nombre}</td>
                <td className="py-2 pr-4 text-right">
                  {puedeEditar && r.parametro ? (
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={r.escrito ?? String(r.guardado)}
                      onChange={(e) => setBorrador((b) => ({ ...b, [r.clave]: e.target.value }))}
                      className={`${controlClass} ml-auto max-w-[8rem] text-right tabular-nums`}
                    />
                  ) : (
                    <span className="tabular-nums">{money(r.usd, 2)}</span>
                  )}
                </td>
                <td className="py-2 text-right tabular-nums text-neutral-700">{money(r.usd * tasa, 2)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-neutral-300 font-semibold text-neutral-900">
              <td className="py-2 pr-4">Total por semana</td>
              <td className="py-2 pr-4 text-right tabular-nums">$ {money(totalUsd, 2)}</td>
              <td className="py-2 text-right tabular-nums">{money(totalUsd * tasa, 2)} Bs</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="mt-2 text-xs text-neutral-500">
        Total de un socio con un acuerdo de funeraria y uno de salud, a {money(tasa, 4)} Bs/USD.
      </p>

      {aviso && (
        <p
          className={`mt-3 rounded-lg border px-3 py-2 text-sm ${
            aviso.tipo === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {aviso.texto}
        </p>
      )}
    </Card>
  )
}
