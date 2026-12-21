/**
 * Préstamos cobrados por día (pedido del 20/12): se busca una fecha o un rango
 * y sale cada abono, con cuánto fue a capital, interés y mora, sus totales y
 * la hoja para imprimir. Entran los de la colecta y los hechos desde Préstamos.
 */

import { useEffect, useMemo, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { Card } from '../ui/Card'
import { FiltroFechas } from '../ui/FiltroFechas'
import { BotonImprimirListado, type HojaListado } from '../print/BotonImprimirListado'
import * as prestamosService from '../../services/prestamosService'
import type { CobroPrestamo } from '../../services/prestamosService'
import { getErrorMessage } from '../../services/api'
import { hoyVenezuela, textoRango, type RangoFechas } from '../../utils/rangoFechas'

const money = (v: number): string =>
  v.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const fechaHora = (iso: string): string =>
  new Date(iso).toLocaleString('es-VE', {
    timeZone: 'America/Caracas',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })

const origen = (c: CobroPrestamo): string =>
  c.origen === 'colecta' ? `Colecta #${c.colecta_id}` : c.origen === 'fondo' ? 'Fondo de trabajadores' : 'Préstamos'

const totalizar = (filas: CobroPrestamo[]) => {
  const suma = (campo: 'capital_bs' | 'interes_bs' | 'mora_bs' | 'monto_bs' | 'monto_usd' | 'capital_usd' | 'interes_usd' | 'mora_usd') =>
    filas.reduce((t, f) => t + f[campo], 0)
  return {
    capital: { bs: suma('capital_bs'), usd: suma('capital_usd') },
    interes: { bs: suma('interes_bs'), usd: suma('interes_usd') },
    mora: { bs: suma('mora_bs'), usd: suma('mora_usd') },
    total: { bs: suma('monto_bs'), usd: suma('monto_usd') },
  }
}

export const CobrosPrestamos = ({ onVerPrestamo }: { onVerPrestamo: (id: number) => void }) => {
  const [rango, setRango] = useState<RangoFechas>(() => ({ desde: hoyVenezuela(), hasta: hoyVenezuela() }))
  const [busqueda, setBusqueda] = useState('')
  const [cobros, setCobros] = useState<CobroPrestamo[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    // Mientras se escribe una fecha el campo queda vacío: todavía no se busca
    if (!rango.desde || !rango.hasta) return
    let vigente = true
    setCargando(true)
    setError('')
    prestamosService
      .obtenerCobros(rango)
      .then((r) => vigente && setCobros(r.data.filas))
      .catch((err) => {
        if (!vigente) return
        setCobros([])
        setError(getErrorMessage(err) || 'Error al cargar los cobros')
      })
      .finally(() => vigente && setCargando(false))
    return () => {
      vigente = false
    }
  }, [rango])

  const filas = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    if (!q) return cobros
    return cobros.filter((c) =>
      [c.numero_prestamo, c.codigo_socio, c.cedula, c.socio, c.cajero, c.tipo].some((x) => x.toLowerCase().includes(q))
    )
  }, [cobros, busqueda])

  const t = totalizar(filas)
  const delFondo = filas.filter((f) => f.origen === 'fondo')
  const fondo = totalizar(delFondo).total
  const tarjetas = [
    { texto: 'Capital', monto: t.capital },
    { texto: 'Interés', monto: t.interes },
    { texto: 'Mora', monto: t.mora },
    { texto: 'Total cobrado', monto: t.total },
  ]

  const hoja = (): HojaListado => ({
    titulo: 'Préstamos cobrados',
    subtitulo: `Cobros del ${textoRango(rango)} · montos en bolívares`,
    filtros: [
      { label: 'Fechas', value: textoRango(rango) },
      ...(busqueda.trim() ? [{ label: 'Búsqueda', value: busqueda.trim() }] : []),
    ],
    resumenes: [
      { label: 'Cobros', value: String(filas.length) },
      ...tarjetas.map((x) => ({ label: x.texto, value: `${money(x.monto.bs)} Bs · $${money(x.monto.usd)}` })),
    ],
    columnas: ['Fecha', 'Préstamo', 'Expediente', 'Socio', 'Cédula', 'Cobrado en', 'Capital', 'Interés', 'Mora', 'Total Bs', 'USD'],
    columnasMayusculas: ['Socio'],
    filas: filas.map((c) => [
      fechaHora(c.fecha),
      c.numero_prestamo,
      c.codigo_socio,
      c.socio,
      c.cedula,
      [origen(c), c.cajero].filter(Boolean).join(' · '),
      money(c.capital_bs),
      money(c.interes_bs),
      money(c.mora_bs),
      money(c.monto_bs),
      money(c.monto_usd),
    ]),
    totales: ['TOTAL', '', '', '', '', '', money(t.capital.bs), money(t.interes.bs), money(t.mora.bs), money(t.total.bs), money(t.total.usd)],
    ...(delFondo.length
      ? { nota: `Incluye ${money(fondo.bs)} Bs pagados con el Fondo de trabajadores, que no entraron por caja.` }
      : {}),
  })

  return (
    <div className="space-y-5">
      <Card className="space-y-4 p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <FiltroFechas etiqueta="Cobrado" valor={rango} onCambiar={setRango} />
          <BotonImprimirListado preparar={hoja} disabled={cargando || filas.length === 0} texto="Imprimir cobros" />
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por número, expediente, cédula, socio o cajero..."
            className="w-full rounded-xl border border-neutral-200 bg-white py-2.5 pl-10 pr-3 text-sm outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
          />
        </div>
      </Card>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {tarjetas.map((x, i) => (
          <Card key={x.texto} className={`p-4 ${i === 3 ? 'border-primary-200 bg-primary-50/60' : ''}`}>
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{x.texto}</p>
            <p className="mt-1.5 text-xl font-bold tabular-nums text-neutral-900">{money(x.monto.bs)} Bs</p>
            <p className="text-sm tabular-nums text-emerald-600">${money(x.monto.usd)}</p>
          </Card>
        ))}
      </div>
      {delFondo.length > 0 && (
        <p className="text-sm text-neutral-600">
          Incluye {money(fondo.bs)} Bs pagados con el Fondo de trabajadores, que no entraron por caja.
        </p>
      )}

      <Card padding="none" className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-neutral-200 text-sm">
            <thead className="bg-neutral-50">
              <tr className="text-xs font-medium uppercase tracking-wider text-neutral-500">
                <th className="px-3 py-3 text-left">Fecha</th>
                <th className="px-3 py-3 text-left">Préstamo</th>
                <th className="px-3 py-3 text-left">Socio</th>
                <th className="px-3 py-3 text-left">Cobrado en</th>
                <th className="px-3 py-3 text-right">Capital Bs</th>
                <th className="px-3 py-3 text-right">Interés Bs</th>
                <th className="px-3 py-3 text-right">Mora Bs</th>
                <th className="px-3 py-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 bg-white tabular-nums">
              {cargando ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center">
                    <Loader2 className="mx-auto h-5 w-5 animate-spin text-neutral-400" />
                  </td>
                </tr>
              ) : filas.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-neutral-500">
                    {cobros.length ? 'Ningún cobro coincide con la búsqueda' : 'No se cobraron préstamos en estas fechas'}
                  </td>
                </tr>
              ) : (
                filas.map((c) => (
                  <tr key={c.id} onClick={() => onVerPrestamo(c.prestamo_id)} className="cursor-pointer hover:bg-primary-50/40">
                    <td className="whitespace-nowrap px-3 py-2.5 text-neutral-600">{fechaHora(c.fecha)}</td>
                    <td className="px-3 py-2.5">
                      <p className="font-mono font-semibold text-neutral-900">{c.numero_prestamo}</p>
                      <p className="text-xs text-neutral-500">{c.tipo}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-medium uppercase text-neutral-900">{c.socio}</p>
                      <p className="text-xs text-neutral-500">
                        {c.codigo_socio} · {c.cedula}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-neutral-600">
                      {origen(c)}
                      {c.cajero && <p className="text-xs text-neutral-500">{c.cajero}</p>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">{money(c.capital_bs)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">{money(c.interes_bs)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">{money(c.mora_bs)}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      <p className="font-semibold text-neutral-900">{money(c.monto_bs)}</p>
                      <p className="text-xs text-emerald-600">${money(c.monto_usd)}</p>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
