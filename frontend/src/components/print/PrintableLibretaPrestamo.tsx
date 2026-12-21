/**
 * ============================================
 * IMPRESION: libreta del prestamo
 * ============================================
 *
 * "Actualizar Libreta" y "Encabezado Libreta" del cobro de prestamos en el
 * sistema actual (colecta/prestamos/rep_act_lib_pre.php y rep_enc_lib_pre.php).
 * Una fila por abono, en bolivares y en dolares:
 *
 *   Numero  Id  Cuota  Fecha  Monto  Monto$  Abono  Abono$  Int  Int$  Saldo  Saldo$
 *
 * - La fila 0 es la entrega: Monto y Saldo son lo financiado (sin la inicial).
 * - Abono es lo que fue a capital; Int, el interes (y la mora, si hubo).
 * - Saldo$ es el capital que queda. Saldo en Bs va restando el abono en Bs
 *   desde lo entregado, como en la libreta vieja (no se recalcula a la tasa).
 * - Los abonos reversados no salen.
 *
 * Misma hoja que la de ahorro: la libreta abierta, 18 x 12 cm. Los titulos de
 * columna salen en la primera hoja, como en la libreta vieja; caben 16 filas
 * (la 0 y las cuotas 1 a 15) y la siguiente hoja sigue desde arriba.
 *
 * Las posiciones salen del PDF del sistema actual (letra de 8 pt, 14,17 pt
 * entre lineas). Si no cuadra, se ajusta en HOJA_LIBRETA (libretaComun),
 * GEOMETRIA y COLUMNAS, nada mas.
 */

import { LibretaParaImprimir } from './LibretaParaImprimir'
import type { TextoHoja } from './pdfLibreta'
import { esReversableHoy as esDeHoy } from '../../utils/reversoDelDia'
import type { PrestamoDetalle } from '../../services/prestamosService'
import {
  HOJA_LIBRETA,
  fechaLibreta,
  fechaMovimientoLibreta,
  montoLibreta,
} from './libretaComun'

/** Todo en puntos (pt), desde la esquina de arriba a la izquierda */
const GEOMETRIA = {
  /** Linea base de los titulos de columna */
  titulos: 792 - 745.66,
  /** Linea base de la fila 0 (la entrega) */
  primeraFila: 792 - 731.49,
  paso: 14.17,
  filasPorHoja: 16,
  letra: 8,
  /** Encabezado del socio ("Encabezado Libreta"): letra de 14 pt */
  encabezado: { x: 31.19, primeraLinea: 792 - 409.37, paso: 19.84, letra: 14 },
}

interface Renglon {
  numero: string
  item: number
  fecha: string
  de_hoy: boolean
  monto_bs: number
  monto_usd: number
  abono_bs: number
  abono_usd: number
  interes_bs: number
  interes_usd: number
  saldo_bs: number
  saldo_usd: number
}

/** Titulos de columna: borde izquierdo de cada uno */
const TITULOS: [number, string][] = [
  [45.36, 'Numero'],
  [107.72, 'Fecha'],
  [167.69, 'Monto'],
  [205.76, 'Monto$'],
  [243.33, 'Abono'],
  [272.9, 'Abono$'],
  [319.93, 'Int'],
  [343.82, 'Int$'],
  [379.23, 'Saldo'],
  [421.75, 'Saldo'],
]

/** `x`: borde izquierdo (texto) o derecho (montos), como las celdas del PDF viejo */
const COLUMNAS: { x: number; alinear: 'izq' | 'der'; valor: (r: Renglon) => string }[] = [
  { x: 45.36, alinear: 'izq', valor: (r) => r.numero },
  // Id y cuota: el sistema actual repite el mismo correlativo
  { x: 79.37, alinear: 'izq', valor: (r) => String(r.item) },
  { x: 93.55, alinear: 'izq', valor: (r) => String(r.item) },
  { x: 107.72, alinear: 'izq', valor: (r) => r.fecha },
  { x: 189.92, alinear: 'der', valor: (r) => montoLibreta(r.monto_bs) },
  { x: 232.44, alinear: 'der', valor: (r) => montoLibreta(r.monto_usd) },
  { x: 266.46, alinear: 'der', valor: (r) => montoLibreta(r.abono_bs) },
  { x: 300.48, alinear: 'der', valor: (r) => montoLibreta(r.abono_usd) },
  { x: 328.83, alinear: 'der', valor: (r) => montoLibreta(r.interes_bs) },
  { x: 357.17, alinear: 'der', valor: (r) => montoLibreta(r.interes_usd) },
  { x: 399.69, alinear: 'der', valor: (r) => montoLibreta(r.saldo_bs) },
  { x: 442.2, alinear: 'der', valor: (r) => montoLibreta(r.saldo_usd) },
]

const n = (v: string | number | null | undefined): number => Number(v ?? 0)
const redondear = (v: number): number => Math.round(v * 100) / 100

/**
 * El numero cabe en 34 pt antes del Id. Los migrados traen el del sistema
 * actual (080366); los nuevos (PR-2026-00001) no caben y va el correlativo.
 */
