/**
 * Socios trabajadores de El Triunfo (29/12): lo que tiene cada uno en sus
 * cuentas de ahorro y en el aval de retiro, cuánto de eso está bloqueado por
 * préstamos y cuánto debe. El dinero lo maneja contabilidad: la oficina le
 * pregunta y lo escribe aquí con «Actualizar montos». No pasa por caja.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Loader2, Pencil, Search } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Drawer } from '../ui/Drawer'
import { BotonImprimirListado } from '../print/BotonImprimirListado'
import { getErrorMessage } from '../../services/api'
import * as trabajadoresService from '../../services/trabajadoresService'
import type { MontosTrabajadorTriunfo } from '../../services/trabajadoresService'

const money = (v: number) => v.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** Fecha sin hora (columna DATE): se lee el texto para que la zona no la corra un día */
const dia = (iso: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : null)

const fechaHora = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'
const control =
  'w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100'

/** Saldo grande, bloqueado y disponible chicos */
const Montos = ({ simbolo, m }: { simbolo: string; m: { saldo: number; bloqueado: number; disponible: number } }) => (
  <div className="tabular-nums">
    <p className="font-semibold text-neutral-900">
      {simbolo}
      {money(m.saldo)}
    </p>
    {m.bloqueado > 0 && (
      <p className="text-[11px] text-amber-700">
        bloqueado {simbolo}
        {money(m.bloqueado)}
      </p>
    )}
    <p className="text-[11px] text-emerald-700">
      disponible {simbolo}
      {money(m.disponible)}
    </p>
  </div>
)

interface Props {
  puedeEditar: boolean
  /** Para recargar al volver a la pestaña */
  version?: unknown
}

