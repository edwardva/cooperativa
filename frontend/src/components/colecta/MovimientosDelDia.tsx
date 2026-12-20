/**
 * Movimientos de colecta del dia, sólo para mirar.
 *
 * El reverso ya no está aquí (19/12): los cajeros pulsaban el botón de otra
 * fila. Se hace desde «Reversar un cobro», que pregunta el expediente.
 */

import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarDays, Loader2, Printer, Search } from 'lucide-react'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { PrintableListado } from '../print/PrintableListado'
import * as colectaService from '../../services/colectaService'
import type { Colecta } from '../../services/colectaService'
import { getErrorMessage } from '../../services/api'
import { conceptosDeCobro } from './presentacion'

const money = (valor: number): string =>
  valor.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const hora = (iso: string): string =>
  new Date(iso).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' })

/** Texto sin acentos ni mayusculas, para buscar "Peña" escribiendo "pena" */
const normalizar = (texto: string): string =>
  texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

const coincide = (colecta: Colecta, consulta: string): boolean => {
  const q = normalizar(consulta).replace(/^#/, '')
  if (!q) return true
  const socio = colecta.socio
  const campos = [
    String(colecta.id),
    socio?.codigo_socio ?? '',
    socio?.cedula ?? '',
    `${socio?.apellido ?? ''} ${socio?.nombre ?? ''}`,
    `${socio?.nombre ?? ''} ${socio?.apellido ?? ''}`,
    colecta.referencia ?? '',
  ].map(normalizar)
  return campos.some((c) => c.includes(q))
}

/** `version` cambia cuando se cobra o se reversa, para volver a leer la lista */
export const MovimientosDelDia = ({ version }: { version: number }) => {
  const navegar = useNavigate()
  const [colectas, setColectas] = useState<Colecta[] | null>(null)
  const [error, setError] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [imprimiendo, setImprimiendo] = useState(false)

  useEffect(() => {
    let vigente = true
    colectaService
      .listarColectas({ solo_mias: true })
      .then((r) => {
        if (!vigente) return
        setColectas(r.data.colectas)
        setError('')
      })
      .catch((err) => vigente && setError(getErrorMessage(err) || 'Error al cargar los movimientos'))
    return () => {
      vigente = false
    }
  }, [version])

  const filtradas = useMemo(() => (colectas ?? []).filter((c) => coincide(c, busqueda)), [colectas, busqueda])

  if (error) {
    return <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
  }
  if (!colectas) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-neutral-500">
        <Loader2 className="h-5 w-5 animate-spin" />
        Cargando...
      </div>
    )
  }

  return (
    <>
      {imprimiendo && (
        <PrintableListado
          titulo="Movimientos de colecta de hoy"
          subtitulo={new Date().toLocaleDateString('es-VE', { dateStyle: 'long' })}
          filtros={busqueda.trim() ? [{ label: 'Búsqueda', value: busqueda.trim() }] : []}
          columnas={['Hora', 'N°', 'Exp.', 'Cédula', 'Socio', 'Conceptos (Bs)', 'Bs', 'USD']}
          columnasMayusculas={['Socio']}
          filas={filtradas.map((c) => [
            hora(c.fecha_colecta),
            String(c.id),
            c.socio?.codigo_socio ?? '',
            c.socio?.cedula ?? '',
            `${c.socio?.apellido ?? ''}, ${c.socio?.nombre ?? ''}`,
            conceptosDeCobro(c.detalles).map((d) => `${d.nombre} ${money(d.bs)}`).join(' · '),
            money(Number(c.monto_total_bs)),
            money(Number(c.monto_total_usd)),
          ])}
          resumenes={[
            { label: 'Cobros', value: String(filtradas.length) },
            { label: 'Total Bs', value: money(filtradas.reduce((t, c) => t + Number(c.monto_total_bs), 0)) },
            { label: 'Total USD', value: money(filtradas.reduce((t, c) => t + Number(c.monto_total_usd), 0)) },
          ]}
          vistaPrevia
          onCerrarVistaPrevia={() => setImprimiendo(false)}
        />
      )}
      <div className="mb-3 flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar un cobro de hoy: nombre, cédula, expediente o N°"
            className="w-full rounded-lg border border-neutral-200 bg-white py-2 pl-9 pr-3 text-sm outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
          />
        </div>
        <Button variant="outline" onClick={() => setImprimiendo(true)} disabled={filtradas.length === 0}>
          <Printer className="h-4 w-4" />
          Imprimir listado
        </Button>
        <Button variant="outline" onClick={() => navegar('/colecta/reportes?vista=servicios')}>
          <CalendarDays className="h-4 w-4" />
          Otras fechas
        </Button>
      </div>

      <Card padding="none" className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-neutral-200">
            <thead className="bg-neutral-50">
              <tr className="text-xs font-medium uppercase tracking-wider text-neutral-500">
                <th className="px-4 py-3 text-left">Hora</th>
                <th className="px-4 py-3 text-left">N°</th>
                <th className="px-4 py-3 text-left">Socio</th>
                <th className="px-4 py-3 text-left">Conceptos</th>
                <th className="px-4 py-3 text-right">Monto</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 bg-white">
              {filtradas.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-12 text-center text-neutral-500">
                    {colectas.length === 0
                      ? 'Todavía no hay cobros registrados hoy'
                      : `Ningún cobro de hoy coincide con «${busqueda}»`}
                  </td>
                </tr>
              ) : (
                filtradas.map((colecta) => (
                  <tr key={colecta.id} className="transition-colors hover:bg-neutral-50">
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-neutral-600">
                      {hora(colecta.fecha_colecta)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-sm font-semibold text-neutral-900">
                      #{colecta.id}
                      {colecta.numero_del_dia != null && (
                        <span className="block text-xs font-normal text-neutral-500">
                          Mov. {colecta.numero_del_dia} del socio
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-sm font-medium text-neutral-900">
                        {colecta.socio?.apellido}, {colecta.socio?.nombre}
                      </p>
                      <p className="text-xs text-neutral-500">
                        Exp. {colecta.socio?.codigo_socio} · C.I. {colecta.socio?.cedula}
                      </p>
                      {(colecta.referencia || colecta.observaciones) && (
                        <p className="mt-0.5 max-w-xs text-xs text-neutral-600">
                          {colecta.referencia && <>Ref.: {colecta.referencia}</>}
                          {colecta.referencia && colecta.observaciones && ' · '}
                          {colecta.observaciones && <>Notas: {colecta.observaciones}</>}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {conceptosDeCobro(colecta.detalles).map((d) => (
                          <span
                            key={d.nombre}
                            className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-700"
                          >
                            {d.nombre} {money(d.bs)} Bs
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <p className="text-sm font-semibold text-neutral-900">
                        Bs {money(Number(colecta.monto_total_bs))}
                      </p>
                      <p className="text-xs text-emerald-600">${money(Number(colecta.monto_total_usd))}</p>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  )
}
