/** Inventario › Artículos: código, descripción, precio de venta al socio y categoría */

import { useCallback, useEffect, useState } from 'react'
import { Loader2, Printer } from 'lucide-react'
import { PrintableListado } from '../print/PrintableListado'
import type { HojaListado } from '../print/BotonImprimirListado'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Select } from '../ui/Select'
import { Modal } from '../ui/Modal'
import {
  AccionesFila,
  AvisoError,
  BarraAcciones,
  Cargando,
  ConfirmarEliminar,
  PiePaginacion,
  SinRegistros,
  Th,
  leerNumero,
  money,
  usePaginacion,
} from './comun'
import * as inv from '../../services/inventarioService'
import type { ArticuloInventario, CategoriaInventario } from '../../services/inventarioService'
import { getErrorMessage } from '../../services/api'
import { valorEnMayusculas } from '../../utils/mayusculas'

interface Props {
  puede: (accion: 'create' | 'update' | 'delete') => boolean
  /** Cambia cada vez que se guarda algo en otra opción (compras, entregas) */
  version: number
}

interface Formulario {
  id: number | null
  codigo: string
  descripcion: string
  precio: string
  categoria_id: string
}

export const ArticulosInventario = ({ puede, version }: Props) => {
  const [articulos, setArticulos] = useState<ArticuloInventario[]>([])
  const [categorias, setCategorias] = useState<CategoriaInventario[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [consulta, setConsulta] = useState({ q: '', categoria: '' })
  const [categoriaFiltro, setCategoriaFiltro] = useState('')
  const [form, setForm] = useState<Formulario | null>(null)
  const [errorForm, setErrorForm] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [aEliminar, setAEliminar] = useState<ArticuloInventario | null>(null)
  // Ventana de Imprimir: todos los artículos o los de una categoría
  const [impresion, setImpresion] = useState<{ alcance: 'todos' | 'categoria'; categoria: string } | null>(null)
  const [errorImpresion, setErrorImpresion] = useState('')
  const [preparandoImpresion, setPreparandoImpresion] = useState(false)
  const [hoja, setHoja] = useState<HojaListado | null>(null)
  // De a 5 por página, como el listado de Funeraria; con otra búsqueda vuelve a la primera
  const paginas = usePaginacion(articulos, consulta)
  const conAcciones = puede('update') || puede('delete')

  /** Devuelve la lista cargada, para ir a la página del artículo recién guardado */
  const cargar = useCallback(async (): Promise<ArticuloInventario[]> => {
    setCargando(true)
    try {
      const [a, c] = await Promise.all([
        inv.obtenerArticulos({ q: consulta.q, categoria_id: Number(consulta.categoria) || undefined }),
        inv.obtenerCategorias(),
      ])
      setArticulos(a)
      setCategorias(c)
      setError('')
      return a
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudieron cargar los artículos')
      return []
    } finally {
      setCargando(false)
    }
  }, [consulta])
  useEffect(() => void cargar(), [cargar, version])

  // El texto se busca mientras se escribe; la categoría y "Ver desactivados" al cambiarlos
  const buscar = (texto: string) => {
    const q = texto.trim()
    setConsulta((c) => (c.q === q ? c : { ...c, q }))
  }

  const abrirModificar = (a: ArticuloInventario) => {
    if (!puede('update')) return
    setErrorForm('')
    setForm({ id: a.id, codigo: a.codigo, descripcion: a.descripcion, precio: money(a.precio_venta_usd), categoria_id: String(a.categoria_id) })
  }

  const guardar = async () => {
    if (!form) return
    const precio = leerNumero(form.precio)
    if (!form.codigo.trim()) return setErrorForm('Escriba el código')
    if (!form.descripcion.trim()) return setErrorForm('Escriba la descripción')
    if (!Number.isFinite(precio) || precio < 0) return setErrorForm('Escriba un precio de venta válido (ej. 12,50)')
    if (!form.categoria_id) return setErrorForm('Elija la categoría')
    setGuardando(true)
    setErrorForm('')
    try {
      const d = { codigo: form.codigo.trim(), descripcion: form.descripcion.trim(), precio_venta_usd: precio, categoria_id: Number(form.categoria_id) }
      const guardado = form.id ? await inv.actualizarArticulo(form.id, d) : await inv.crearArticulo(d)
      setForm(null)
      const lista = await cargar()
      // Se muestra la página donde quedó el artículo guardado
      const posicion = lista.findIndex((x) => x.id === guardado.id)
      if (posicion >= 0) paginas.setPagina(Math.floor(posicion / paginas.porPagina) + 1)
    } catch (err) {
      setErrorForm(getErrorMessage(err) || 'No se pudo guardar')
    } finally {
      setGuardando(false)
    }
  }

  /** Arma la hoja con todos los artículos o sólo con los de la categoría elegida en la ventana */
  const prepararImpresion = async () => {
    if (!impresion) return
    if (impresion.alcance === 'categoria' && !impresion.categoria) return setErrorImpresion('Elija la categoría que desea imprimir')
    setPreparandoImpresion(true)
    setErrorImpresion('')
    try {
      const categoriaId = impresion.alcance === 'categoria' ? Number(impresion.categoria) : undefined
      const lista = await inv.obtenerArticulos({ categoria_id: categoriaId })
      if (lista.length === 0) return setErrorImpresion('No hay artículos registrados en esa categoría')
      const categoria = categorias.find((c) => c.id === categoriaId)
      setImpresion(null)
      setHoja({
        titulo: 'Inventario: Artículos',
        subtitulo: categoria ? `Artículos de la categoría ${categoria.descripcion}` : 'Todos los artículos con su precio de venta al socio',
        filtros: [{ label: 'Categoría', value: categoria ? `${categoria.codigo} ${categoria.descripcion}` : 'Todas' }],
        columnas: ['Código', 'Descripción', 'Categoría', 'Precio venta $', 'Existencia'],
        filas: lista.map((a) => [a.codigo, a.descripcion, a.categoria.descripcion, `$${money(a.precio_venta_usd)}`, String(a.existencia)]),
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
        placeholder="Buscar por código o descripción..."
        haySeleccion={false}
        onAgregar={
          puede('create')
            ? () => {
                setErrorForm('')
                setForm({ id: null, codigo: '', descripcion: '', precio: '', categoria_id: categoriaFiltro })
              }
            : undefined
        }
        alFinal={
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              // Se propone lo que se está viendo: la categoría elegida en el filtro, o todos
              setImpresion({ alcance: categoriaFiltro ? 'categoria' : 'todos', categoria: categoriaFiltro })
              setErrorImpresion('')
            }}
          >
            <Printer className="h-4 w-4" />
            Imprimir
          </Button>
        }
        junto={
          <div className="w-full shrink-0 lg:w-56">
            <Select
              aria-label="Buscar por categoría"
              value={categoriaFiltro}
              onChange={(e) => {
                const categoria = e.target.value
                setCategoriaFiltro(categoria)
                setConsulta((c) => ({ ...c, categoria }))
              }}
            >
              <option value="">Todas las categorías</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.codigo} {c.descripcion}
                </option>
              ))}
            </Select>
          </div>
        }
      />

      <AvisoError mensaje={error} />

      <Card padding="none">
        {cargando ? (
          <Cargando />
        ) : articulos.length === 0 ? (
          <SinRegistros texto="No hay artículos con esa búsqueda" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50">
                <tr>
                  <Th>Código</Th>
                  <Th>Descripción</Th>
                  <Th>Categoría</Th>
                  <Th derecha>Precio venta $</Th>
                  <Th derecha>Existencia</Th>
                  {conAcciones && <Th derecha>Acciones</Th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {paginas.visibles.map((a) => (
                  <tr key={a.id} className={`transition-colors hover:bg-neutral-50 ${a.activo ? '' : 'text-neutral-400'}`}>
                    <td className="px-4 py-3 font-mono font-medium">{a.codigo}</td>
                    <td className="px-4 py-3">
                      {a.descripcion}
                      {!a.activo && <span className="ml-2 rounded-full bg-neutral-100 px-2 py-0.5 text-xs">Desactivado</span>}
                    </td>
                    <td className="px-4 py-3 text-neutral-600">{a.categoria.descripcion}</td>
                    <td className="px-4 py-3 text-right font-medium">${money(a.precio_venta_usd)}</td>
                    <td className={`px-4 py-3 text-right ${a.existencia > 0 ? 'text-emerald-700' : 'text-neutral-400'}`}>{a.existencia}</td>
                    {conAcciones && (
                      <td className="whitespace-nowrap px-4 py-2 text-right">
                        <AccionesFila
                          nombre={a.descripcion}
                          onModificar={puede('update') ? () => abrirModificar(a) : undefined}
                          // Un desactivado ya salió del inventario: no hay nada que eliminar
                          onEliminar={puede('delete') && a.activo ? () => setAEliminar(a) : undefined}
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

      <Modal
        open={!!form}
        onClose={() => !guardando && setForm(null)}
        title={form?.id ? 'Modificar artículo' : 'Agregar artículo'}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setForm(null)} disabled={guardando}>
              Cancelar
            </Button>
            <Button onClick={() => void guardar()} disabled={guardando}>
              {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Guardar'}
            </Button>
          </div>
        }
      >
        {form && (
          <div className="space-y-4">
            {errorForm && <AvisoError mensaje={errorForm} />}
            <Input
              label="Código"
              required
              maxLength={30}
              autoFocus
              value={form.codigo}
              onChange={(e) => setForm({ ...form, codigo: valorEnMayusculas(e).replace(/\s/g, '') })}
            />
            <Input
              label="Descripción"
              required
              maxLength={150}
              value={form.descripcion}
              onChange={(e) => setForm({ ...form, descripcion: valorEnMayusculas(e) })}
            />
            <Input
              label="Precio de venta al socio ($)"
              required
              inputMode="decimal"
              placeholder="0,00"
              value={form.precio}
              onChange={(e) => setForm({ ...form, precio: e.target.value.replace(/[^0-9.,]/g, '') })}
            />
            <Select
              label="Categoría"
              required
              value={form.categoria_id}
              onChange={(e) => setForm({ ...form, categoria_id: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && form.categoria_id) {
                  e.preventDefault()
                  void guardar()
                }
              }}
            >
              <option value="">Elija la categoría</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.codigo} {c.descripcion}
                </option>
              ))}
            </Select>
          </div>
        )}
      </Modal>

      <Modal
        open={!!impresion}
        onClose={() => !preparandoImpresion && setImpresion(null)}
        title="Imprimir artículos"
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
            <p className="text-sm text-neutral-600">¿Qué artículos desea imprimir?</p>
            <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-neutral-200 p-3 hover:bg-neutral-50">
              <input
                type="radio"
                name="alcance-impresion"
                checked={impresion.alcance === 'todos'}
                onChange={() => {
                  setImpresion({ ...impresion, alcance: 'todos' })
                  setErrorImpresion('')
                }}
              />
              <span className="text-sm font-medium text-neutral-800">Todos los artículos</span>
            </label>
            <div className="space-y-3 rounded-lg border border-neutral-200 p-3">
              <label className="flex cursor-pointer items-center gap-3">
                <input
                  type="radio"
                  name="alcance-impresion"
                  checked={impresion.alcance === 'categoria'}
                  onChange={() => {
                    setImpresion({ ...impresion, alcance: 'categoria' })
                    setErrorImpresion('')
                  }}
                />
                <span className="text-sm font-medium text-neutral-800">Sólo los de una categoría</span>
              </label>
              <Select
                aria-label="Categoría a imprimir"
                value={impresion.categoria}
                onChange={(e) => {
                  // Elegir una categoría ya marca esta opción
                  setImpresion({ alcance: 'categoria', categoria: e.target.value })
                  setErrorImpresion('')
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && impresion.categoria) {
                    e.preventDefault()
                    void prepararImpresion()
                  }
                }}
              >
                <option value="">Elija la categoría</option>
                {categorias.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.codigo} {c.descripcion}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        )}
      </Modal>

      {hoja && <PrintableListado {...hoja} vistaPrevia onCerrarVistaPrevia={() => setHoja(null)} />}

      <ConfirmarEliminar
        abierto={!!aEliminar}
        titulo="¿Eliminar el artículo?"
        mensaje={
          aEliminar && (
            <>
              {aEliminar.codigo} · <strong>{aEliminar.descripcion}</strong>
            </>
          )
        }
        nota="Si el artículo ya tiene compras o entregas no se borra: queda desactivado para que su historial siga en los reportes."
        onCancelar={() => setAEliminar(null)}
        onConfirmar={async () => {
          await inv.eliminarArticulo(aEliminar!.id)
          setAEliminar(null)
          await cargar()
        }}
      />
    </div>
  )
}
