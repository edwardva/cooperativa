/**
 * Ventana común de las libretas (ahorro, divisas y préstamo), 20/12: se ve la
 * libreta, se eligen los movimientos y el renglón donde se empieza a escribir,
 * y se imprime como PDF (ver pdfLibreta.ts).
 */
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { MarcoVistaPrevia } from './MarcoVistaPrevia'
import { TextoLibreta, estilosHojaLibreta } from './libretaComun'
import { crearPdfLibreta, imprimirPdf, ubicarRenglones, type Ajuste, type TextoHoja } from './pdfLibreta'

export interface MovimientosLibreta {
  /** Uno por movimiento, del más viejo al más nuevo: lo que se lee para elegirlo */
  filas: { fecha: string; detalle: string; monto: string; deHoy: boolean }[]
  filasPorHoja: number
  /** Los textos del movimiento `indice` escrito en la línea `linea` (desde 0) */
  dibujar: (indice: number, linea: number) => TextoHoja[]
  /** Títulos de columna, para la libreta que no los trae impresos: sólo si se empieza de cero */
  titulos?: TextoHoja[]
}

interface Props {
  titulo: string
  hoja: { ancho: number; alto: number }
  /** Con qué nombre se recuerda la corrección de posición en esta computadora */
  ajusteId: string
  encabezado?: TextoHoja[]
  movimientos?: MovimientosLibreta
  onCerrar?: () => void
}

const leerAjuste = (clave: string): Ajuste => {
  try {
    const v = JSON.parse(localStorage.getItem(clave) ?? '{}') as Partial<Ajuste>
    return { x: Number(v.x) || 0, y: Number(v.y) || 0 }
  } catch {
    return { x: 0, y: 0 }
  }
}

const control =
  'rounded-lg border border-neutral-200 bg-white px-2 py-1.5 text-sm outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100'

