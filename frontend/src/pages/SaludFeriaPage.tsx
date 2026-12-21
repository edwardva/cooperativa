/**
 * ============================================
 * PAGE: PAGO DE SALUD POR FERIA
 * ============================================
 * La feria descuenta la salud a sus socios y la paga junta. Tres vistas:
 * registrar el pago masivo, qué ferias deben y el historial.
 *
 * El 20/12 se quitó «Pago por trabajadores» (confundía) y el historial y las
 * pendientes, que salían de esos pagos, pasaron a leer los masivos.
 *
 * La vista va en la dirección (?ver=): así «Volver» regresa a la anterior.
 */

import { useCallback, useEffect, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { HeartPulse } from 'lucide-react'
import { PagoMasivoSalud } from '../components/salud/PagoMasivoSalud'
import { FeriasPorPagar } from '../components/salud/FeriasPorPagar'
import { HistorialPagosMasivos } from '../components/salud/HistorialPagosMasivos'
import { usePermissions } from '../store/authStore'
import * as feriasService from '../services/feriasService'
import type { Ubicacion } from '../services/feriasService'

const VISTAS = [
  ['masivo', 'Pago masivo'],
  ['pendientes', 'Ferias pendientes'],
  ['historial', 'Historial de pagos'],
] as const
type Vista = (typeof VISTAS)[number][0]

export default function SaludFeriaPage() {
  const { hasPermission } = usePermissions()
  const puedeRegistrar = hasPermission('colecta', 'create')
  const puedeReversar = hasPermission('colecta', 'delete')
  const [params, setParams] = useSearchParams()
  const vista: Vista = VISTAS.find(([id]) => id === params.get('ver'))?.[0] ?? 'masivo'
  const ver = (v: Vista) => {
    if (v !== vista) setParams({ ver: v })
  }

  const [ubicaciones, setUbicaciones] = useState<Ubicacion[]>([])
  useEffect(() => {
    feriasService
      .obtenerUbicaciones()
      .then((r) => setUbicaciones(r.data ?? []))
      .catch(() => undefined) // sin la lista sólo falta el filtro por feria
  }, [])

  // Cada visita y cada pago vuelven a pedir el historial y las pendientes
  const { key: visita } = useLocation()
  const [pagos, setPagos] = useState(0)
  const version = `${visita}-${pagos}`
  const [cambios, setCambios] = useState(0)
  const alRegistrar = useCallback(() => setPagos((n) => n + 1), [])

  const [pedido, setPedido] = useState<{ ubicacionId: number; ano: number; semana: number; vez: number } | null>(null)

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-neutral-900">
          <HeartPulse className="h-6 w-6 text-primary-600" />
          Pago de Salud por Feria
        </h1>
        <p className="mt-1 text-sm text-neutral-500">La feria paga junta la salud de todos sus socios, hasta la semana que se elija.</p>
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

      {/* Sigue montado al mirar otra vista: no se pierde el pago a medio llenar */}
      <div className={vista === 'masivo' ? '' : 'hidden'}>
        <PagoMasivoSalud
          puedeRegistrar={puedeRegistrar}
          pedido={pedido}
          cambios={cambios}
          onRegistrado={alRegistrar}
          onVerHistorial={() => ver('historial')}
        />
      </div>
      {vista === 'pendientes' && (
        <FeriasPorPagar
          version={version}
          onCobrar={(feria) => {
            setPedido((p) => ({ ...feria, vez: (p?.vez ?? 0) + 1 }))
            ver('masivo')
          }}
        />
      )}
      {vista === 'historial' && (
        <HistorialPagosMasivos
          ubicaciones={ubicaciones}
          version={version}
          puedeEditar={puedeRegistrar}
          puedeReversar={puedeReversar}
          onCambio={() => setCambios((n) => n + 1)}
        />
      )}
    </div>
  )
}
