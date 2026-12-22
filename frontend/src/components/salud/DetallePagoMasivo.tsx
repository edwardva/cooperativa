/**
 * Un pago masivo ya hecho: recibo, lista de socios, la referencia que llega
 * después y el reverso completo (20/12).
 */
import { useEffect, useState } from 'react'
import { AlertTriangle, Loader2, Receipt, Save, Undo2 } from 'lucide-react'
import { Drawer } from '../ui/Drawer'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { BotonImprimirListado } from '../print/BotonImprimirListado'
import { getErrorMessage } from '../../services/api'
import * as colectaService from '../../services/colectaService'
import type { PagoMasivoDetalle } from '../../services/colectaService'
import { AVISO_SOLO_DEL_DIA, esReversableHoy } from '../../utils/reversoDelDia'
import { PrintableReciboPagoMasivo } from './PrintableReciboPagoMasivo'
import { dia, diaYHora, hoyISO, money, semanaYFecha } from './pagoMasivoComun'

const control =
  'w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100'

interface Props {
  id: number | null
  puedeEditar: boolean
  puedeReversar: boolean
  onCerrar: () => void
  onCambio: () => void
}

export const DetallePagoMasivo = ({ id, puedeEditar, puedeReversar, onCerrar, onCambio }: Props) => {
  const [pago, setPago] = useState<PagoMasivoDetalle | null>(null)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [recibo, setRecibo] = useState(false)
  const [referencia, setReferencia] = useState('')
  const [fecha, setFecha] = useState('')
  const [motivo, setMotivo] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [recibido, setRecibido] = useState('')
  const [aceptar, setAceptar] = useState(false)

  const poner = (p: PagoMasivoDetalle) => {
    setPago(p)
    setReferencia(p.documento ?? '')
    setFecha(p.por_cobrar ? hoyISO() : p.fecha_pago.slice(0, 10))
    setRecibido(p.por_cobrar ? String(p.vigente_bs) : '')
    setAceptar(false)
  }

  useEffect(() => {
    setPago(null)
    setError('')
    setAviso('')
    setMotivo(null)
    setRecibo(false)
    if (id === null) return
    let vigente = true
    colectaService
      .obtenerPagoMasivoFeria(id)
      .then((r) => vigente && poner(r.data!))
      .catch((e) => vigente && setError(getErrorMessage(e)))
    return () => {
      vigente = false
    }
  }, [id])

  const hacer = async (accion: () => Promise<{ data?: PagoMasivoDetalle }>, listo: string) => {
    setOcupado(true)
    setError('')
    setAviso('')
    try {
      poner((await accion()).data!)
      setAviso(listo)
      setMotivo(null)
      onCambio()
    } catch (e) {
      setError(getErrorMessage(e))
    } finally {
      setOcupado(false)
    }
  }

  const guardarReferencia = () => {
    if (!pago || ocupado || !referencia.trim()) return
    void hacer(
      () => colectaService.guardarReferenciaPagoMasivo(pago.id, { documento: referencia.trim(), fecha_pago: fecha || undefined }),
      'Referencia guardada'
    )
  }
  const diferencia = pago ? Math.round((Number(recibido || 0) - pago.vigente_bs) * 100) / 100 : 0
  const hayDiferencia = Math.abs(diferencia) > 0.009
  const cobrar = () => {
    if (!pago || ocupado) return
    if (!(Number(recibido) > 0)) return setError('Indique el monto recibido')
    if (hayDiferencia && !aceptar) return setError('El monto no coincide con lo pendiente: marque que acepta la diferencia')
    void hacer(
      () =>
        colectaService.cobrarPagoMasivoFeria(pago.id, {
          documento: referencia.trim() || null,
          fecha_pago: fecha,
          monto_recibido_bs: Number(recibido),
          aceptar_diferencia: aceptar,
        }),
      'Cobro registrado: el pago ya no está pendiente'
    )
  }
  const reversar = () => {
    if (!pago || ocupado || motivo === null) return
    if (motivo.trim().length < 5) return setError('Explique el motivo del reverso (mínimo 5 caracteres)')
    void hacer(
      () => colectaService.reversarPagoMasivoFeria(pago.id, motivo.trim()),
      'Pago reversado: los socios volvieron a la semana que tenían antes'
    )
  }

  const esDeHoy = esReversableHoy(pago?.created_at)
  const cambioReferencia = !!pago && (referencia.trim() !== (pago.documento ?? '') || fecha !== pago.fecha_pago.slice(0, 10))

  return (
    <>
      <Drawer
        open={id !== null}
        onClose={onCerrar}
        title={pago ? `Pago masivo N° ${pago.id}` : 'Pago masivo'}
        description={pago ? `${pago.ubicacion} · registrado ${diaYHora(pago.created_at)} por ${pago.usuario}` : undefined}
        width="xl"
      >
        {error && (
          <p role="alert" className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
            {error}
          </p>
        )}
        {aviso && (
          <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            {aviso}
          </p>
        )}
        {!pago && !error && <Loader2 className="mx-auto h-6 w-6 animate-spin text-neutral-400" />}
        {pago && (
          <div className="space-y-5 text-sm">
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => setRecibo(true)}>
                <Receipt className="h-4 w-4" />
                Imprimir recibo
              </Button>
              <BotonImprimirListado
                texto="Imprimir lista de socios"
                preparar={() => ({
                  titulo: 'Pago masivo de salud',
                  subtitulo: `Pago N° ${pago.id} · registrado ${diaYHora(pago.created_at)}${pago.reversado ? ' · REVERSADO' : ''}`,
                  tituloFiltros: 'Datos del pago',
                  filtros: [
                    { label: 'Ubicación', value: pago.feria },
                    { label: 'Hasta', value: semanaYFecha(pago.semana, pago.hasta_fecha) },
                    { label: 'Referencia', value: pago.por_cobrar ? 'Pendiente por cobrar' : (pago.documento ?? 'Pendiente') },
                  ],
                  columnas: ['Expediente', 'Acuerdo', 'Socio', 'Pagado hasta', 'Semanas', 'Monto $', 'Monto Bs'],
                  columnasMayusculas: ['Socio'],
                  filas: pago.renglones.map((r) => [
                    r.codigo_socio,
                    r.acuerdo,
                    r.reversado ? `${r.socio} (reversado)` : r.socio,
                    dia(r.pagado_hasta),
                    String(r.semanas),
                    money(r.monto_usd),
                    money(r.monto_bs),
                  ]),
                  totales: ['TOTAL', '', '', '', String(pago.cantidad_semanas), money(pago.monto_calculado_usd), money(pago.monto_calculado_bs)],
                })}
              />
            </div>

            {pago.reversado && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800">
                <strong>Reversado</strong>
                {pago.fecha_reverso && ` el ${diaYHora(pago.fecha_reverso)} por ${pago.reversado_por}`}
                {pago.motivo_reverso && `. Motivo: ${pago.motivo_reverso}`}
              </p>
            )}

            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {(
                [
                  ['Pagado hasta', semanaYFecha(pago.semana, pago.hasta_fecha)],
                  ['Socios', pago.cantidad_socios],
                  ['Semanas', pago.cantidad_semanas],
                  ['Total calculado', `Bs ${money(pago.monto_calculado_bs)}`],
                  pago.por_cobrar ? ['Por cobrar', `Bs ${money(pago.vigente_bs)}`] : ['Total recibido', `Bs ${money(pago.monto_recibido_bs)}`],
                  ['En dólares', `$${money(pago.monto_calculado_usd)}`],
                ] as const
              ).map(([k, v]) => (
                <div key={k}>
                  <dt className="text-xs text-neutral-500">{k}</dt>
                  <dd className="font-semibold text-neutral-900">{v}</dd>
                </div>
              ))}
            </dl>

            {!pago.reversado && pago.por_cobrar && puedeEditar && (
              <section className="rounded-lg border border-amber-300 bg-amber-50 p-4">
                <p className="font-semibold text-amber-900">Pendiente por cobrar: Bs {money(pago.vigente_bs)}</p>
                <p className="mb-3 text-amber-800">Cuando salud pague, registre aquí el cobro.</p>
                <div
                  className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]"
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || e.target instanceof HTMLButtonElement) return
                    e.preventDefault()
                    cobrar()
                  }}
                >
                  <label className="font-medium text-neutral-700">
                    <span className="mb-1 block">Referencia</span>
                    <input value={referencia} maxLength={50} onChange={(e) => setReferencia(e.target.value)} className={control} />
                  </label>
                  <label className="font-medium text-neutral-700">
                    <span className="mb-1 block">Fecha en que pagaron</span>
                    <input type="date" max={hoyISO()} value={fecha} onChange={(e) => setFecha(e.target.value)} className={control} />
                  </label>
                  <label className="font-medium text-neutral-700">
                    <span className="mb-1 block">Monto recibido Bs</span>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={recibido}
                      onChange={(e) => {
                        setRecibido(e.target.value)
                        setAceptar(false)
                      }}
                      className={control}
                    />
                  </label>
                  <Button onClick={cobrar} disabled={ocupado || (hayDiferencia && !aceptar)}>
                    {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    Registrar cobro
                  </Button>
                </div>
                {hayDiferencia && (
                  <label className="mt-3 flex items-center gap-2 text-amber-900">
                    <input type="checkbox" checked={aceptar} onChange={(e) => setAceptar(e.target.checked)} />
                    El monto difiere de lo pendiente en Bs {money(diferencia)}. Acepto registrarlo así.
                  </label>
                )}
              </section>
            )}

            {!pago.reversado && !pago.por_cobrar && puedeEditar && (
              <section className={`rounded-lg border p-4 ${pago.documento ? 'border-neutral-200' : 'border-amber-300 bg-amber-50'}`}>
                <p className="mb-3 font-semibold text-neutral-900">
                  {pago.documento ? 'Referencia del pago' : 'Falta la referencia: agréguela cuando salud la avise'}
                </p>
                <div
                  className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_1fr_auto]"
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' || e.target instanceof HTMLButtonElement) return
                    e.preventDefault()
                    if (cambioReferencia) guardarReferencia()
                  }}
                >
                  <label className="font-medium text-neutral-700">
                    <span className="mb-1 block">Referencia</span>
                    <input value={referencia} maxLength={50} onChange={(e) => setReferencia(e.target.value)} className={control} />
                  </label>
                  <label className="font-medium text-neutral-700">
                    <span className="mb-1 block">Fecha en que pagaron</span>
                    <input type="date" max={hoyISO()} value={fecha} onChange={(e) => setFecha(e.target.value)} className={control} />
                  </label>
                  <Button onClick={guardarReferencia} disabled={ocupado || !cambioReferencia || !referencia.trim()}>
                    <Save className="h-4 w-4" />
                    Guardar
                  </Button>
                </div>
              </section>
            )}

            {!pago.reversado && puedeReversar && (
              <section className="rounded-lg border border-neutral-200 p-4">
                <p className="font-semibold text-neutral-900">Reversar el pago completo</p>
                {!esDeHoy ? (
                  <p className="mt-1 text-neutral-600">{AVISO_SOLO_DEL_DIA}, y antes del cierre de caja.</p>
                ) : motivo === null ? (
                  <>
                    <p className="mb-3 mt-1 text-neutral-600">
                      Deshace el cobro de los {pago.cantidad_socios - pago.colectas_reversadas} socios y les devuelve la semana que tenían pagada
                      antes. Para uno solo, use Reversar en Colecta.
                    </p>
                    <Button variant="danger" onClick={() => setMotivo('')}>
                      <Undo2 className="h-4 w-4" />
                      Reversar pago
                    </Button>
                  </>
                ) : (
                  <div className="mt-3 space-y-3">
                    <label className="block font-medium text-neutral-700">
                      <span className="mb-1 block">Motivo del reverso</span>
                      <input autoFocus value={motivo} maxLength={500} onChange={(e) => setMotivo(e.target.value)} className={control} />
                    </label>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" onClick={() => setMotivo(null)} disabled={ocupado}>
                        Volver
                      </Button>
                      <Button variant="danger" onClick={reversar} disabled={ocupado}>
                        {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
                        Confirmar reverso
                      </Button>
                    </div>
                  </div>
                )}
              </section>
            )}

            <div className="overflow-x-auto rounded-lg border border-neutral-200">
              <table className="w-full">
                <thead className="bg-neutral-50 text-left text-xs uppercase text-neutral-500">
                  <tr>
                    <th className="px-3 py-2">Expediente</th>
                    <th className="px-3 py-2">Acuerdo</th>
                    <th className="px-3 py-2">Socio</th>
                    <th className="px-3 py-2">Pagado hasta</th>
                    <th className="px-3 py-2 text-right">Sem.</th>
                    <th className="px-3 py-2 text-right">Monto Bs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {pago.renglones.map((r) => (
                    <tr key={r.id} className={r.reversado ? 'text-neutral-400' : 'text-neutral-700'}>
                      <td className="px-3 py-2 font-mono">{r.codigo_socio}</td>
                      <td className="px-3 py-2">{r.acuerdo}</td>
                      <td className="px-3 py-2">
                        {r.socio}
                        {r.reversado && <Badge variant="warning" className="ml-2">reversado</Badge>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">{dia(r.pagado_hasta)}</td>
                      <td className="px-3 py-2 text-right">{r.semanas}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        {money(r.monto_bs)}
                        <span className="block text-xs text-emerald-600">${money(r.monto_usd)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Drawer>
      {recibo && pago && <PrintableReciboPagoMasivo pago={pago} onCerrar={() => setRecibo(false)} />}
    </>
  )
}
