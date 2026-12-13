/**
 * Ventana con la ficha del fiador (pedido de la cooperativa, 01/12).
 *
 * Al buscar un fiador, antes de agregarlo, se ven sus datos personales, cada
 * cuenta con su saldo, lo bloqueado y lo disponible, a quién más respalda ya y
 * sus propios préstamos abiertos: es para ver al momento si tiene dinero libre
 * o si lo tiene bloqueado. Desde aquí se escribe con cuánto respalda.
 *
 * Con `soloVer` sirve para volver a consultar a un fiador ya agregado.
 */
import { useEffect, useState } from 'react'
import { Loader2, Lock, Wallet, X } from 'lucide-react'
import { Button } from '../ui/Button'
import * as prestamosService from '../../services/prestamosService'
import type { FichaFiador as Ficha } from '../../services/prestamosService'
import { getErrorMessage } from '../../services/api'

const money = (v: number) => v.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

interface Props {
  socioId: number
  /** Monto que ya tenía escrito, si se reabre */
  montoInicial?: string
  /** Lo que falta cubrir con fiadores, como referencia */
  faltaCubrir?: number | null
  soloVer?: boolean
  /** Préstamo en divisas: sólo cuenta lo disponible en la cuenta en divisas */
  soloDivisas?: boolean
  /** Con el monto, lo que tiene bloqueado y disponible para mostrarlo en la lista */
  onAgregar?: (monto: string, saldos: { bloqueado_usd: number; disponible_usd: number }) => void
  onCerrar: () => void
}

