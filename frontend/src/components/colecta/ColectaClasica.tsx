/**
 * ============================================
 * COMPONENTE: colecta en disposicion CLASICA
 * ============================================
 *
 * La misma colecta, dispuesta como la pantalla "Colecta Global" del sistema
 * actual. Pedido por la cooperativa al probar:
 *
 *   "La vista muestra mucha informacion pero no les dice nada, se requiere que
 *    la vista sea toda la informacion junta de forma horizontal y no vertical,
 *    donde ellos vean todo del socio muy parecido a la vista del sistema
 *    actual y no tener que desplazarse tanto de forma vertical."
 *
 * Esto es SOLO presentacion: no calcula ni cobra nada. El estado, el paquete y
 * el registro del cobro siguen viviendo en ColectaPage, que es la unica que
 * escribe. Por eso las dos disposiciones no pueden divergir en lo que cobran:
 * comparten la misma logica y solo cambian de sitio las cosas.
 *
 * Lo que se respeta de la pantalla vieja, porque cada cosa salio en las
 * observaciones:
 *
 *   - Las cuatro tablas a la vez en rejilla 2x2, sin desplegables.
 *   - El REVERSO arriba, junto a Buscar ("ese reverso esta escondido").
 *   - `Adic:` en la fila de ahorro: un monto libre EN BOLIVARES, que no
 *     depende de las semanas ("permitir que sea 0 semanas y permita escribir
 *     el monto"). En el sistema actual ese campo es en Bs.
 *   - La fila fija con Semana Cobro, Ano Cobro y Ult_sem siempre a la vista
 *     ("quieren que se vea siempre la semana en la que van").
 *   - Ahorros a la Vista NO lleva columna de dolares: es un producto en
 *     bolivares, igual que en el sistema actual.
 */

import { useLayoutEffect, useRef, useState } from 'react'
import { Printer, RotateCcw, Search } from 'lucide-react'
import { AvisoAbono } from './AvisoAbono'
import { EnlaceHistorial, HistorialRapidoModal, type ConsultaHistorial } from './HistorialRapido'
import { agruparPorAcuerdo, fechaCorta } from './presentacion'
import { capitalDeCuota, cobroDeAbono } from './abonoPrestamo'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import type {
  AsambleaOpcion,
  Cobrable,
  PaqueteSemanal,
  ResumenServicio,
  SocioColecta,
} from '../../services/colectaService'
import { DistintivoTrabajadorTriunfo } from '../socios/DistintivoTrabajadorTriunfo'

interface Props {
  termino: string
  onTermino: (v: string) => void
  onBuscar: () => void
  buscando: boolean
  socio: SocioColecta | null

  semanas: number
  onSemanas: (n: number) => void
  semanaCobro: number
  anoCobro: number
  ultimaSemanaTexto: string

  referencia: string
  onReferencia: (v: string) => void
  /** Notas libres del cobro: aparte de la referencia (pedido del 03/11) */
  notas: string
  onNotas: (v: string) => void
  asambleas: AsambleaOpcion[]
  asambleaId: number | ''
  /** Asamblea marcada y si fue (Sí) o no (No) */
  onAsamblea: (id: number | '', asistio?: boolean) => void
  asistioAsamblea: boolean

  adicionalAhorro: string
  onAdicionalAhorro: (v: string) => void

  paquete: PaqueteSemanal | null
  tasa: number | null
  totalUsd: number
  /** Total en Bs ya calculado: no es totalUsd * tasa, el adicional va en Bs exactos */
  totalBs: number

  /** Imprime la libreta de ahorro: movimientos o encabezado del socio */
  onLibreta: (modo: 'movimientos' | 'encabezado') => void
  imprimiendoLibreta: boolean

  /** Abre el reverso, que pregunta el expediente (19/12) */
  onReverso: () => void
  puedeReversar: boolean
  /** Abono a cada préstamo (03/12): lo escrito y cómo cambiarlo */
  abonoPrestamo: (p: Cobrable) => string
  onAbonoPrestamo: (p: Cobrable, valor: string) => void
  /** Suma de los abonos a préstamo con su interés, en dólares */
  totalPrestamos: number
  /** Qué parte de esa suma es interés */
  interesPrestamos: number
  onCobrar: () => void
  cobrando: boolean
  puedeCobrar: boolean
}