const numeroCorto = (numero: string): string =>
  numero.length <= 7 ? numero : (numero.split('-').pop() ?? numero)

/** Las filas de la libreta: la entrega y despues cada abono vigente */
export const renglonesLibretaPrestamo = (p: PrestamoDetalle): Renglon[] => {
  const numero = numeroCorto(p.numero_prestamo)
  // Lo que se financió, como lo da el sistema (03/12): la inicial pagada con
  // ahorro no se descuenta, así que no siempre es el monto menos la inicial
  const financiadoUsd = redondear(p.resumen.monto_deudor_usd ?? n(p.monto_original_usd) - n(p.inicial_usd))
  const financiadoBs = redondear(financiadoUsd * n(p.tasa_cambio_inicial))

  const renglones: Renglon[] = [
    {
      numero,
      item: 0,
      fecha: fechaLibreta(p.fecha_desembolso),
      // Fecha sin hora: se compara el día tal cual
      de_hoy: fechaLibreta(p.fecha_desembolso) === fechaMovimientoLibreta(new Date().toISOString()),
      monto_bs: financiadoBs,
      monto_usd: financiadoUsd,
      abono_bs: 0,
      abono_usd: 0,
      interes_bs: 0,
      interes_usd: 0,
      saldo_bs: financiadoBs,
      saldo_usd: financiadoUsd,
    },
  ]

  let saldoBs = financiadoBs
  let saldoUsd = financiadoUsd
  const abonos = p.abonos
    .filter((a) => !a.reversado)
    .sort((a, b) => new Date(a.fecha_abono).getTime() - new Date(b.fecha_abono).getTime() || a.id - b.id)
  abonos.forEach((a, i) => {
    const abonoBs = n(a.aplicado_capital_bs)
    const abonoUsd = n(a.aplicado_capital_usd)
    saldoBs = redondear(saldoBs - abonoBs)
    saldoUsd = redondear(saldoUsd - abonoUsd)
    renglones.push({
      numero,
      item: i + 1,
      fecha: fechaMovimientoLibreta(a.fecha_abono),
      de_hoy: esDeHoy(a.fecha_abono),
      monto_bs: 0,
      monto_usd: 0,
      abono_bs: abonoBs,
      abono_usd: abonoUsd,
      interes_bs: redondear(n(a.aplicado_interes_bs) + n(a.aplicado_mora_bs)),
      interes_usd: redondear(n(a.aplicado_interes_usd) + n(a.aplicado_mora_usd)),
      saldo_bs: Math.max(saldoBs, 0),
      saldo_usd: Math.max(saldoUsd, 0),
    })
  })
  return renglones
}

interface Props {
  prestamo: PrestamoDetalle
  /** movimientos: "Actualizar Libreta"; encabezado: "Encabezado Libreta" */
  modo: 'movimientos' | 'encabezado'
  onCerrarVistaPrevia?: () => void
}

export const PrintableLibretaPrestamo = ({ prestamo, modo, onCerrarVistaPrevia }: Props) => {
  const renglones = renglonesLibretaPrestamo(prestamo)
  const s = prestamo.socio
  const encabezado: TextoHoja[] = [
    `Asociado:${s.codigo_socio}`,
    `Fecha_Ing:${fechaLibreta(s.fecha_inscripcion ?? null)}`,
    `Apellidos:${s.apellido.toUpperCase()}`,
    `Nombres:${s.nombre.toUpperCase()}`,
    `Cedula:${s.cedula}`,
  ].map((texto, i) => ({
    x: GEOMETRIA.encabezado.x,
    base: GEOMETRIA.encabezado.primeraLinea + i * GEOMETRIA.encabezado.paso,
    letra: GEOMETRIA.encabezado.letra,
    texto,
  }))

  return (
    <LibretaParaImprimir
      titulo={`Libreta del préstamo ${prestamo.numero_prestamo}: ${modo === 'encabezado' ? 'encabezado' : 'movimientos'}`}
      hoja={HOJA_LIBRETA[modo]}
      ajusteId={`prestamo-${modo}`}
      onCerrar={onCerrarVistaPrevia}
      {...(modo === 'encabezado'
        ? { encabezado }
        : {
            movimientos: {
              filas: renglones.map((r) => ({
                fecha: r.fecha,
                detalle: r.item === 0 ? 'Entrega' : `Cuota ${r.item}`,
                monto: `Bs ${montoLibreta(r.item === 0 ? r.monto_bs : r.abono_bs + r.interes_bs)}`,
                deHoy: r.de_hoy,
              })),
              filasPorHoja: GEOMETRIA.filasPorHoja,
              titulos: TITULOS.map(([x, texto]) => ({ x, base: GEOMETRIA.titulos, letra: GEOMETRIA.letra, texto })),
              dibujar: (indice, linea) =>
                COLUMNAS.map((c) => ({
                  x: c.x,
                  base: GEOMETRIA.primeraFila + linea * GEOMETRIA.paso,
                  letra: GEOMETRIA.letra,
                  alinear: c.alinear,
                  texto: c.valor(renglones[indice]!),
                })),
            },
          })}
    />
  )
}
