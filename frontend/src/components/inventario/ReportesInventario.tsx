/**
 * Inventario › Reporte inventario y Reporte precios.
 *
 * Reporte inventario, entre Desde y Hasta:
 *   Ant. = existencia antes de Desde · Entradas = comprado en el rango ·
 *   Salidas = entregado en el rango · Exist. = Ant. + Entradas − Salidas.
 *   El costo es el de la última compra del artículo hasta la fecha Hasta.
 * Reporte precios: el precio de venta guardado en Artículos.
 */

import { useEffect, useRef, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Select } from '../ui/Select'
import { BotonImprimirListado } from '../print/BotonImprimirListado'
import { AvisoError, SinRegistros, Th, fechaCorta, money } from './comun'
import * as inv from '../../services/inventarioService'
import type { CategoriaInventario, ReporteInventario as Reporte, ReportePrecios } from '../../services/inventarioService'
import { getErrorMessage } from '../../services/api'
import { hoyVenezuela } from '../../utils/rangoFechas'

const useCategorias = (version: number) => {
  const [categorias, setCategorias] = useState<CategoriaInventario[]>([])
  useEffect(() => {
    inv.obtenerCategorias().then(setCategorias).catch(() => undefined) // sin la lista sólo falta el filtro
  }, [version])
  return categorias
}

const SelectorCategoria = ({ categorias, valor, onChange }: { categorias: CategoriaInventario[]; valor: string; onChange: (v: string) => void }) => (
  <div className="w-56">
    <Select label="Categoría" value={valor} onChange={(e) => onChange(e.target.value)}>
      <option value="">Todas</option>
      {categorias.map((c) => (
        <option key={c.id} value={c.id}>
          {c.codigo} {c.descripcion}
        </option>
      ))}
    </Select>
  </div>
)

