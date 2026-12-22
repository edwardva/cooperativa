/**
 * Recibo del pago masivo de una feria: el resumen total, en una hoja. La lista
 * de socios se imprime aparte (pedido del 20/12).
 */
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { MarcoVistaPrevia } from '../print/MarcoVistaPrevia'
import { EncabezadoImpresion } from '../print/EncabezadoImpresion'
import type { PagoMasivoResumen } from '../../services/colectaService'
import { dia, diaYHora, money, semanaYFecha } from './pagoMasivoComun'

export const PrintableReciboPagoMasivo = ({ pago, onCerrar }: { pago: PagoMasivoResumen; onCerrar: () => void }) => {
  useEffect(() => {
    document.body.classList.add('print-portal-active')
    return () => document.body.classList.remove('print-portal-active')
  }, [])

  const diferencia = pago.por_cobrar ? 0 : Math.round((pago.monto_recibido_bs - pago.monto_calculado_bs) * 100) / 100
  const datos: [string, string][] = [
    ['Feria', pago.feria],
    ['Pagado hasta', semanaYFecha(pago.semana, pago.hasta_fecha)],
    ...(pago.por_cobrar ? [] : ([['Fecha del pago', dia(pago.fecha_pago)]] as [string, string][])),
    ['Estado', pago.por_cobrar ? 'PENDIENTE POR COBRAR' : 'Cobrado'],
    ['Referencia', pago.documento ?? 'Pendiente'],
    ['Socios', String(pago.cantidad_socios)],
    ['Acuerdos de salud', String(pago.cantidad_acuerdos)],
    ['Semanas pagadas', String(pago.cantidad_semanas)],
    ['Tasa', `Bs ${money(pago.tasa_cambio)}`],
  ]
  return createPortal(
    <div className="recibo-masivo-print-host">
      <MarcoVistaPrevia activa titulo={`Recibo del pago masivo N° ${pago.id}`} onCerrar={onCerrar}>
        <style>{`
          @media print {
            @page { size: letter portrait; margin: 12mm; }
            body > *:not(.recibo-masivo-print-host) { display: none !important; }
          }
          .recibo-masivo-print-host { color: #111827; font-size: 13px; }
          .recibo-masivo-tabla { width: 100%; border-collapse: collapse; margin-top: 14px; }
          .recibo-masivo-tabla td { border: 1px solid #d1d5db; padding: 7px 10px; }
          .recibo-masivo-tabla td:first-child { width: 45%; background: #f3f4f6; font-weight: 600; }
          .recibo-masivo-tabla .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
          .recibo-masivo-tabla .total td { font-size: 17px; font-weight: 700; }
          .recibo-masivo-firmas { display: grid; grid-template-columns: 1fr 1fr; gap: 48px; margin-top: 64px; }
          .recibo-masivo-firmas div { border-top: 1px solid #111827; padding-top: 4px; text-align: center; }
        `}</style>
        <EncabezadoImpresion
          titulo="Recibo de pago masivo de salud"
          subtitulo={pago.ubicacion}
          detalles={
            <>
              <div>Recibo N° {String(pago.id).padStart(6, '0')}</div>
              <div>Registrado: {diaYHora(pago.created_at)}</div>
            </>
          }
        />
        {pago.reversado && (
          <p style={{ marginTop: 12, border: '2px solid #b91c1c', padding: 8, color: '#b91c1c', fontWeight: 700, textAlign: 'center' }}>
            PAGO REVERSADO{pago.motivo_reverso ? `: ${pago.motivo_reverso}` : ''}
          </p>
        )}
        <table className="recibo-masivo-tabla">
          <tbody>
            {datos.map(([k, v]) => (
              <tr key={k}>
                <td>{k}</td>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="recibo-masivo-tabla">
          <tbody>
            <tr>
              <td>Total calculado</td>
              <td className="num">Bs {money(pago.monto_calculado_bs)}</td>
            </tr>
            <tr>
              <td>Equivalente en dólares</td>
              <td className="num">${money(pago.monto_calculado_usd)}</td>
            </tr>
            {diferencia !== 0 && (
              <tr>
                <td>Diferencia</td>
                <td className="num">Bs {money(diferencia)}</td>
              </tr>
            )}
            {pago.por_cobrar ? (
              <tr className="total">
                <td>Total por cobrar</td>
                <td className="num">Bs {money(pago.vigente_bs)}</td>
              </tr>
            ) : (
              <tr className="total">
                <td>Total pagado</td>
                <td className="num">Bs {money(pago.monto_recibido_bs)}</td>
              </tr>
            )}
          </tbody>
        </table>
        {!pago.reversado && pago.colectas_reversadas > 0 && (
          <p style={{ marginTop: 10 }}>
            {pago.colectas_reversadas} cobro(s) de este pago se reversaron después: quedan vigentes Bs {money(pago.vigente_bs)}.
          </p>
        )}
        {pago.observaciones && <p style={{ marginTop: 10 }}>Observaciones: {pago.observaciones}</p>}
        <div className="recibo-masivo-firmas">
          <div>Cajero{pago.usuario ? `: ${pago.usuario}` : ''}</div>
          <div>Por la feria</div>
        </div>
      </MarcoVistaPrevia>
    </div>,
    document.body
  )
}
