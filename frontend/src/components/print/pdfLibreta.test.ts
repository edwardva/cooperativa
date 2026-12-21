import { describe, expect, it } from 'vitest'
import { crearPdfLibreta, ubicarRenglones } from './pdfLibreta'

const texto = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('')

describe('ubicarRenglones', () => {
  it('empieza en el renglón pedido y pasa a la hoja siguiente', () => {
    expect(ubicarRenglones(['a', 'b', 'c'], 16, 17)).toEqual([
      [{ fila: 'a', linea: 15 }, { fila: 'b', linea: 16 }],
      [{ fila: 'c', linea: 0 }],
    ])
  })
  it('sin nada elegido no hay hojas', () => expect(ubicarRenglones([], 3, 17)).toEqual([]))
})

describe('crearPdfLibreta', () => {
  it('coloca el texto desde arriba a la izquierda y alinea los montos a la derecha', () => {
    const pdf = texto(crearPdfLibreta([[
      { x: 31.19, base: 322.5, letra: 12, monoespaciada: true, texto: 'Apellidos:PEÑA (HIJO)' },
      { x: 100, base: 52, letra: 10, alinear: 'der', texto: '1.00' },
    ]]))
    expect(pdf).toContain('/F2 12 Tf 31.19 469.50 Td (Apellidos:PEÑA \\(HIJO\\)) Tj')
    expect(pdf).toContain('/F1 10 Tf 80.54 740.00 Td (1.00) Tj')
    expect(pdf).toContain('/PrintScaling /None')
  })
  it('el ajuste en milímetros mueve a la derecha y hacia abajo', () => {
    expect(texto(crearPdfLibreta([[{ x: 0, base: 0, letra: 8, texto: 'a' }]], { x: 25.4, y: 25.4 }))).toContain('72.00 720.00 Td')
  })
  it('la tabla de posiciones apunta a cada objeto', () => {
    const pdf = texto(crearPdfLibreta([[{ x: 1, base: 1, letra: 8, texto: 'ñ' }], []]))
    const filas = [...pdf.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]))
    expect(filas).toHaveLength(8)
    filas.forEach((p, i) => expect(pdf.slice(p).startsWith(`${i + 1} 0 obj`)).toBe(true))
  })
})
