/**
 * Cuánto se cobra por un abono a préstamo en la colecta.
 *
 * Lo que escribe el cajero va al capital y el interés corrido hasta hoy (más la
 * mora) se SUMA: con $1,00 y $0,03 de interés se cobran $1,03 (pedido del
 * 17/12). El backend aplica primero la mora y el interés y después el capital,
 * así que al capital llega justo lo escrito. Un 0 escrito cobra sólo el interés;
 * el campo vacío no cobra nada.
 */

import type { Cobrable } from '../../services/colectaService'

const redondear = (v: number): number => Math.round(v * 100) / 100

export interface CobroAbono {
  capital: number
  interes: number
  total: number
}

export const cobroDeAbono = (
  prestamo: Pick<Cobrable, 'interes_a_cobrar_usd'>,
  escrito: string | undefined
): CobroAbono => {
  const capital = redondear(parseFloat(escrito ?? ''))
  if (!Number.isFinite(capital) || capital < 0) return { capital: 0, interes: 0, total: 0 }
  const interes = prestamo.interes_a_cobrar_usd ?? 0
  return { capital, interes, total: redondear(capital + interes) }
}

/** Capital de la cuota de hoy: lo que se escribe para cobrar la cuota completa */
export const capitalDeCuota = (
  prestamo: Pick<Cobrable, 'interes_a_cobrar_usd' | 'monto_sugerido_usd'>
): number => redondear((prestamo.monto_sugerido_usd ?? 0) - (prestamo.interes_a_cobrar_usd ?? 0))
