import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { MarcoVistaPrevia } from './MarcoVistaPrevia'
import { EncabezadoImpresion } from './EncabezadoImpresion'
import { nombreEnMayusculas } from '../../utils/formatters'
import type { Colecta } from '../../services/colectaService'

const monto = (n: number) => n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export interface ConceptoRecibo {
  etiqueta: string
  cantidad: number
  semanas: number | null
  hasta: string
  bs: number
  usd: number
}

/**
 * Recibo de un cobro. Antes el botón imprimía la página y salían tres hojas con
 * toda la pantalla de Colecta (observación del 20/12).
 */
export const PrintableReciboColecta = ({
  recibo,
  conceptos,
  onCerrar,
}: {
  recibo: Colecta
  conceptos: ConceptoRecibo[]
  onCerrar: () => void
}) => {
  useEffect(() => {
    document.body.classList.add('print-portal-active')
    return () => document.body.classList.remove('print-portal-active')
  }, [])

  const s = recibo.socio
  return createPortal(
    <div className="recibo-colecta-print-host">
      <MarcoVistaPrevia activa titulo={`Recibo de la colecta N° ${recibo.id}`} onCerrar={onCerrar}>
        <style>{`
          @media print {
            @page { margin: 12mm; }
            body > *:not(.recibo-colecta-print-host) { display: none !important; }
          }
          .recibo-colecta-print-host { color: #111827; font-size: 12px; }
          .recibo-colecta-tabla { width: 100%; border-collapse: collapse; margin-top: 12px; }
          .recibo-colecta-tabla th, .recibo-colecta-tabla td { border: 1px solid #d1d5db; padding: 6px 8px; text-align: left; }
          .recibo-colecta-tabla th { background: #f3f4f6; }
          .recibo-colecta-tabla .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
          .recibo-colecta-tabla tfoot td { font-weight: 700; }
          .recibo-colecta-firmas { display: grid; grid-template-columns: 1fr 1fr; gap: 48px; margin-top: 56px; }
          .recibo-colecta-firmas div { border-top: 1px solid #111827; padding-top: 4px; text-align: center; }
        `}</style>
        <EncabezadoImpresion
          titulo="Recibo de colecta"
          subtitulo={`${nombreEnMayusculas(`${s?.apellido ?? ''}, ${s?.nombre ?? ''}`)} · Exp. ${s?.codigo_socio ?? ''} · C.I. ${s?.cedula ?? ''}`}
          detalles={
            <>
              <div>Recibo N° {String(recibo.id).padStart(6, '0')}</div>
              <div>Fecha: {new Date(recibo.fecha_colecta).toLocaleString('es-VE')}</div>
              {recibo.numero_del_dia != null && <div>Movimiento {recibo.numero_del_dia} del socio hoy</div>}
            </>
          }
        />
        <table className="recibo-colecta-tabla">
          <thead>
            <tr>
              <th>Concepto</th>
              <th className="num">Semanas</th>
              <th>Cubierto hasta</th>
              <th className="num">Bs</th>
              <th className="num">USD</th>
            </tr>
          </thead>
          <tbody>
            {conceptos.map((c) => (
              <tr key={c.etiqueta}>
                <td>
                  {c.etiqueta}
                  {c.cantidad > 1 && ` (${c.cantidad})`}
                </td>
                <td className="num">{c.semanas ?? ''}</td>
                <td>{c.hasta}</td>
                <td className="num">{monto(c.bs)}</td>
                <td className="num">{monto(c.usd)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3}>Total</td>
              <td className="num">{monto(Number(recibo.monto_total_bs))}</td>
              <td className="num">{monto(Number(recibo.monto_total_usd))}</td>
            </tr>
          </tfoot>
        </table>
        {recibo.referencia && <p style={{ marginTop: 10 }}>Referencia: {recibo.referencia}</p>}
        {recibo.observaciones && <p style={{ marginTop: 4 }}>Notas: {recibo.observaciones}</p>}
        <div className="recibo-colecta-firmas">
          <div>Cajero{recibo.usuario ? `: ${recibo.usuario.nombre_completo || recibo.usuario.username}` : ''}</div>
          <div>Socio</div>
        </div>
      </MarcoVistaPrevia>
    </div>,
    document.body
  )
}
