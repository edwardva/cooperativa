/**
 * Lo recibido cada día por servicio, con totales al pie, para cotejarlo con el
 * dinero (pedido del 20/12). Tocar un día abre sus movimientos uno por uno.
 */

import { ChevronRight, Loader2 } from 'lucide-react'
import { Card } from '../ui/Card'
import { PrintableListado } from '../print/PrintableListado'
import type { MontoDia, TotalesDia } from '../../services/colectaService'
import { fechaCorta } from './presentacion'

const money = (valor: number): string =>
  valor.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** -$1,00 y no $-1,00 */
const dolares = (valor: number): string => `${valor < 0 ? '-' : ''}$${money(Math.abs(valor))}`

const SERVICIOS = [
  { clave: 'funeraria', texto: 'Funeraria' },
  { clave: 'salud', texto: 'Salud' },
  { clave: 'ahorro', texto: 'Ahorro' },
  { clave: 'prestamo', texto: 'Préstamos' },
] as const

type Columna = (typeof SERVICIOS)[number]['clave'] | 'recibido' | 'retiros' | 'neto'

const sumar = (dias: TotalesDia[], columna: Columna): MontoDia => ({
  bs: dias.reduce((t, d) => t + d[columna].bs, 0),
  usd: dias.reduce((t, d) => t + d[columna].usd, 0),
})

/** "lun 14/12/2026": el día de la semana ayuda a ubicar la jornada */
const diaLargo = (fecha: string): string => {
  const semana = new Date(`${fecha}T12:00:00Z`).toLocaleDateString('es-VE', { weekday: 'short', timeZone: 'UTC' })
  return `${semana.replace('.', '')} ${fechaCorta(fecha, true)}`
}

const Monto = ({ valor, fuerte = false }: { valor: MontoDia; fuerte?: boolean }) =>
  valor.bs === 0 && valor.usd === 0 ? (
    <span className="text-neutral-300">—</span>
  ) : (
    <>
      <span className={`block ${fuerte ? 'font-bold' : 'font-medium'} ${valor.bs < 0 ? 'text-red-600' : 'text-neutral-900'}`}>
        {money(valor.bs)}
      </span>
      <span className="block text-xs text-emerald-600">{dolares(valor.usd)}</span>
    </>
  )

interface Props {
  dias: TotalesDia[]
  /** Personas distintas del periodo: no es la suma de las de cada día */
  personas: number
  cargando: boolean
  periodo: string
  onVerDia: (fecha: string) => void
  vistaPrevia: boolean
  onCerrarVistaPrevia: () => void
}

