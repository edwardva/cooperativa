/** Inventario › Categorías: Id y descripción de las categorías de los artículos */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Edit2, Loader2, Printer, Trash2 } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Modal } from '../ui/Modal'
import { PrintableListado } from '../print/PrintableListado'
import { imprimirCuandoEsteListo } from '../print/EncabezadoImpresion'
import { AvisoError, BarraAcciones, Cargando, ConfirmarEliminar, SinRegistros, Th } from './comun'
import * as inv from '../../services/inventarioService'
import type { CategoriaInventario } from '../../services/inventarioService'
import { getErrorMessage } from '../../services/api'
import { valorEnMayusculas } from '../../utils/mayusculas'

interface Props {
  onCambio: () => void
  puede: (accion: 'create' | 'update' | 'delete') => boolean
}

export const CategoriasInventario = ({ puede, onCambio }: Props) => {
  const [categorias, setCategorias] = useState<CategoriaInventario[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [filtro, setFiltro] = useState('')
  const [form, setForm] = useState<{ id: number | null; codigo: string; descripcion: string } | null>(null)
  const [errorForm, setErrorForm] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [aEliminar, setAEliminar] = useState<CategoriaInventario | null>(null)
  const [imprimiendo, setImprimiendo] = useState(false)
  const conAcciones = puede('update') || puede('delete')

  // Imprimir sin preguntar: se arma la hoja, se abre el diálogo de impresión y al terminar se quita
  useEffect(() => {
    if (!imprimiendo) return
    let cancelado = false
    const terminar = () => setImprimiendo(false)
    window.addEventListener('afterprint', terminar, { once: true })
    void imprimirCuandoEsteListo(() => cancelado)
    return () => {
      cancelado = true
      window.removeEventListener('afterprint', terminar)
    }
  }, [imprimiendo])

  const cargar = useCallback(async () => {
    try {
      setCategorias(await inv.obtenerCategorias())
      setError('')
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudieron cargar las categorías')
    } finally {
      setCargando(false)
    }
  }, [])
  useEffect(() => void cargar(), [cargar])

  const visibles = useMemo(() => {
    const q = filtro.trim().toUpperCase()
    return q ? categorias.filter((c) => c.codigo.includes(q) || c.descripcion.toUpperCase().includes(q)) : categorias
  }, [categorias, filtro])

  /** El Id que sigue: 07 después de 06 */
  const siguienteCodigo = () => {
    const numeros = categorias.map((c) => Number(c.codigo)).filter((n) => Number.isInteger(n))
    return String((numeros.length ? Math.max(...numeros) : 0) + 1).padStart(2, '0')
  }

  const abrirModificar = (c: CategoriaInventario | null) => {
    if (!c || !puede('update')) return
    setErrorForm('')
    setForm({ id: c.id, codigo: c.codigo, descripcion: c.descripcion })
  }

  const guardar = async () => {
    if (!form) return
    if (!form.codigo.trim() || !form.descripcion.trim()) {
      setErrorForm('Escriba el Id y la descripción')
      return
    }
    setGuardando(true)
    setErrorForm('')
    try {
      const d = { codigo: form.codigo.trim(), descripcion: form.descripcion.trim() }
      if (form.id) await inv.actualizarCategoria(form.id, d)
      else await inv.crearCategoria(d)
      setForm(null)
      onCambio()
      await cargar()
    } catch (err) {
      setErrorForm(getErrorMessage(err) || 'No se pudo guardar')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <div className="space-y-4">
      <BarraAcciones
        busqueda={busqueda}
        onBusqueda={setBusqueda}
        onBuscar={(texto) => setFiltro(texto)}
        placeholder="Buscar por Id o descripción..."
        haySeleccion={false}
        onAgregar={
          puede('create')
            ? () => {
                setErrorForm('')
                setForm({ id: null, codigo: siguienteCodigo(), descripcion: '' })
              }
            : undefined
        }
        alFinal={
          <Button size="sm" variant="outline" onClick={() => setImprimiendo(true)} disabled={cargando || imprimiendo || categorias.length === 0}>
            <Printer className="h-4 w-4" />
            Imprimir
          </Button>
        }
      />

      {/* Imprimir va directo a la impresora, sin vista previa: todas las categorías registradas */}
      {imprimiendo && (
        <PrintableListado
          titulo="Inventario: Categorías"
          subtitulo="Categorías registradas de los artículos"
          filtros={[]}
          tituloFiltros="Listado"
          columnas={['Id', 'Descripción', 'Artículos']}
          filas={categorias.map((c) => [c.codigo, c.descripcion, String(c._count?.articulos ?? 0)])}
        />
      )}

      <AvisoError mensaje={error} />

      <Card padding="none">
        {cargando ? (
          <Cargando />
        ) : visibles.length === 0 ? (
          <SinRegistros texto="No hay categorías" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50">
                <tr>
                  <Th>Id</Th>
                  <Th>Descripción</Th>
                  <Th derecha>Artículos</Th>
                  {conAcciones && <Th derecha>Acciones</Th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {visibles.map((c) => (
                  <tr key={c.id} className="transition-colors hover:bg-neutral-50">
                    <td className="px-4 py-3 font-mono font-medium text-neutral-900">{c.codigo}</td>
                    <td className="px-4 py-3 text-neutral-800">{c.descripcion}</td>
                    <td className="px-4 py-3 text-right text-neutral-600">{c._count?.articulos ?? 0}</td>
                    {/* Mismo formato que los beneficiarios de Funeraria: íconos al final de la fila */}
                    {conAcciones && (
                      <td className="whitespace-nowrap px-4 py-2 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {puede('update') && (
                            <button
                              onClick={() => abrirModificar(c)}
                              className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-100"
                              title="Modificar"
                              aria-label={`Modificar ${c.descripcion}`}
                            >
                              <Edit2 className="h-4 w-4" />
                            </button>
                          )}
                          {puede('delete') && (
                            <button
                              onClick={() => setAEliminar(c)}
                              className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                              title="Eliminar"
                              aria-label={`Eliminar ${c.descripcion}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={!!form}
        onClose={() => !guardando && setForm(null)}
        title={form?.id ? 'Modificar categoría' : 'Agregar categoría'}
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
              label="Id"
              required
              maxLength={10}
              autoFocus
              value={form.codigo}
              onChange={(e) => setForm({ ...form, codigo: valorEnMayusculas(e).replace(/[^0-9A-Z]/g, '') })}
            />
            <Input
              label="Descripción"
              required
              maxLength={100}
              value={form.descripcion}
              onChange={(e) => setForm({ ...form, descripcion: valorEnMayusculas(e) })}
              onKeyDown={(e) => {
                // Último campo: Enter guarda
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void guardar()
                }
              }}
            />
          </div>
        )}
      </Modal>

      <ConfirmarEliminar
        abierto={!!aEliminar}
        titulo="¿Eliminar la categoría?"
        mensaje={
          aEliminar && (
            <>
              {aEliminar.codigo} · <strong>{aEliminar.descripcion}</strong>
            </>
          )
        }
        nota={aEliminar && (aEliminar._count?.articulos ?? 0) > 0 ? 'Tiene artículos: cámbielos de categoría antes de eliminarla.' : undefined}
        onCancelar={() => setAEliminar(null)}
        onConfirmar={async () => {
          await inv.eliminarCategoria(aEliminar!.id)
          setAEliminar(null)
          onCambio()
          await cargar()
        }}
      />
    </div>
  )
}
