import { describe, expect, it } from 'vitest'
import { capitalDeCuota, cobroDeAbono } from './abonoPrestamo'

// El préstamo 081077 de la captura: 8,00 de capital y 0,03 de interés
const prestamo = { interes_a_cobrar_usd: 0.03, monto_sugerido_usd: 8.03 }

describe('cobroDeAbono', () => {
  it('suma el interés a lo que escribe el cajero', () => {
    expect(cobroDeAbono(prestamo, '1')).toEqual({ capital: 1, interes: 0.03, total: 1.03 })
  })

  it('con 0 cobra sólo el interés', () => {
    expect(cobroDeAbono(prestamo, '0')).toEqual({ capital: 0, interes: 0.03, total: 0.03 })
  })

  it('sin monto no cobra nada', () => {
    for (const v of [undefined, '', 'x', '-1']) expect(cobroDeAbono(prestamo, v).total).toBe(0)
  })

  it('la cuota de hoy escribe su capital y cobra la cuota exacta', () => {
    const capital = capitalDeCuota(prestamo)
    expect(capital).toBe(8)
    expect(cobroDeAbono(prestamo, String(capital)).total).toBe(8.03)
  })

  it('un préstamo viejo (interés prefijado) cobra lo escrito', () => {
    expect(cobroDeAbono({ interes_a_cobrar_usd: 0 }, '5').total).toBe(5)
  })
})
