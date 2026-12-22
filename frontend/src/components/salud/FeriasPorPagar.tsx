/** Cuánto debe cada feria por la salud de sus socios, hasta la semana elegida */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { BotonImprimirListado } from '../print/BotonImprimirListado'
import { getErrorMessage } from '../../services/api'
import * as colectaService from '../../services/colectaService'
import type { FeriasPorPagar as Datos } from '../../services/colectaService'
import { diaYHora, money, semanaYFecha } from './pagoMasivoComun'

const control =
  'w-28 rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100'

interface Props {
  version: string
  onCobrar: (feria: { ubicacionId: number; ano: number; semana: number }) => void
}

export const FeriasPorPagar = ({ version, onCobrar }: Props) => {
  const [semana, setSemana] = useState('')
  const [ano, setAno] = useState('')
  const [datos, setDatos] = useState<Datos | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState('')

  const pedido = useRef(0)
  // Lo escrito se aplica al buscar, no en cada tecla
  const escrito = useRef({ semana, ano })
  escrito.current = { semana, ano }
  const buscar = useCallback(async () => {
    const este = ++pedido.current
    setCargando(true)
    try {
      const { semana: s, ano: a } = escrito.current
      const r = await colectaService.feriasPorPagarSalud({ semana: s ? Number(s) : undefined, ano: a ? Number(a) : undefined })
      if (este !== pedido.current) return
      setDatos(r.data ?? null)
      setError('')
    } catch (e) {
      if (este !== pedido.current) return
      setDatos(null)
      setError(getErrorMessage(e))
    } finally {
      if (este === pedido.current) setCargando(false)
    }
  }, [])
  useEffect(() => {
    void buscar()
  }, [buscar, version])

  return (
    <div className="space-y-5">
      <Card className="p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <form
            className="flex flex-wrap items-end gap-3 text-sm font-medium text-neutral-700"
            onSubmit={(e) => {
              e.preventDefault()
              void buscar()
            }}
          >
            <label>
              <span className="mb-1.5 block">Hasta la semana</span>
              <input type="number" min={1} max={53} placeholder="En curso" value={semana} onChange={(e) => setSemana(e.target.value)} className={control} />
            </label>
            <label>
              <span className="mb-1.5 block">Año</span>
              <input type="number" min={2000} max={2100} placeholder="En curso" value={ano} onChange={(e) => setAno(e.target.value)} className={control} />
            </label>
            <Button type="submit" disabled={cargando}>
              {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              Buscar
            </Button>
          </form>
          <BotonImprimirListado
            disabled={!datos}
            preparar={() => ({
              titulo: 'Ferias pendientes de pago de salud',
              subtitulo: `Tasa Bs ${money(datos!.tasa)}`,
              filtros: [{ label: 'Hasta', value: semanaYFecha(datos!.hasta.semana, datos!.hasta_fecha) }],
              resumenes: [
                { label: 'Ferias con deuda', value: String(datos!.totales.ferias_con_deuda) },
                { label: 'Socios que deben', value: String(datos!.totales.deben) },
                { label: 'Pendiente Bs', value: money(datos!.totales.monto_bs) },
                { label: 'Pendiente $', value: money(datos!.totales.monto_usd) },
                { label: 'Registrado por cobrar Bs', value: money(datos!.totales.por_cobrar_bs) },
              ],
              columnas: ['Feria', 'Responsable', 'Socios con salud', 'Al día', 'Deben', 'Pendiente $', 'Pendiente Bs', 'Por cobrar Bs'],
              filas: datos!.ferias.map((f) => [
                f.feria,
                f.responsable ?? '—',
                String(f.socios),
                String(f.al_dia),
                String(f.deben),
                money(f.monto_usd),
                money(f.monto_bs),
                money(f.por_cobrar_bs),
              ]),
              totales: ['TOTAL', '', '', '', String(datos!.totales.deben), money(datos!.totales.monto_usd), money(datos!.totales.monto_bs), money(datos!.totales.por_cobrar_bs)],
            })}
          />
        </div>
      </Card>

      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      )}

      {datos && (
        <Card padding="none">
          <p className="border-b border-neutral-200 px-4 py-3 text-sm text-neutral-700">
            Hasta la {semanaYFecha(datos.hasta.semana, datos.hasta_fecha).toLowerCase()}: {datos.totales.ferias_con_deuda} feria(s) con
            deuda por <strong>Bs {money(datos.totales.monto_bs)}</strong>{' '}
            <span className="text-emerald-600">${money(datos.totales.monto_usd)}</span>
            {datos.totales.por_cobrar_bs > 0 && (
              <span className="ml-2 text-amber-700">
                · Registrado y por cobrar: <strong>Bs {money(datos.totales.por_cobrar_bs)}</strong>
              </span>
            )}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-neutral-50 text-left text-xs uppercase text-neutral-500">
                <tr>
                  <th className="px-4 py-2">Feria</th>
                  <th className="px-4 py-2 text-right">Socios con salud</th>
                  <th className="px-4 py-2 text-right">Al día</th>
                  <th className="px-4 py-2 text-right">Deben</th>
                  <th className="px-4 py-2 text-right">Pendiente Bs</th>
                  <th className="px-4 py-2 text-right">Por cobrar Bs</th>
                  <th className="px-4 py-2">Último pago</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {datos.ferias.map((f) => (
                  <tr key={f.ubicacion_id} className="text-neutral-700">
                    <td className="px-4 py-2">
                      <p className="font-medium text-neutral-900">{f.feria}</p>
                      <p className="text-xs text-neutral-500">
                        {f.codigo}
                        {f.responsable ? ` · ${f.responsable}` : ''}
                      </p>
                    </td>
                    <td className="px-4 py-2 text-right">{f.socios}</td>
                    <td className="px-4 py-2 text-right">{f.al_dia}</td>
                    <td className="px-4 py-2 text-right">{f.deben}</td>
                    <td className="whitespace-nowrap px-4 py-2 text-right">
                      {money(f.monto_bs)}
                      <span className="block text-xs text-emerald-600">${money(f.monto_usd)}</span>
                    </td>
                    <td className={`whitespace-nowrap px-4 py-2 text-right ${f.por_cobrar_bs > 0 ? 'font-medium text-amber-700' : 'text-neutral-400'}`}>
                      {money(f.por_cobrar_bs)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2">{f.ultimo_pago ? diaYHora(f.ultimo_pago) : '—'}</td>
                    <td className="px-4 py-2 text-right">
                      {f.deben > 0 ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => onCobrar({ ubicacionId: f.ubicacion_id, ano: datos.hasta.ano, semana: datos.hasta.semana })}
                        >
                          Ver y cobrar
                        </Button>
                      ) : f.socios === 0 ? (
                        <span className="text-xs text-neutral-500">Sin socios con salud</span>
                      ) : (
                        <Badge variant="success">Al día</Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  )
}
