/**
 * Inventario › Entregas: nota de entrega de artículos a un socio (préstamo o
 * venta). El precio de cada artículo es el de venta registrado en Artículos;
 * la nota lo guarda tal como estaba ese día.
 *
 * Enter: Expediente → busca el socio → Fecha → Tipo → Descripción →
 * Observación → Código del artículo → Cant. → agrega la línea y vuelve al Código.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, Edit2, Loader2, Plus, Printer, Search, Trash2, X } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Select } from '../ui/Select'
import { Modal } from '../ui/Modal'
import { PrintableListado } from '../print/PrintableListado'
import type { HojaListado } from '../print/BotonImprimirListado'
import { AccionesFila, AvisoError, BarraAcciones, MENSAJE_FECHAS, Cargando, ConfirmarEliminar, PiePaginacion, SinRegistros, Th, usePaginacion, fechaCorta, fechaInput, leerNumero, money } from './comun'
import { CampoLinea, Dato, resolverArticulo } from './ComprasInventario'
import * as inv from '../../services/inventarioService'
import type { ArticuloInventario, EntregaInventario, TipoEntrega } from '../../services/inventarioService'
import * as sociosService from '../../services/sociosService'
import { getErrorMessage } from '../../services/api'
import { valorEnMayusculas } from '../../utils/mayusculas'
import { hoyVenezuela } from '../../utils/rangoFechas'

interface Props {
  puede: (accion: 'create' | 'update' | 'delete') => boolean
  onCambio: () => void
}

type SocioNota = EntregaInventario['socio']

interface Linea {
  articulo_id: number
  codigo: string
  descripcion: string
  cantidad: string
  precio: number
}

interface Formulario {
  id: number | null
  socio: SocioNota | null
  fecha: string
  tipo: TipoEntrega
  descripcion: string
  observacion: string
  tasa: number
  lineas: Linea[]
  /** Al modificar: lo que la nota ya tenía, que vuelve a estar disponible */
  previas: Map<number, number>
}

const numeroNota = (id: number) => String(id).padStart(6, '0')
const nombreSocio = (s: SocioNota) => `${s.nombre} ${s.apellido}`.toUpperCase()

/** La nota de entrega impresa */
const hojaNota = (e: EntregaInventario): HojaListado => ({
  titulo: 'Nota de entrega',
  subtitulo: `N° ${numeroNota(e.id)} · ${inv.textoTipoEntrega(e.tipo)}`,
  tituloFiltros: 'Datos de la nota',
  filtros: [
    { label: 'N° nota', value: numeroNota(e.id) },
    { label: 'Fecha', value: fechaCorta(e.fecha) },
    { label: 'Tipo', value: inv.textoTipoEntrega(e.tipo) },
    { label: 'Expediente', value: e.socio.codigo_socio },
    { label: 'Cédula', value: e.socio.cedula },
    { label: 'Nombres', value: e.socio.nombre.toUpperCase() },
    { label: 'Apellidos', value: e.socio.apellido.toUpperCase() },
    ...(e.socio.telefono ? [{ label: 'Teléfono', value: e.socio.telefono }] : []),
    ...(e.socio.direccion ? [{ label: 'Dirección', value: e.socio.direccion }] : []),
    ...(e.descripcion ? [{ label: 'Descripción', value: e.descripcion }] : []),
    ...(e.observacion ? [{ label: 'Observación', value: e.observacion }] : []),
  ],
  columnas: ['Num', 'Código', 'Descripción', 'Cant.', 'Precio', 'Sub_total'],
  filas: e.detalle.map((l, i) => [
    String(i + 1),
    l.articulo.codigo,
    l.articulo.descripcion,
    String(l.cantidad),
    `$${money(l.precio_venta_usd)}`,
    `$${money(l.cantidad * Number(l.precio_venta_usd))}`,
  ]),
  totales: ['', '', 'Total:', String(e.detalle.reduce((s, l) => s + l.cantidad, 0)), '', `$${money(e.total_usd)}`],
  resumenes: [
    { label: 'Total $', value: `$${money(e.total_usd)}` },
    { label: `Total Bs (tasa ${money(e.tasa_cambio)})`, value: `Bs ${money(e.total_bs)}` },
  ],
  children: (
    <div className="mt-16 grid grid-cols-2 gap-16 text-center text-xs text-neutral-700" style={{ breakInside: 'avoid' }}>
      <div className="border-t border-neutral-400 pt-2">
        Entregado por
        <div className="mt-1 text-neutral-500">{e.usuario.nombre_completo}</div>
      </div>
      <div className="border-t border-neutral-400 pt-2">
        Recibido conforme
        <div className="mt-1 text-neutral-500">
          {nombreSocio(e.socio)} · C.I. {e.socio.cedula}
        </div>
      </div>
    </div>
  ),
})

