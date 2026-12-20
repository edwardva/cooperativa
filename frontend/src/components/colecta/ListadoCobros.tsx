import type { MovimientoCierre } from '../../services/colectaService'

const money = (n: number) => n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const cuando = (iso: string) =>
  new Date(iso).toLocaleString('es-VE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

/**
 * Cobro por cobro, lo que entra en un cierre de caja (19/12: "si doy cerrar
 * caja debo ver ese listado que hice"). Sólo se mira: aquí no se reversa nada.
 */
export const ListadoCobros = ({ movimientos }: { movimientos: MovimientoCierre[] }) => (
  <div className="max-h-80 overflow-auto rounded-lg border border-neutral-200">
    <table className="min-w-full text-sm">
      <thead className="sticky top-0 bg-neutral-50">
        <tr className="text-xs text-neutral-500">
          <th className="px-3 py-2 text-left font-medium">Fecha y hora</th>
          <th className="px-3 py-2 text-left font-medium">N°</th>
          <th className="px-3 py-2 text-left font-medium">Socio</th>
          <th className="px-3 py-2 text-left font-medium">Conceptos</th>
          <th className="px-3 py-2 text-right font-medium">Monto</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-neutral-100">
        {movimientos.length === 0 ? (
          <tr>
            <td colSpan={5} className="px-3 py-6 text-center text-neutral-500">
              No hay cobros
            </td>
          </tr>
        ) : (
          movimientos.map((m) => (
            <tr key={m.id} className={m.reversada ? 'text-neutral-400 line-through' : 'text-neutral-800'}>
              <td className="whitespace-nowrap px-3 py-1.5 tabular-nums">{cuando(m.fecha)}</td>
              <td className="px-3 py-1.5 font-mono">#{m.id}</td>
              <td className="px-3 py-1.5">
                {m.socio.nombre}
                <span className="ml-1.5 text-xs text-neutral-500">Exp. {m.socio.codigo_socio}</span>
                {m.reversada && (
                  <span className="ml-1.5 inline-block text-xs font-medium text-rose-700">Reversado</span>
                )}
                {(m.referencia || m.observaciones) && (
                  <p className="text-xs text-neutral-500">
                    {[m.referencia && `Ref.: ${m.referencia}`, m.observaciones].filter(Boolean).join(' · ')}
                  </p>
                )}
              </td>
              <td className="px-3 py-1.5 text-xs">
                {m.conceptos.map((c) => `${c.concepto} ${money(c.bs)}`).join(' · ')}
              </td>
              <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                Bs {money(m.total_bs)}
                <span className="ml-1.5 text-xs text-emerald-600">${money(m.total_usd)}</span>
              </td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  </div>
)
