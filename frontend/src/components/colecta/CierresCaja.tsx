/**
 * Cierres de caja ya hechos, buscados por fecha (19/12). Al abrir uno se ve
 * completo, se corrige lo contado y se imprime, las veces que haga falta.
 */
import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import * as colectaService from '../../services/colectaService'
import type { ListaCierres } from '../../services/colectaService'
import { getErrorMessage } from '../../services/api'

const money = (n: number) => n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas' }).format(new Date())

const Diferencia = ({ valor }: { valor: number | null }) => {
  if (valor === null) return <span className="text-neutral-500">Sin contar</span>
  if (Math.abs(valor) < 0.01) return <span className="font-medium text-emerald-700">Cuadra</span>
  return (
    <span className={`font-medium ${valor > 0 ? 'text-amber-800' : 'text-rose-700'}`}>
      {valor > 0 ? 'Sobran' : 'Faltan'} {money(Math.abs(valor))} Bs
    </span>
  )
}

export const CierresCaja = ({
  open,
  onClose,
  onAbrir,
  version,
}: {
  open: boolean
  onClose: () => void
  onAbrir: (cierreId: number) => void
  /** Cambia cuando se corrigió un cierre, para volver a leer la lista */
  version: number
}) => {
  const [fecha, setFecha] = useState('')
  const [lista, setLista] = useState<ListaCierres | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState('')

  const cargar = useCallback(async (dia: string, vigente: () => boolean) => {
    setCargando(true)
    setError('')
    try {
      const r = await colectaService.listarCierres(dia || undefined)
      if (vigente()) setLista(r.data)
    } catch (err) {
      if (!vigente()) return
      setLista(null)
      setError(getErrorMessage(err) || 'No fue posible buscar los cierres')
    } finally {
      if (vigente()) setCargando(false)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    // Si cambian la fecha antes de que responda, vale sólo la última
    let actual = true
    void cargar(fecha, () => actual)
    return () => {
      actual = false
    }
  }, [open, fecha, version, cargar])

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Cierres de caja"
      description="Busque un cierre por su fecha para verlo, corregir el dinero contado o imprimirlo."
      footer={
        <Button variant="outline" onClick={onClose}>
          Cerrar
        </Button>
      }
    >
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium text-neutral-700">
          <span className="mb-1 block">Fecha</span>
          <input
            type="date"
            value={fecha}
            max={hoy()}
            onChange={(e) => setFecha(e.target.value)}
            className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
          />
        </label>
        {fecha && (
          <Button variant="ghost" onClick={() => setFecha('')}>
            Ver los últimos
          </Button>
        )}
        {cargando && <Loader2 className="mb-2.5 h-5 w-5 animate-spin text-neutral-500" />}
      </div>

      {error && <p className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

      {lista?.sin_cerrar.map((s) => (
        <p
          key={s.cajero}
          className="mb-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {s.cajero} tiene {s.cantidad} cobro(s) de ese día sin cerrar: {money(s.total_bs)} Bs (${money(s.total_usd)}).
        </p>
      ))}

      {lista && (
        <div className="overflow-x-auto rounded-lg border border-neutral-200">
          <table className="min-w-full text-sm">
            <thead className="bg-neutral-50">
              <tr className="text-xs text-neutral-500">
                <th className="px-3 py-2 text-left font-medium">Cierre</th>
                <th className="px-3 py-2 text-left font-medium">Cajero</th>
                <th className="px-3 py-2 text-right font-medium">Cobros</th>
                <th className="px-3 py-2 text-right font-medium">Cobrado</th>
                <th className="px-3 py-2 text-left font-medium">Dinero contado</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {lista.cierres.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-neutral-500">
                    {fecha ? 'No hay cierres de caja de esa fecha' : 'Todavía no hay cierres de caja'}
                  </td>
                </tr>
              ) : (
                lista.cierres.map((c) => (
                  <tr key={c.id} className="text-neutral-800 hover:bg-neutral-50">
                    <td className="whitespace-nowrap px-3 py-2">
                      <span className="font-semibold">#{c.id}</span>
                      <span className="block text-xs text-neutral-500">
                        {new Date(c.fecha_cierre).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' })}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {c.cajero}
                      {c.caja && <span className="block text-xs text-neutral-500">{c.caja}</span>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{c.cantidad_transacciones}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                      Bs {money(c.total_bs)}
                      <span className="block text-xs text-emerald-600">${money(c.total_usd)}</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <Diferencia valor={c.diferencia_bs} />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Button size="sm" variant="outline" onClick={() => onAbrir(c.id)}>
                        Abrir
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  )
}
