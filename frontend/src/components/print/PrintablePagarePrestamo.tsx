/**
 * ============================================
 * IMPRESION: pagaré del préstamo
 * ============================================
 *
 * Lo que se imprime al otorgar el préstamo para que lo firmen el socio y sus
 * fiadores (03/12). Sigue el pagaré del sistema actual
 * (prestamos/rep_pagare.php): número del pagaré, monto y fecha arriba, los
 * datos del préstamo, la declaración de deuda, los fiadores con lo que
 * respalda cada uno y las firmas.
 *
 * Lo que cambia respecto al viejo es lo que cambió en el préstamo: cuotas cada
 * 21 días, interés calculado por día sobre el saldo y la inicial (cuando la
 * lleva). Se agrega el plan de cuotas, que el socio pidió tener a mano.
 *
 * Mismo patrón que los demás impresos: portal a <body>, oculto en pantalla
 * salvo en la vista previa, y sólo él sale al imprimir.
 */

import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { MarcoVistaPrevia } from './MarcoVistaPrevia'
import { EncabezadoImpresion } from './EncabezadoImpresion'
import { nombreEnMayusculas } from '../../utils/formatters'
import type { PrestamoDetalle } from '../../services/prestamosService'

interface Props {
  prestamo: PrestamoDetalle
  vistaPrevia?: boolean
  onCerrarVistaPrevia?: () => void
}

