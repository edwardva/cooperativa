/**
 * Cuadre de caja (pedido del 15/12 como "conciliación", lo hacen todos los días).
 *
 * Arriba, lo cobrado según el sistema; abajo, el dinero que el cajero tiene de
 * verdad, renglón por renglón: medio de pago, monto, referencia y
 * justificación. La diferencia dice si cuadra, falta o sobra.
 *
 * La misma ventana sirve para un cierre ya hecho (`cierreId`, 19/12): ahí se
 * puede seguir corrigiendo lo contado y las observaciones, y cada cambio queda
 * anotado con quién lo hizo. Los cobros no se tocan.
 */
import { useCallback, useEffect, useState } from 'react'
import { Loader2, Pencil, Plus, Printer, Save, Trash2, X } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import * as colectaService from '../../services/colectaService'
import type {
  Conciliacion,
  IngresoConciliacion,
  IngresoConciliacionInput,
  MedioConciliacion,
} from '../../services/colectaService'
import { getErrorMessage } from '../../services/api'
import { ListadoCobros } from './ListadoCobros'
import { PrintableConciliacionCaja } from '../print/PrintableConciliacionCaja'

const money = (n: number) => n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const control =
  'w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-sm text-neutral-900 outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100'

const nombreMedio = (m: string) => colectaService.MEDIOS_CONCILIACION.find((x) => x.valor === m)?.nombre ?? m

interface Borrador {
  medio: MedioConciliacion
  moneda: 'BS' | 'USD'
  monto: string
  referencia: string
  justificacion: string
}

const borradorVacio = (): Borrador => ({ medio: 'efectivo_bs', moneda: 'BS', monto: '', referencia: '', justificacion: '' })

const monedaDe = (b: Borrador): 'BS' | 'USD' =>
  b.medio === 'efectivo_usd' ? 'USD' : b.medio === 'otro' ? b.moneda : 'BS'

const aEntrada = (b: Borrador): IngresoConciliacionInput => ({
  medio: b.medio,
  moneda: b.medio === 'otro' ? b.moneda : null,
  monto: Number(b.monto.replace(',', '.')),
  referencia: b.referencia.trim() || null,
  justificacion: b.justificacion.trim() || null,
})

const montoValido = (b: Borrador) => {
  const n = Number(b.monto.replace(',', '.'))
  return Number.isFinite(n) && n > 0
}

