import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { MarcoVistaPrevia } from './MarcoVistaPrevia'
import { EncabezadoImpresion } from './EncabezadoImpresion'
import type { Conciliacion } from '../../services/colectaService'

const bs = (n: number) => n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const nombreMedio: Record<string, string> = {
  efectivo_bs: 'Efectivo bolívares',
  efectivo_usd: 'Efectivo divisas',
  transferencia: 'Transferencia bancaria',
  pago_movil: 'Pago móvil',
  punto_venta: 'Punto de venta',
  deposito: 'Depósito bancario',
  otro: 'Otro',
}

/**
 * Conciliación de caja impresa (15/12): lo cobrado por tipo, lo contado en
 * físico renglón por renglón con su justificación, y la diferencia.
 *
 * Se monta SÓLO mientras está abierta la vista previa: con las pestañas de
 * trabajo una página oculta sigue montada, y un impreso montado siempre
 * dejaba en blanco lo que se imprimía desde otra pestaña (12/12).
 */
export const PrintableConciliacionCaja = ({
  datos,
  onCerrar,
}: {
  datos: Conciliacion
  onCerrar: () => void
}) => {
  useEffect(() => {
    document.body.classList.add('print-portal-active')
    return () => document.body.classList.remove('print-portal-active')
  }, [])

  const cierre = datos.cierre
  const titulo = cierre ? `Cierre de caja #${cierre.id}` : 'Cuadre de caja (conciliación)'
  const desde = new Date(datos.desde)
  const periodo =
    desde.getTime() > 0
      ? `Del ${desde.toLocaleString('es-VE')} al ${new Date(datos.hasta).toLocaleString('es-VE')}`
      : `Hasta el ${new Date(datos.hasta).toLocaleString('es-VE')}`

  return createPortal(
    <div className="conciliacion-print-host">
      <MarcoVistaPrevia activa titulo={titulo} onCerrar={onCerrar}>
        <style>{`
          @media print {
            @page { margin: 12mm; }
            body > *:not(.conciliacion-print-host) { display: none !important; }
            .conciliacion-print-host { display: block; color: #111827; background: #fff; font-size: 11px; }
          }
          .conciliacion-tabla { width: 100%; border-collapse: collapse; margin-top: 6px; }
          .conciliacion-tabla th, .conciliacion-tabla td { border: 1px solid #d1d5db; padding: 4px 6px; }
          .conciliacion-tabla th { background: #f3f4f6; text-align: left; font-weight: 600; }
          .conciliacion-tabla .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
          .conciliacion-tabla tfoot td { font-weight: 700; background: #f9fafb; }
          .conciliacion-seccion { margin-top: 14px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
          .conciliacion-firmas { display: grid; grid-template-columns: 1fr 1fr; gap: 48px; margin-top: 56px; }
          .conciliacion-firmas div { border-top: 1px solid #111827; padding-top: 4px; text-align: center; }
        `}</style>

        <EncabezadoImpresion
          titulo={titulo}
          subtitulo={periodo}
          detalles={
            <>
              <div>Cajero: {datos.cajero}</div>
              <div>Operaciones: {datos.cantidad_transacciones}</div>
              <div>Tasa: {bs(datos.tasa)} Bs/USD</div>
            </>
          }
        />

        <div className="conciliacion-seccion">Cobrado según el sistema</div>
        <table className="conciliacion-tabla">
          <thead>
            <tr>
              <th>Concepto</th>
              <th className="num">Renglones</th>
              <th className="num">USD</th>
              <th className="num">Bs</th>
            </tr>
          </thead>
          <tbody>
            {datos.sistema.map((r) => (
              <tr key={r.clave}>
                <td>{r.concepto}</td>
                <td className="num">{r.cantidad}</td>
                <td className="num">{bs(r.usd)}</td>
                <td className="num">{bs(r.bs)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>Total cobrado</td>
              <td className="num">{bs(datos.total_sistema_usd)}</td>
              <td className="num">{bs(datos.total_sistema_bs)}</td>
            </tr>
          </tfoot>
        </table>

        <div className="conciliacion-seccion">Dinero contado</div>
        <table className="conciliacion-tabla">
          <thead>
            <tr>
              <th>Medio</th>
              <th>Referencia</th>
              <th>Justificación</th>
              <th className="num">Monto</th>
              <th className="num">Equivalente Bs</th>
            </tr>
          </thead>
          <tbody>
            {datos.ingresos.length === 0 ? (
              <tr>
                <td colSpan={5}>Sin ingresos anotados</td>
              </tr>
            ) : (
              datos.ingresos.map((i) => (
                <tr key={i.id}>
                  <td>{nombreMedio[i.medio] ?? i.medio}</td>
                  <td>{i.referencia ?? ''}</td>
                  <td>{i.justificacion ?? ''}</td>
                  <td className="num">
                    {i.moneda === 'USD' ? '$' : 'Bs'} {bs(i.monto)}
                  </td>
                  <td className="num">{bs(i.moneda === 'USD' ? i.monto * datos.tasa : i.monto)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <div className="conciliacion-seccion">Resumen por medio</div>
        <table className="conciliacion-tabla">
          <tbody>
            {datos.fisico_por_medio.map((m) => (
              <tr key={`${m.medio}-${m.moneda}`}>
                <td>{m.nombre}</td>
                <td className="num">
                  {m.moneda === 'USD' ? '$' : 'Bs'} {bs(m.monto)}
                </td>
                <td className="num">{bs(m.bs)} Bs</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>Total contado</td>
              <td className="num">{bs(datos.total_fisico_bs)} Bs</td>
            </tr>
            <tr>
              <td colSpan={2}>Total cobrado según el sistema</td>
              <td className="num">{bs(datos.total_sistema_bs)} Bs</td>
            </tr>
            <tr>
              <td colSpan={2}>
                Diferencia {datos.diferencia_bs > 0.009 ? '(sobrante)' : datos.diferencia_bs < -0.009 ? '(faltante)' : '(cuadra)'}
              </td>
              <td className="num">{bs(datos.diferencia_bs)} Bs</td>
            </tr>
          </tfoot>
        </table>

        {cierre?.observaciones && (
          <p style={{ marginTop: 12 }}>
            <strong>Observaciones:</strong> {cierre.observaciones}
          </p>
        )}

        {cierre && cierre.cambios.length > 0 && (
          <>
            <div className="conciliacion-seccion">Cambios después de cerrar</div>
            <table className="conciliacion-tabla">
              <tbody>
                {cierre.cambios.map((c) => (
                  <tr key={c.id}>
                    <td>{new Date(c.fecha).toLocaleString('es-VE')}</td>
                    <td>{c.usuario}</td>
                    <td>{c.detalle}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        <div className="conciliacion-seccion">Cobros</div>
        <table className="conciliacion-tabla">
          <thead>
            <tr>
              <th>Fecha y hora</th>
              <th>N°</th>
              <th>Exp.</th>
              <th>Socio</th>
              <th>Conceptos (Bs)</th>
              <th className="num">Bs</th>
              <th className="num">USD</th>
            </tr>
          </thead>
          <tbody>
            {datos.movimientos.map((m) => (
              <tr key={m.id}>
                <td>{new Date(m.fecha).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' })}</td>
                <td>{m.id}</td>
                <td>{m.socio.codigo_socio}</td>
                <td>{m.socio.nombre}</td>
                <td>{m.conceptos.map((c) => `${c.concepto} ${bs(c.bs)}`).join(' · ')}</td>
                {m.reversada ? (
                  <td colSpan={2} className="num">Reversado</td>
                ) : (
                  <>
                    <td className="num">{bs(m.total_bs)}</td>
                    <td className="num">{bs(m.total_usd)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>

        <div className="conciliacion-firmas">
          <div>Cajero</div>
          <div>Revisado por</div>
        </div>
      </MarcoVistaPrevia>
    </div>,
    document.body
  )
}