const usd = (n: number | string | null | undefined) =>
  `$${Number(n ?? 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const bs = (n: number) => `Bs ${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fecha = (iso: string | null | undefined) =>
  iso ? new Date(iso.slice(0, 10) + 'T12:00:00').toLocaleDateString('es-VE') : ''

export const PrintablePagarePrestamo = ({ prestamo, vistaPrevia = false, onCerrarVistaPrevia }: Props) => {
  useEffect(() => {
    document.body.classList.add('print-portal-active')
    return () => document.body.classList.remove('print-portal-active')
  }, [])

  const tasa = Number(prestamo.tasa_cambio_inicial ?? 0)
  const monto = Number(prestamo.monto_original_usd)
  const inicial = Number(prestamo.inicial_usd ?? 0)
  const inicialAhorro = Number(prestamo.inicial_ahorro_usd ?? 0)
  const aval = Number(prestamo.aval_retiro_usd ?? 0)
  const enDivisas = prestamo.tipo_prestamo.moneda === 'USD'
  // En bolívares, lo que transfiere contabilidad: lo escrito o el monto a la
  // tasa del día. El de divisas se entrega en divisas, en físico (29/12), y
  // línea blanca entrega el producto: ninguno de los dos lleva bolívares
  const entregaBs = enDivisas ? null : prestamo.monto_entrega_bs != null ? Number(prestamo.monto_entrega_bs) : tasa > 0 ? monto * tasa : null
  const entregaDivisas = enDivisas && !!prestamo.tipo_prestamo.sin_inicial
  // Del préstamo; los viejos sin el dato, del tipo
  const respaldoDivisas = prestamo.respaldo_divisas ?? !!prestamo.tipo_prestamo.respaldo_divisas
  const garantiaAhorro = Number(prestamo.garantia_propia_usd ?? 0)
  const deudor = prestamo.resumen.monto_deudor_usd ?? monto - inicial
  const cuotas = prestamo.cantidad_cuotas ?? prestamo.plan_pagos.length
  const dias = prestamo.dias_por_cuota ?? 21
  const fiadores = [...prestamo.fiadores].sort((a, b) => (a.orden ?? 1) - (b.orden ?? 1))
  const socio = prestamo.socio
  const observacion = (prestamo as { observaciones_aprobacion?: string | null }).observaciones_aprobacion

  return createPortal(
    <div className={`pagare-print-host${vistaPrevia ? ' en-vista-previa' : ''}`}>
      <MarcoVistaPrevia activa={vistaPrevia} titulo={`Pagaré N° ${prestamo.numero_prestamo}`} onCerrar={onCerrarVistaPrevia}>
        <style>{`
          @media screen {
            .pagare-print-host:not(.en-vista-previa) { display: none; }
          }
          @media print {
            @page { size: letter; margin: 12mm; }
            body > *:not(.pagare-print-host) { display: none !important; }
            .pagare-print-host { display: block; color: #111827; background: #fff; font-size: 11px; }
          }
          .pagare-tabla { width: 100%; border-collapse: collapse; }
          .pagare-tabla th, .pagare-tabla td { border: 1px solid #d1d5db; padding: 4px 6px; }
          .pagare-tabla th { background: #f3f4f6; font-weight: 600; text-align: left; }
          .pagare-firma { border-top: 1px solid #111827; padding-top: 4px; margin-top: 40px; text-align: center; }
        `}</style>

        {/* Encabezado: como el viejo, número, monto y fecha arriba a la derecha */}
        <EncabezadoImpresion
          titulo="Pagaré"
          subtitulo="Ahorro y Crédito"
          detalles={
            <div className="text-xs text-neutral-900">
              <div className="text-base font-bold">PAGARÉ N° {prestamo.numero_prestamo}</div>
              <div>
                MONTO: <span className="font-semibold">{usd(monto)}</span>
                {entregaBs !== null && ` (${bs(entregaBs)})`}
                {entregaDivisas && ' en divisas'}
              </div>
              <div>Fecha: {fecha(prestamo.fecha_desembolso ?? prestamo.fecha_solicitud)}</div>
            </div>
          }
        />

        <p className="mt-3 text-center text-xs font-semibold uppercase tracking-wide">Datos del préstamo</p>
        <table className="pagare-tabla mt-1">
          <tbody>
            <tr>
              <th>Expediente</th>
              <td>{socio.codigo_socio}</td>
              <th>Tipo de préstamo</th>
              <td>
                {prestamo.tipo_prestamo.nombre} ({enDivisas ? 'Divisas' : 'Bolívares'})
              </td>
            </tr>
            <tr>
              <th>Cédula</th>
              <td>{socio.cedula}</td>
              <th>Interés</th>
              <td>{Number(prestamo.tasa_interes_mensual ?? 0)}% mensual sobre el saldo, por día</td>
            </tr>
            <tr>
              <th>Apellidos y nombres</th>
              <td>{nombreEnMayusculas(`${socio.apellido}, ${socio.nombre}`)}</td>
              <th>Cuotas</th>
              <td>
                {cuotas} de {usd(prestamo.cuota_semanal_usd)} de capital, cada {dias} días
              </td>
            </tr>
            <tr>
              <th>Inicial</th>
              <td>
                {inicial > 0 ? usd(inicial) : 'No lleva'}
                {inicialAhorro > 0 && (
                  <div className="text-[10px]">{usd(inicialAhorro)} con su ahorro, que queda bloqueado</div>
                )}
              </td>
              <th>Monto deudor (en cuotas)</th>
              <td className="font-semibold">{usd(deudor)}</td>
            </tr>
            {entregaBs !== null && (
              <tr>
                <th>Se entrega en bolívares</th>
                <td colSpan={3} className="font-semibold">
                  {bs(entregaBs)}
                  {tasa > 0 && prestamo.monto_entrega_bs == null && (
                    <span className="font-normal"> ({usd(monto)} a tasa {tasa.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })})</span>
                  )}
                </td>
              </tr>
            )}
            {entregaDivisas && (
              <tr>
                <th>Se entrega en divisas</th>
                <td colSpan={3} className="font-semibold">
                  {usd(monto)} <span className="font-normal">en físico</span>
                </td>
              </tr>
            )}
            {garantiaAhorro > 0 && (
              <tr>
                <th>Ahorro bloqueado</th>
                <td colSpan={3}>
                  {usd(garantiaAhorro)} de su ahorro en {respaldoDivisas ? 'divisas' : 'bolívares'} respaldan este préstamo
                </td>
              </tr>
            )}
            {aval > 0 && (
              <tr>
                <th>Aval de retiro</th>
                <td colSpan={3}>{usd(aval)} de sus prestaciones respaldan este préstamo</td>
              </tr>
            )}
            {observacion && (
              <tr>
                <th>Observación</th>
                <td colSpan={3}>{observacion}</td>
              </tr>
            )}
          </tbody>
        </table>

        <p className="mt-3 text-justify leading-relaxed">
          Declaro que debo a la COOPERATIVA EL TRIUNFO R.L., inscrita en SUNACOOP bajo el N° 122, la cantidad arriba
          mencionada, la cual me comprometo a cancelar mediante el pago de ({cuotas}) cuotas consecutivas, una cada{' '}
          {dias} días, más los intereses causados, calculados por día sobre el saldo que se adeude, dejando como aval
          mis ahorros según acuerdos en reunión de asambleas anuales. Lo no previsto se ajustará al reglamento vigente.
        </p>
        {fiadores.length > 0 && (
          <p className="mt-2 text-justify leading-relaxed">
            En caso de que el asociado mencionado en este préstamo no cumpla con el pago, los fiadores mencionados en
            este pagaré se comprometen a cancelar este préstamo y sus intereses, hasta por el monto que respalda cada
            uno.
          </p>
        )}

        {/* Plan de cuotas: fechas y capital; el interés se calcula al pagar */}
        {prestamo.plan_pagos.length > 0 && (
          <>
            <p className="mt-3 text-center text-xs font-semibold uppercase tracking-wide">Plan de cuotas</p>
            <table className="pagare-tabla mt-1">
              <thead>
                <tr>
                  <th>Cuota</th>
                  <th>Vence</th>
                  <th className="text-right">Capital</th>
                  <th className="text-right">Interés estimado</th>
                  <th className="text-right">Total estimado</th>
                </tr>
              </thead>
              <tbody>
                {prestamo.plan_pagos.map((c) => (
                  <tr key={c.numero_cuota}>
                    <td>{c.numero_cuota}</td>
                    <td>{fecha(c.fecha_vencimiento)}</td>
                    <td className="text-right">{usd(c.monto_capital_usd)}</td>
                    <td className="text-right">{usd(c.monto_interes_usd ?? c.monto_interes_estimado_usd)}</td>
                    <td className="text-right">{usd(c.monto_total_usd ?? c.monto_total_estimado_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-1 text-[10px] text-neutral-600">
              El interés es estimado si cada cuota se paga el día que vence: se calcula por día sobre el saldo, así que
              pagar antes o abonar más lo reduce.
            </p>
          </>
        )}

        <p className="mt-3 text-center text-xs font-semibold uppercase tracking-wide">Datos de los fiadores</p>
        <table className="pagare-tabla mt-1">
          <thead>
            <tr>
              <th>Expediente</th>
              <th>Apellidos y nombres</th>
              <th>Cédula</th>
              <th className="text-right">Respalda</th>
              <th style={{ width: '28%' }}>Firma</th>
            </tr>
          </thead>
          <tbody>
            {fiadores.length === 0 ? (
              <tr>
                <td colSpan={5} className="text-center text-neutral-600">
                  Sin fiadores: lo respalda el ahorro del asociado
                </td>
              </tr>
            ) : (
              fiadores.map((f) => (
                <tr key={f.id}>
                  <td>{f.socio.codigo_socio}</td>
                  <td>{nombreEnMayusculas(`${f.socio.apellido}, ${f.socio.nombre}`)}</td>
                  <td>{f.socio.cedula}</td>
                  <td className="text-right">
                    {usd(f.monto_garantizado_usd)}
                    {!enDivisas && tasa > 0 && <div className="text-[10px]">{bs(Number(f.monto_garantizado_usd) * tasa)}</div>}
                  </td>
                  <td style={{ height: 30 }}></td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <div className="mt-6 grid grid-cols-2 gap-16">
          <div>
            <div className="pagare-firma">Firma del Asociado</div>
            <div className="mt-1 text-center">C.I.: {socio.cedula}</div>
          </div>
          <div>
            <div className="pagare-firma">Por la Cooperativa</div>
          </div>
        </div>
      </MarcoVistaPrevia>
    </div>,
    document.body
  )
}