export const EntregasInventario = ({ puede, onCambio }: Props) => {
  const [entregas, setEntregas] = useState<EntregaInventario[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [consulta, setConsulta] = useState({ q: '', desde: '', hasta: '' })
  const [detalle, setDetalle] = useState<EntregaInventario | null>(null)
  const [hoja, setHoja] = useState<HojaListado | null>(null)
  const [recien, setRecien] = useState<EntregaInventario | null>(null)
  const [aEliminar, setAEliminar] = useState<EntregaInventario | null>(null)
  // Ventana de Imprimir del listado: pide el rango de fechas
  const [impresion, setImpresion] = useState<{ desde: string; hasta: string } | null>(null)
  const [errorImpresion, setErrorImpresion] = useState('')
  const [preparandoImpresion, setPreparandoImpresion] = useState(false)

  const [form, setForm] = useState<Formulario | null>(null)
  const [errorForm, setErrorForm] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [articulos, setArticulos] = useState<ArticuloInventario[]>([])

  // De a 5 por página, la última registrada primero; con otra búsqueda vuelve a la primera
  const paginas = usePaginacion(entregas, consulta)
  const conAcciones = puede('update') || puede('delete')

  /** Devuelve la lista cargada, para ir a la página de la nota recién guardada */
  const cargar = useCallback(async (): Promise<EntregaInventario[]> => {
    setCargando(true)
    try {
      const e = await inv.obtenerEntregas(consulta)
      setEntregas(e)
      setError('')
      return e
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudieron cargar las notas de entrega')
      return []
    } finally {
      setCargando(false)
    }
  }, [consulta])
  useEffect(() => void cargar(), [cargar])

  // El texto se busca mientras se escribe; las fechas al cambiarlas
  const buscar = (texto: string) => {
    const q = texto.trim()
    setConsulta((c) => (c.q === q ? c : { ...c, q }))
  }
  const cambiarFechas = (d: string, h: string) => {
    setDesde(d)
    setHasta(h)
    if (d && h && d > h) return setError(MENSAJE_FECHAS)
    setError((e) => (e === MENSAJE_FECHAS ? '' : e))
    setConsulta((c) => ({ ...c, desde: d, hasta: h }))
  }

  const abrirAgregar = async () => {
    setErrorForm('')
    try {
      const [{ tasa }, a] = await Promise.all([inv.obtenerTasa(), inv.obtenerArticulos({ inactivos: true })])
      setArticulos(a)
      setForm({ id: null, socio: null, fecha: hoyVenezuela(), tipo: 'venta', descripcion: '', observacion: '', tasa, lineas: [], previas: new Map() })
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudo preparar la nota')
    }
  }

  const abrirModificar = async (e: EntregaInventario) => {
    if (!puede('update')) return
    setErrorForm('')
    try {
      setArticulos(await inv.obtenerArticulos({ inactivos: true }))
      setDetalle(null)
      setForm({
        id: e.id,
        socio: e.socio,
        fecha: fechaInput(e.fecha),
        tipo: e.tipo,
        descripcion: e.descripcion ?? '',
        observacion: e.observacion ?? '',
        tasa: Number(e.tasa_cambio),
        lineas: e.detalle.map((l) => ({
          articulo_id: l.articulo_id,
          codigo: l.articulo.codigo,
          descripcion: l.articulo.descripcion,
          cantidad: String(l.cantidad),
          precio: Number(l.precio_venta_usd),
        })),
        previas: new Map(e.detalle.map((l) => [l.articulo_id, l.cantidad])),
      })
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudo abrir la nota')
    }
  }

  const guardar = async () => {
    if (!form) return
    if (!form.socio) return setErrorForm('Busque y elija el expediente del socio')
    if (!form.fecha) return setErrorForm('Indique la fecha')
    if (form.fecha > hoyVenezuela()) return setErrorForm('La fecha no puede ser posterior a hoy')
    if (form.lineas.length === 0) return setErrorForm('Agregue al menos un artículo a la nota')
    const items = []
    for (const [i, l] of form.lineas.entries()) {
      const cantidad = leerNumero(l.cantidad)
      if (!Number.isInteger(cantidad) || cantidad <= 0) return setErrorForm(`Línea ${i + 1} (${l.codigo}): la cantidad debe ser un entero mayor que cero`)
      items.push({ articulo_id: l.articulo_id, cantidad })
    }
    setGuardando(true)
    setErrorForm('')
    try {
      const d = {
        socio_id: form.socio.id,
        fecha: form.fecha,
        tipo: form.tipo,
        descripcion: form.descripcion.trim() || null,
        observacion: form.observacion.trim() || null,
        items,
      }
      const r = form.id ? await inv.actualizarEntrega(form.id, d) : await inv.crearEntrega(d)
      setForm(null)
      onCambio()
      const lista = await cargar()
      // Se muestra la página donde quedó la nota guardada (la primera, si es nueva)
      const posicion = lista.findIndex((x) => x.id === r.id)
      if (posicion >= 0) paginas.setPagina(Math.floor(posicion / paginas.porPagina) + 1)
      setRecien(r)
    } catch (err) {
      setErrorForm(getErrorMessage(err) || 'No se pudo guardar la nota')
    } finally {
      setGuardando(false)
    }
  }

  /** Listado de las notas entre las fechas elegidas en la ventana de Imprimir */
  const prepararImpresion = async () => {
    if (!impresion) return
    const { desde: d, hasta: h } = impresion
    if (!d || !h) return setErrorImpresion('Indique las fechas Desde y Hasta')
    if (d > h) return setErrorImpresion(MENSAJE_FECHAS)
    setPreparandoImpresion(true)
    setErrorImpresion('')
    try {
      const lista = await inv.obtenerEntregas({ desde: d, hasta: h })
      if (lista.length === 0) return setErrorImpresion('No hay notas de entrega registradas entre esas fechas')
      setImpresion(null)
      setHoja({
        titulo: 'Inventario: Notas de entrega',
        subtitulo: `Notas de entrega del ${fechaCorta(d)} al ${fechaCorta(h)}`,
        filtros: [
          { label: 'Desde', value: fechaCorta(d) },
          { label: 'Hasta', value: fechaCorta(h) },
          { label: 'Notas', value: String(lista.length) },
        ],
        columnas: ['N° nota', 'Fecha', 'Expediente', 'Socio', 'Tipo', 'Total $', 'Total Bs'],
        filas: lista.map((e) => [
          numeroNota(e.id),
          fechaCorta(e.fecha),
          e.socio.codigo_socio,
          nombreSocio(e.socio),
          inv.textoTipoEntrega(e.tipo),
          `$${money(e.total_usd)}`,
          `Bs ${money(e.total_bs)}`,
        ]),
        totales: [
          '',
          '',
          '',
          '',
          'Total:',
          `$${money(lista.reduce((s, e) => s + e.total_usd, 0))}`,
          `Bs ${money(lista.reduce((s, e) => s + e.total_bs, 0))}`,
        ],
      })
    } catch (err) {
      setErrorImpresion(getErrorMessage(err) || 'No fue posible preparar la impresión')
    } finally {
      setPreparandoImpresion(false)
    }
  }

  return (
    <div className="space-y-4">
      <BarraAcciones
        busqueda={busqueda}
        onBusqueda={setBusqueda}
        onBuscar={buscar}
        placeholder="Buscar por N° de nota, expediente, cédula o nombre..."
        haySeleccion={false}
        onAgregar={puede('create') ? () => void abrirAgregar() : undefined}
        alFinal={
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              // Se proponen las fechas del filtro; si no hay, desde el primero del mes hasta hoy
              const hoy = hoyVenezuela()
              setImpresion({ desde: desde || `${hoy.slice(0, 8)}01`, hasta: hasta || hoy })
              setErrorImpresion('')
            }}
          >
            <Printer className="h-4 w-4" />
            Imprimir
          </Button>
        }
        // Las fechas van en la misma línea, entre la búsqueda y los botones
        junto={
          <div className="flex shrink-0 items-center gap-2">
            <div className="w-full lg:w-40">
              <Input type="date" aria-label="Desde" title="Desde" value={desde} onChange={(e) => cambiarFechas(e.target.value, hasta)} />
            </div>
            <div className="w-full lg:w-40">
              <Input type="date" aria-label="Hasta" title="Hasta" value={hasta} onChange={(e) => cambiarFechas(desde, e.target.value)} />
            </div>
          </div>
        }
      />

      <AvisoError mensaje={error} onCerrar={() => setError('')} />

      <Card padding="none">
        {cargando ? (
          <Cargando />
        ) : entregas.length === 0 ? (
          <SinRegistros texto="No hay notas de entrega con esa búsqueda" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50">
                <tr>
                  <Th>N° nota</Th>
                  <Th>Fecha</Th>
                  <Th>Expediente</Th>
                  <Th>Socio</Th>
                  <Th>Tipo</Th>
                  <Th>Artículos</Th>
                  <Th derecha>Total $</Th>
                  {conAcciones && <Th derecha>Acciones</Th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {paginas.visibles.map((e) => (
                  <tr key={e.id} className="cursor-pointer transition-colors hover:bg-neutral-50" onClick={() => setDetalle(e)} title="Clic para ver el detalle">
                    <td className="px-4 py-3 font-mono font-medium">{numeroNota(e.id)}</td>
                    <td className="px-4 py-3">{fechaCorta(e.fecha)}</td>
                    <td className="px-4 py-3 font-mono">{e.socio.codigo_socio}</td>
                    <td className="px-4 py-3 font-medium text-neutral-900">{nombreSocio(e.socio)}</td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${e.tipo === 'venta' ? 'bg-emerald-100 text-emerald-800' : 'bg-sky-100 text-sky-800'}`}>
                        {inv.textoTipoEntrega(e.tipo)}
                      </span>
                    </td>
                    <td className="max-w-xs truncate px-4 py-3 text-neutral-600">{e.detalle.map((l) => `${l.cantidad} ${l.articulo.descripcion}`).join(', ')}</td>
                    <td className="px-4 py-3 text-right">${money(e.total_usd)}</td>
                    {conAcciones && (
                      // Los íconos no abren el detalle de la fila
                      <td className="whitespace-nowrap px-4 py-2 text-right" onClick={(ev) => ev.stopPropagation()}>
                        <AccionesFila
                          nombre={`la nota ${numeroNota(e.id)}`}
                          onModificar={puede('update') ? () => void abrirModificar(e) : undefined}
                          onEliminar={puede('delete') ? () => setAEliminar(e) : undefined}
                        />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!cargando && <PiePaginacion p={paginas} />}
      </Card>

      {/* Detalle de la nota de entrega */}
      <Modal
        open={!!detalle && !hoja}
        onClose={() => setDetalle(null)}
        title={detalle ? `Nota de entrega N° ${numeroNota(detalle.id)}` : ''}
        description={detalle ? `${fechaCorta(detalle.fecha)} · ${inv.textoTipoEntrega(detalle.tipo)} · Registrada por ${detalle.usuario.nombre_completo}` : ''}
        size="xl"
        footer={
          detalle && (
            <div className="flex flex-wrap justify-end gap-2">
              {puede('delete') && (
                <Button variant="danger" onClick={() => setAEliminar(detalle)}>
                  <Trash2 className="h-4 w-4" />
                  Eliminar
                </Button>
              )}
              {puede('update') && (
                <Button variant="secondary" onClick={() => void abrirModificar(detalle)}>
                  <Edit2 className="h-4 w-4" />
                  Modificar
                </Button>
              )}
              <Button variant="outline" onClick={() => setHoja(hojaNota(detalle))}>
                <Printer className="h-4 w-4" />
                Imprimir nota
              </Button>
              <Button variant="ghost" onClick={() => setDetalle(null)}>
                Cerrar
              </Button>
            </div>
          )
        }
      >
        {detalle && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Dato
                titulo="Socio"
                filas={[
                  ['Expediente', detalle.socio.codigo_socio],
                  ['Cédula', detalle.socio.cedula],
                  ['Nombres', detalle.socio.nombre.toUpperCase()],
                  ['Apellidos', detalle.socio.apellido.toUpperCase()],
                  ['Teléfono', detalle.socio.telefono || '—'],
                  ['Dirección', detalle.socio.direccion || '—'],
                ]}
              />
              <Dato
                titulo="Nota de entrega"
                filas={[
                  ['N° nota', numeroNota(detalle.id)],
                  ['Fecha', fechaCorta(detalle.fecha)],
                  ['Tipo', inv.textoTipoEntrega(detalle.tipo)],
                  ['Tasa Bs/$', money(detalle.tasa_cambio)],
                  ['Descripción', detalle.descripcion || '—'],
                  ['Observación', detalle.observacion || '—'],
                ]}
              />
            </div>
            <TablaArticulosNota nota={detalle} />
          </div>
        )}
      </Modal>

      {/* Imprimir el listado: notas entre dos fechas */}
      <Modal
        open={!!impresion}
        onClose={() => !preparandoImpresion && setImpresion(null)}
        title="Imprimir notas de entrega"
        description="Indique el rango de fechas de las notas que desea imprimir."
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setImpresion(null)} disabled={preparandoImpresion}>
              Cancelar
            </Button>
            <Button onClick={() => void prepararImpresion()} disabled={preparandoImpresion} isLoading={preparandoImpresion}>
              <Printer className="h-4 w-4" />
              Imprimir
            </Button>
          </div>
        }
      >
        {impresion && (
          <div className="space-y-4">
            {errorImpresion && <AvisoError mensaje={errorImpresion} />}
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Desde"
                type="date"
                required
                autoFocus
                value={impresion.desde}
                onChange={(e) => {
                  setImpresion({ ...impresion, desde: e.target.value })
                  setErrorImpresion('')
                }}
              />
              <Input
                label="Hasta"
                type="date"
                required
                value={impresion.hasta}
                onChange={(e) => {
                  setImpresion({ ...impresion, hasta: e.target.value })
                  setErrorImpresion('')
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void prepararImpresion()
                  }
                }}
              />
            </div>
          </div>
        )}
      </Modal>

      {hoja && <PrintableListado {...hoja} vistaPrevia onCerrarVistaPrevia={() => setHoja(null)} />}

      {/* Guardada: se ofrece imprimirla de una vez */}
      <Modal
        open={!!recien && !hoja}
        onClose={() => setRecien(null)}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setRecien(null)}>
              No imprimir
            </Button>
            <Button
              autoFocus
              onClick={() => {
                if (recien) setHoja(hojaNota(recien))
                setRecien(null)
              }}
            >
              <Printer className="h-4 w-4" />
              Imprimir nota
            </Button>
          </div>
        }
      >
        {recien && (
          <div className="flex flex-col items-center text-center">
            <CheckCircle2 className="h-12 w-12 text-emerald-600" />
            <h2 className="mt-2 text-xl font-semibold text-neutral-900">Nota de entrega N° {numeroNota(recien.id)} guardada</h2>
            <p className="mt-1 text-sm text-neutral-500">
              {nombreSocio(recien.socio)} · {inv.textoTipoEntrega(recien.tipo)} · ${money(recien.total_usd)}
            </p>
          </div>
        )}
      </Modal>

      <Modal
        open={!!form}
        onClose={() => !guardando && setForm(null)}
        title={form?.id ? `Modificar nota de entrega N° ${numeroNota(form.id)}` : 'Agregar nota de entrega'}
        size="xl"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setForm(null)} disabled={guardando}>
              Cancelar
            </Button>
            <Button onClick={() => void guardar()} disabled={guardando}>
              {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Guardar nota'}
            </Button>
          </div>
        }
      >
        {form && <FormularioEntrega form={form} setForm={setForm} articulos={articulos} error={errorForm} setError={setErrorForm} />}
      </Modal>

      <ConfirmarEliminar
        abierto={!!aEliminar}
        titulo="¿Eliminar la nota de entrega?"
        mensaje={
          aEliminar && (
            <>
              N° <strong>{numeroNota(aEliminar.id)}</strong> de {nombreSocio(aEliminar.socio)} ({fechaCorta(aEliminar.fecha)})
            </>
          )
        }
        nota="Sus artículos vuelven a la existencia."
        onCancelar={() => setAEliminar(null)}
        onConfirmar={async () => {
          await inv.eliminarEntrega(aEliminar!.id)
          setAEliminar(null)
          setDetalle(null)
          onCambio()
          await cargar()
        }}
      />
    </div>
  )
}

/** Artículos de la nota, como la tabla de productos del detalle de una compra */
const TablaArticulosNota = ({ nota }: { nota: EntregaInventario }) => (
  <div className="overflow-x-auto rounded-xl border border-neutral-200">
    <table className="w-full text-sm">
      <thead className="border-b border-neutral-200 bg-neutral-50">
        <tr>
          <Th>Num</Th>
          <Th>Código</Th>
          <Th>Descripción</Th>
          <Th derecha>Cant.</Th>
          <Th derecha>Precio</Th>
          <Th derecha>Sub_total</Th>
        </tr>
      </thead>
      <tbody className="divide-y divide-neutral-100">
        {nota.detalle.map((l, i) => (
          <tr key={l.id}>
            <td className="px-4 py-2 text-neutral-500">{i + 1}</td>
            <td className="px-4 py-2 font-mono">{l.articulo.codigo}</td>
            <td className="px-4 py-2">{l.articulo.descripcion}</td>
            <td className="px-4 py-2 text-right">{l.cantidad}</td>
            <td className="px-4 py-2 text-right">${money(l.precio_venta_usd)}</td>
            <td className="px-4 py-2 text-right">${money(l.cantidad * Number(l.precio_venta_usd))}</td>
          </tr>
        ))}
        <tr className="bg-neutral-50 font-semibold">
          <td colSpan={3} className="px-4 py-2 text-right">
            Total:
          </td>
          <td className="px-4 py-2 text-right">{nota.detalle.reduce((s, l) => s + l.cantidad, 0)}</td>
          <td />
          <td className="px-4 py-2 text-right">${money(nota.total_usd)}</td>
        </tr>
        <tr className="bg-neutral-50 text-neutral-600">
          <td colSpan={5} className="px-4 py-2 text-right">
            Total Bs (tasa {money(nota.tasa_cambio)}):
          </td>
          <td className="px-4 py-2 text-right">Bs {money(nota.total_bs)}</td>
        </tr>
      </tbody>
    </table>
  </div>
)

interface FormularioProps {
  form: Formulario
  setForm: (f: Formulario) => void
  articulos: ArticuloInventario[]
  error: string
  setError: (e: string) => void
}

const FormularioEntrega = ({ form, setForm, articulos, error, setError }: FormularioProps) => {
  const [expediente, setExpediente] = useState(form.socio?.codigo_socio ?? '')
  const [buscando, setBuscando] = useState(false)
  const [opciones, setOpciones] = useState<SocioNota[]>([])
  const [nueva, setNueva] = useState({ codigo: '', cantidad: '' })
  const [elegido, setElegido] = useState<ArticuloInventario | null>(null)
  const refExpediente = useRef<HTMLInputElement>(null)
  const refFecha = useRef<HTMLInputElement>(null)
  const refCodigo = useRef<HTMLInputElement>(null)
  const refCantidad = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!form.socio) refExpediente.current?.focus()
    // sólo al abrir
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Lo que se puede entregar: la existencia más lo que esta misma nota ya tenía */
  const disponible = (a: ArticuloInventario) => a.existencia + (form.previas.get(a.id) ?? 0)

  const elegirSocio = (s: SocioNota) => {
    if (s.estado === 'retirado' || s.estado === 'invalido') {
      setError(`El socio ${s.codigo_socio} está ${s.estado}: no se le puede hacer una nota de entrega`)
      return
    }
    setError('')
    setOpciones([])
    setExpediente(s.codigo_socio)
    setForm({ ...form, socio: s })
    setTimeout(() => refFecha.current?.focus(), 0)
  }

  const buscarSocio = async () => {
    const t = expediente.trim()
    if (!t) return setError('Escriba el número de expediente, la cédula o el nombre del socio')
    setBuscando(true)
    setError('')
    setOpciones([])
    try {
      let exacto: SocioNota | null = null
      try {
        exacto = (await sociosService.buscarSocioPorExpediente(t.toUpperCase())).data ?? null
      } catch {
        exacto = null
      }
      if (exacto) return elegirSocio(exacto)
      const r = await sociosService.obtenerSocios({ search: t, limit: 10 })
      const lista = r.data ?? []
      if (lista.length === 0) setError(`No se encontró ningún socio con "${t}"`)
      else if (lista.length === 1) elegirSocio(lista[0]!)
      else setOpciones(lista)
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudo buscar el socio')
    } finally {
      setBuscando(false)
    }
  }

  const elegirArticulo = () => {
    const a = resolverArticulo(nueva.codigo, articulos)
    if (!a) {
      if (nueva.codigo.trim()) setError(`No hay un artículo activo con el código "${nueva.codigo.trim()}"`)
      return
    }
    setError('')
    setElegido(a)
    setNueva({ ...nueva, codigo: a.codigo })
    refCantidad.current?.focus()
    refCantidad.current?.select()
  }

  const agregarLinea = () => {
    const a = elegido && elegido.codigo === nueva.codigo.trim().toUpperCase() ? elegido : resolverArticulo(nueva.codigo, articulos)
    if (!a) return setError('Escriba el código del artículo y presione Enter')
    if (form.lineas.some((l) => l.articulo_id === a.id)) return setError(`${a.codigo} ya está en la nota: cambie la cantidad en su línea`)
    const cantidad = leerNumero(nueva.cantidad)
    if (!Number.isInteger(cantidad) || cantidad <= 0) {
      setError('La cantidad debe ser un número entero mayor que cero')
      refCantidad.current?.focus()
      return
    }
    if (cantidad > disponible(a)) {
      setError(`Sólo hay ${disponible(a)} unidad(es) de ${a.codigo} ${a.descripcion}`)
      refCantidad.current?.focus()
      return
    }
    setError('')
    setForm({
      ...form,
      lineas: [...form.lineas, { articulo_id: a.id, codigo: a.codigo, descripcion: a.descripcion, cantidad: String(cantidad), precio: Number(a.precio_venta_usd) }],
    })
    setNueva({ codigo: '', cantidad: '' })
    setElegido(null)
    refCodigo.current?.focus()
  }

  const totalUsd = form.lineas.reduce((s, l) => s + (leerNumero(l.cantidad) || 0) * l.precio, 0)
  const activos = articulos.filter((a) => a.activo)
  const porId = new Map(articulos.map((a) => [a.id, a]))
  const enterA = (accion: () => void) => (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey) return
    e.preventDefault()
    accion()
  }
  const claseTexto =
    'w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500'

  return (
    <div className="space-y-5">
      {error && <AvisoError mensaje={error} onCerrar={() => setError('')} />}

      {/* Socio */}
      <div className="rounded-xl border border-neutral-200 p-4">
        <p className="mb-3 text-sm font-semibold text-neutral-800">Socio</p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-64">
            <Input
              ref={refExpediente}
              label="Expediente"
              required
              placeholder="N° expediente, cédula o nombre"
              value={expediente}
              onChange={(e) => setExpediente(valorEnMayusculas(e))}
              onKeyDown={enterA(() => void buscarSocio())}
            />
          </div>
          <Button variant="secondary" onClick={() => void buscarSocio()} disabled={buscando}>
            {buscando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            Buscar
          </Button>
        </div>

        {opciones.length > 0 && (
          <ul className="mt-3 divide-y divide-neutral-100 overflow-hidden rounded-lg border border-neutral-200">
            {opciones.map((s) => (
              <li key={s.id}>
                <button
                  onClick={() => elegirSocio(s)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-primary-50 focus:bg-primary-50 focus:outline-none"
                >
                  <span>
                    <span className="font-mono font-medium">{s.codigo_socio}</span> · {nombreSocio(s)}
                  </span>
                  <span className="text-xs text-neutral-500">
                    C.I. {s.cedula} · {s.estado}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Input label="N° expediente" readOnly tabIndex={-1} value={form.socio?.codigo_socio ?? ''} className="bg-neutral-50" />
          <Input label="Nombres" readOnly tabIndex={-1} value={form.socio?.nombre.toUpperCase() ?? ''} className="bg-neutral-50" />
          <Input label="Apellidos" readOnly tabIndex={-1} value={form.socio?.apellido.toUpperCase() ?? ''} className="bg-neutral-50" />
          <Input label="Cédula" readOnly tabIndex={-1} value={form.socio?.cedula ?? ''} className="bg-neutral-50" />
          <Input label="Teléfono" readOnly tabIndex={-1} value={form.socio?.telefono ?? ''} className="bg-neutral-50" />
          <Input label="Dirección" readOnly tabIndex={-1} value={form.socio?.direccion ?? ''} className="bg-neutral-50" />
        </div>
      </div>

      {/* Datos de la nota */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Input ref={refFecha} label="Fecha" type="date" required max={hoyVenezuela()} value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value })} />
        <Select label="Tipo" required value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value as TipoEntrega })}>
          {inv.TIPOS_ENTREGA.map((t) => (
            <option key={t.valor} value={t.valor}>
              {t.id} {t.texto}
            </option>
          ))}
        </Select>
        <Input label="Tasa Bs/$" readOnly tabIndex={-1} value={money(form.tasa)} className="bg-neutral-50" helperText={form.id ? 'La del día de la nota' : 'La del día'} />
        <label className="block sm:col-span-3">
          <span className="mb-1.5 block text-sm font-medium text-neutral-700">Descripción</span>
          <input maxLength={2000} value={form.descripcion} onChange={(e) => setForm({ ...form, descripcion: valorEnMayusculas(e) })} className={claseTexto} />
        </label>
        <label className="block sm:col-span-3">
          <span className="mb-1.5 block text-sm font-medium text-neutral-700">Observación</span>
          <textarea
            rows={2}
            maxLength={2000}
            value={form.observacion}
            onChange={(e) => setForm({ ...form, observacion: valorEnMayusculas(e) })}
            onKeyDown={enterA(() => refCodigo.current?.focus())}
            className={claseTexto}
          />
        </label>
      </div>

      {/* Artículos */}
      <div className="rounded-xl border border-neutral-200">
        <p className="border-b border-neutral-200 bg-neutral-50 px-4 py-2 text-sm font-semibold text-neutral-800">Artículos que lleva</p>
        <div className="grid grid-cols-2 gap-2 border-b border-neutral-200 p-3 sm:grid-cols-[1.3fr_2.4fr_1fr_0.8fr_0.8fr_auto] sm:items-end">
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-600">Código</label>
            <input
              ref={refCodigo}
              list="inventario-articulos-entrega"
              value={nueva.codigo}
              onChange={(e) => {
                setNueva({ ...nueva, codigo: valorEnMayusculas(e) })
                setElegido(null)
              }}
              onKeyDown={enterA(elegirArticulo)}
              onBlur={() => nueva.codigo && !elegido && elegirArticulo()}
              placeholder="Código + Enter"
              className={claseTexto}
            />
            <datalist id="inventario-articulos-entrega">
              {activos.map((a) => (
                <option key={a.id} value={a.codigo}>
                  {a.descripcion} · ${money(a.precio_venta_usd)} · Exist. {disponible(a)}
                </option>
              ))}
            </datalist>
          </div>
          <div className="min-w-0">
            <label className="mb-1 block text-xs font-medium text-neutral-600">Descripción</label>
            <p className="truncate rounded-lg bg-neutral-50 px-3 py-2 text-sm text-neutral-700">{elegido?.descripcion ?? '—'}</p>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-600">Precio venta</label>
            <p className="rounded-lg bg-neutral-50 px-3 py-2 text-right text-sm font-medium text-neutral-800">{elegido ? `$${money(elegido.precio_venta_usd)}` : '—'}</p>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-600">Exist.</label>
            <p className={`rounded-lg bg-neutral-50 px-3 py-2 text-right text-sm ${elegido && disponible(elegido) <= 0 ? 'text-red-600' : 'text-neutral-700'}`}>
              {elegido ? disponible(elegido) : '—'}
            </p>
          </div>
          <CampoLinea etiqueta="Cant." refCampo={refCantidad} valor={nueva.cantidad} onChange={(v) => setNueva({ ...nueva, cantidad: v.replace(/\D/g, '') })} onEnter={agregarLinea} />
          <Button onClick={agregarLinea} className="col-span-2 sm:col-span-1">
            <Plus className="h-4 w-4" />
            Agregar
          </Button>
        </div>

        {form.lineas.length === 0 ? (
          <p className="py-6 text-center text-sm text-neutral-500">Todavía no hay artículos en la nota</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-200">
                <tr>
                  <Th>Num</Th>
                  <Th>Código</Th>
                  <Th>Descripción</Th>
                  <Th derecha>Cant.</Th>
                  <Th derecha>Precio</Th>
                  <Th derecha>Sub_total</Th>
                  <Th> </Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {form.lineas.map((l, i) => {
                  const a = porId.get(l.articulo_id)
                  const cant = leerNumero(l.cantidad) || 0
                  const excede = a ? cant > disponible(a) : false
                  return (
                    <tr key={l.articulo_id}>
                      <td className="px-4 py-2 text-neutral-500">{i + 1}</td>
                      <td className="px-4 py-2 font-mono">{l.codigo}</td>
                      <td className="px-4 py-2">
                        {l.descripcion}
                        {excede && a && <span className="ml-2 text-xs text-red-600">sólo hay {disponible(a)}</span>}
                      </td>
                      <td className="px-2 py-1 text-right">
                        <input
                          inputMode="numeric"
                          value={l.cantidad}
                          data-enter-propio
                          onChange={(e) =>
                            setForm({ ...form, lineas: form.lineas.map((x, j) => (j === i ? { ...x, cantidad: e.target.value.replace(/\D/g, '') } : x)) })
                          }
                          className={`w-16 rounded-md border px-2 py-1 text-right text-sm ${excede ? 'border-red-400' : 'border-neutral-200'}`}
                        />
                      </td>
                      <td className="px-4 py-2 text-right">${money(l.precio)}</td>
                      <td className="px-4 py-2 text-right">${money(cant * l.precio)}</td>
                      <td className="px-2 py-1 text-right">
                        <button
                          onClick={() => setForm({ ...form, lineas: form.lineas.filter((_, j) => j !== i) })}
                          className="rounded p-1 text-red-600 hover:bg-red-50"
                          aria-label={`Quitar ${l.codigo}`}
                          title="Quitar de la nota"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
                <tr className="bg-neutral-50 font-semibold">
                  <td colSpan={5} className="px-4 py-2 text-right">
                    Total:
                  </td>
                  <td className="px-4 py-2 text-right">${money(totalUsd)}</td>
                  <td />
                </tr>
                <tr className="bg-neutral-50 text-neutral-600">
                  <td colSpan={5} className="px-4 py-2 text-right">
                    Total Bs (tasa {money(form.tasa)}):
                  </td>
                  <td className="px-4 py-2 text-right">Bs {money(totalUsd * form.tasa)}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