const money = (v: number | null | undefined, d = 2): string =>
  (v ?? 0).toLocaleString('es-VE', { minimumFractionDigits: d, maximumFractionDigits: d })

// Las fechas sin hora (el domingo "Hasta") van tal cual: ver fechaCorta
const dia = (v: string | null | undefined): string => fechaCorta(v)

/** Encabezado de tabla en el estilo denso de la pantalla vieja */
const Th = ({ children, right }: { children: React.ReactNode; right?: boolean }) => (
  // Fijo arriba al desplazar los renglones. El borde va como sombra porque con
  // border-collapse el borde de una celda pegajosa se queda atras (20/11)
  <th
    className={`sticky top-0 z-10 bg-neutral-50 px-2 py-1 text-xs font-semibold text-neutral-700 shadow-[inset_0_-1px_0_theme(colors.neutral.300)] ${
      right ? 'text-right' : 'text-left'
    }`}
  >
    {children}
  </th>
)

const Td = ({ children, right }: { children: React.ReactNode; right?: boolean }) => (
  <td className={`px-2 py-1 text-xs text-neutral-800 ${right ? 'text-right tabular-nums' : ''}`}>
    {children}
  </td>
)

/**
 * Un panel con su titulo centrado encima, como los del sistema actual.
 *
 * Alto fijo de unos cinco renglones, con desplazamiento adentro: la
 * cooperativa no quiere bajar tanto para llegar al monto a cobrar (16/11).
 * `alFinal` abre el panel mostrando lo ultimo: el ahorro va del movimiento mas
 * viejo al mas reciente, y el reciente es el que hay que ver.
 */
const Panel = ({
  titulo,
  children,
  alFinal,
  arriba,
}: {
  titulo: string
  children: React.ReactNode
  /** Barra fija sobre la tabla, fuera de lo que se desplaza */
  arriba?: React.ReactNode
  /** Cambia cuando cambia el contenido: vuelve a bajar hasta el final */
  alFinal?: string | number
}) => {
  const cuerpo = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (alFinal !== undefined && cuerpo.current) cuerpo.current.scrollTop = cuerpo.current.scrollHeight
  }, [alFinal])
  return (
    <div className="flex min-h-0 flex-col">
      <p className="mb-1 text-center text-sm font-bold text-neutral-800">{titulo}</p>
      <div className="overflow-hidden rounded border border-neutral-300 bg-white">
        {arriba}
        <div ref={cuerpo} className="h-[9.5rem] overflow-auto">
          {children}
        </div>
      </div>
    </div>
  )
}

const Vacio = ({ columnas }: { columnas: number }) => (
  <tr>
    <td colSpan={columnas} className="px-2 py-6 text-center text-xs text-neutral-400">
      Sin registros
    </td>
  </tr>
)

/** Campo corto y rotulado, como los de la fila de totales */
const Campo = ({
  rotulo,
  children,
}: {
  rotulo: string
  children: React.ReactNode
}) => (
  <label className="flex items-center gap-1.5 text-sm text-neutral-700">
    <span className="whitespace-nowrap font-medium">{rotulo}</span>
    {children}
  </label>
)

const soloLectura =
  'w-24 rounded border border-neutral-300 bg-neutral-100 px-2 py-1 text-right text-sm tabular-nums text-neutral-700'