export const MontosTriunfo = ({ puedeEditar, version }: Props) => {
  const [filas, setFilas] = useState<MontosTrabajadorTriunfo[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [editando, setEditando] = useState<MontosTrabajadorTriunfo | null>(null)

  const cargar = useCallback(async () => {
    setCargando(true)
    try {
      const r = await trabajadoresService.montosTriunfo()
      setFilas(r.data ?? [])
      setError('')
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setCargando(false)
    }
  }, [])
  useEffect(() => {
    void cargar()
  }, [cargar, version])

  const visibles = useMemo(() => {
    const q = busqueda.trim().toUpperCase()
    if (!q) return filas
    return filas.filter((f) => f.codigo_socio.toUpperCase().includes(q) || f.cedula.includes(q) || f.nombre.toUpperCase().includes(q))
  }, [filas, busqueda])

  const total = (f: (x: MontosTrabajadorTriunfo) => number) => visibles.reduce((t, x) => t + f(x), 0)

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="block min-w-[16rem] flex-1 text-sm font-medium text-neutral-700">
            <span className="mb-1.5 block">Buscar</span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
              <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Nombre, cédula o expediente" className={`${control} pl-9`} />
            </div>
          </label>
          <BotonImprimirListado
            disabled={visibles.length === 0}
            preparar={() => ({
              titulo: 'Socios trabajadores de El Triunfo',
              subtitulo: 'Ahorro y aval de retiro según contabilidad',
              filtros: busqueda.trim() ? [{ label: 'Búsqueda', value: busqueda.trim() }] : [],
              columnas: ['Expediente', 'Socio', 'Ingreso', 'Ahorro Bs', 'Bloq. Bs', 'Ahorro $', 'Bloq. $', 'Aval retiro $', 'Aval bloq. $', 'Debe $', 'Actualizado'],
              columnasMayusculas: ['Socio'],
              filas: visibles.map((f) => [
                f.codigo_socio,
                f.nombre,
                dia(f.fecha_ingreso_trabajo) ?? '—',
                money(f.ahorro_bs.saldo),
                money(f.ahorro_bs.bloqueado),
                money(f.ahorro_usd.saldo),
                money(f.ahorro_usd.bloqueado),
                money(f.aval.acumulado_usd),
                money(f.aval.bloqueado_usd),
                money(f.deuda_usd),
                fechaHora(f.actualizado_contabilidad_at ?? f.aval.actualizado_at),
              ]),
              totales: [
                'TOTAL',
                `${visibles.length} trabajador(es)`,
                '',
                money(total((x) => x.ahorro_bs.saldo)),
                money(total((x) => x.ahorro_bs.bloqueado)),
                money(total((x) => x.ahorro_usd.saldo)),
                money(total((x) => x.ahorro_usd.bloqueado)),
                money(total((x) => x.aval.acumulado_usd)),
                money(total((x) => x.aval.bloqueado_usd)),
                money(total((x) => x.deuda_usd)),
                '',
              ],
            })}
          />
        </div>
        <p className="mt-3 text-xs text-neutral-500">
          El ahorro y el aval de retiro de los trabajadores de El Triunfo los lleva contabilidad. Pregunte allá cuánto tiene cada
          uno y escríbalo con «Actualizar montos»: queda en sus cuentas sin pasar por caja.
        </p>
      </Card>

      {error && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          {error}
        </p>
      )}

      <Card padding="none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-neutral-200 bg-neutral-50 text-left text-xs uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-4 py-3">Expediente</th>
                <th className="px-4 py-3">Socio</th>
                <th className="px-4 py-3 text-right">Ahorro Bs</th>
                <th className="px-4 py-3 text-right">Ahorro divisas</th>
                <th className="px-4 py-3 text-right">Aval de retiro</th>
                <th className="px-4 py-3 text-right">Debe en préstamos</th>
                <th className="px-4 py-3">Actualizado</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {visibles.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-neutral-500">
                    {cargando ? (
                      <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                    ) : filas.length === 0 ? (
                      'No hay socios marcados como trabajadores de El Triunfo. Se marcan en Socios.'
                    ) : (
                      'Ninguno coincide con la búsqueda.'
                    )}
                  </td>
                </tr>
              )}
              {visibles.map((f) => (
                <tr key={f.socio_id} className="align-top text-neutral-700">
                  <td className="px-4 py-3 font-mono font-semibold text-primary-700">{f.codigo_socio}</td>
                  <td className="px-4 py-3">
                    <p className="font-medium uppercase text-neutral-900">{f.nombre}</p>
                    <p className="text-xs text-neutral-500">C.I. {f.cedula}</p>
                    <p className="text-xs text-neutral-500">
                      {dia(f.fecha_ingreso_trabajo) ? `Ingresó el ${dia(f.fecha_ingreso_trabajo)}` : 'Sin fecha de ingreso'}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {f.cuentas.some((c) => c.moneda === 'bs') ? <Montos simbolo="Bs " m={f.ahorro_bs} /> : <span className="text-xs text-neutral-400">sin cuenta</span>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {f.cuentas.some((c) => c.moneda === 'usd') ? <Montos simbolo="$" m={f.ahorro_usd} /> : <span className="text-xs text-neutral-400">sin cuenta</span>}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Montos simbolo="$" m={{ saldo: f.aval.acumulado_usd, bloqueado: f.aval.bloqueado_usd, disponible: f.aval.disponible_usd }} />
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {f.deuda_usd > 0 ? (
                      <>
                        <p className="font-semibold text-neutral-900">${money(f.deuda_usd)}</p>
                        <p className="text-[11px] text-neutral-500">{f.prestamos.map((p) => p.numero_prestamo).join(', ')}</p>
                      </>
                    ) : (
                      <span className="text-neutral-400">—</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs text-neutral-500">
                    {fechaHora(f.actualizado_contabilidad_at ?? f.aval.actualizado_at)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {puedeEditar && (
                      <Button size="sm" variant="outline" onClick={() => setEditando(f)}>
                        <Pencil className="h-4 w-4" />
                        Actualizar montos
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <EditarMontos
        trabajador={editando}
        onCerrar={() => setEditando(null)}
        onGuardado={(nuevo) => {
          setFilas((xs) => xs.map((x) => (x.socio_id === nuevo.socio_id ? nuevo : x)))
          setEditando(null)
        }}
      />
    </div>
  )
}

const EditarMontos = ({
  trabajador,
  onCerrar,
  onGuardado,
}: {
  trabajador: MontosTrabajadorTriunfo | null
  onCerrar: () => void
  onGuardado: (t: MontosTrabajadorTriunfo) => void
}) => {
  const [saldos, setSaldos] = useState<Record<number, string>>({})
  const [aval, setAval] = useState('')
  const [nota, setNota] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!trabajador) return
    setSaldos(Object.fromEntries(trabajador.cuentas.map((c) => [c.id, String(c.saldo)])))
    setAval(String(trabajador.aval.acumulado_usd))
    setNota('')
    setError('')
  }, [trabajador])

  if (!trabajador) return null

  const guardar = async () => {
    setGuardando(true)
    setError('')
    try {
      const r = await trabajadoresService.actualizarMontosTriunfo(trabajador.socio_id, {
        cuentas: trabajador.cuentas.map((c) => ({ cuenta_id: c.id, saldo: parseFloat(saldos[c.id] ?? '') || 0 })),
        aval_retiro_usd: aval.trim() === '' ? null : parseFloat(aval) || 0,
        nota: nota.trim() || null,
      })
      onGuardado(r.data)
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Drawer
      open
      onClose={onCerrar}
      title={`Actualizar montos · ${trabajador.codigo_socio}`}
      description={`${trabajador.nombre} · lo que informa contabilidad`}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onCerrar} disabled={guardando}>
            Volver
          </Button>
          <Button onClick={() => void guardar()} isLoading={guardando}>
            Guardar
          </Button>
        </div>
      }
    >
      <div
        className="space-y-5 text-sm"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
            e.preventDefault()
            void guardar()
          }
        }}
      >
        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">
            {error}
          </p>
        )}
        <section>
          <p className="mb-2 font-semibold text-neutral-900">Cuentas de ahorro</p>
          {trabajador.cuentas.length === 0 ? (
            <p className="rounded-lg bg-neutral-50 px-3 py-2 text-neutral-600">No tiene cuentas de ahorro: ábrale una en Ahorro.</p>
          ) : (
            <div className="space-y-3">
              {trabajador.cuentas.map((c) => {
                const simbolo = c.moneda === 'bs' ? 'Bs ' : '$'
                return (
                  <label key={c.id} className="block font-medium text-neutral-700">
                    <span className="mb-1 block">
                      {c.tipo} · {c.numero_cuenta} ({c.moneda === 'bs' ? 'bolívares' : 'divisas'})
                    </span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={saldos[c.id] ?? ''}
                      onChange={(e) => setSaldos((s) => ({ ...s, [c.id]: e.target.value }))}
                      className={control}
                    />
                    <span className="mt-1 block text-xs font-normal text-neutral-500">
                      Hoy: {simbolo}
                      {money(c.saldo)}
                      {c.bloqueado > 0 && ` · bloqueado ${simbolo}${money(c.bloqueado)} por préstamos (no puede quedar por debajo)`}
                    </span>
                  </label>
                )
              })}
            </div>
          )}
        </section>
        <section>
          <label className="block font-medium text-neutral-700">
            <span className="mb-1 block">Aval de retiro (bonificación acumulada, $)</span>
            <input type="number" min={0} step="0.01" value={aval} onChange={(e) => setAval(e.target.value)} className={control} />
            <span className="mt-1 block text-xs font-normal text-neutral-500">
              Hoy: ${money(trabajador.aval.acumulado_usd)}
              {trabajador.aval.bloqueado_usd > 0 && ` · $${money(trabajador.aval.bloqueado_usd)} respaldan préstamos`}
            </span>
          </label>
        </section>
        <label className="block font-medium text-neutral-700">
          <span className="mb-1 block">Nota (opcional)</span>
          <input value={nota} maxLength={200} onChange={(e) => setNota(e.target.value)} placeholder="Ej.: según contabilidad, corte al 31/12" className={control} />
        </label>
        {trabajador.prestamos.length > 0 && (
          <section>
            <p className="mb-2 font-semibold text-neutral-900">Préstamos abiertos</p>
            <ul className="space-y-1 text-neutral-700">
              {trabajador.prestamos.map((p) => (
                <li key={p.numero_prestamo} className="flex justify-between gap-3 rounded bg-neutral-50 px-3 py-1.5">
                  <span>
                    {p.numero_prestamo} · {p.tipo}
                  </span>
                  <span className="tabular-nums">
                    debe ${money(p.saldo_usd)}
                    {p.ahorro_bloqueado_usd > 0 && ` · bloquea $${money(p.ahorro_bloqueado_usd)} de ahorro`}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Drawer>
  )
}
