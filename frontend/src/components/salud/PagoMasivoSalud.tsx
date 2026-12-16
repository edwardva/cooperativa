// ============================================
// Pago masivo de salud de una feria (15/12)
// ============================================
//
// "Gen. Pago Ferias" del sistema viejo: la feria descuenta la salud a sus
// socios trabajadores y la paga junta. Se elige la ubicación y hasta qué
// semana se paga; la lista sale agrupada por socio con lo que debe cada
// acuerdo y, al confirmar, cada socio queda con su colecta y su cobertura
// adelantada. Un acuerdo que ya cubre esa semana no se vuelve a cobrar.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Loader2, Printer, Search } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { PrintableListado } from '../print/PrintableListado'
import { getErrorMessage } from '../../services/api'
import * as colectaService from '../../services/colectaService'
import * as feriasService from '../../services/feriasService'
import type { PagoMasivoResumen, PreviaPagoMasivo } from '../../services/colectaService'
import type { Ubicacion } from '../../services/feriasService'

const controlClass =
  'block w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 shadow-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20 disabled:bg-neutral-100'
const labelClass = 'block text-sm font-medium text-neutral-700'

const money = (v: number | null | undefined) =>
  Number(v ?? 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const redondear = (v: number) => Math.round(v * 100) / 100
const hoyISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const dia = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/')

interface Props {
  puedeRegistrar: boolean
}

export function PagoMasivoSalud({ puedeRegistrar }: Props) {
  const [ubicaciones, setUbicaciones] = useState<Ubicacion[]>([])
  const [ubicacionId, setUbicacionId] = useState('')
  const [ano, setAno] = useState('')
  const [semana, setSemana] = useState('')
  const [previa, setPrevia] = useState<PreviaPagoMasivo | null>(null)
  const [cargando, setCargando] = useState(false)
  const [soloConDeuda, setSoloConDeuda] = useState(true)
  const [pago, setPago] = useState({ fecha_pago: hoyISO(), documento: '', monto_recibido_bs: '', observaciones: '' })
  const [aceptarDiferencia, setAceptarDiferencia] = useState(false)
  const [confirmando, setConfirmando] = useState(false)
  const [registrando, setRegistrando] = useState(false)
  const [error, setError] = useState('')
  const [aviso, setAviso] = useState('')
  const [historial, setHistorial] = useState<PagoMasivoResumen[]>([])
  const [vistaPrevia, setVistaPrevia] = useState(false)

  useEffect(() => {
    feriasService
      .obtenerUbicaciones()
      .then((r) => setUbicaciones((r.data ?? []).filter((u) => u.estado)))
      .catch((e) => setError(getErrorMessage(e)))
  }, [])

  const cargarHistorial = useCallback(async () => {
    try {
      const r = await colectaService.listarPagosMasivosFeria(ubicacionId ? Number(ubicacionId) : undefined)
      setHistorial(r.data ?? [])
    } catch (e) {
      setError(getErrorMessage(e))
    }
  }, [ubicacionId])

  useEffect(() => {
    void cargarHistorial()
  }, [cargarHistorial])

  const consultar = async () => {
    if (!ubicacionId) {
      setError('Seleccione la ubicación')
      return
    }
    setCargando(true)
    setError('')
    setAviso('')
    setConfirmando(false)
    try {
      const r = await colectaService.previoPagoMasivoFeria({
        ubicacion_id: Number(ubicacionId),
        ...(ano && semana ? { ano: Number(ano), semana: Number(semana) } : {}),
      })
      const d = r.data!
      setPrevia(d)
      setAno(String(d.hasta.ano))
      setSemana(String(d.hasta.semana))
      setPago((p) => ({ ...p, monto_recibido_bs: d.monto_bs > 0 ? String(d.monto_bs) : '' }))
      setAceptarDiferencia(false)
    } catch (e) {
      setPrevia(null)
      setError(getErrorMessage(e))
    } finally {
      setCargando(false)
    }
  }

  const sociosVisibles = useMemo(
    () => (previa ? (soloConDeuda ? previa.socios.filter((s) => s.semanas > 0) : previa.socios) : []),
    [previa, soloConDeuda]
  )
  const yaAlDia = previa ? previa.socios.length - previa.resumen.socios : 0
  const recibido = Number(pago.monto_recibido_bs || 0)
  const diferencia = previa ? redondear(recibido - previa.monto_bs) : 0
  const hayDiferencia = Math.abs(diferencia) > 0.009

  const registrar = async () => {
    if (!previa) return
    if (!pago.documento.trim()) {
      setError('Indique el documento o referencia del pago')
      return
    }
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
        documento: pago.documento.trim(),
        monto_recibido_bs: recibido,
        observaciones: pago.observaciones.trim() || null,
        esperado: { socios: previa.resumen.socios, monto_usd: previa.resumen.monto_usd },
        aceptar_diferencia: aceptarDiferencia,
      })
      const d = r.data!
      setAviso(
        `Pago registrado: ${d.socios} socio(s) de ${previa.ubicacion.nombre} quedaron pagados hasta la semana ${previa.hasta_texto} ` +
          `($${money(d.monto_usd)} · Bs ${money(d.monto_bs)}).`
      )
      setPrevia(null)
      setConfirmando(false)
      setPago({ fecha_pago: hoyISO(), documento: '', monto_recibido_bs: '', observaciones: '' })
      void cargarHistorial()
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
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto]">
          <label className={labelClass}>
            <span className="mb-1.5 block">Ubicación / feria *</span>
            <select
              value={ubicacionId}
              onChange={(e) => {
                setUbicacionId(e.target.value)
                setPrevia(null)
              }}
              className={controlClass}
            >
              <option value="">Seleccione…</option>
              {ubicaciones.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.codigo} · {u.nombre}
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
              onChange={(e) => setSemana(e.target.value)}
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
              onChange={(e) => setAno(e.target.value)}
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
          <p>{aviso}</p>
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
                · hasta la semana {previa.hasta_texto} (en curso {previa.semana_actual_texto}) · tasa Bs{' '}
                {money(previa.tasa)}
                {yaAlDia > 0 && <> · {yaAlDia} socio(s) ya al día</>}
                {previa.socios_sin_salud > 0 && <> · {previa.socios_sin_salud} socio(s) sin salud</>}
              </div>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-sm text-neutral-600">
                  <input type="checkbox" checked={soloConDeuda} onChange={(e) => setSoloConDeuda(e.target.checked)} />
                  Sólo los que deben
                </label>
                <Button variant="secondary" onClick={() => setVistaPrevia(true)} disabled={sociosVisibles.length === 0}>
                  <Printer className="h-4 w-4" />
                  Imprimir
                </Button>
              </div>
            </div>
            <div className="max-h-[28rem] overflow-auto">
              <table className="min-w-full text-sm">
                <thead className="sticky top-0 bg-neutral-50 text-left text-xs uppercase text-neutral-500">
                  <tr>
                    <th className="px-4 py-2">Socio / beneficiario</th>
                    <th className="px-4 py-2">Acuerdo</th>
                    <th className="px-4 py-2">Pagado hasta</th>
                    <th className="px-4 py-2 text-right">Semanas</th>
                    <th className="px-4 py-2 text-right">Tarifa $</th>
                    <th className="px-4 py-2 text-right">Monto $</th>
                  </tr>
                </thead>
                <tbody>
                  {sociosVisibles.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-6 text-center text-neutral-500">
                        {previa.socios.length === 0
                          ? 'Ningún socio activo de esta ubicación tiene salud.'
                          : 'Todos los socios ya están pagados hasta esa semana.'}
                      </td>
                    </tr>
                  )}
                  {sociosVisibles.map((s) => (
                    <SocioFilas key={s.socio_id} socio={s} />
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {puedeRegistrar && previa.resumen.socios > 0 && (
            <Card className="p-4">
              <h3 className="mb-3 text-sm font-semibold text-neutral-800">Datos del pago de la feria</h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
                  <span className="mb-1.5 block">Documento / referencia *</span>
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
                  <Button onClick={() => setConfirmando(true)} disabled={!pago.documento.trim() || (hayDiferencia && !aceptarDiferencia)}>
                    Registrar pago de {previa.resumen.socios} socio(s)
                  </Button>
                ) : (
                  <>
                    <span className="self-center text-sm text-neutral-700">
                      Se pagarán {previa.resumen.acuerdos} acuerdo(s) de {previa.resumen.socios} socio(s) hasta la semana{' '}
                      {previa.hasta_texto}. ¿Confirma?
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
              titulo={`Pago masivo de salud · ${previa.ubicacion.codigo} ${previa.ubicacion.nombre}`}
              subtitulo={`Hasta la semana ${previa.hasta_texto} · tasa Bs ${money(previa.tasa)}`}
              filtros={[
                { label: 'Ubicación', value: `${previa.ubicacion.codigo} ${previa.ubicacion.nombre}` },
                { label: 'Hasta', value: previa.hasta_texto },
              ]}
              columnas={['Código', 'Socio', 'Beneficiario', 'Acuerdo', 'Pagado hasta', 'Semanas', 'Monto $']}
              columnasMayusculas={['Socio', 'Beneficiario']}
              filas={sociosVisibles.flatMap((s) =>
                s.acuerdos.map((a, i) => [
                  i === 0 ? s.codigo_socio : '',
                  i === 0 ? s.nombre : '',
                  a.beneficiario,
                  a.numero_acuerdo ?? String(a.acuerdo_id),
                  a.cobertura_texto,
                  String(a.semanas),
                  money(a.monto_usd),
                ])
              )}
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

      <Card className="p-0">
        <div className="border-b border-neutral-200 px-4 py-3 text-sm font-semibold text-neutral-800">
          Pagos masivos registrados {ubicacionId ? 'de esta ubicación' : ''}
        </div>
        <div className="max-h-80 overflow-auto">
          <table className="min-w-full text-sm">
            <thead className="sticky top-0 bg-neutral-50 text-left text-xs uppercase text-neutral-500">
              <tr>
                <th className="px-4 py-2">Fecha</th>
                <th className="px-4 py-2">Ubicación</th>
                <th className="px-4 py-2">Hasta</th>
                <th className="px-4 py-2">Documento</th>
                <th className="px-4 py-2 text-right">Socios</th>
                <th className="px-4 py-2 text-right">Calculado Bs</th>
                <th className="px-4 py-2 text-right">Recibido Bs</th>
                <th className="px-4 py-2">Usuario</th>
              </tr>
            </thead>
            <tbody>
              {historial.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-neutral-500">
                    Sin pagos masivos registrados.
                  </td>
                </tr>
              )}
              {historial.map((p) => (
                <tr key={p.id} className="border-t border-neutral-100">
                  <td className="px-4 py-2">{dia(p.fecha_pago)}</td>
                  <td className="px-4 py-2">{p.ubicacion}</td>
                  <td className="px-4 py-2">
                    S{String(p.semana).padStart(2, '0')}/{p.ano}
                  </td>
                  <td className="px-4 py-2">{p.documento}</td>
                  <td className="px-4 py-2 text-right">
                    {p.cantidad_socios}
                    {p.colectas_reversadas > 0 && (
                      <Badge variant="warning" className="ml-2">
                        {p.colectas_reversadas} reversada(s)
                      </Badge>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">{money(p.monto_calculado_bs)}</td>
                  <td className="px-4 py-2 text-right">{money(p.monto_recibido_bs)}</td>
                  <td className="px-4 py-2">{p.usuario}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}

function SocioFilas({ socio }: { socio: PreviaPagoMasivo['socios'][number] }) {
  return (
    <>
      <tr className="border-t border-neutral-200 bg-neutral-50/60">
        <td className="px-4 py-2 font-medium text-neutral-900" colSpan={3}>
          {socio.codigo_socio} · {socio.nombre} <span className="text-xs font-normal text-neutral-500">C.I. {socio.cedula}</span>
        </td>
        <td className="px-4 py-2 text-right font-medium">{socio.semanas}</td>
        <td />
        <td className="px-4 py-2 text-right font-semibold">${money(socio.monto_usd)}</td>
      </tr>
      {socio.acuerdos.map((a) => (
        <tr key={a.acuerdo_id} className="text-neutral-700">
          <td className="py-1.5 pl-8 pr-4">{a.beneficiario}</td>
          <td className="px-4 py-1.5">
            {a.numero_acuerdo ?? a.acuerdo_id}
            {a.estado === 'suspendido' && (
              <Badge variant="warning" className="ml-2">
                suspendido
              </Badge>
            )}
          </td>
          <td className="px-4 py-1.5">{a.cobertura_texto}</td>
          <td className="px-4 py-1.5 text-right">{a.semanas}</td>
          <td className="px-4 py-1.5 text-right">{money(a.tarifa_usd)}</td>
          <td className="px-4 py-1.5 text-right">{a.semanas > 0 ? money(a.monto_usd) : 'al día'}</td>
        </tr>
      ))}
    </>
  )
}
