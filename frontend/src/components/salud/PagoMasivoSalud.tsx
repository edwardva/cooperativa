// ============================================
// Pago masivo de salud de una feria (15/12)
// ============================================
//
// "Gen. Pago Ferias" del sistema viejo: la feria descuenta la salud a sus
// socios trabajadores y la paga junta. Se elige la ubicación y hasta qué
// semana se paga; la lista sale agrupada por socio con lo que debe cada
// acuerdo y, al confirmar, cada socio queda con su colecta y su cobertura
// adelantada. Un acuerdo que ya cubre esa semana no se vuelve a cobrar.

import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, CheckCircle2, Download, History, Loader2, Printer, Receipt, Search } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { PrintableListado } from '../print/PrintableListado'
import { getErrorMessage } from '../../services/api'
import * as colectaService from '../../services/colectaService'
import * as feriasService from '../../services/feriasService'
import type { PagoMasivoDetalle, PreviaPagoMasivo } from '../../services/colectaService'
import type { Ubicacion } from '../../services/feriasService'
import { PrintableReciboPagoMasivo } from './PrintableReciboPagoMasivo'
import { dia, hoyISO, money, semanaYFecha } from './pagoMasivoComun'

const controlClass =
  'block w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20 disabled:bg-neutral-100'
const labelClass = 'block text-sm font-medium text-neutral-700'

/**
 * Baja el listado calculado como archivo para Excel, sin registrar nada
 * (29/12): la oficina se lo manda a la feria y registra el pago el día en que
 * la feria paga. Punto y coma y BOM para que Excel en español lo abra con los
 * acentos y las columnas en su sitio.
 */
