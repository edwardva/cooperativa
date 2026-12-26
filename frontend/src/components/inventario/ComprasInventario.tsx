/**
 * Inventario › Compras. El listado resume IdCompra (N° de factura), fecha, RIF
 * y proveedor; un clic abre la compra con el proveedor y sus productos.
 *
 * Al cargar los productos el Enter lleva el camino: Código → Cant. → Precio $
 * → Precio Bs → agrega la línea y vuelve al Código para el siguiente.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { Edit2, Loader2, Plus, Printer, RefreshCw, Trash2, X } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Select } from '../ui/Select'
import { Modal } from '../ui/Modal'
import { PrintableListado } from '../print/PrintableListado'
import type { HojaListado } from '../print/BotonImprimirListado'
import { AccionesFila, AvisoError, BarraAcciones, MENSAJE_FECHAS, Cargando, ConfirmarEliminar, PiePaginacion, SinRegistros, Th, usePaginacion, fechaCorta, fechaInput, leerNumero, money } from './comun'
import * as inv from '../../services/inventarioService'
import type { ArticuloInventario, CompraInventario, ProveedorInventario, TipoCompra } from '../../services/inventarioService'
import { getErrorMessage } from '../../services/api'
import { valorEnMayusculas } from '../../utils/mayusculas'
import { hoyVenezuela } from '../../utils/rangoFechas'

interface Props {
  puede: (accion: 'create' | 'update' | 'delete') => boolean
  onCambio: () => void
}

interface Linea {
  articulo_id: number
  codigo: string
  descripcion: string
  cantidad: string
  precio_usd: string
  precio_bs: string
}

interface Formulario {
  id: number | null
  numero_factura: string
  fecha: string
  proveedor_id: string
  tipo_compra: TipoCompra
  tasa: string
  observacion: string
  lineas: Linea[]
}

const montoLinea = (l: Linea) => {
  const cant = leerNumero(l.cantidad) || 0
  return { usd: cant * (leerNumero(l.precio_usd) || 0), bs: cant * (leerNumero(l.precio_bs) || 0) }
}

/** La hoja de una compra: datos del proveedor y de la factura, y sus productos */
const hojaCompra = (c: CompraInventario): HojaListado => ({
  titulo: 'Inventario: Compra',
  subtitulo: `Factura N° ${c.numero_factura} · ${c.proveedor.razon_social}`,
  tituloFiltros: 'Datos de la compra',
  filtros: [
    { label: 'IdCompra (N° factura)', value: c.numero_factura },
    { label: 'Fecha', value: fechaCorta(c.fecha) },
    { label: 'Tipo compra', value: inv.textoTipoCompra(c.tipo_compra) },
    { label: 'Tasa Bs/$', value: money(c.tasa_cambio) },
    { label: 'RIF', value: c.proveedor.rif },
    { label: 'Razón social', value: c.proveedor.razon_social },
    ...(c.proveedor.direccion ? [{ label: 'Dirección', value: c.proveedor.direccion }] : []),
    ...(c.proveedor.telefono ? [{ label: 'Teléfono', value: c.proveedor.telefono }] : []),
    ...(c.observacion ? [{ label: 'Observación', value: c.observacion }] : []),
  ],
  columnas: ['Num', 'Código', 'Descripción', 'Cant.', 'Precio', 'Preciob', 'Sub_total', 'Sub_totalb'],
  filas: c.detalle.map((l, i) => [
    String(i + 1),
    l.articulo.codigo,
    l.articulo.descripcion,
    String(l.cantidad),
    `$${money(l.precio_usd)}`,
    `Bs ${money(l.precio_bs)}`,
    `$${money(l.cantidad * Number(l.precio_usd))}`,
    `Bs ${money(l.cantidad * Number(l.precio_bs))}`,
  ]),
  totales: ['', '', 'Total:', String(c.detalle.reduce((s, l) => s + l.cantidad, 0)), '', '', `$${money(c.total_usd)}`, `Bs ${money(c.total_bs)}`],
  nota: `Registrada por ${c.usuario.nombre_completo}`,
})

