/**
 * Desde / Hasta con los rangos de siempre a un toque. Es el filtro de fecha de
 * los listados y reportes: la cooperativa busca por fecha en todas partes (20/12).
 */

import { atajosDeFecha, type RangoFechas } from '../../utils/rangoFechas'

const controlClass =
  'w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 outline-none transition-all focus:border-primary-500 focus:ring-2 focus:ring-primary-100'

interface Props {
  valor: RangoFechas
  onCambiar: (rango: RangoFechas) => void
  /** Qué fecha es: "Otorgado", "Cobrado"… */
  etiqueta?: string
  /** Ofrece «Todas», para listados que no obligan a poner fecha */
  permiteTodas?: boolean
}

export const FiltroFechas = ({ valor, onCambiar, etiqueta, permiteTodas = false }: Props) => {
  const atajos = [
    ...(permiteTodas ? [{ texto: 'Todas', rango: { desde: '', hasta: '' } }] : []),
    ...atajosDeFecha(),
  ]
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-sm font-medium text-neutral-700">
        <span className="mb-1.5 block">{etiqueta ? `${etiqueta} desde` : 'Desde'}</span>
        <input
          type="date"
          value={valor.desde}
          onChange={(e) => onCambiar({ ...valor, desde: e.target.value })}
          className={controlClass}
        />
      </label>
      <label className="text-sm font-medium text-neutral-700">
        <span className="mb-1.5 block">Hasta</span>
        <input
          type="date"
          value={valor.hasta}
          onChange={(e) => onCambiar({ ...valor, hasta: e.target.value })}
          className={controlClass}
        />
      </label>
      <div className="flex flex-wrap gap-1.5 pb-1">
        {atajos.map((a) => {
          const activo = a.rango.desde === valor.desde && a.rango.hasta === valor.hasta
          return (
            <button
              key={a.texto}
              type="button"
              aria-pressed={activo}
              onClick={() => onCambiar(a.rango)}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                activo
                  ? 'border-primary-600 bg-primary-50 text-primary-700'
                  : 'border-neutral-200 bg-white text-neutral-600 hover:border-neutral-300'
              }`}
            >
              {a.texto}
            </button>
          )
        })}
      </div>
    </div>
  )
}
