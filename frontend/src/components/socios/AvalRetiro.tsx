/**
 * Aval de retiro del trabajador del Triunfo (04/12): lo acumulado que carga la
 * oficina con lo que informa contabilidad, lo bloqueado por sus préstamos y lo
 * disponible. Lo bloqueado es a la vista: el dinero lo maneja contabilidad, y
 * con esto se le dice cuánto tiene comprometido si el trabajador se retira.
 */
import { useEffect, useState } from 'react'
import { Landmark } from 'lucide-react'
import * as sociosService from '../../services/sociosService'
import type { AvalRetiro as Aval } from '../../services/sociosService'
import { formatearFecha } from '../../utils/formatters'

const money = (v: number) => v.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

interface Props {
  socioId: number
  /** Para recargar cuando cambia algo afuera (al guardar el socio) */
  version?: unknown
  /** Avisa lo que se cargó, para usar lo disponible en un préstamo */
  onCargado?: (aval: Aval | null) => void
  compacto?: boolean
}

export function AvalRetiro({ socioId, version, onCargado, compacto }: Props) {
  const [aval, setAval] = useState<Aval | null>(null)

  useEffect(() => {
    let vigente = true
    sociosService
      .obtenerAvalRetiro(socioId)
      .then((r) => {
        if (!vigente) return
        setAval(r.data)
        onCargado?.(r.data)
      })
      .catch(() => {
        if (!vigente) return
        setAval(null)
        onCargado?.(null)
      })
    return () => {
      vigente = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socioId, version])

  if (!aval || !aval.es_trabajador) return null

  return (
    <div className={`rounded-lg border border-amber-200 bg-amber-50/60 ${compacto ? 'px-3 py-2' : 'px-4 py-3'} text-sm`}>
      <p className="flex items-center gap-2 font-semibold text-amber-900">
        <Landmark className="h-4 w-4" /> Aval de retiro
      </p>
      <div className="mt-1.5 grid grid-cols-3 gap-2 text-neutral-800">
        <div>
          <p className="text-xs text-neutral-500">Acumulado</p>
          <p className="font-semibold tabular-nums">${money(aval.acumulado_usd)}</p>
        </div>
        <div>
          <p className="text-xs text-neutral-500">Bloqueado</p>
          <p className="font-semibold tabular-nums text-amber-700">${money(aval.bloqueado_usd)}</p>
        </div>
        <div>
          <p className="text-xs text-neutral-500">Disponible</p>
          <p className="font-semibold tabular-nums text-emerald-700">${money(aval.disponible_usd)}</p>
        </div>
      </div>
      <p className="mt-1 text-xs text-neutral-600">
        {aval.actualizado_at
          ? `Actualizado el ${formatearFecha(aval.actualizado_at)} con lo que informa contabilidad.`
          : 'Todavía no se ha cargado el monto: se carga al editar al socio.'}
        {aval.prestamos.length > 0 &&
          ` Respalda: ${aval.prestamos
            .map((p) => `${p.numero_prestamo} (${p.tipo}, $${money(p.bloqueado_usd)} bloqueado)`)
            .join(', ')}.`}
      </p>
    </div>
  )
}