export const ConciliacionCaja = ({
  open,
  onClose,
  onCerrarCaja,
  cierreId = null,
  onCambio,
}: {
  open: boolean
  /** Un cierre ya hecho; sin él, la caja abierta */
  cierreId?: number | null
  /** Se corrigió algo */
  onCambio?: () => void
  onClose: () => void
  /** Pasa al cierre de caja con la conciliación ya hecha */
  onCerrarCaja?: () => void
}) => {
  const [datos, setDatos] = useState<Conciliacion | null>(null)
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState('')
  const [nuevo, setNuevo] = useState<Borrador>(borradorVacio())
  const [editandoId, setEditandoId] = useState<number | null>(null)
  const [edicion, setEdicion] = useState<Borrador>(borradorVacio())
  const [guardando, setGuardando] = useState(false)
  const [imprimiendo, setImprimiendo] = useState(false)

  const [observaciones, setObservaciones] = useState('')

  const cargar = useCallback(async () => {
    setCargando(true)
    setError('')
    try {
      const r = await (cierreId ? colectaService.obtenerCierre(cierreId) : colectaService.obtenerConciliacion())
      if (r.success) setDatos(r.data)
    } catch (err) {
      setError(getErrorMessage(err) || 'No fue posible cargar la conciliación')
    } finally {
      setCargando(false)
    }
  }, [cierreId])

  useEffect(() => {
    if (open) void cargar()
    else {
      setEditandoId(null)
      setNuevo(borradorVacio())
      // Que al abrir otro cierre no se vea un instante el anterior
      setDatos(null)
    }
  }, [open, cargar])

  const cierre = datos?.cierre ?? null
  const observacionesGuardadas = cierre?.observaciones ?? ''
  useEffect(() => setObservaciones(observacionesGuardadas), [observacionesGuardadas, cierre?.id])

  const editable = !cierre || cierre.editable
  // Al corregir un cierre hay que decir de dónde es el dinero
  const listo = (b: Borrador) => montoValido(b) && (!cierre || b.justificacion.trim() !== '')

  const ejecutar = async (accion: () => Promise<unknown>) => {
    setGuardando(true)
    setError('')
    try {
      await accion()
      await cargar()
      onCambio?.()
      return true
    } catch (err) {
      setError(getErrorMessage(err) || 'No fue posible guardar')
      return false
    } finally {
      setGuardando(false)
    }
  }

  const agregar = async () => {
    if (!listo(nuevo)) return
    if (await ejecutar(() => colectaService.crearIngresoConciliacion({ ...aEntrada(nuevo), cierre_id: cierre?.id ?? null }))) setNuevo(borradorVacio())
  }

  const empezarEdicion = (i: IngresoConciliacion) => {
    setEditandoId(i.id)
    setEdicion({
      medio: i.medio,
      moneda: i.moneda,
      monto: String(i.monto),
      referencia: i.referencia ?? '',
      justificacion: i.justificacion ?? '',
    })
  }

  const guardarEdicion = async () => {
    if (editandoId === null || !listo(edicion)) return
    if (await ejecutar(() => colectaService.actualizarIngresoConciliacion(editandoId, aEntrada(edicion)))) {
      setEditandoId(null)
    }
  }

  const quitar = async (i: IngresoConciliacion) => {
    if (!window.confirm(`¿Quitar el renglón de ${nombreMedio(i.medio)} por ${money(i.monto)}?`)) return
    await ejecutar(() => colectaService.eliminarIngresoConciliacion(i.id))
  }

  /** Campos de un renglón: los mismos para el nuevo y el que se edita */
  const campos = (b: Borrador, set: (b: Borrador) => void, alEnter: () => void) => (
    <>
      <td className="py-1.5 pr-2">
        <select
          value={b.medio}
          onChange={(e) => set({ ...b, medio: e.target.value as MedioConciliacion })}
          className={control}
        >
          {colectaService.MEDIOS_CONCILIACION.map((m) => (
            <option key={m.valor} value={m.valor}>
              {m.nombre}
            </option>
          ))}
        </select>
        {b.medio === 'otro' && (
          <select
            value={b.moneda}
            onChange={(e) => set({ ...b, moneda: e.target.value as 'BS' | 'USD' })}
            className={`${control} mt-1`}
          >
            <option value="BS">En bolívares</option>
            <option value="USD">En divisas</option>
          </select>
        )}
      </td>
      <td className="py-1.5 pr-2">
        <div className="flex items-center gap-1">
          <span className="text-xs text-neutral-500">{monedaDe(b) === 'USD' ? '$' : 'Bs'}</span>
          <input
            type="number"
            min={0}
            step="0.01"
            value={b.monto}
            onChange={(e) => set({ ...b, monto: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && alEnter()}
            className={`${control} text-right tabular-nums`}
          />
        </div>
      </td>
      <td className="py-1.5 pr-2">
        <input
          value={b.referencia}
          maxLength={100}
          placeholder="N° de operación"
          onChange={(e) => set({ ...b, referencia: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && alEnter()}
          className={control}
        />
      </td>
      <td className="py-1.5 pr-2">
        <input
          value={b.justificacion}
          maxLength={1000}
          placeholder={cierre ? 'De dónde es ese dinero (obligatorio)' : 'De dónde viene este ingreso'}
          onChange={(e) => set({ ...b, justificacion: e.target.value })}
          onKeyDown={(e) => e.key === 'Enter' && alEnter()}
          className={control}
        />
      </td>
    </>
  )

  const diferencia = datos?.diferencia_bs ?? 0
  const cuadra = Math.abs(diferencia) < 0.01

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        size="xl"
        title={cierreId ? `Cierre de caja #${cierreId}` : 'Cuadrar caja (conciliación)'}
        description={
          cierre && datos
            ? `${datos.cajero}${cierre.caja ? ` · ${cierre.caja}` : ''} · cerrada el ${new Date(cierre.fecha_cierre).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' })} · ${datos.cantidad_transacciones} cobro(s) · tasa ${money(datos.tasa)} Bs/USD`
            : datos
            ? `${datos.cantidad_transacciones} operación(es) desde el último cierre · tasa del día ${money(datos.tasa)} Bs/USD`
            : undefined
        }
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              Cerrar
            </Button>
            <Button
              variant="outline"
              onClick={() => setImprimiendo(true)}
              // Se imprime lo guardado, no lo que está a medio escribir
              disabled={!datos || observaciones.trim() !== observacionesGuardadas}
            >
              <Printer className="h-4 w-4" />
              Imprimir
            </Button>
            {onCerrarCaja && (
              <Button onClick={onCerrarCaja} disabled={!datos || datos.cantidad_transacciones === 0}>
                Ir a cerrar caja
              </Button>
            )}
          </>
        }
      >
        {error && <p className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        {cargando && !datos ? (
          <div className="flex items-center justify-center gap-2 py-12 text-neutral-500">
            <Loader2 className="h-5 w-5 animate-spin" />
            Cargando...
          </div>
        ) : datos ? (
          <div className="space-y-5">
            {!cierre && (
              <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">
                Sirve para comprobar que el dinero que tiene en la caja es el mismo que cobró en el sistema. Anote lo que
                contó (efectivo, pago móvil, punto...) y abajo verá si cuadra, si falta o si sobra.
              </p>
            )}
            {/* Lo cobrado según el sistema */}
            <section>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Cobrado según el sistema</h3>
              <table className="mt-2 min-w-full text-sm">
                <thead>
                  <tr className="border-b border-neutral-200 text-xs text-neutral-500">
                    <th className="py-1.5 text-left font-medium">Concepto</th>
                    <th className="py-1.5 text-right font-medium">Renglones</th>
                    <th className="py-1.5 text-right font-medium">USD</th>
                    <th className="py-1.5 text-right font-medium">Bs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {datos.sistema.map((r) => (
                    <tr key={r.clave} className={r.cantidad === 0 ? 'text-neutral-400' : 'text-neutral-800'}>
                      <td className="py-1.5">{r.concepto}</td>
                      <td className="py-1.5 text-right tabular-nums">{r.cantidad}</td>
                      <td className="py-1.5 text-right tabular-nums">{money(r.usd)}</td>
                      <td className="py-1.5 text-right tabular-nums">{money(r.bs)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-neutral-300 font-semibold text-neutral-900">
                    <td className="py-1.5" colSpan={2}>
                      Total cobrado
                    </td>
                    <td className="py-1.5 text-right tabular-nums">$ {money(datos.total_sistema_usd)}</td>
                    <td className="py-1.5 text-right tabular-nums">{money(datos.total_sistema_bs)} Bs</td>
                  </tr>
                </tfoot>
              </table>
            </section>

            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {cierre ? 'Cobros de este cierre' : 'Cobros sin cerrar'}
              </h3>
              <ListadoCobros movimientos={datos.movimientos} />
            </section>

            {/* Lo que hay en físico */}
            <section>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Dinero contado</h3>
              <p className="mt-0.5 text-xs text-neutral-500">
                {cierre
                  ? 'Si faltó o sobró dinero, anótelo o corríjalo aquí y diga de dónde era. Queda registrado quién hizo el cambio.'
                  : 'Anote cada ingreso con su medio y la justificación. También se puede corregir después de cerrar la caja.'}
              </p>
              <div className="mt-2 overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="border-b border-neutral-200 text-xs text-neutral-500">
                      <th className="w-48 py-1.5 text-left font-medium">Medio</th>
                      <th className="w-40 py-1.5 text-left font-medium">Monto</th>
                      <th className="w-40 py-1.5 text-left font-medium">Referencia</th>
                      <th className="py-1.5 text-left font-medium">Justificación</th>
                      <th className="w-24 py-1.5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {datos.ingresos.map((i) =>
                      editandoId === i.id ? (
                        <tr key={i.id} className="bg-primary-50/40">
                          {campos(edicion, setEdicion, () => void guardarEdicion())}
                          <td className="py-1.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              title="Guardar"
                              onClick={() => void guardarEdicion()}
                              disabled={guardando || !listo(edicion)}
                              className="rounded p-1.5 text-primary-700 hover:bg-primary-100 disabled:opacity-40"
                            >
                              <Save className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              title="Descartar"
                              onClick={() => setEditandoId(null)}
                              className="rounded p-1.5 text-neutral-500 hover:bg-neutral-100"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      ) : (
                        <tr key={i.id} className="text-neutral-800">
                          <td className="py-2 pr-2">{nombreMedio(i.medio)}</td>
                          <td className="py-2 pr-2 tabular-nums">
                            {i.moneda === 'USD' ? '$' : 'Bs'} {money(i.monto)}
                          </td>
                          <td className="py-2 pr-2">{i.referencia}</td>
                          <td className="py-2 pr-2">{i.justificacion}</td>
                          <td className="py-2 text-right whitespace-nowrap">
                            {editable && (<>
                            <button
                              type="button"
                              title="Modificar"
                              onClick={() => empezarEdicion(i)}
                              disabled={guardando}
                              className="rounded p-1.5 text-neutral-600 hover:bg-neutral-100"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              title="Quitar"
                              onClick={() => void quitar(i)}
                              disabled={guardando}
                              className="rounded p-1.5 text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                            </>)}
                          </td>
                        </tr>
                      )
                    )}
                    {/* Renglón nuevo */}
                    {editable && (<tr>
                      {campos(nuevo, setNuevo, () => void agregar())}
                      <td className="py-1.5 text-right">
                        <Button size="sm" onClick={() => void agregar()} disabled={guardando || !listo(nuevo)}>
                          {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                          Agregar
                        </Button>
                      </td>
                    </tr>)}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Resumen */}
            <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-neutral-200 p-3">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Por medio</h3>
                {datos.fisico_por_medio.length === 0 ? (
                  <p className="mt-2 text-sm text-neutral-500">Todavía no hay ingresos anotados.</p>
                ) : (
                  <ul className="mt-2 space-y-1 text-sm">
                    {datos.fisico_por_medio.map((m) => (
                      <li key={`${m.medio}-${m.moneda}`} className="flex justify-between gap-3">
                        <span className="text-neutral-700">{m.nombre}</span>
                        <span className="tabular-nums text-neutral-900">
                          {m.moneda === 'USD' ? `$ ${money(m.monto)} = ` : ''}
                          {money(m.bs)} Bs
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="space-y-1 rounded-lg border border-neutral-200 p-3 text-sm">
                <div className="flex justify-between">
                  <span className="text-neutral-700">Dinero contado</span>
                  <span className="font-semibold tabular-nums">{money(datos.total_fisico_bs)} Bs</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-700">Cobrado según el sistema</span>
                  <span className="font-semibold tabular-nums">{money(datos.total_sistema_bs)} Bs</span>
                </div>
                <div
                  className={`mt-2 flex justify-between rounded-lg px-3 py-2 font-semibold ${
                    cuadra
                      ? 'bg-emerald-50 text-emerald-800'
                      : diferencia > 0
                        ? 'bg-amber-50 text-amber-900'
                        : 'bg-rose-50 text-rose-800'
                  }`}
                >
                  <span>{cuadra ? 'Cuadra' : diferencia > 0 ? 'Sobrante' : 'Faltante'}</span>
                  <span className="tabular-nums">{money(diferencia)} Bs</span>
                </div>
              </div>
            </section>

            {cierre && (
              <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <label className="block text-sm font-medium text-neutral-700">
                  <span className="mb-1 block">Observaciones del cierre</span>
                  <textarea
                    value={observaciones}
                    maxLength={1000}
                    rows={3}
                    readOnly={!editable}
                    onChange={(e) => setObservaciones(e.target.value)}
                    className={control}
                  />
                  {editable && observaciones.trim() !== observacionesGuardadas && (
                    <Button
                      size="sm"
                      className="mt-2"
                      disabled={guardando}
                      onClick={() =>
                        void ejecutar(() =>
                          colectaService.guardarObservacionesCierre(cierre.id, observaciones.trim() || null)
                        )
                      }
                    >
                      <Save className="h-4 w-4" />
                      Guardar observaciones
                    </Button>
                  )}
                </label>
                <div className="text-sm">
                  <p className="mb-1 font-medium text-neutral-700">Cambios después de cerrar</p>
                  {cierre.cambios.length === 0 ? (
                    <p className="text-neutral-500">Ninguno</p>
                  ) : (
                    <ul className="max-h-40 space-y-1.5 overflow-y-auto">
                      {cierre.cambios.map((c) => (
                        <li key={c.id} className="text-neutral-800">
                          {c.detalle}
                          <span className="block text-xs text-neutral-500">
                            {c.usuario} · {new Date(c.fecha).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' })}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            )}
          </div>
        ) : null}
      </Modal>

      {imprimiendo && datos && <PrintableConciliacionCaja datos={datos} onCerrar={() => setImprimiendo(false)} />}
    </>
  )
}