const descargarListado = (nombre: string, columnas: string[], filas: string[][]) => {
  const celda = (v: string) => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const texto = [columnas, ...filas].map((f) => f.map(celda).join(';')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\ufeff' + texto], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = nombre
  a.click()
  URL.revokeObjectURL(url)
}

const redondear = (v: number) => Math.round(v * 100) / 100

interface Props {
  puedeRegistrar: boolean
  /** Feria elegida desde «Ferias pendientes»; `vez` cambia en cada clic */
  pedido: { ubicacionId: number; ano: number; semana: number; vez: number } | null
  /** Sube cuando en el historial se reversa un pago o se carga su referencia */
  cambios: number
  onRegistrado: () => void
  onVerHistorial: () => void
}

export function PagoMasivoSalud({ puedeRegistrar, pedido, cambios, onRegistrado, onVerHistorial }: Props) {
  const [ubicaciones, setUbicaciones] = useState<Ubicacion[]>([])
  const [ubicacionId, setUbicacionId] = useState('')
  const [ano, setAno] = useState('')
  const [semana, setSemana] = useState('')
  const [previa, setPrevia] = useState<PreviaPagoMasivo | null>(null)
  const [cargando, setCargando] = useState(false)
  const [soloConDeuda, setSoloConDeuda] = useState(true)
  const [pago, setPago] = useState({ fecha_pago: hoyISO(), documento: '', monto_recibido_bs: '', observaciones: '' })
  const [aceptarDiferencia, setAceptarDiferencia] = useState(false)
  // La feria a veces no paga el mismo día: se registra y queda por cobrar (21/12)
  const [porCobrar, setPorCobrar] = useState(false)
  const [confirmando, setConfirmando] = useState(false)
  const [registrando, setRegistrando] = useState(false)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  // El recién registrado: para imprimir su recibo sin ir a buscarlo
  const [registrado, setRegistrado] = useState<PagoMasivoDetalle | null>(null)
  const [verRecibo, setVerRecibo] = useState(false)
  const [vistaPrevia, setVistaPrevia] = useState(false)

  useEffect(() => {
    feriasService
      .obtenerUbicaciones()
      .then((r) => setUbicaciones((r.data ?? []).filter((u) => u.estado)))
      .catch((e) => setError(getErrorMessage(e)))
  }, [])

  // Cambiar la feria o la semana mientras calcula descarta esa respuesta
  const consulta = useRef(0)
  const olvidarLista = () => {
    consulta.current++
    setCargando(false)
    setPrevia(null)
    setConfirmando(false)
  }

  const consultar = async (de = { ubicacionId, ano, semana }) => {
    if (!de.ubicacionId) {
      setError('Seleccione la ubicación')
      return
    }
    const esta = ++consulta.current
    setCargando(true)
    setError('')
    setAviso('')
    setRegistrado(null)
    setConfirmando(false)
    try {
      const r = await colectaService.previoPagoMasivoFeria({
        ubicacion_id: Number(de.ubicacionId),
        ...(de.semana ? { semana: Number(de.semana) } : {}),
        ...(de.ano ? { ano: Number(de.ano) } : {}),
      })
      if (esta !== consulta.current) return
      const d = r.data!
      setPrevia(d)
      setAno(String(d.hasta.ano))
      setSemana(String(d.hasta.semana))
      setPago((p) => ({ ...p, monto_recibido_bs: d.monto_bs > 0 ? String(d.monto_bs) : '' }))
      setAceptarDiferencia(false)
    } catch (e) {
      if (esta !== consulta.current) return
      setPrevia(null)
      setError(getErrorMessage(e))
    } finally {
      if (esta === consulta.current) setCargando(false)
    }
  }

  // «Cobrar» en Ferias pendientes trae la feria ya elegida y la busca
  const vez = pedido?.vez
  useEffect(() => {
    if (!pedido) return
    const de = { ubicacionId: String(pedido.ubicacionId), ano: String(pedido.ano), semana: String(pedido.semana) }
    setUbicacionId(de.ubicacionId)
    setAno(de.ano)
    setSemana(de.semana)
    void consultar(de)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vez])

  // Lo que se ve aquí (deudas, último recibo) ya no es cierto
  useEffect(() => {
    if (cambios === 0) return
    olvidarLista()
    setAviso('')
    setRegistrado(null)
  }, [cambios])

  /** Enter en cualquiera de los tres campos busca, sin usar el ratón (20/12) */
  const alEnter = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' || e.target instanceof HTMLButtonElement) return
    e.preventDefault()
    if (ubicacionId && !cargando) void consultar()
  }

  const sociosVisibles = useMemo(
    () => (previa ? (soloConDeuda ? previa.socios.filter((s) => s.semanas > 0) : previa.socios) : []),
    [previa, soloConDeuda]
  )
  // Un renglón por acuerdo, igual en pantalla que en el papel
  const renglones = useMemo(
    () => sociosVisibles.flatMap((s) => s.acuerdos.filter((a) => !soloConDeuda || a.semanas > 0).map((a) => ({ s, a }))),
    [sociosVisibles, soloConDeuda]
  )
  const yaAlDia = previa ? previa.socios.length - previa.resumen.socios : 0
  const recibido = Number(pago.monto_recibido_bs || 0)
  const diferencia = previa ? redondear(recibido - previa.monto_bs) : 0
  const hayDiferencia = !porCobrar && Math.abs(diferencia) > 0.009

  const registrar = async () => {
    if (!previa) return
    if (hayDiferencia && !aceptarDiferencia) {
      setError('El monto recibido no coincide con el calculado: marque que acepta la diferencia')
      return
    }
    setRegistrando(true)
    setError('')
    try {
      const r = await colectaService.registrarPagoMasivoFeria({
        ubicacion_id: previa.ubicacion.id,
        ano: previa.hasta.ano,
        semana: previa.hasta.semana,
        fecha_pago: pago.fecha_pago,
        documento: pago.documento.trim() || null,
        monto_recibido_bs: porCobrar ? 0 : recibido,
        por_cobrar: porCobrar,
        observaciones: pago.observaciones.trim() || null,
        esperado: { socios: previa.resumen.socios, monto_usd: previa.resumen.monto_usd },
        aceptar_diferencia: aceptarDiferencia,
      })
      const d = r.data!
      setAviso(
        `Pago N° ${d.id} registrado: ${d.socios} socio(s) de ${previa.ubicacion.nombre} quedaron pagados hasta la ` +
          `${semanaYFecha(previa.hasta.semana, previa.hasta_fecha).toLowerCase()} (Bs ${money(d.monto_bs)} · $${money(d.monto_usd)}).` +
          (porCobrar
            ? ' Quedó PENDIENTE POR COBRAR: cuando salud pague, márquelo cobrado desde el historial.'
            : pago.documento.trim()
              ? ''
              : ' Falta la referencia: se agrega después desde el historial.')
      )
      setPrevia(null)
      setConfirmando(false)
      setPago({ fecha_pago: hoyISO(), documento: '', monto_recibido_bs: '', observaciones: '' })
      setPorCobrar(false)
      onRegistrado()
      // El pago ya está hecho: si esto falla sólo falta el botón del recibo
      colectaService
        .obtenerPagoMasivoFeria(d.id)
        .then((x) => setRegistrado(x.data ?? null))
        .catch(() => undefined)
    } catch (e) {
      setError(getErrorMessage(e))
      setConfirmando(false)
    } finally {
      setRegistrando(false)
    }
  }

  return (
    <div className="space-y-5">
      <Card className="p-4">
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto]" onKeyDown={alEnter}>
          <label className={labelClass}>
            <span className="mb-1.5 block">Ubicación / feria *</span>
            <select
              value={ubicacionId}
              onChange={(e) => {
                setUbicacionId(e.target.value)
                olvidarLista()
              }}
              className={controlClass}
            >
              <option value="">Seleccione…</option>
              {ubicaciones.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.codigo} · {u.direccion?.trim() || u.nombre}
                </option>
              ))}
            </select>
          </label>
          <label className={labelClass}>
            <span className="mb-1.5 block">Pagar hasta la semana</span>
            <input
              type="number"
              min={1}
              max={53}
              value={semana}
              placeholder="En curso"
              onChange={(e) => {
                setSemana(e.target.value)
                olvidarLista()
              }}
              className={controlClass}
            />
          </label>
          <label className={labelClass}>
            <span className="mb-1.5 block">Año</span>
            <input
              type="number"
              min={2000}
              max={2100}
              value={ano}
              placeholder="En curso"
              onChange={(e) => {
                setAno(e.target.value)
                olvidarLista()
              }}
              className={controlClass}
            />
          </label>
          <Button onClick={() => void consultar()} disabled={cargando || !ubicacionId}>
            {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            Ver a quién se le paga
          </Button>
        </div>
        <p className="mt-2 text-xs text-neutral-500">
          Se pagan los acuerdos de salud activos y suspendidos de los socios activos de la ubicación, desde lo que
          tienen pagado hasta la semana elegida. Los que ya la cubren no se cobran de nuevo.
        </p>
      </Card>

      {aviso && (
        <div role="status" className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-5 w-5 flex-shrink-0" />
          <p className="flex-1 self-center">{aviso}</p>
          <div className="flex flex-shrink-0 flex-wrap gap-2">
            {registrado && (
              <Button size="sm" onClick={() => setVerRecibo(true)}>
                <Receipt className="h-4 w-4" />
                Imprimir recibo
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={onVerHistorial}>
              <History className="h-4 w-4" />
              Ver historial
            </Button>
          </div>
        </div>
      )}
      {error && (
        <div role="alert" className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {previa && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {[
              ['Socios a pagar', String(previa.resumen.socios)],
              ['Acuerdos', String(previa.resumen.acuerdos)],
              ['Semanas', String(previa.resumen.semanas)],
              ['Total USD', `$${money(previa.resumen.monto_usd)}`],
              ['Total Bs', `Bs ${money(previa.monto_bs)}`],
            ].map(([t, v]) => (
              <Card key={t} className="p-3">
                <p className="text-xs text-neutral-500">{t}</p>
                <p className="text-lg font-semibold text-neutral-900">{v}</p>
              </Card>
            ))}
          </div>

          <Card className="p-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 px-4 py-3">
              <div className="text-sm text-neutral-700">
                <span className="font-semibold">
                  {previa.ubicacion.codigo} · {previa.ubicacion.nombre}
                </span>{' '}
                · hasta la {semanaYFecha(previa.hasta.semana, previa.hasta_fecha).toLowerCase()} · tasa Bs{' '}
                {money(previa.tasa)}
                {yaAlDia > 0 && <> · {yaAlDia} socio(s) ya al día</>}
                {previa.socios_sin_salud > 0 && <> · {previa.socios_sin_salud} socio(s) sin salud</>}
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-sm text-neutral-600">
                  <input type="checkbox" checked={soloConDeuda} onChange={(e) => setSoloConDeuda(e.target.checked)} />
                  Sólo los que deben
                </label>
                <Button variant="outline" onClick={olvidarLista}>
                  <ArrowLeft className="h-4 w-4" />
                  Volver
                </Button>
                <Button variant="secondary" onClick={() => setVistaPrevia(true)} disabled={sociosVisibles.length === 0}>
                  <Printer className="h-4 w-4" />
                  Imprimir
                </Button>
                <Button
                  variant="secondary"
                  disabled={renglones.length === 0}
                  onClick={() =>
                    descargarListado(
                      `pago-masivo-${previa.ubicacion.codigo}-semana-${previa.hasta.semana}.csv`,
                      ['Expediente', 'Cédula', 'Socio', 'Acuerdo', 'Pagado hasta', 'Semanas', 'Monto $', 'Monto Bs'],
                      [
                        ...renglones.map(({ s, a }) => [
                          s.codigo_socio,
                          s.cedula,
                          s.nombre,
                          a.numero_acuerdo ?? String(a.acuerdo_id),
                          dia(a.cobertura_fecha),
                          String(a.semanas),
                          money(a.monto_usd),
                          money(a.monto_bs),
                        ]),
                        ['TOTAL', '', '', '', '', String(previa.resumen.semanas), money(previa.resumen.monto_usd), money(previa.monto_bs)],
                      ]
                    )
                  }
                >
                  <Download className="h-4 w-4" />
                  Descargar Excel
                </Button>
              </div>
            </div>
            <p className="border-b border-neutral-200 bg-primary-50/60 px-4 py-2 text-xs text-neutral-700">
              Esto todavía no registra nada ni entra en la caja. Puede imprimirlo o descargarlo para enviarlo a la feria, y
              registrar el pago el día en que la feria pague.
            </p>
            <div className="max-h-[28rem] overflow-auto">
              <table className="min-w-full text-sm">
                <thead className="sticky top-0 bg-neutral-50 text-left text-xs uppercase text-neutral-500">
                  <tr>
                    <th className="px-4 py-2">Expediente</th>
                    <th className="px-4 py-2">Acuerdo</th>
                    <th className="px-4 py-2">Socio</th>
                    <th className="px-4 py-2">Pagado hasta</th>
                    <th className="px-4 py-2 text-right">Semanas</th>
                    <th className="px-4 py-2 text-right">Monto $</th>
                    <th className="px-4 py-2 text-right">Monto Bs</th>
                  </tr>
                </thead>
                <tbody>
                  {renglones.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-6 text-center text-neutral-500">
                        {previa.socios.length === 0
                          ? 'Ningún socio activo de esta ubicación tiene salud.'
                          : 'Todos los socios ya están pagados hasta esa semana.'}
                      </td>
                    </tr>
                  )}
                  {renglones.map(({ s, a }) => (
                    <tr key={a.acuerdo_id} className="border-t border-neutral-100 text-neutral-700">
                      <td className="whitespace-nowrap px-4 py-2">
                        <span className="font-mono font-semibold text-primary-700">{s.codigo_socio}</span>
                        <span className="ml-2 text-xs text-neutral-500">{previa.ubicacion.nombre}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2">
                        {a.numero_acuerdo ?? a.acuerdo_id}
                        {a.estado === 'suspendido' && (
                          <Badge variant="warning" className="ml-2">
                            suspendido
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        <p className="font-medium text-neutral-900">{s.nombre}</p>
                        <p className="text-xs text-neutral-500">C.I. {s.cedula}</p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2">{dia(a.cobertura_fecha)}</td>
                      <td className="px-4 py-2 text-right">{a.semanas > 0 ? a.semanas : 'al día'}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-right">{money(a.monto_usd)}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-right font-medium text-neutral-900">{money(a.monto_bs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {puedeRegistrar && previa.resumen.socios > 0 && (
            <Card className="p-4">
              <h3 className="mb-3 text-sm font-semibold text-neutral-800">Datos del pago de la feria</h3>
              <div className="mb-4 flex flex-wrap gap-2" role="radiogroup" aria-label="¿La feria ya pagó?">
                {(
                  [
                    [false, 'Ya pagaron'],
                    [true, 'Pendiente por cobrar'],
                  ] as const
                ).map(([valor, texto]) => (
                  <button
                    key={texto}
                    type="button"
                    role="radio"
                    aria-checked={porCobrar === valor}
                    onClick={() => {
                      setPorCobrar(valor)
                      setConfirmando(false)
                    }}
                    className={`rounded-lg border px-4 py-2 text-sm font-medium transition ${
                      porCobrar === valor
                        ? valor
                          ? 'border-amber-400 bg-amber-50 text-amber-900'
                          : 'border-primary-500 bg-primary-50 text-primary-800'
                        : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50'
                    }`}
                  >
                    {texto}
                  </button>
                ))}
              </div>
              {porCobrar && (
                <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  Los socios quedan pagados hasta la semana elegida y el pago queda <strong>por cobrar</strong> (Bs{' '}
                  {money(previa.monto_bs)}). Cuando salud pague, se marca cobrado desde el historial con la referencia y el monto.
                </p>
              )}
              <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${porCobrar ? 'lg:grid-cols-1' : 'lg:grid-cols-4'}`}>
                {!porCobrar && (
                  <>
                    <label className={labelClass}>
                      <span className="mb-1.5 block">Fecha del pago *</span>
                      <input
                        type="date"
                        max={hoyISO()}
                        value={pago.fecha_pago}
                        onChange={(e) => setPago({ ...pago, fecha_pago: e.target.value })}
                        className={controlClass}
                      />
                    </label>
                    <label className={labelClass}>
                      <span className="mb-1.5 block">Referencia (si aún no la tiene, déjela vacía)</span>
                      <input
                        value={pago.documento}
                        maxLength={50}
                        onChange={(e) => setPago({ ...pago, documento: e.target.value })}
                        className={controlClass}
                      />
                    </label>
                    <label className={labelClass}>
                      <span className="mb-1.5 block">Monto recibido Bs * (calculado {money(previa.monto_bs)})</span>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        value={pago.monto_recibido_bs}
                        onChange={(e) => {
                          setPago({ ...pago, monto_recibido_bs: e.target.value })
                          setAceptarDiferencia(false)
                        }}
                        className={controlClass}
                      />
                    </label>
                  </>
                )}
                <label className={labelClass}>
                  <span className="mb-1.5 block">Observaciones</span>
                  <input
                    value={pago.observaciones}
                    maxLength={1000}
                    onChange={(e) => setPago({ ...pago, observaciones: e.target.value })}
                    className={controlClass}
                  />
                </label>
              </div>
              {hayDiferencia && (
                <label className="mt-3 flex items-center gap-2 text-sm text-amber-800">
                  <input type="checkbox" checked={aceptarDiferencia} onChange={(e) => setAceptarDiferencia(e.target.checked)} />
                  El monto recibido difiere del calculado en Bs {money(diferencia)}. Acepto registrarlo así.
                </label>
              )}
              <div className="mt-4 flex justify-end gap-2">
                {!confirmando ? (
                  <Button onClick={() => setConfirmando(true)} disabled={hayDiferencia && !aceptarDiferencia}>
                    {porCobrar ? 'Registrar por cobrar' : 'Registrar pago'} de {previa.resumen.socios} socio(s)
                  </Button>
                ) : (
                  <>
                    <span className="self-center text-sm text-neutral-700">
                      Se pagarán {previa.resumen.acuerdos} acuerdo(s) de {previa.resumen.socios} socio(s) hasta la{' '}
                      {semanaYFecha(previa.hasta.semana, previa.hasta_fecha).toLowerCase()}
                      {porCobrar ? `, quedando por cobrar Bs ${money(previa.monto_bs)}` : ''}. ¿Confirma?
                    </span>
                    <Button variant="secondary" onClick={() => setConfirmando(false)} disabled={registrando}>
                      Volver
                    </Button>
                    <Button onClick={() => void registrar()} disabled={registrando}>
                      {registrando && <Loader2 className="h-4 w-4 animate-spin" />}
                      Confirmar pago
                    </Button>
                  </>
                )}
              </div>
            </Card>
          )}

          {vistaPrevia && (
            <PrintableListado
              vistaPrevia
              onCerrarVistaPrevia={() => setVistaPrevia(false)}
              titulo="Pago masivo de salud"
              subtitulo={`Socios de ${previa.ubicacion.nombre} · tasa Bs ${money(previa.tasa)}`}
              tituloFiltros="Datos del pago"
              filtros={[
                { label: 'Ubicación', value: previa.ubicacion.nombre },
                { label: 'Hasta', value: semanaYFecha(previa.hasta.semana, previa.hasta_fecha) },
              ]}
              columnas={['Expediente', 'Acuerdo', 'Socio', 'Pagado hasta', 'Semanas', 'Monto $', 'Monto Bs']}
              columnasMayusculas={['Socio']}
              filas={renglones.map(({ s, a }) => [
                s.codigo_socio,
                a.numero_acuerdo ?? String(a.acuerdo_id),
                s.nombre,
                dia(a.cobertura_fecha),
                String(a.semanas),
                money(a.monto_usd),
                money(a.monto_bs),
              ])}
              totales={['TOTAL', '', '', '', String(previa.resumen.semanas), money(previa.resumen.monto_usd), money(previa.monto_bs)]}
              resumenes={[
                { label: 'Socios a pagar', value: String(previa.resumen.socios) },
                { label: 'Semanas', value: String(previa.resumen.semanas) },
                { label: 'Total USD', value: `$${money(previa.resumen.monto_usd)}` },
                { label: 'Total Bs', value: `Bs ${money(previa.monto_bs)}` },
              ]}
            />
          )}
        </>
      )}

      {verRecibo && registrado && <PrintableReciboPagoMasivo pago={registrado} onCerrar={() => setVerRecibo(false)} />}
    </div>
  )
}
