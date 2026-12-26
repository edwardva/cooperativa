/**
 * ============================================
 * PAGE: INVENTARIO (22/12)
 * ============================================
 * Artículos que la cooperativa compra a proveedores y entrega a los socios
 * (venta o préstamo). Siete opciones: Categorías, Artículos, Proveedores,
 * Compras, Entregas, Reporte inventario y Reporte precios.
 *
 * La opción va en la dirección (?ver=), como en Salud por Feria. Cada opción
 * sigue montada al pasar a otra: no se pierde lo que se estaba haciendo.
 */

import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Package } from 'lucide-react'
import { usePermissions } from '../store/authStore'
import { CategoriasInventario } from '../components/inventario/CategoriasInventario'
import { ArticulosInventario } from '../components/inventario/ArticulosInventario'
import { ProveedoresInventario } from '../components/inventario/ProveedoresInventario'
import { ComprasInventario } from '../components/inventario/ComprasInventario'
import { EntregasInventario } from '../components/inventario/EntregasInventario'
import { ReporteInventario, ReportePreciosInventario } from '../components/inventario/ReportesInventario'

const VISTAS = [
  ['categorias', 'Categorías'],
  ['articulos', 'Artículos'],
  ['proveedores', 'Proveedores'],
  ['compras', 'Compras'],
  ['entregas', 'Entregas'],
  ['reporte-inventario', 'Reporte inventario'],
  ['reporte-precios', 'Reporte precios'],
] as const
type Vista = (typeof VISTAS)[number][0]

export default function InventarioPage() {
  const { hasPermission } = usePermissions()
  const puede = useCallback((accion: 'create' | 'update' | 'delete') => hasPermission('inventario', accion), [hasPermission])
  const [params, setParams] = useSearchParams()
  const vista: Vista = VISTAS.find(([id]) => id === params.get('ver'))?.[0] ?? 'categorias'
  const ver = (v: Vista) => {
    if (v !== vista) setParams({ ver: v })
  }

  // Una compra o una nota cambian existencias: artículos y reportes se vuelven a pedir
  const [version, setVersion] = useState(0)
  const alCambiar = useCallback(() => setVersion((n) => n + 1), [])
  // Se monta cada opción la primera vez que se abre y después queda montada
  const [abiertas, setAbiertas] = useState<Set<Vista>>(() => new Set([vista]))
  if (!abiertas.has(vista)) setAbiertas(new Set([...abiertas, vista]))

  const panel = (id: Vista, contenido: React.ReactNode) =>
    abiertas.has(id) ? (
      <div key={id} className={vista === id ? '' : 'hidden'} role="tabpanel">
        {contenido}
      </div>
    ) : null

  return (
    <div className="space-y-6 p-4 sm:p-6">
      {/* El título y las opciones quedan fijos arriba: al bajar con el mouse sólo
          se desplaza el contenido de la opción abierta */}
      <div className="sticky top-0 z-20 -mx-4 -mt-4 space-y-6 bg-neutral-50 px-4 pt-4 sm:-mx-6 sm:-mt-6 sm:px-6 sm:pt-6">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold text-neutral-900">
            <Package className="h-6 w-6 text-primary-600" />
            Inventario
          </h1>
          <p className="mt-1 text-sm text-neutral-500">Artículos que la cooperativa compra a sus proveedores y entrega a los socios en venta o préstamo.</p>
        </div>

        <div className="flex gap-1 overflow-x-auto border-b border-neutral-200" role="tablist">
          {VISTAS.map(([id, texto]) => (
            <button
              key={id}
              role="tab"
              aria-selected={vista === id}
              onClick={() => ver(id)}
              className={`-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium transition ${
                vista === id ? 'border-primary-600 text-primary-700' : 'border-transparent text-neutral-500 hover:text-neutral-800'
              }`}
            >
              {texto}
            </button>
          ))}
        </div>
      </div>

      {panel('categorias', <CategoriasInventario puede={puede} onCambio={alCambiar} />)}
      {panel('articulos', <ArticulosInventario puede={puede} version={version} />)}
      {panel('proveedores', <ProveedoresInventario puede={puede} />)}
      {panel('compras', <ComprasInventario puede={puede} onCambio={alCambiar} />)}
      {panel('entregas', <EntregasInventario puede={puede} onCambio={alCambiar} />)}
      {panel('reporte-inventario', <ReporteInventario version={version} />)}
      {panel('reporte-precios', <ReportePreciosInventario version={version} />)}
    </div>
  )
}