export const ColectaClasica = ({
  termino, onTermino, onBuscar, buscando, socio,
  semanas, onSemanas, semanaCobro, anoCobro, ultimaSemanaTexto,
  referencia, onReferencia, notas, onNotas, asambleas, asambleaId, onAsamblea, asistioAsamblea,
  adicionalAhorro, onAdicionalAhorro,
  paquete, tasa, totalUsd, totalBs,
  onLibreta, imprimiendoLibreta,
  onReverso, puedeReversar, abonoPrestamo, onAbonoPrestamo, totalPrestamos, interesPrestamos, onCobrar, cobrando, puedeCobrar,
}: Props) => {
  // Ventanita con los ultimos movimientos de lo que se clica (09/11)
  const [historial, setHistorial] = useState<ConsultaHistorial | null>(null)
  const ahorros = socio?.cuentas_ahorro ?? []
  const prestamos = socio?.prestamos ?? []
  const servicios = socio?.servicios ?? []
  const funeraria = servicios.filter((s) => s.servicio === 'funeraria')
  // Un renglon por ACUERDO de salud, no por persona del grupo (07/11)
  const salud = agruparPorAcuerdo(servicios.filter((s) => s.servicio === 'salud'))

  // El panel es de Ahorros a la Vista, que es en bolivares: los movimientos de
  // la cuenta en divisas se ven solo desde su enlace de historial (20/11)
  const movimientos = ahorros.filter((c) => (c.moneda_cuenta ?? 'bs') === 'bs').flatMap((c) =>
    (c.movimientos_recientes ?? []).map((m) => ({ ...m, cuenta: c }))
  )

  const renglonesDe = (tipo: string) => (paquete?.renglones ?? []).filter((r) => r.servicio === tipo)
  const redondear = (v: number) => Math.round(v * 100) / 100

  /**
   * Sub-total: lo de UNA semana, por todos los contratos del servicio
   * (2 de funeraria = 1,50; 2 de salud = 1,92). Totales: lo que se cobra por
   * todas las semanas (pedido del 08/11). En salud solo la primera persona de
   * cada contrato lleva tarifa, asi que sumar las tarifas da una por contrato.
   */
  const porSemanaDe = (tipo: string): number =>
    redondear(renglonesDe(tipo).reduce((t, r) => t + r.tarifa_unitaria_usd, 0))
  const totalDe = (tipo: string): number =>
    redondear(renglonesDe(tipo).reduce((t, r) => t + r.monto_usd, 0))

  // Sí/No sobre la última asamblea ya hecha. Confirmado el 23/10: son en
  // marzo, así que antes de marzo el servidor manda las del año anterior y
  // desde marzo las del año en curso. Ir a cualquier fecha del año cuenta; el
  // "No" se guarda como inasistencia en su historial.
  const asamblea = asambleas[0] ?? null
  const asistida = asambleas.find((a) => socio?.asambleas_asistidas.includes(a.id)) ?? null
  const yaAsistio = asistida !== null
  const yaMarcadoNo = !!asamblea && !!socio?.asambleas_no_asistidas?.includes(asamblea.id)
  const valorAsamblea = yaAsistio ? 'si' : asambleaId === '' ? '' : asistioAsamblea ? 'si' : 'no'

  return (
    <div className="space-y-3">
      {/* ---- Barra de busqueda y acciones ----
          El nombre del socio a la izquierda y grande; los botones a la derecha,
          como en Funeraria y Salud (pedido del 15/10) */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border border-neutral-200 bg-white p-3">
        <div className="flex min-w-[18rem] flex-1 items-center gap-2">
          <span className="text-sm font-semibold text-neutral-800">Socio:</span>
          <Input
            value={termino}
            onChange={(e) => onTermino(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                onBuscar()
              }
            }}
            placeholder="Expediente, cédula o nombre"
            className="w-full max-w-sm"
          />
        </div>

        <div className="ml-auto flex flex-wrap gap-2">
          <Button onClick={onBuscar} disabled={buscando}>
            <Search className="h-4 w-4" />
            Buscar
          </Button>
          {/* Siempre visible: en la pantalla nueva estaba dentro de otra
              pestaña, y por eso la cooperativa lo daba por escondido */}
          {puedeReversar && (
            <Button variant="outline" onClick={onReverso}>
              <RotateCcw className="h-4 w-4" />
              Reverso
            </Button>
          )}
          {/* Act. Libreta y Enc. Libreta del sistema actual */}
          <Button
            variant="outline"
            onClick={() => onLibreta('movimientos')}
            disabled={!socio || imprimiendoLibreta}
          >
            <Printer className="h-4 w-4" />
            Libreta
          </Button>
          <Button
            variant="outline"
            onClick={() => onLibreta('encabezado')}
            disabled={!socio || imprimiendoLibreta}
          >
            <Printer className="h-4 w-4" />
            Enc. Libreta
          </Button>
        </div>

        {socio && (
          <p className="w-full text-2xl font-bold leading-tight text-neutral-900">
            {socio.apellido}, {socio.nombre}
            <span className="ml-3 align-middle text-base font-semibold text-neutral-500">
              Exp. {socio.codigo_socio} · C.I. {socio.cedula}
            </span>
            {socio.es_trabajador_triunfo && (
              <DistintivoTrabajadorTriunfo className="ml-3 align-middle" />
            )}
            {(socio.movimientos_hoy ?? 0) > 0 && (
              <span className="ml-3 inline-flex rounded-full bg-sky-50 px-2.5 py-1 align-middle text-xs font-medium text-sky-800">
                Hoy: {socio.movimientos_hoy} movimiento(s)
              </span>
            )}
          </p>
        )}
        {/* Confirmado el 23/10: al retirado por inasistencia se le dice por qué
            cuando viene a hacer cualquier movimiento */}
        {socio?.alertas.socio_retirado && (
          <p className="w-full rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
            {/inasistencia/i.test(socio.alertas.motivo_retiro ?? '')
              ? 'Este socio fue retirado por inasistencia a la asamblea. Para volver debe pagar la multa y lo reactiva la administración.'
              : `Este socio está retirado${socio.alertas.motivo_retiro ? ` (${socio.alertas.motivo_retiro})` : ''}.`}
          </p>
        )}
      </div>

      {/* El aviso de los 21 dias, arriba del todo: es lo que el cajero tiene
          que decirle al socio antes de cobrarle nada */}
      <AvisoAbono aviso={socio?.aviso_abono_prestamo ?? null} />

      {/* ---- Asamblea y referencia ---- */}
      <div className="flex flex-wrap items-center gap-4 px-1">
        <Campo rotulo="Asistió a la Asamblea:">
          <select
            value={valorAsamblea}
            onChange={(e) => {
              const v = e.target.value
              if (!asamblea || v === '') onAsamblea('')
              else onAsamblea(asamblea.id, v === 'si')
            }}
            disabled={!asamblea || yaAsistio}
            className="rounded border border-neutral-300 px-2 py-1 text-sm disabled:bg-neutral-100"
          >
            {/* Sin elegir no se guarda nada: así un cobro de rutina no deja un "No" por error */}
            <option value="">—</option>
            <option value="si">Sí</option>
            <option value="no">No</option>
          </select>
          <span className="text-xs text-neutral-500">
            {!asamblea
              ? 'No hay asamblea registrada este año'
              : asistida
                ? `Ya asistió este año: ${asistida.titulo} · ${fechaCorta(asistida.fecha, true)}`
                : `${asamblea.titulo} · ${fechaCorta(asamblea.fecha, true)}${yaMarcadoNo ? ' (ya consta que no asistió)' : ''}`}
          </span>
        </Campo>
        <Campo rotulo="Referencia:">
          <Input
            value={referencia}
            onChange={(e) => onReferencia(e.target.value)}
            className="w-40"
          />
        </Campo>
        {/* La referencia es para el comprobante; las notas, para lo demás */}
        <label className="flex min-w-[16rem] flex-1 items-center gap-1.5 text-sm text-neutral-700">
          <span className="whitespace-nowrap font-medium">Notas:</span>
          <Input
            value={notas}
            onChange={(e) => onNotas(e.target.value)}
            maxLength={500}
            placeholder="Observaciones del cobro"
            className="w-full"
          />
        </label>
      </div>

      {/* ---- Rejilla 2x2: todo el socio a la vez ---- */}
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel
          titulo="Ahorros a la Vista"
          alFinal={movimientos.map((m) => `${m.cuenta.referencia_id}-${m.id}`).join(',')}
          arriba={ahorros.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-neutral-200 bg-neutral-50 px-2 py-1 text-xs">
              <span className="text-neutral-500">Historial:</span>
              {ahorros.map((c) => (
                <EnlaceHistorial
                  key={c.referencia_id}
                  onClick={() => setHistorial({ servicio: 'ahorro', id: c.referencia_id })}
                >
                  {c.titulo}
                </EnlaceHistorial>
              ))}
            </div>
          )}
        >
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <Th>Item</Th>
                <Th>Fecha</Th>
                <Th>Doc</Th>
                <Th>Tipo</Th>
                <Th right>Monto</Th>
                <Th right>Saldo</Th>
              </tr>
            </thead>
            <tbody>
              {movimientos.length === 0 ? (
                <Vacio columnas={6} />
              ) : (
                movimientos.map((m) => (
                  <tr key={`${m.cuenta.referencia_id}-${m.id}`} className="odd:bg-neutral-50/60">
                    <Td>{m.item}</Td>
                    <Td>{dia(m.fecha)}</Td>
                    <Td>{m.documento}</Td>
                    <Td>{m.tipo}</Td>
                    {/* Sin columna de dólares: la cuenta a la vista es en bolívares */}
                    <Td right>{money(m.monto_bs)}</Td>
                    <Td right>{money(m.saldo_bs)}</Td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Panel>

        <Panel titulo="Prestamos">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <Th>No_prestamo</Th>
                <Th>Fecha</Th>
                <Th>Tipo</Th>
                <Th right>Monto</Th>
                <Th right>Monto$</Th>
                <Th right>Abo$</Th>
                <Th right>Saldo$</Th>
                {/* Lo que va de interés hoy, sin escribir el abono: el socio pregunta
                    cuánto paga de interés si abona ya, aunque no haya caído en mora (29/12) */}
                <Th right>Interés hoy$</Th>
                {/* Cobrar el préstamo desde la colecta (03/12) */}
                <Th right>Abonar $</Th>
              </tr>
            </thead>
            <tbody>
              {prestamos.length === 0 ? (
                <Vacio columnas={9} />
              ) : (
                prestamos.map((p: Cobrable) => {
                  const cobro = cobroDeAbono(p, abonoPrestamo(p))
                  return (
                  <tr key={p.referencia_id} className="odd:bg-neutral-50/60">
                    <Td>
                      <EnlaceHistorial onClick={() => setHistorial({ servicio: 'prestamo', id: p.referencia_id })}>
                        {p.numero_pagare ?? p.titulo}
                      </EnlaceHistorial>
                    </Td>
                    <Td>{dia(p.fecha_desembolso)}</Td>
                    <Td>{p.categoria ?? ''}</Td>
                    <Td right>{money(p.monto_original_bs)}</Td>
                    <Td right>{money(p.monto_original_usd)}</Td>
                    <Td right>{money(p.abonado_usd)}</Td>
                    <Td right>{money(p.saldo_usd)}</Td>
                    <td className="px-2 py-1 text-right tabular-nums" title="Interés corrido hasta hoy más la mora: se suma a lo que abone">
                      {p.tasa_interes_mensual != null ? (
                        <>
                          <span className="font-semibold text-neutral-900">{money(p.interes_a_cobrar_usd ?? 0)}</span>
                          <p className="text-[11px] text-neutral-500">
                            {p.dias_sin_abonar != null && `${p.dias_sin_abonar} día${p.dias_sin_abonar === 1 ? '' : 's'} · `}
                            {p.tasa_interes_mensual}% mensual
                          </p>
                        </>
                      ) : (
                        <span className="text-neutral-400" title="Préstamo del plan anterior: el interés va en la cuota">—</span>
                      )}
                    </td>
                    <td className="px-2 py-1 text-right">
                      <div className="flex items-center justify-end gap-1">
                        {/* La cuota de hoy: capital + interés corrido + mora */}
                        {p.monto_sugerido_usd != null && p.monto_sugerido_usd > 0 && (
                          <button
                            type="button"
                            onClick={() => onAbonoPrestamo(p, String(capitalDeCuota(p)))}
                            title="Cuota de hoy: capital de la cuota más el interés corrido y la mora"
                            className="rounded border border-neutral-300 px-1.5 py-0.5 text-[11px] text-neutral-700 hover:bg-neutral-100"
                          >
                            Cuota {money(p.monto_sugerido_usd)}
                          </button>
                        )}
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={abonoPrestamo(p)}
                          onChange={(e) => onAbonoPrestamo(p, e.target.value)}
                          aria-label={`Abono al préstamo ${p.numero_pagare ?? p.titulo}`}
                          placeholder="otro monto"
                          title="Lo que abona al capital: el interés de hoy se suma aparte"
                          className="w-24 rounded border border-neutral-300 px-2 py-0.5 text-right text-xs tabular-nums outline-none focus:border-primary-500"
                        />
                      </div>
                      {cobro.interes > 0 && (
                        <p className="mt-0.5 text-[11px] tabular-nums text-neutral-600">
                          + interés {money(cobro.interes)} = <strong>{money(cobro.total)}</strong>
                        </p>
                      )}
                    </td>
                  </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </Panel>

        <Panel titulo="Funeraria">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <Th>Acuerdo</Th>
                <Th>Ano</Th>
                <Th>Sem</Th>
                <Th>Fecha</Th>
                <Th>Hasta</Th>
                <Th right>Atraso</Th>
                <Th>Suspendido</Th>
              </tr>
            </thead>
            <tbody>
              {funeraria.length === 0 ? (
                <Vacio columnas={7} />
              ) : (
                funeraria.map((s: ResumenServicio) => (
                  <tr key={s.referencia_id} className="odd:bg-neutral-50/60">
                    <Td>
                      <EnlaceHistorial onClick={() => setHistorial({ servicio: 'funeraria', id: s.referencia_id })}>
                        {s.numero_acuerdo ?? 'Sin número'}
                      </EnlaceHistorial>
                    </Td>
                    <Td>{s.pagado_hasta?.ano ?? ''}</Td>
                    <Td>{s.pagado_hasta?.semana ?? ''}</Td>
                    <Td>{dia(s.fecha_ultimo_pago)}</Td>
                    <Td>{dia(s.pagado_hasta_fecha)}</Td>
                    <Td right>{s.semanas_pendientes}</Td>
                    <Td>{s.estado === 'suspendido' ? 'Sí' : ''}</Td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Panel>

        <Panel titulo="Salud">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <Th>Opcion</Th>
                <Th>Ano</Th>
                <Th>Sem</Th>
                <Th>Fecha</Th>
                <Th>Hasta</Th>
                <Th right>Atraso</Th>
                <Th>Suspendido</Th>
              </tr>
            </thead>
            <tbody>
              {salud.length === 0 ? (
                <Vacio columnas={7} />
              ) : (
                salud.map((s) => (
                  <tr key={s.referencia_id} className="odd:bg-neutral-50/60">
                    <Td>
                      <span title={`${s.personas} persona(s) en el acuerdo`}>
                        <EnlaceHistorial onClick={() => setHistorial({ servicio: 'salud', id: s.referencia_id })}>
                          {s.numero_acuerdo ?? s.titulo}
                        </EnlaceHistorial>
                      </span>
                    </Td>
                    <Td>{s.pagado_hasta?.ano ?? ''}</Td>
                    <Td>{s.pagado_hasta?.semana ?? ''}</Td>
                    <Td>{dia(s.fecha_ultimo_pago)}</Td>
                    <Td>{dia(s.pagado_hasta_fecha)}</Td>
                    <Td right>{s.semanas_pendientes}</Td>
                    <Td>{s.estado === 'suspendido' ? 'Sí' : ''}</Td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Panel>
      </div>

      {/* ---- Fila fija del periodo: la semana en curso siempre a la vista ---- */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-neutral-200 bg-white px-3 py-2">
        <Campo rotulo="Semanas a Cobrar:">
          <Input
            type="number"
            min={0}
            value={semanas}
            onChange={(e) => onSemanas(Math.max(0, Number(e.target.value) || 0))}
            className="w-20"
          />
        </Campo>
        {/* Depositar en ahorro sin pagar semanas: el socio trae dinero de mas
            y pide que se lo abonen (pedido del 09/11) */}
        <Button
          type="button"
          size="sm"
          variant={semanas === 0 ? 'primary' : 'outline'}
          disabled={!socio}
          onClick={() => {
            onSemanas(0)
            window.setTimeout(() => document.getElementById('colecta-adicional-ahorro')?.focus(), 0)
          }}
        >
          Solo abonar a ahorro
        </Button>
        <Campo rotulo="Semana Cobro:">
          <input readOnly value={semanaCobro} className={soloLectura} />
        </Campo>
        <Campo rotulo="Ano Cobro:">
          <input readOnly value={anoCobro} className={soloLectura} />
        </Campo>
        <Campo rotulo="Ult_sem:">
          <input readOnly value={ultimaSemanaTexto} className={`${soloLectura} w-28`} />
        </Campo>
        <Campo rotulo="Atraso:">
          <input readOnly value={socio?.atraso ?? 0} className={`${soloLectura} w-16`} />
        </Campo>
        <Campo rotulo="Suspendido:">
          <input readOnly value={socio?.suspendido ?? 0} className={`${soloLectura} w-16`} />
        </Campo>
      </div>
      {socio?.socio_nuevo && (socio.semanas_minimas ?? 0) > 0 && (
        <p
          className={`rounded-lg border px-3 py-2 text-xs ${
            semanas > 0 && semanas < (socio.semanas_minimas ?? 0)
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-sky-200 bg-sky-50 text-sky-900'
          }`}
        >
          Socio nuevo: se cobra la semana en curso y al menos una semana más (mínimo{' '}
          {socio.semanas_minimas} semanas).
        </p>
      )}

      {/* ---- Totales por concepto ---- */}
      <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white p-3">
        <table className="w-full min-w-[40rem] border-collapse">
          <thead>
            <tr>
              <Th> </Th>
              <Th> </Th>
              {/* Montos en dolares: el total en Bs va abajo, en "Total a Cobrar" */}
              <Th right>sub-total 1 semana ($)</Th>
              <Th right>Totales ({semanas} sem.) ($)</Th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <Td>
                <span className="font-semibold">Ahorro:</span>
              </Td>
              <Td>
                {/* El monto libre de ahorro: no depende de las semanas, puede ir
                    con 0 semanas a cobrar */}
                <Campo rotulo="Adic: Bs">
                  <Input
                    id="colecta-adicional-ahorro"
                    type="number"
                    min={0}
                    step="0.01"
                    value={adicionalAhorro}
                    onChange={(e) => onAdicionalAhorro(e.target.value)}
                    className="w-28"
                  />
                </Campo>
                {/* Ahorro suelto: con 0 semanas solo entra el adicional (07/11) */}
                {semanas === 0 && (
                  <span className="mt-0.5 block text-[11px] text-neutral-500">
                    Solo abono a ahorro: no se cobran semanas ni servicios
                  </span>
                )}
              </Td>
              {/* El adicional no es por semana: va solo en Totales */}
              <Td right>{money(porSemanaDe('ahorro'))}</Td>
              <Td right>{money(totalDe('ahorro'))}</Td>
            </tr>
            <tr>
              <Td>
                <span className="font-semibold">Funeraria:</span>
              </Td>
              <Td>
                <span className="text-xs text-neutral-500">
                  Cant: {socio?.cantidad_funeraria ?? 0}
                </span>
              </Td>
              <Td right>{money(porSemanaDe('funeraria'))}</Td>
              <Td right>{money(totalDe('funeraria'))}</Td>
            </tr>
            <tr>
              <Td>
                <span className="font-semibold">Salud:</span>
              </Td>
              <Td>
                <span className="text-xs text-neutral-500">Cant: {socio?.cantidad_salud ?? 0}</span>
              </Td>
              <Td right>{money(porSemanaDe('salud'))}</Td>
              <Td right>{money(totalDe('salud'))}</Td>
            </tr>
            {prestamos.length > 0 && (
              <tr>
                <Td>
                  <span className="font-semibold">Préstamos:</span>
                </Td>
                <Td>
                  <span className="text-xs text-neutral-500">
                    {interesPrestamos > 0 &&
                      `Abono ${money(totalPrestamos - interesPrestamos)} + interés ${money(interesPrestamos)}. `}
                    {semanas === 0
                      ? 'Solo se cobra lo abonado: sin semanas ni servicios'
                      : 'Para cobrar sólo el préstamo, ponga 0 semanas'}
                  </span>
                </Td>
                <Td right> </Td>
                <Td right>{money(totalPrestamos)}</Td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* ---- Total y envio ---- */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-neutral-200 bg-white px-4 py-3">
        {/* Bolívares primero, grandes y en negrita; los dólares al lado, más
            chicos y en verde (pedido del 15/10) */}
        <div className="flex flex-wrap items-baseline gap-x-3">
          <span className="text-lg font-bold text-neutral-900">Total a Cobrar:</span>
          {tasa ? (
            <>
              <span className="text-3xl font-extrabold text-neutral-900 tabular-nums">
                Bs {money(totalBs)}
              </span>
              <span className="text-base font-semibold text-emerald-600 tabular-nums">
                ${money(totalUsd)}
              </span>
            </>
          ) : (
            <span className="text-3xl font-extrabold text-emerald-600 tabular-nums">
              ${money(totalUsd)}
            </span>
          )}
        </div>
        <Button onClick={onCobrar} disabled={!puedeCobrar || totalUsd <= 0 || cobrando}>
          {cobrando ? 'Registrando...' : 'Enviar'}
        </Button>
      </div>
      <HistorialRapidoModal consulta={historial} onClose={() => setHistorial(null)} />
    </div>
  )
}
