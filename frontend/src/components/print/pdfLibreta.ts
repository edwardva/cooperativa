/**
 * PDF de la libreta (20/12).
 *
 * Como página web, la libreta salía mal en la impresora: el navegador centraba
 * la hoja de 18 x 12 cm en el papel configurado y le agregaba la fecha, el
 * título y la dirección del sitio. Un PDF no lleva nada de eso y, pidiéndole que
 * no ajuste la escala, sale a tamaño real desde la esquina de arriba a la
 * izquierda, que es como lo hacía el sistema actual. Por eso la hoja y las
 * posiciones son las mismas de sus PDF (650 x 792 pt).
 *
 * Se escribe a mano porque es sólo texto suelto con las letras que todo lector
 * de PDF ya trae; no hace falta una librería.
 */

export interface TextoHoja {
  /** Borde izquierdo o, alineado a la derecha, el derecho. En puntos */
  x: number
  /** Línea base, en puntos desde arriba */
  base: number
  letra: number
  alinear?: 'izq' | 'der'
  /** Courier en vez de Helvetica */
  monoespaciada?: boolean
  texto: string
}

/** Corrección de la posición, en milímetros: a la derecha y hacia abajo */
export interface Ajuste {
  x: number
  y: number
}

const HOJA_PDF = { ancho: 650, alto: 792 }
const MM = 72 / 25.4

/** Ancho de los caracteres de montos y fechas en Helvetica, en milésimas de la letra */
const ANCHO_HELVETICA: Record<string, number> = { ',': 278, '.': 278, '/': 278, ' ': 278, '-': 333 }
const anchoTexto = (t: TextoHoja): number =>
  ([...t.texto].reduce((s, c) => s + (t.monoespaciada ? 600 : (ANCHO_HELVETICA[c] ?? 556)), 0) * t.letra) / 1000

/** Una letra por byte (WinAnsi): alcanza para Ñ y acentos; lo demás sale como "?" */
const aTextoPdf = (texto: string): string =>
  [...texto.normalize('NFC')]
    .map((c) => (c.charCodeAt(0) > 255 || c.length > 1 ? '?' : c))
    .join('')
    .replace(/[\\()]/g, '\\$&')

export const crearPdfLibreta = (paginas: TextoHoja[][], ajuste: Ajuste = { x: 0, y: 0 }): Uint8Array => {
  const objetos: string[] = []
  const idPagina = (i: number) => 5 + i * 2
  objetos.push(
    // PrintScaling None: el navegador no ajusta al papel ni centra
    '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>',
    `<< /Type /Pages /Count ${paginas.length} /Kids [${paginas.map((_, i) => `${idPagina(i)} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>'
  )
  paginas.forEach((textos, i) => {
    const contenido = textos
      .map((t) => {
        const x = t.x - (t.alinear === 'der' ? anchoTexto(t) : 0) + ajuste.x * MM
        const y = HOJA_PDF.alto - t.base - ajuste.y * MM
        return `BT /${t.monoespaciada ? 'F2' : 'F1'} ${t.letra} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${aTextoPdf(t.texto)}) Tj ET`
      })
      .join('\n')
    objetos.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${HOJA_PDF.ancho} ${HOJA_PDF.alto}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${idPagina(i) + 1} 0 R >>`,
      `<< /Length ${contenido.length} >>\nstream\n${contenido}\nendstream`
    )
  })

  let pdf = '%PDF-1.4\n'
  const posiciones = objetos.map((o, i) => {
    const posicion = pdf.length
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`
    return posicion
  })
  const tabla = pdf.length
  pdf +=
    `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n` +
    posiciones.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${tabla}\n%%EOF`
  return Uint8Array.from(pdf, (c) => c.charCodeAt(0))
}

const ID_MARCO = 'marco-pdf-libreta'

/** Abre el cuadro de imprimir del navegador con el PDF, sin salir de la pantalla */
export const imprimirPdf = (pdf: Uint8Array): void => {
  // El anterior se quita ahora y no al terminar: con el cuadro abierto todavía se lee
  const previo = document.getElementById(ID_MARCO) as HTMLIFrameElement | null
  if (previo) {
    URL.revokeObjectURL(previo.src)
    previo.remove()
  }
  const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: 'application/pdf' }))
  const marco = document.createElement('iframe')
  marco.id = ID_MARCO
  marco.title = 'Libreta para imprimir'
  // Sin display:none: así algunos navegadores no llegan a cargar el PDF
  marco.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0'
  marco.onload = () => {
    try {
      // Sin pasarle el foco: si no, Esc dejaría de cerrar la ventana de la libreta
      marco.contentWindow!.print()
    } catch {
      // El navegador no deja imprimirlo desde aquí: se abre y se imprime desde allí
      window.open(url, '_blank')
    }
  }
  marco.src = url
  document.body.appendChild(marco)
}

/**
 * En qué hoja y renglón cae cada movimiento elegido si se empieza en el renglón
 * `inicio` (desde 1). Al llenarse la hoja se sigue en el 1 de la siguiente.
 */
export const ubicarRenglones = <T,>(elegidos: T[], inicio: number, filasPorHoja: number): { fila: T; linea: number }[][] => {
  const hojas: { fila: T; linea: number }[][] = []
  elegidos.forEach((fila, i) => {
    const posicion = inicio - 1 + i
    const hoja = Math.floor(posicion / filasPorHoja)
    ;(hojas[hoja] ??= []).push({ fila, linea: posicion % filasPorHoja })
  })
  return hojas
}