export function FichaFiador({ socioId, montoInicial = '', faltaCubrir, soloVer, soloDivisas = false, onAgregar, onCerrar }: Props) {
  const [ficha, setFicha] = useState<Ficha | null>(null)
  const [error, setError] = useState('')
  const [monto, setMonto] = useState(montoInicial)

  useEffect(() => {
    prestamosService
      .obtenerFichaFiador(socioId, soloDivisas)
      .then((r) => setFicha(r.data))
      .catch((err) => setError(getErrorMessage(err) || 'No se pudo consultar al fiador'))
  }, [socioId, soloDivisas])

  const disponible = ficha?.totales.disponible_usd ?? 0
  const montoNum = parseFloat(monto) || 0
  const excede = montoNum > disponible + 0.009

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Fiador</p>
            <h2 className="text-xl font-semibold uppercase text-neutral-900">
              {ficha?.socio.nombre_completo ?? 'Consultando...'}
            </h2>
          </div>
          <button onClick={onCerrar} className="rounded-lg p-2 text-neutral-500 hover:bg-neutral-100" aria-label="Cerrar">
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {!ficha && !error && (
          <div className="flex items-center gap-2 py-10 text-neutral-500">
            <Loader2 className="h-5 w-5 animate-spin" /> Consultando cuentas...
          </div>
        )}

        {ficha && (
          <div className="space-y-5">
            {/* Datos personales */}
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-sm sm:grid-cols-3">
              {(
                [
                  ['Expediente', ficha.socio.codigo_socio],
                  ['Cédula', ficha.socio.cedula],
                  ['Estado', ficha.socio.estado],
                  ['Teléfono', ficha.socio.telefono],
                  ['Sector', ficha.socio.sector],
                  ['Nacimiento', ficha.socio.fecha_nacimiento ? ficha.socio.fecha_nacimiento.slice(0, 10).split('-').reverse().join('/') : null],
                  ['Correo', ficha.socio.email],
                  ['Dirección', ficha.socio.direccion],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className={k === 'Dirección' ? 'col-span-2 sm:col-span-3' : ''}>
                  <dt className="text-xs text-neutral-500">{k}</dt>
                  <dd className={`font-medium ${k === 'Estado' && v !== 'activo' ? 'text-red-700' : 'text-neutral-900'}`}>{v || '—'}</dd>
                </div>
              ))}
            </dl>

            {/* Cuentas: saldo, bloqueado y disponible */}
            <div>
              <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                <Wallet className="h-4 w-4" /> Cuentas de ahorro
              </p>
              <div className="overflow-x-auto rounded-xl border border-neutral-200">
                <table className="min-w-full text-sm">
                  <thead className="bg-neutral-50 text-xs uppercase tracking-wider text-neutral-500">
                    <tr>
                      <th className="px-3 py-2 text-left">Cuenta</th>
                      <th className="px-3 py-2 text-left">Tipo</th>
                      <th className="px-3 py-2 text-right">Saldo USD</th>
                      <th className="px-3 py-2 text-right">Bloqueado USD</th>
                      <th className="px-3 py-2 text-right">Disponible USD</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {ficha.cuentas.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-3 py-4 text-center text-neutral-500">No tiene cuentas de ahorro activas</td>
                      </tr>
                    )}
                    {ficha.cuentas.map((c) => (
                      <tr
                        key={c.id}
                        className={c.cuenta_para_respaldo === false ? 'text-neutral-400 opacity-60' : undefined}
                        title={c.cuenta_para_respaldo === false ? 'En un préstamo en divisas no respalda' : undefined}
                      >
                        <td className="px-3 py-2 font-mono">{c.numero_cuenta}</td>
                        <td className="px-3 py-2">
                          {c.tipo}
                          {c.moneda === 'bs' && c.saldo_bs > 0 && (
                            <span className="block text-xs text-neutral-500">{money(c.saldo_bs)} Bs</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{money(c.saldo_usd)}</td>
                        <td className={`px-3 py-2 text-right tabular-nums ${c.bloqueado_usd > 0 ? 'text-amber-700' : 'text-neutral-400'}`}>
                          {money(c.bloqueado_usd)}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-emerald-700">{money(c.disponible_usd)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-neutral-50 font-semibold">
                    <tr>
                      <td className="px-3 py-2" colSpan={2}>{soloDivisas ? 'Total en divisas' : 'Total'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(ficha.totales.saldo_usd)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-amber-700">{money(ficha.totales.bloqueado_usd)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-emerald-700">{money(ficha.totales.disponible_usd)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              {soloDivisas && (
                <p className="mt-2 text-xs text-neutral-600">
                  Es un préstamo en divisas: sólo puede fiar con su cuenta de ahorro en divisas. Las cuentas en bolívares
                  se muestran apagadas y no cuentan.
                </p>
              )}
              {/* Cuánto tiene bloqueado y cuánto le queda para fiar (03/12) */}
              <p className="mt-2 rounded-lg bg-neutral-50 px-3 py-2 text-sm text-neutral-800">
                Tiene <span className="font-semibold text-amber-700">${money(ficha.totales.bloqueado_usd)} bloqueado</span> y{' '}
                <span className="font-semibold text-emerald-700">${money(ficha.totales.disponible_usd)} disponible</span>
                {soloDivisas ? ' en divisas' : ''} para fiar.
              </p>
            </div>

            {/* Por qué tiene dinero bloqueado */}
            {(ficha.respalda_a.length > 0 || ficha.prestamos_propios.length > 0) && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4 text-sm">
                <p className="mb-2 flex items-center gap-2 font-semibold text-amber-900">
                  <Lock className="h-4 w-4" /> Compromisos vigentes
                </p>
                <ul className="space-y-1 text-amber-900">
                  {ficha.respalda_a.map((r) => (
                    <li key={r.numero_prestamo}>
                      Fiador del préstamo <span className="font-mono">{r.numero_prestamo}</span> de {r.deudor} ({r.estado}): respalda $
                      {money(r.garantizado_usd)}, bloqueado ${money(r.bloqueado_usd)}
                    </li>
                  ))}
                  {ficha.prestamos_propios.map((p) => (
                    <li key={p.numero_prestamo}>
                      Préstamo propio <span className="font-mono">{p.numero_prestamo}</span> de {p.tipo} ({p.estado}): debe $
                      {money(p.saldo_capital_usd)} de capital
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Con cuánto respalda */}
            {!soloVer && (
              <div className="rounded-xl border border-primary-200 bg-primary-50/40 p-4">
                <label className="block text-sm font-medium text-neutral-800">
                  ¿Con cuánto respalda este fiador? (USD)
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    autoFocus
                    value={monto}
                    onChange={(e) => setMonto(e.target.value)}
                    placeholder={`Hasta ${money(disponible)}`}
                    className="mt-1.5 w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-primary-500"
                  />
                </label>
                <p className="mt-1.5 text-xs text-neutral-600">
                  Tiene ${money(disponible)} disponible{soloDivisas ? ' en su ahorro en divisas' : ''}.
                  {montoNum > 0 &&
                    !excede &&
                    ` Al afianzar $${money(montoNum)} quedan $${money(disponible - montoNum)} disponibles y $${money(
                      (ficha?.totales.bloqueado_usd ?? 0) + montoNum
                    )} bloqueados.`}
                  {faltaCubrir != null && faltaCubrir > 0 && ` Falta cubrir $${money(faltaCubrir)} con fiadores.`} No es necesario
                  comprometer todo su ahorro; si el monto no es suficiente, agregue otro fiador.
                </p>
                {excede && <p className="mt-1 text-sm text-red-600">Supera lo que tiene disponible.</p>}
              </div>
            )}
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" onClick={onCerrar}>
            {soloVer ? 'Cerrar' : 'Cancelar'}
          </Button>
          {!soloVer && (
            <Button
              disabled={!ficha || ficha.socio.estado !== 'activo' || montoNum <= 0 || excede}
              onClick={() =>
                ficha &&
                onAgregar?.(monto, {
                  bloqueado_usd: ficha.totales.bloqueado_usd,
                  disponible_usd: ficha.totales.disponible_usd,
                })
              }
            >
              Agregar fiador
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