export const LibretaParaImprimir = ({ titulo, hoja, ajusteId, encabezado, movimientos, onCerrar }: Props) => {
  useEffect(() => {
    document.body.classList.add('print-portal-active')
    return () => document.body.classList.remove('print-portal-active')
  }, [])

  const filas = movimientos?.filas ?? []
  const filasPorHoja = movimientos?.filasPorHoja ?? 1
  // Lo normal es anotar lo que se acaba de cobrar
  const [elegidos, setElegidos] = useState<Set<number>>(() => new Set(filas.flatMap((f, i) => (f.deHoy ? [i] : []))))
  const [inicioElegido, setInicioElegido] = useState<number | null>(null)

  const orden = [...elegidos].sort((a, b) => a - b)
  // Mientras no lo cambien: el renglón que le toca al primero si la libreta va completa
  const inicio = inicioElegido ?? ((orden[0] ?? 0) % filasPorHoja) + 1

  const clave = `libreta-ajuste:${ajusteId}`
  const [ajuste, setAjuste] = useState<Ajuste>(() => leerAjuste(clave))
  const cambiarAjuste = (nuevo: Ajuste) => {
    setAjuste(nuevo)
    localStorage.setItem(clave, JSON.stringify(nuevo))
  }

  const paginas: TextoHoja[][] = encabezado
    ? [encabezado]
    : ubicarRenglones(orden, inicio, filasPorHoja).map((renglones, p) => [
        ...(p === 0 && inicio === 1 && orden[0] === 0 ? (movimientos?.titulos ?? []) : []),
        ...renglones.flatMap(({ fila, linea }) => movimientos!.dibujar(fila, linea)),
      ])

  const imprimir = () => {
    if (paginas.length > 0) imprimirPdf(crearPdfLibreta(paginas, ajuste))
  }

  // Ctrl+P imprimiría la página, con la dirección del sitio: se manda el PDF
  useEffect(() => {
    const alPresionar = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'p') return
      e.preventDefault()
      imprimir()
    }
    window.addEventListener('keydown', alPresionar)
    return () => window.removeEventListener('keydown', alPresionar)
  })

  const alternar = (i: number) => {
    const copia = new Set(elegidos)
    if (!copia.delete(i)) copia.add(i)
    setElegidos(copia)
  }
  const soloHoy = useMemo(() => filas.flatMap((f, i) => (f.deHoy ? [i] : [])), [filas])

  const panel = (
    <div className="flex w-full shrink-0 flex-col gap-4 overflow-y-auto border-b border-neutral-200 bg-white p-4 text-sm text-neutral-800 lg:w-[24rem] lg:border-b-0 lg:border-r">
      {movimientos && (
        <>
          <div>
            <p className="font-semibold text-neutral-900">1. Marque los movimientos a imprimir</p>
            <div className="mt-1 flex gap-3 text-xs font-medium text-primary-700">
              <button type="button" className="underline" onClick={() => setElegidos(new Set(soloHoy))}>
                Los de hoy ({soloHoy.length})
              </button>
              <button type="button" className="underline" onClick={() => setElegidos(new Set(filas.keys()))}>
                Todos ({filas.length})
              </button>
              <button type="button" className="underline" onClick={() => setElegidos(new Set())}>
                Ninguno
              </button>
            </div>
            {/* Los más nuevos primero: son los que se anotan */}
            <ul className="mt-2 max-h-72 divide-y divide-neutral-100 overflow-y-auto rounded-lg border border-neutral-200">
              {filas.length === 0 && <li className="px-3 py-4 text-center text-neutral-500">No hay movimientos</li>}
              {filas
                .map((f, i) => (
                  <li key={i}>
                    <label className="flex cursor-pointer items-center gap-2 px-3 py-1.5 hover:bg-neutral-50">
                      <input type="checkbox" checked={elegidos.has(i)} onChange={() => alternar(i)} />
                      <span className="tabular-nums">{f.fecha}</span>
                      <span className="text-neutral-500">{f.detalle}</span>
                      <span className="ml-auto tabular-nums">{f.monto}</span>
                    </label>
                  </li>
                ))
                .reverse()}
            </ul>
          </div>
          <label className="flex items-center justify-between gap-3 font-semibold text-neutral-900">
            2. Empezar en el renglón
            <select value={inicio} onChange={(e) => setInicioElegido(Number(e.target.value))} className={control}>
              {Array.from({ length: filasPorHoja }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
          {paginas.length > 1 && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
              No cabe en una sola hoja: saldrán {paginas.length}. Pase la hoja de la libreta entre una y otra.
            </p>
          )}
        </>
      )}
      <div>
        <p className="font-semibold text-neutral-900">Si no cae en su sitio</p>
        <p className="mt-0.5 text-xs text-neutral-500">
          Mida con una regla cuánto hay que moverlo. Con un número negativo va a la izquierda o hacia arriba. Se guarda en
          esta computadora.
        </p>
        <div className="mt-2 grid grid-cols-2 gap-3">
          {(
            [
              ['x', 'A la derecha (mm)'],
              ['y', 'Hacia abajo (mm)'],
            ] as const
          ).map(([eje, nombre]) => (
            <label key={eje} className="text-xs font-medium text-neutral-600">
              <span className="mb-1 block">{nombre}</span>
              <input
                type="number"
                step="0.5"
                value={ajuste[eje]}
                onChange={(e) => cambiarAjuste({ ...ajuste, [eje]: Number(e.target.value) || 0 })}
                className={`${control} w-full`}
              />
            </label>
          ))}
        </div>
      </div>
      <p className="text-xs text-neutral-500">
        En el cuadro de imprimir use la escala «Predeterminada» (100 %), sin ajustar al papel.
      </p>
    </div>
  )

  return createPortal(
    <div className="libreta-print-host en-vista-previa">
      <MarcoVistaPrevia
        activa
        titulo={titulo}
        onCerrar={onCerrar}
        anchoHoja={`calc(${hoja.ancho}pt + 64px)`}
        onImprimir={paginas.length > 0 ? imprimir : null}
        panel={panel}
      >
        <style>{estilosHojaLibreta(hoja)}</style>
        {paginas.length === 0 && <p className="py-12 text-center text-sm text-neutral-500">Marque al menos un movimiento</p>}
        {paginas.map((textos, p) => (
          <div key={p} className="libreta-hoja">
            <div style={{ position: 'absolute', inset: 0, transform: `translate(${ajuste.x}mm, ${ajuste.y}mm)` }}>
              {textos.map((t, i) => (
                <TextoLibreta key={i} {...t} anchoHoja={hoja.ancho}>
                  {t.texto}
                </TextoLibreta>
              ))}
            </div>
          </div>
        ))}
      </MarcoVistaPrevia>
    </div>,
    document.body
  )
}
