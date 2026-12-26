/** Inventario › Proveedores: RIF, razón social, dirección y teléfono */

import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Modal } from '../ui/Modal'
import { AccionesFila, AvisoError, BarraAcciones, Cargando, ConfirmarEliminar, PiePaginacion, SinRegistros, Th, usePaginacion } from './comun'
import * as inv from '../../services/inventarioService'
import type { ProveedorInventario } from '../../services/inventarioService'
import { getErrorMessage } from '../../services/api'
import { valorEnMayusculas } from '../../utils/mayusculas'

interface Props {
  puede: (accion: 'create' | 'update' | 'delete') => boolean
}

interface Formulario {
  id: number | null
  rif: string
  razon_social: string
  direccion: string
  telefono: string
}

/** Mientras se escribe: J123456789 → J-12345678-9 */
const formatearRif = (texto: string) => {
  const t = texto.toUpperCase().replace(/[^VEJGPC0-9]/g, '')
  const letra = /^[VEJGPC]/.test(t) ? t[0] : ''
  const numeros = t.slice(letra ? 1 : 0).replace(/\D/g, '').slice(0, 9)
  if (!letra) return numeros
  if (numeros.length <= 8) return numeros ? `${letra}-${numeros}` : letra
  return `${letra}-${numeros.slice(0, 8)}-${numeros.slice(8)}`
}

export const ProveedoresInventario = ({ puede }: Props) => {
  const [proveedores, setProveedores] = useState<ProveedorInventario[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [consulta, setConsulta] = useState('')
  const [form, setForm] = useState<Formulario | null>(null)
  const [errorForm, setErrorForm] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [aEliminar, setAEliminar] = useState<ProveedorInventario | null>(null)
  // De a 5 por página, como Artículos; con otra búsqueda vuelve a la primera
  const paginas = usePaginacion(proveedores, consulta)
  const conAcciones = puede('update') || puede('delete')

  /** Devuelve la lista cargada, para ir a la página del proveedor recién guardado */
  const cargar = useCallback(async (): Promise<ProveedorInventario[]> => {
    setCargando(true)
    try {
      const p = await inv.obtenerProveedores(consulta)
      setProveedores(p)
      setError('')
      return p
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudieron cargar los proveedores')
      return []
    } finally {
      setCargando(false)
    }
  }, [consulta])
  useEffect(() => void cargar(), [cargar])

  const abrirModificar = (p: ProveedorInventario) => {
    if (!puede('update')) return
    setErrorForm('')
    setForm({ id: p.id, rif: p.rif, razon_social: p.razon_social, direccion: p.direccion ?? '', telefono: p.telefono ?? '' })
  }

  const guardar = async () => {
    if (!form) return
    if (!/^[VEJGPC]-\d{8}-\d$/.test(form.rif)) return setErrorForm('RIF inválido: una letra (V, E, J, G, P o C), 8 números y el dígito verificador. Ej.: J-12345678-9')
    if (!form.razon_social.trim()) return setErrorForm('Escriba la razón social')
    setGuardando(true)
    setErrorForm('')
    try {
      const d = {
        rif: form.rif,
        razon_social: form.razon_social.trim(),
        direccion: form.direccion.trim() || null,
        telefono: form.telefono.trim() || null,
      }
      const guardado = form.id ? await inv.actualizarProveedor(form.id, d) : await inv.crearProveedor(d)
      setForm(null)
      const lista = await cargar()
      // Se muestra la página donde quedó el proveedor guardado
      const posicion = lista.findIndex((x) => x.id === guardado.id)
      if (posicion >= 0) paginas.setPagina(Math.floor(posicion / paginas.porPagina) + 1)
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
        onBuscar={(texto) => setConsulta(texto.trim())}
        placeholder="Buscar por RIF o razón social..."
        haySeleccion={false}
        onAgregar={
          puede('create')
            ? () => {
                setErrorForm('')
                setForm({ id: null, rif: '', razon_social: '', direccion: '', telefono: '' })
              }
            : undefined
        }
        imprimir={() => ({
          titulo: 'Inventario: Proveedores',
          subtitulo: 'Proveedores registrados',
          filtros: consulta ? [{ label: 'Búsqueda', value: consulta }] : [],
          columnas: ['RIF', 'Razón social', 'Dirección', 'Teléfono'],
          filas: proveedores.map((p) => [p.rif, p.razon_social, p.direccion ?? '', p.telefono ?? '']),
        })}
      />

      <AvisoError mensaje={error} />

      <Card padding="none">
        {cargando ? (
          <Cargando />
        ) : proveedores.length === 0 ? (
          <SinRegistros texto="No hay proveedores con esa búsqueda" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50">
                <tr>
                  <Th>RIF</Th>
                  <Th>Razón social</Th>
                  <Th>Dirección</Th>
                  <Th>Teléfono</Th>
                  <Th derecha>Compras</Th>
                  {conAcciones && <Th derecha>Acciones</Th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {paginas.visibles.map((p) => (
                  <tr key={p.id} className="transition-colors hover:bg-neutral-50">
                    <td className="whitespace-nowrap px-4 py-3 font-mono font-medium">{p.rif}</td>
                    <td className="px-4 py-3 font-medium text-neutral-900">{p.razon_social}</td>
                    <td className="px-4 py-3 text-neutral-600">{p.direccion}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-neutral-600">{p.telefono}</td>
                    <td className="px-4 py-3 text-right text-neutral-600">{p._count?.compras ?? 0}</td>
                    {conAcciones && (
                      <td className="whitespace-nowrap px-4 py-2 text-right">
                        <AccionesFila
                          nombre={p.razon_social}
                          onModificar={puede('update') ? () => abrirModificar(p) : undefined}
                          onEliminar={puede('delete') ? () => setAEliminar(p) : undefined}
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
        title={form?.id ? 'Modificar proveedor' : 'Agregar proveedor'}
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
              label="RIF"
              required
              autoFocus
              placeholder="J-12345678-9"
              value={form.rif}
              onChange={(e) => setForm({ ...form, rif: formatearRif(e.target.value) })}
            />
            <Input
              label="Razón social"
              required
              maxLength={150}
              value={form.razon_social}
              onChange={(e) => setForm({ ...form, razon_social: valorEnMayusculas(e) })}
            />
            <Input label="Dirección" maxLength={500} value={form.direccion} onChange={(e) => setForm({ ...form, direccion: valorEnMayusculas(e) })} />
            <Input
              label="Teléfono"
              maxLength={100}
              placeholder="0414-1234567"
              value={form.telefono}
              onChange={(e) => setForm({ ...form, telefono: e.target.value.replace(/[^0-9+()\-\s/]/g, '') })}
              onKeyDown={(e) => {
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
        titulo="¿Eliminar el proveedor?"
        mensaje={
          aEliminar && (
            <>
              {aEliminar.rif} · <strong>{aEliminar.razon_social}</strong>
            </>
          )
        }
        nota={aEliminar && (aEliminar._count?.compras ?? 0) > 0 ? 'Tiene compras registradas: no se puede eliminar.' : undefined}
        onCancelar={() => setAEliminar(null)}
        onConfirmar={async () => {
          await inv.eliminarProveedor(aEliminar!.id)
          setAEliminar(null)
          await cargar()
        }}
      />
    </div>
  )
}