export const ComprasInventario = ({ puede, onCambio }: Props) => {
  const [compras, setCompras] = useState<CompraInventario[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [consulta, setConsulta] = useState({ q: '', desde: '', hasta: '' })
  const [detalle, setDetalle] = useState<CompraInventario | null>(null)
  const [hoja, setHoja] = useState<HojaListado | null>(null)
  const [aEliminar, setAEliminar] = useState<CompraInventario | null>(null)
  // Ventana de Imprimir del listado: pide el rango de fechas
  const [impresion, setImpresion] = useState<{ desde: string; hasta: string } | null>(null)
  const [errorImpresion, setErrorImpresion] = useState('')
  const [preparandoImpresion, setPreparandoImpresion] = useState(false)

  const [form, setForm] = useState<Formulario | null>(null)
  const [errorForm, setErrorForm] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [proveedores, setProveedores] = useState<ProveedorInventario[]>([])
  const [articulos, setArticulos] = useState<ArticuloInventario[]>([])

  // De a 5 por página, la última registrada primero; con otra búsqueda vuelve a la primera
  const paginas = usePaginacion(compras, consulta)
  const conAcciones = puede('update') || puede('delete')

  /** Devuelve la lista cargada, para ir a la página de la compra recién guardada */
  const cargar = useCallback(async (): Promise<CompraInventario[]> => {
    setCargando(true)
    try {
      const c = await inv.obtenerCompras(consulta)
      setCompras(c)
      setError('')
      return c
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudieron cargar las compras')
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

  /** Proveedores y artículos frescos cada vez que se abre el formulario */
  const prepararListas = async () => {
    const [p, a] = await Promise.all([inv.obtenerProveedores(), inv.obtenerArticulos({ inactivos: true })])
    // En la lista de RIF del formulario van por razón social
    setProveedores([...p].sort((x, y) => x.razon_social.localeCompare(y.razon_social, 'es')))
    setArticulos(a)
  }

  const abrirAgregar = async () => {
    setErrorForm('')
    try {
      const [{ tasa }] = await Promise.all([inv.obtenerTasa(), prepararListas()])
      setForm({
        id: null,
        numero_factura: '',
        fecha: hoyVenezuela(),
        proveedor_id: '',
        tipo_compra: 'fiscal',
        tasa: money(tasa),
        observacion: '',
        lineas: [],
      })
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudo preparar la compra')
    }
  }

  const abrirModificar = async (c: CompraInventario) => {
    if (!puede('update')) return
    setErrorForm('')
    try {
      await prepararListas()
      setDetalle(null)
      setForm({
        id: c.id,
        numero_factura: c.numero_factura,
        fecha: fechaInput(c.fecha),
        proveedor_id: String(c.proveedor_id),
        tipo_compra: c.tipo_compra,
        tasa: money(c.tasa_cambio),
        observacion: c.observacion ?? '',
        lineas: c.detalle.map((l) => ({
          articulo_id: l.articulo_id,
          codigo: l.articulo.codigo,
          descripcion: l.articulo.descripcion,
          cantidad: String(l.cantidad),
          precio_usd: money(l.precio_usd),
          precio_bs: money(l.precio_bs),
        })),
      })
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudo abrir la compra')
    }
  }

  const guardar = async () => {
    if (!form) return
    const tasa = leerNumero(form.tasa)
    if (!form.numero_factura.trim()) return setErrorForm('Escriba el número de factura')
    if (!form.fecha) return setErrorForm('Indique la fecha')
    if (form.fecha > hoyVenezuela()) return setErrorForm('La fecha no puede ser posterior a hoy')
    if (!form.proveedor_id) return setErrorForm('Elija el proveedor (RIF)')
    if (!Number.isFinite(tasa) || tasa <= 0) return setErrorForm('Escriba la tasa Bs/$ de la compra')
    if (form.lineas.length === 0) return setErrorForm('Agregue al menos un producto a la compra')
    const items = []
    for (const [i, l] of form.lineas.entries()) {
      const cantidad = leerNumero(l.cantidad)
      const precioUsd = leerNumero(l.precio_usd)
      const precioBs = leerNumero(l.precio_bs)
      if (!Number.isInteger(cantidad) || cantidad <= 0) return setErrorForm(`Línea ${i + 1} (${l.codigo}): la cantidad debe ser un entero mayor que cero`)
      if (!Number.isFinite(precioUsd) || precioUsd < 0) return setErrorForm(`Línea ${i + 1} (${l.codigo}): precio en divisas inválido`)
      if (!Number.isFinite(precioBs) || precioBs < 0) return setErrorForm(`Línea ${i + 1} (${l.codigo}): precio en bolívares inválido`)
      items.push({ articulo_id: l.articulo_id, cantidad, precio_usd: precioUsd, precio_bs: precioBs })
    }
    setGuardando(true)
    setErrorForm('')
    try {
      const d = {
        numero_factura: form.numero_factura.trim(),
        fecha: form.fecha,
        proveedor_id: Number(form.proveedor_id),
        tipo_compra: form.tipo_compra,
        tasa_cambio: tasa,
        observacion: form.observacion.trim() || null,
        items,
      }
      const r = form.id ? await inv.actualizarCompra(form.id, d) : await inv.crearCompra(d)
      setForm(null)
      onCambio()
      const lista = await cargar()
      // Se muestra la página donde quedó la compra guardada (la primera, si es nueva)
      const posicion = lista.findIndex((x) => x.id === r.id)
      if (posicion >= 0) paginas.setPagina(Math.floor(posicion / paginas.porPagina) + 1)
      setDetalle(r)
    } catch (err) {
      setErrorForm(getErrorMessage(err) || 'No se pudo guardar la compra')
    } finally {
      setGuardando(false)
    }
  }

  /** Listado de las compras entre las fechas elegidas en la ventana de Imprimir */
  const prepararImpresion = async () => {
    if (!impresion) return
    const { desde: d, hasta: h } = impresion
    if (!d || !h) return setErrorImpresion('Indique las fechas Desde y Hasta')
    if (d > h) return setErrorImpresion(MENSAJE_FECHAS)
    setPreparandoImpresion(true)
    setErrorImpresion('')
    try {
      const lista = await inv.obtenerCompras({ desde: d, hasta: h })
      if (lista.length === 0) return setErrorImpresion('No hay compras registradas entre esas fechas')
      setImpresion(null)
      setHoja({
        titulo: 'Inventario: Compras',
        subtitulo: `Compras del ${fechaCorta(d)} al ${fechaCorta(h)}`,
        filtros: [
          { label: 'Desde', value: fechaCorta(d) },
          { label: 'Hasta', value: fechaCorta(h) },
          { label: 'Compras', value: String(lista.length) },
        ],
        columnas: ['IdCompra', 'Fecha', 'RIF', 'Proveedor', 'Tipo', 'Total $', 'Total Bs'],
        filas: lista.map((c) => [
          c.numero_factura,
          fechaCorta(c.fecha),
          c.proveedor.rif,
          c.proveedor.razon_social,
          inv.textoTipoCompra(c.tipo_compra),
          `$${money(c.total_usd)}`,
          `Bs ${money(c.total_bs)}`,
        ]),
        totales: [
          '',
          '',
          '',
          '',
          'Total:',
          `$${money(lista.reduce((s, c) => s + c.total_usd, 0))}`,
          `Bs ${money(lista.reduce((s, c) => s + c.total_bs, 0))}`,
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
        placeholder="Buscar por N° factura, RIF o proveedor..."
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
        ) : compras.length === 0 ? (
          <SinRegistros texto="No hay compras con esa búsqueda" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50">
                <tr>
                  <Th>IdCompra</Th>
                  <Th>Fecha</Th>
                  <Th>RIF</Th>
                  <Th>Proveedor</Th>
                  <Th derecha>Total $</Th>
                  {conAcciones && <Th derecha>Acciones</Th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {paginas.visibles.map((c) => (
                  <tr key={c.id} className="cursor-pointer transition-colors hover:bg-neutral-50" onClick={() => setDetalle(c)} title="Clic para ver el detalle">
                    <td className="px-4 py-3 font-mono font-medium">{c.numero_factura}</td>
                    <td className="px-4 py-3">{fechaCorta(c.fecha)}</td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono">{c.proveedor.rif}</td>
                    <td className="px-4 py-3 font-medium text-neutral-900">{c.proveedor.razon_social}</td>
                    <td className="px-4 py-3 text-right">${money(c.total_usd)}</td>
                    {conAcciones && (
                      // Los íconos no abren el detalle de la fila
                      <td className="whitespace-nowrap px-4 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                        <AccionesFila
                          nombre={`la compra ${c.numero_factura}`}
                          onModificar={puede('update') ? () => void abrirModificar(c) : undefined}
                          onEliminar={puede('delete') ? () => setAEliminar(c) : undefined}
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

      {/* Detalle de la compra */}
      <Modal
        open={!!detalle && !hoja}
        onClose={() => setDetalle(null)}
        title={detalle ? `Compra · Factura N° ${detalle.numero_factura}` : ''}
        description={detalle ? `${fechaCorta(detalle.fecha)} · ${inv.textoTipoCompra(detalle.tipo_compra)} · Registrada por ${detalle.usuario.nombre_completo}` : ''}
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
              <Button variant="outline" onClick={() => setHoja(hojaCompra(detalle))}>
                Imprimir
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
              <Dato titulo="Proveedor" filas={[
                ['Cod. proveedor', String(detalle.proveedor.id)],
                ['RIF', detalle.proveedor.rif],
                ['Razón social', detalle.proveedor.razon_social],
                ['Dirección', detalle.proveedor.direccion ?? '—'],
                ['Teléfono', detalle.proveedor.telefono ?? '—'],
              ]} />
              <Dato titulo="Compra" filas={[
                ['IdCompra', detalle.numero_factura],
                ['Fecha', fechaCorta(detalle.fecha)],
                ['Tipo compra', inv.textoTipoCompra(detalle.tipo_compra)],
                ['Tasa Bs/$', money(detalle.tasa_cambio)],
                ['Observación', detalle.observacion ?? '—'],
              ]} />
            </div>
            <TablaProductosCompra compra={detalle} />
          </div>
        )}
      </Modal>

      {/* Imprimir el listado: compras entre dos fechas */}
      <Modal
        open={!!impresion}
        onClose={() => !preparandoImpresion && setImpresion(null)}
        title="Imprimir compras"
        description="Indique el rango de fechas de las compras que desea imprimir."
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

      {/* Agregar / modificar */}
      <Modal
        open={!!form}
        onClose={() => !guardando && setForm(null)}
        title={form?.id ? 'Modificar compra' : 'Agregar compra'}
        size="xl"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setForm(null)} disabled={guardando}>
              Cancelar
            </Button>
            <Button onClick={() => void guardar()} disabled={guardando}>
              {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Guardar compra'}
            </Button>
          </div>
        }
      >
        {form && (
          <FormularioCompra
            form={form}
            setForm={setForm}
            proveedores={proveedores}
            articulos={articulos}
            error={errorForm}
            setError={setErrorForm}
          />
        )}
      </Modal>

      <ConfirmarEliminar
        abierto={!!aEliminar}
        titulo="¿Eliminar la compra?"
        mensaje={
          aEliminar && (
            <>
              Factura N° <strong>{aEliminar.numero_factura}</strong> de {aEliminar.proveedor.razon_social} ({fechaCorta(aEliminar.fecha)})
            </>
          )
        }
        nota="Sus productos salen de la existencia. Si ya se entregaron a socios, no se podrá eliminar."
        onCancelar={() => setAEliminar(null)}
        onConfirmar={async () => {
          await inv.eliminarCompra(aEliminar!.id)
          setAEliminar(null)
          setDetalle(null)
          onCambio()
          await cargar()
        }}
      />
    </div>
  )
}

export const Dato = ({ titulo, filas }: { titulo: string; filas: [string, string][] }) => (
  <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
    <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">{titulo}</p>
    <dl className="space-y-1 text-sm">
      {filas.map(([k, v]) => (
        <div key={k} className="flex gap-2">
          <dt className="w-32 shrink-0 text-neutral-500">{k}</dt>
          <dd className="font-medium text-neutral-900">{v}</dd>
        </div>
      ))}
    </dl>
  </div>
)

const TablaProductosCompra = ({ compra }: { compra: CompraInventario }) => (
  <div className="overflow-x-auto rounded-xl border border-neutral-200">
    <table className="w-full text-sm">
      <thead className="border-b border-neutral-200 bg-neutral-50">
        <tr>
          <Th>Num</Th>
          <Th>Código</Th>
          <Th>Descripción</Th>
          <Th derecha>Cant.</Th>
          <Th derecha>Precio</Th>
          <Th derecha>Preciob</Th>
          <Th derecha>Sub_total</Th>
          <Th derecha>Sub_totalb</Th>
        </tr>
      </thead>
      <tbody className="divide-y divide-neutral-100">
        {compra.detalle.map((l, i) => (
          <tr key={l.id}>
            <td className="px-4 py-2 text-neutral-500">{i + 1}</td>
            <td className="px-4 py-2 font-mono">{l.articulo.codigo}</td>
            <td className="px-4 py-2">{l.articulo.descripcion}</td>
            <td className="px-4 py-2 text-right">{l.cantidad}</td>
            <td className="px-4 py-2 text-right">${money(l.precio_usd)}</td>
            <td className="px-4 py-2 text-right">Bs {money(l.precio_bs)}</td>
            <td className="px-4 py-2 text-right">${money(l.cantidad * Number(l.precio_usd))}</td>
            <td className="px-4 py-2 text-right">Bs {money(l.cantidad * Number(l.precio_bs))}</td>
          </tr>
        ))}
        <tr className="bg-neutral-50 font-semibold">
          <td colSpan={6} className="px-4 py-2 text-right">
            Total:
          </td>
          <td className="px-4 py-2 text-right">${money(compra.total_usd)}</td>
          <td className="px-4 py-2 text-right">Bs {money(compra.total_bs)}</td>
        </tr>
      </tbody>
    </table>
  </div>
)

interface FormularioProps {
  form: Formulario
  setForm: (f: Formulario) => void
  proveedores: ProveedorInventario[]
  articulos: ArticuloInventario[]
  error: string
  setError: (e: string) => void
}

const NUEVA_LINEA = { codigo: '', cantidad: '', precio_usd: '', precio_bs: '' }

/** Busca el artículo por código exacto; si no, por descripción cuando hay uno solo */
export const resolverArticulo = (texto: string, articulos: ArticuloInventario[]) => {
  const t = texto.trim().toUpperCase()
  if (!t) return null
  const activos = articulos.filter((a) => a.activo)
  return (
    activos.find((a) => a.codigo === t) ??
    (() => {
      const coinciden = activos.filter((a) => a.descripcion.includes(t) || a.codigo.includes(t))
      return coinciden.length === 1 ? coinciden[0]! : null
    })()
  )
}

const FormularioCompra = ({ form, setForm, proveedores, articulos, error, setError }: FormularioProps) => {
  const [nueva, setNueva] = useState(NUEVA_LINEA)
  const [elegido, setElegido] = useState<ArticuloInventario | null>(null)
  const refCodigo = useRef<HTMLInputElement>(null)
  const refCantidad = useRef<HTMLInputElement>(null)
  const refUsd = useRef<HTMLInputElement>(null)
  const refBs = useRef<HTMLInputElement>(null)

  const proveedor = proveedores.find((p) => String(p.id) === form.proveedor_id)
  const tasa = leerNumero(form.tasa)
  const totales = form.lineas.reduce(
    (s, l) => {
      const m = montoLinea(l)
      return { usd: s.usd + m.usd, bs: s.bs + m.bs }
    },
    { usd: 0, bs: 0 }
  )

  const enter = (e: React.KeyboardEvent, accion: () => void) => {
    // Shift+Enter deja escribir otro renglón en la observación
    if (e.key !== 'Enter' || e.shiftKey) return
    e.preventDefault()
    accion()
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

  const pasarABs = () => {
    const usd = leerNumero(nueva.precio_usd)
    if (Number.isFinite(usd) && usd >= 0 && Number.isFinite(tasa) && tasa > 0 && !nueva.precio_bs) {
      setNueva({ ...nueva, precio_bs: money(usd * tasa) })
    }
    refBs.current?.focus()
    refBs.current?.select()
  }

  const agregarLinea = () => {
    const a = elegido && elegido.codigo === nueva.codigo.trim().toUpperCase() ? elegido : resolverArticulo(nueva.codigo, articulos)
    if (!a) return setError('Escriba el código del artículo y presione Enter')
    if (form.lineas.some((l) => l.articulo_id === a.id)) return setError(`${a.codigo} ya está en la compra: cambie la cantidad en su línea`)
    const cantidad = leerNumero(nueva.cantidad)
    if (!Number.isInteger(cantidad) || cantidad <= 0) {
      setError('La cantidad debe ser un número entero mayor que cero')
      refCantidad.current?.focus()
      return
    }
    const usd = leerNumero(nueva.precio_usd)
    if (!Number.isFinite(usd) || usd < 0) {
      setError('Escriba el precio costo en divisas')
      refUsd.current?.focus()
      return
    }
    const bs = nueva.precio_bs ? leerNumero(nueva.precio_bs) : usd * tasa
    if (!Number.isFinite(bs) || bs < 0) {
      setError('Escriba el precio costo en bolívares')
      refBs.current?.focus()
      return
    }
    setError('')
    setForm({
      ...form,
      lineas: [
        ...form.lineas,
        { articulo_id: a.id, codigo: a.codigo, descripcion: a.descripcion, cantidad: String(cantidad), precio_usd: money(usd), precio_bs: money(bs) },
      ],
    })
    setNueva(NUEVA_LINEA)
    setElegido(null)
    refCodigo.current?.focus()
  }

  const cambiarLinea = (i: number, campo: keyof Linea, valor: string) =>
    setForm({ ...form, lineas: form.lineas.map((l, j) => (j === i ? { ...l, [campo]: valor.replace(/[^0-9.,]/g, '') } : l)) })

  const recalcularBs = () => {
    if (!Number.isFinite(tasa) || tasa <= 0) return setError('Escriba una tasa válida')
    setForm({ ...form, lineas: form.lineas.map((l) => ({ ...l, precio_bs: money((leerNumero(l.precio_usd) || 0) * tasa) })) })
  }

  const soloNumero = (v: string) => v.replace(/[^0-9.,]/g, '')
  const activos = articulos.filter((a) => a.activo)

  return (
    <div className="space-y-5">
      {error && <AvisoError mensaje={error} onCerrar={() => setError('')} />}

      <div className="grid gap-4 sm:grid-cols-3">
        <Input
          label="Número de factura (IdCompra)"
          required
          autoFocus
          maxLength={30}
          value={form.numero_factura}
          onChange={(e) => setForm({ ...form, numero_factura: valorEnMayusculas(e).replace(/[^0-9A-Z\-/]/g, '') })}
        />
        <Input label="Fecha" type="date" required max={hoyVenezuela()} value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value })} />
        <Select label="Tipo compra" required value={form.tipo_compra} onChange={(e) => setForm({ ...form, tipo_compra: e.target.value as TipoCompra })}>
          {inv.TIPOS_COMPRA.map((t) => (
            <option key={t.valor} value={t.valor}>
              {t.id} {t.texto}
            </option>
          ))}
        </Select>
        <div className="sm:col-span-3">
          <Select label="RIF del proveedor" required value={form.proveedor_id} onChange={(e) => setForm({ ...form, proveedor_id: e.target.value })}>
            <option value="">Elija el proveedor</option>
            {proveedores.map((p) => (
              <option key={p.id} value={p.id}>
                {p.rif} · {p.razon_social}
              </option>
            ))}
          </Select>
          {proveedores.length === 0 && <p className="mt-1 text-sm text-amber-700">No hay proveedores: regístrelos primero en la opción Proveedores.</p>}
        </div>
        <Input label="Cod. proveedor" readOnly tabIndex={-1} value={proveedor ? String(proveedor.id) : ''} className="bg-neutral-50" />
        <div className="sm:col-span-2">
          <Input label="Razón social" readOnly tabIndex={-1} value={proveedor?.razon_social ?? ''} className="bg-neutral-50" />
        </div>
        <Input
          label="Tasa Bs/$"
          required
          inputMode="decimal"
          value={form.tasa}
          onChange={(e) => setForm({ ...form, tasa: soloNumero(e.target.value) })}
          helperText="La del día; cámbiela si la factura usó otra"
        />
        <label className="block sm:col-span-2">
          <span className="mb-1.5 block text-sm font-medium text-neutral-700">Observación</span>
          <textarea
            rows={2}
            maxLength={2000}
            value={form.observacion}
            onChange={(e) => setForm({ ...form, observacion: valorEnMayusculas(e) })}
            onKeyDown={(e) =>
              enter(e, () => {
                refCodigo.current?.focus()
              })
            }
            className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </label>
      </div>

      <div className="rounded-xl border border-neutral-200">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-neutral-50 px-4 py-2">
          <p className="text-sm font-semibold text-neutral-800">Productos comprados</p>
          {form.lineas.length > 0 && (
            <Button size="sm" variant="ghost" onClick={recalcularBs} title="Pasa a bolívares el precio en divisas de cada línea con la tasa escrita">
              <RefreshCw className="h-3.5 w-3.5" />
              Recalcular Bs con la tasa
            </Button>
          )}
        </div>

        {/* Línea nueva: Enter lleva de un campo al siguiente y al final la agrega */}
        <div className="grid grid-cols-2 gap-2 border-b border-neutral-200 p-3 sm:grid-cols-[1.3fr_2fr_0.7fr_1fr_1fr_auto] sm:items-end">
          <div>
            <label className="mb-1 block text-xs font-medium text-neutral-600">Código</label>
            <input
              ref={refCodigo}
              list="inventario-articulos-compra"
              value={nueva.codigo}
              onChange={(e) => {
                setNueva({ ...nueva, codigo: valorEnMayusculas(e) })
                setElegido(null)
              }}
              onKeyDown={(e) => enter(e, elegirArticulo)}
              onBlur={() => nueva.codigo && !elegido && elegirArticulo()}
              placeholder="Código + Enter"
              className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            <datalist id="inventario-articulos-compra">
              {activos.map((a) => (
                <option key={a.id} value={a.codigo}>
                  {a.descripcion}
                </option>
              ))}
            </datalist>
          </div>
          <div className="min-w-0">
            <label className="mb-1 block text-xs font-medium text-neutral-600">Descripción</label>
            <p className="truncate rounded-lg bg-neutral-50 px-3 py-2 text-sm text-neutral-700">{elegido?.descripcion ?? '—'}</p>
          </div>
          <CampoLinea etiqueta="Cant." refCampo={refCantidad} valor={nueva.cantidad} onChange={(v) => setNueva({ ...nueva, cantidad: v.replace(/\D/g, '') })} onEnter={() => refUsd.current?.focus()} />
          <CampoLinea etiqueta="Precio $" refCampo={refUsd} valor={nueva.precio_usd} onChange={(v) => setNueva({ ...nueva, precio_usd: soloNumero(v), precio_bs: '' })} onEnter={pasarABs} />
          <CampoLinea etiqueta="Precio Bs" refCampo={refBs} valor={nueva.precio_bs} onChange={(v) => setNueva({ ...nueva, precio_bs: soloNumero(v) })} onEnter={agregarLinea} />
          <Button onClick={agregarLinea} className="col-span-2 sm:col-span-1">
            <Plus className="h-4 w-4" />
            Agregar
          </Button>
        </div>

        {form.lineas.length === 0 ? (
          <p className="py-6 text-center text-sm text-neutral-500">Todavía no hay productos en la compra</p>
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
                  <Th derecha>Preciob</Th>
                  <Th derecha>Sub_total</Th>
                  <Th derecha>Sub_totalb</Th>
                  <Th> </Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {form.lineas.map((l, i) => {
                  const m = montoLinea(l)
                  return (
                    <tr key={l.articulo_id}>
                      <td className="px-4 py-2 text-neutral-500">{i + 1}</td>
                      <td className="px-4 py-2 font-mono">{l.codigo}</td>
                      <td className="px-4 py-2">{l.descripcion}</td>
                      <td className="px-2 py-1"><CeldaNumero valor={l.cantidad} onChange={(v) => cambiarLinea(i, 'cantidad', v.replace(/\D/g, ''))} ancho="w-16" /></td>
                      <td className="px-2 py-1"><CeldaNumero valor={l.precio_usd} onChange={(v) => cambiarLinea(i, 'precio_usd', v)} /></td>
                      <td className="px-2 py-1"><CeldaNumero valor={l.precio_bs} onChange={(v) => cambiarLinea(i, 'precio_bs', v)} /></td>
                      <td className="px-4 py-2 text-right">${money(m.usd)}</td>
                      <td className="px-4 py-2 text-right">Bs {money(m.bs)}</td>
                      <td className="px-2 py-1 text-right">
                        <button
                          onClick={() => setForm({ ...form, lineas: form.lineas.filter((_, j) => j !== i) })}
                          className="rounded p-1 text-red-600 hover:bg-red-50"
                          aria-label={`Quitar ${l.codigo}`}
                          title="Quitar de la compra"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
                <tr className="bg-neutral-50 font-semibold">
                  <td colSpan={6} className="px-4 py-2 text-right">
                    Total:
                  </td>
                  <td className="px-4 py-2 text-right">${money(totales.usd)}</td>
                  <td className="px-4 py-2 text-right">Bs {money(totales.bs)}</td>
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

export const CampoLinea = ({
  etiqueta,
  refCampo,
  valor,
  onChange,
  onEnter,
}: {
  etiqueta: string
  refCampo: React.RefObject<HTMLInputElement>
  valor: string
  onChange: (v: string) => void
  onEnter: () => void
}) => (
  <div>
    <label className="mb-1 block text-xs font-medium text-neutral-600">{etiqueta}</label>
    <input
      ref={refCampo}
      inputMode="decimal"
      value={valor}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          onEnter()
        }
      }}
      className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-right text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
    />
  </div>
)

const CeldaNumero = ({ valor, onChange, ancho = 'w-24' }: { valor: string; onChange: (v: string) => void; ancho?: string }) => (
  <input
    inputMode="decimal"
    value={valor}
    onChange={(e) => onChange(e.target.value)}
    data-enter-propio
    className={`${ancho} rounded-md border border-neutral-200 px-2 py-1 text-right text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500`}
  />
)
