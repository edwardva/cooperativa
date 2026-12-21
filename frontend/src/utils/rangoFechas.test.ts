import { describe, expect, it } from 'vitest'
import { atajosDeFecha, hoyVenezuela, sumarDias, textoRango } from './rangoFechas'

const rango = (hoy: string, texto: string) => atajosDeFecha(hoy).find((a) => a.texto === texto)!.rango

describe('rangoFechas', () => {
  it('a las 9 de la noche en Venezuela sigue siendo el mismo día', () => {
    expect(hoyVenezuela(new Date('2026-12-21T01:00:00Z'))).toBe('2026-12-20')
    expect(hoyVenezuela(new Date('2026-12-21T04:00:00Z'))).toBe('2026-12-21')
  })

  it('la semana empieza el lunes, también cuando hoy es domingo', () => {
    expect(rango('2026-12-20', 'Esta semana')).toEqual({ desde: '2026-12-14', hasta: '2026-12-20' })
    expect(rango('2026-12-21', 'Esta semana')).toEqual({ desde: '2026-12-21', hasta: '2026-12-21' })
  })

  it('ayer y el mes pasado cruzan el año', () => {
    expect(rango('2027-01-01', 'Ayer')).toEqual({ desde: '2026-12-31', hasta: '2026-12-31' })
    expect(rango('2027-01-01', 'Mes pasado')).toEqual({ desde: '2026-12-01', hasta: '2026-12-31' })
    expect(sumarDias('2028-02-28', 1)).toBe('2028-02-29')
  })

  it('escribe el rango como se lee en la hoja', () => {
    expect(textoRango({ desde: '2026-12-20', hasta: '2026-12-20' })).toBe('20/12/2026')
    expect(textoRango({ desde: '2026-12-01', hasta: '2026-12-20' })).toBe('01/12/2026 al 20/12/2026')
    expect(textoRango({ desde: '', hasta: '' })).toBe('Todas')
  })
})