export const DesglosePorDia = ({ dias, personas, cargando, periodo, onVerDia, vistaPrevia, onCerrarVistaPrevia }: Props) => {
  // Las columnas de retiros sólo estorban si nadie retiró
  const hayRetiros = dias.some((d) => d.retiros.bs !== 0 || d.retiros.usd !== 0)
  const columnas: { clave: Columna; texto: string }[] = [
    ...SERVICIOS,
    { clave: 'recibido', texto: 'Total recibido' },
    ...(hayRetiros
      ? [
          { clave: 'retiros' as const, texto: 'Retiros de ahorro' },
          { clave: 'neto' as const, texto: 'Queda' },
        ]
      : []),
  ]
  const totales = new Map(columnas.map((c) => [c.clave, sumar(dias, c.clave)]))
  const operaciones = dias.reduce((t, d) => t + d.operaciones, 0)
  const ancho = columnas.length + 4

  return (
    <>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        {columnas.slice(0, 5).map((c) => {
          const t = totales.get(c.clave)!
          const total = c.clave === 'recibido'
          return (
            <Card key={c.clave} className={`p-4 ${total ? 'border-primary-200 bg-primary-50/60' : ''}`}>
              <p className={`text-xs font-semibold uppercase tracking-wide ${total ? 'text-primary-700' : 'text-neutral-500'}`}>
                {c.texto}
              </p>
              <p className="mt-1.5 text-xl font-bold tabular-nums text-neutral-900">{money(t.bs)} Bs</p>
              <p className="text-sm tabular-nums text-emerald-600">{dolares(t.usd)}</p>
            </Card>
          )
        })}
      </div>

      <Card padding="none" className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-neutral-200 text-sm">
            <thead className="bg-neutral-50">
              <tr className="text-xs font-medium uppercase tracking-wider text-neutral-500">
                <th className="px-3 py-3 text-left">Día</th>
                {columnas.map((c) => (
                  <th key={c.clave} className="px-3 py-3 text-right">
                    {c.texto}
                  </th>
                ))}
                <th className="px-3 py-3 text-right">Operaciones</th>
                <th className="px-3 py-3 text-right">Personas</th>
                <th className="px-3 py-3" aria-label="Ver movimientos" />
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 bg-white tabular-nums">
              {cargando && dias.length === 0 ? (
                <tr>
                  <td colSpan={ancho} className="px-6 py-12 text-center text-neutral-500">
                    <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                  </td>
                </tr>
              ) : dias.length === 0 ? (
                <tr>
                  <td colSpan={ancho} className="px-6 py-12 text-center text-neutral-500">
                    No hay movimientos en estas fechas
                  </td>
                </tr>
              ) : (
                dias.map((d) => (
                  <tr key={d.fecha} onClick={() => onVerDia(d.fecha)} className="cursor-pointer hover:bg-primary-50/40">
                    <td className="whitespace-nowrap px-3 py-2.5 font-medium text-neutral-900">{diaLargo(d.fecha)}</td>
                    {columnas.map((c) => (
                      <td key={c.clave} className="whitespace-nowrap px-3 py-2.5 text-right">
                        <Monto valor={d[c.clave]} fuerte={c.clave === 'recibido'} />
                      </td>
                    ))}
                    <td className="px-3 py-2.5 text-right text-neutral-700">{d.operaciones}</td>
                    <td className="px-3 py-2.5 text-right text-neutral-700">{d.personas}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          onVerDia(d.fecha)
                        }}
                        className="inline-flex items-center gap-1 text-sm font-medium text-primary-700 hover:underline"
                      >
                        Ver movimientos
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {dias.length > 0 && (
              <tfoot className="border-t-2 border-neutral-300 bg-neutral-50 tabular-nums">
                <tr>
                  <td className="px-3 py-3 font-semibold text-neutral-900">
                    Total{dias.length > 1 ? ` de ${dias.length} días` : ''}
                  </td>
                  {columnas.map((c) => (
                    <td key={c.clave} className="whitespace-nowrap px-3 py-3 text-right">
                      <Monto valor={totales.get(c.clave)!} fuerte />
                    </td>
                  ))}
                  <td className="px-3 py-3 text-right font-semibold">{operaciones}</td>
                  <td className="px-3 py-3 text-right font-semibold">{personas}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </Card>

      {vistaPrevia && (
        <PrintableListado
          vistaPrevia
          onCerrarVistaPrevia={onCerrarVistaPrevia}
          titulo="Recibido por día"
          subtitulo={`Del ${periodo} · montos en bolívares`}
          filtros={[{ label: 'Fechas', value: periodo }]}
          resumenes={columnas.map((c) => {
            const t = totales.get(c.clave)!
            return { label: c.texto, value: `${money(t.bs)} Bs · ${dolares(t.usd)}` }
          })}
          columnas={['Día', ...columnas.map((c) => c.texto), 'En $', 'Oper.', 'Pers.']}
          filas={dias.map((d) => [
            diaLargo(d.fecha),
            ...columnas.map((c) => money(d[c.clave].bs)),
            money(d[hayRetiros ? 'neto' : 'recibido'].usd),
            String(d.operaciones),
            String(d.personas),
          ])}
          totales={[
            'TOTAL',
            ...columnas.map((c) => money(totales.get(c.clave)!.bs)),
            money(totales.get(hayRetiros ? 'neto' : 'recibido')!.usd),
            String(operaciones),
            String(personas),
          ]}
        />
      )}
    </>
  )
}