export const ReporteInventario = ({ version }: { version: number }) => {
  const categorias = useCategorias(version)
  const hoy = hoyVenezuela()
  const [desde, setDesde] = useState(`${hoy.slice(0, 8)}01`)
  const [hasta, setHasta] = useState(hoy)
  const [categoria, setCategoria] = useState('')
  const [reporte, setReporte] = useState<Reporte | null>(null)
  const [categoriaReporte, setCategoriaReporte] = useState('')
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState('')
  const refHasta = useRef<HTMLInputElement>(null)

  const aceptar = async () => {
    if (!desde || !hasta) return setError('Indique las fechas Desde y Hasta')
    if (desde > hasta) return setError('La fecha Desde no puede ser posterior a Hasta')
    setCargando(true)
    setError('')
    try {
      setReporte(await inv.obtenerReporteInventario(desde, hasta, Number(categoria) || undefined))
      setCategoriaReporte(categorias.find((c) => String(c.id) === categoria)?.descripcion ?? '')
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudo generar el reporte')
    } finally {
      setCargando(false)
    }
  }

  // Si se guardó una compra o una nota, el reporte en pantalla queda viejo
  useEffect(() => {
    setReporte(null)
  }, [version])

  const enter = (accion: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      accion()
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        <div className="w-44">
          <Input label="Desde" type="date" value={desde} max={hoy} onChange={(e) => setDesde(e.target.value)} onKeyDown={enter(() => refHasta.current?.focus())} />
        </div>
        <div className="w-44">
          <Input ref={refHasta} label="Hasta" type="date" value={hasta} max={hoy} onChange={(e) => setHasta(e.target.value)} onKeyDown={enter(() => void aceptar())} />
        </div>
        <SelectorCategoria categorias={categorias} valor={categoria} onChange={setCategoria} />
        <Button onClick={() => void aceptar()} disabled={cargando}>
          {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          Aceptar
        </Button>
        {reporte && (
          <BotonImprimirListado
            preparar={() => ({
              titulo: 'Reporte de inventario',
              subtitulo: `Del ${fechaCorta(reporte.desde)} al ${fechaCorta(reporte.hasta)}`,
              filtros: [
                { label: 'Desde', value: fechaCorta(reporte.desde) },
                { label: 'Hasta', value: fechaCorta(reporte.hasta) },
                ...(categoriaReporte ? [{ label: 'Categoría', value: categoriaReporte }] : []),
              ],
              columnas: ['Código', 'Descripción', 'Ant.', 'Entradas', 'Salidas', 'Exist.', 'Costo$', 'Costo', 'Sub_total$', 'Sub_total'],
              filas: reporte.lineas.map((l) => [
                l.codigo,
                l.descripcion,
                String(l.anterior),
                String(l.entradas),
                String(l.salidas),
                String(l.existencia),
                `$${money(l.costo_usd)}`,
                money(l.costo_bs),
                `$${money(l.subtotal_usd)}`,
                money(l.subtotal_bs),
              ]),
              totales: ['', '', '', '', '', '', '', 'Total:', `$${money(reporte.total_usd)}`, `Bs ${money(reporte.total_bs)}`],
              etiquetaTotalDerecha: true,
              nota: 'Exist. = Ant. + Entradas − Salidas. El costo es el de la última compra de cada artículo hasta la fecha Hasta.',
            })}
          />
        )}
      </div>

      <AvisoError mensaje={error} onCerrar={() => setError('')} />

      {reporte && (
        <Card padding="none">
          {reporte.lineas.length === 0 ? (
            <SinRegistros texto="No hay productos con existencia ni movimientos en esas fechas" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-neutral-200 bg-neutral-50">
                  <tr>
                    <Th>Código</Th>
                    <Th>Descripción</Th>
                    <Th derecha>Ant.</Th>
                    <Th derecha>Entradas</Th>
                    <Th derecha>Salidas</Th>
                    <Th derecha>Exist.</Th>
                    <Th derecha>Costo$</Th>
                    <Th derecha>Costo</Th>
                    <Th derecha>Sub_total$</Th>
                    <Th derecha>Sub_total</Th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {reporte.lineas.map((l) => (
                    <tr key={l.articulo_id} className="hover:bg-neutral-50">
                      <td className="px-4 py-2 font-mono">{l.codigo}</td>
                      <td className="px-4 py-2">{l.descripcion}</td>
                      <td className="px-4 py-2 text-right">{l.anterior}</td>
                      <td className="px-4 py-2 text-right text-emerald-700">{l.entradas}</td>
                      <td className="px-4 py-2 text-right text-red-700">{l.salidas}</td>
                      <td className="px-4 py-2 text-right font-semibold">{l.existencia}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-right">${money(l.costo_usd)}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-right">{money(l.costo_bs)}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-right">${money(l.subtotal_usd)}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-right">{money(l.subtotal_bs)}</td>
                    </tr>
                  ))}
                  <tr className="bg-neutral-50 font-semibold">
                    <td className="px-4 py-3 text-right" colSpan={8}>
                      Total:
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">${money(reporte.total_usd)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">{money(reporte.total_bs)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  )
}

export const ReportePreciosInventario = ({ version }: { version: number }) => {
  const categorias = useCategorias(version)
  const [categoria, setCategoria] = useState('')
  const [datos, setDatos] = useState<ReportePrecios | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let vigente = true
    setCargando(true)
    inv
      .obtenerReportePrecios(Number(categoria) || undefined)
      .then((d) => vigente && (setDatos(d), setError('')))
      .catch((err) => vigente && setError(getErrorMessage(err) || 'No se pudo cargar el reporte'))
      .finally(() => vigente && setCargando(false))
    return () => {
      vigente = false
    }
  }, [categoria, version])

  const nombreCategoria = categorias.find((c) => String(c.id) === categoria)?.descripcion

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
        <SelectorCategoria categorias={categorias} valor={categoria} onChange={setCategoria} />
        <BotonImprimirListado
          disabled={!datos}
          preparar={() => ({
            titulo: 'Reporte de precios',
            subtitulo: 'Precios de venta al socio',
            filtros: nombreCategoria ? [{ label: 'Categoría', value: nombreCategoria }] : [],
            columnas: ['Código', 'Descripción', 'Precio'],
            filas: (datos?.articulos ?? []).map((a) => [a.codigo, a.descripcion, `$${money(a.precio_venta_usd)}`]),
          })}
        />
      </div>

      <AvisoError mensaje={error} />

      <Card padding="none">
        {cargando ? (
          <div className="flex h-40 items-center justify-center text-neutral-500">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : !datos || datos.articulos.length === 0 ? (
          <SinRegistros texto="No hay artículos registrados" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50">
                <tr>
                  <Th>Código</Th>
                  <Th>Descripción</Th>
                  <Th derecha>Precio</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {datos.articulos.map((a) => (
                  <tr key={a.id} className="hover:bg-neutral-50">
                    <td className="px-4 py-2 font-mono">{a.codigo}</td>
                    <td className="px-4 py-2">{a.descripcion}</td>
                    <td className="px-4 py-2 text-right font-medium">${money(a.precio_venta_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
