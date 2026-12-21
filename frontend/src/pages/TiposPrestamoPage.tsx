// Los tipos de préstamo, con las condiciones que de verdad usa el sistema al
// otorgar: interés mensual, mora, si lleva inicial, si admite fiadores y si lo
// respaldan sólo las cuentas en divisas. Antes mostraba datos de ejemplo.

import { useCallback, useEffect, useState } from 'react'
import { DollarSign, Edit2, Loader2, Plus, Power, PowerOff, Printer } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Modal } from '../components/ui/Modal'
import { PrintableListado } from '../components/print/PrintableListado'
import { getErrorMessage } from '../services/api'
import { usePermissions } from '../store/authStore'
import * as prestamosService from '../services/prestamosService'
import type { TipoPrestamo } from '../services/prestamosService'

const pct = (n: string | number | undefined) =>
  `${Number(n ?? 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
const siNo = (b: boolean | undefined) => (b ? 'Sí' : 'No')
const aNumero = (t: string) => (t.trim() === '' ? NaN : Number(t.replace(',', '.')))

const VACIO = {
  codigo: '',
  nombre: '',
  descripcion: '',
  interes: '',
  mora: '2',
  lleva_inicial: true,
  permite_fiadores: true,
  respaldo_divisas: false,
}

export const TiposPrestamoPage = () => {
  const { hasPermission } = usePermissions()
  const puedeCrear = hasPermission('tipos_prestamo', 'create')
  const puedeEditar = hasPermission('tipos_prestamo', 'update')
  const puedeDesactivar = hasPermission('tipos_prestamo', 'delete')

  const [tipos, setTipos] = useState<TipoPrestamo[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [busqueda, setBusqueda] = useState('')
  const [vistaPrevia, setVistaPrevia] = useState(false)
  const [modal, setModal] = useState<'nuevo' | TipoPrestamo | null>(null)
  const [f, setF] = useState(VACIO)
  const [errorModal, setErrorModal] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  const cargar = useCallback(async () => {
    try {
      setTipos((await prestamosService.obtenerTiposPrestamo()).data)
      setError(null)
    } catch (e) {
      setError(getErrorMessage(e) || 'No se pudieron cargar los tipos de préstamo')
    } finally {
      setCargando(false)
    }
  }, [])
  useEffect(() => void cargar(), [cargar])

  const q = busqueda.trim().toLowerCase()
  const visibles = tipos.filter((t) => `${t.codigo} ${t.nombre} ${t.descripcion ?? ''}`.toLowerCase().includes(q))

  const abrir = (t: 'nuevo' | TipoPrestamo) => {
    setErrorModal(null)
    setAviso(null)
    setF(
      t === 'nuevo'
        ? VACIO
        : {
            codigo: t.codigo,
            nombre: t.nombre,
            descripcion: t.descripcion ?? '',
            interes: String(Number(t.tasa_interes_mensual ?? 0)),
            mora: String(Number(t.tasa_mora_mensual)),
            lleva_inicial: !t.sin_inicial,
            permite_fiadores: t.permite_fiadores ?? true,
            respaldo_divisas: t.respaldo_divisas ?? false,
          }
    )
    setModal(t)
  }

  const guardar = async () => {
    const interes = aNumero(f.interes)
    const mora = aNumero(f.mora)
    if (!f.nombre.trim() || (modal === 'nuevo' && !f.codigo.trim())) return setErrorModal('Escriba el código y el nombre')
    if (![interes, mora].every((n) => n >= 0 && n <= 50)) return setErrorModal('El interés y la mora van de 0 a 50')
    setGuardando(true)
    setErrorModal(null)
    const datos = {
      nombre: f.nombre.trim(),
      descripcion: f.descripcion.trim() || null,
      tasa_interes_mensual: interes,
      tasa_mora_mensual: mora,
    }
    try {
      if (modal === 'nuevo') {
        await prestamosService.crearTipoPrestamo({
          ...datos,
          codigo: f.codigo.trim(),
          sin_inicial: !f.lleva_inicial,
          permite_fiadores: f.permite_fiadores,
          respaldo_divisas: f.respaldo_divisas,
        })
      } else if (modal) {
        await prestamosService.actualizarTipoPrestamo(modal.id, datos)
      }
      setModal(null)
      setAviso(`Quedó guardado el tipo «${datos.nombre}»`)
      await cargar()
    } catch (e) {
      setErrorModal(getErrorMessage(e) || 'No se pudo guardar')
    } finally {
      setGuardando(false)
    }
  }

  const cambiarEstado = async (t: TipoPrestamo) => {
    if (!window.confirm(`¿${t.estado ? 'Desactivar' : 'Activar'} el tipo de préstamo «${t.nombre}»?`)) return
    try {
      if (t.estado) await prestamosService.desactivarTipoPrestamo(t.id)
      else await prestamosService.actualizarTipoPrestamo(t.id, { estado: true })
      setAviso(`«${t.nombre}» quedó ${t.estado ? 'inactivo' : 'activo'}`)
      await cargar()
    } catch (e) {
      window.alert(getErrorMessage(e) || 'No se pudo cambiar el estado')
    }
  }

  if (cargando) {
    return (
      <div className="flex h-64 items-center justify-center gap-2 text-gray-500">
        <Loader2 className="h-5 w-5 animate-spin" /> Cargando tipos de préstamo...
      </div>
    )
  }

  const th = 'px-4 py-3 text-xs font-medium uppercase tracking-wider text-gray-500'
  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Tipos de Préstamo</h1>
          <p className="mt-1 text-sm text-gray-500">Las condiciones con que se otorga cada préstamo</p>
        </div>
        <div className="flex gap-3">
          <Button variant="secondary" onClick={() => setVistaPrevia(true)} disabled={visibles.length === 0}>
            <Printer className="h-4 w-4" /> Imprimir listado
          </Button>
          {puedeCrear && (
            <Button onClick={() => abrir('nuevo')}>
              <Plus className="h-4 w-4" /> Nuevo Tipo de Préstamo
            </Button>
          )}
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {aviso && <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{aviso}</p>}

      <PrintableListado
        vistaPrevia={vistaPrevia}
        onCerrarVistaPrevia={() => setVistaPrevia(false)}
        titulo="Tipos de Préstamo"
        subtitulo="Listado generado con los filtros actuales"
        filtros={[{ label: 'Búsqueda', value: busqueda || 'Sin búsqueda' }]}
        columnas={['Código', 'Nombre', 'Interés mensual', 'Mora mensual', 'Inicial', 'Fiadores', 'Respaldo en divisas', 'Préstamos', 'Estado']}
        filas={visibles.map((t) => [
          t.codigo,
          t.nombre,
          pct(t.tasa_interes_mensual),
          pct(t.tasa_mora_mensual),
          siNo(!t.sin_inicial),
          siNo(t.permite_fiadores),
          siNo(t.respaldo_divisas),
          String(t._count?.prestamos ?? 0),
          t.estado ? 'Activo' : 'Inactivo',
        ])}
      />

      <Card className="p-4">
        <Input placeholder="Buscar por código, nombre o descripción..." value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
      </Card>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-gray-200 bg-gray-50">
              <tr>
                <th className={`${th} text-left`}>Código</th>
                <th className={`${th} text-left`}>Nombre</th>
                <th className={`${th} text-center`}>Interés mensual</th>
                <th className={`${th} text-center`}>Mora mensual</th>
                <th className={`${th} text-center`}>Inicial</th>
                <th className={`${th} text-center`}>Fiadores</th>
                <th className={`${th} text-center`}>Respaldo en divisas</th>
                <th className={`${th} text-center`}>Préstamos</th>
                <th className={`${th} text-center`}>Estado</th>
                <th className={`${th} text-right`}>Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white">
              {visibles.map((t) => {
                const prestamos = t._count?.prestamos ?? 0
                return (
                  <tr key={t.id} className="hover:bg-gray-50">
                    <td className="whitespace-nowrap px-4 py-3 font-mono font-medium text-gray-900">{t.codigo}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-gray-900">{t.nombre}</p>
                      {t.descripcion && <p className="text-xs text-gray-500">{t.descripcion}</p>}
                    </td>
                    <td className="px-4 py-3 text-center font-medium text-gray-900">{pct(t.tasa_interes_mensual)}</td>
                    <td className="px-4 py-3 text-center text-gray-700">{pct(t.tasa_mora_mensual)}</td>
                    <td className="px-4 py-3 text-center text-gray-700">{siNo(!t.sin_inicial)}</td>
                    <td className="px-4 py-3 text-center text-gray-700">{siNo(t.permite_fiadores)}</td>
                    <td className="px-4 py-3 text-center text-gray-700">{siNo(t.respaldo_divisas)}</td>
                    <td className="px-4 py-3 text-center text-gray-900">{prestamos.toLocaleString('es-VE')}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${t.estado ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                        {t.estado ? 'Activo' : 'Inactivo'}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      {puedeEditar && (
                        <button onClick={() => abrir(t)} className="p-1 text-blue-600 hover:text-blue-900" title="Editar" aria-label={`Editar ${t.nombre}`}>
                          <Edit2 className="h-4 w-4" />
                        </button>
                      )}
                      {(t.estado ? puedeDesactivar : puedeEditar) && (
                        <button
                          onClick={() => void cambiarEstado(t)}
                          disabled={t.estado && prestamos > 0}
                          className={`ml-2 p-1 disabled:cursor-not-allowed disabled:opacity-40 ${t.estado ? 'text-red-600 hover:text-red-900' : 'text-green-600 hover:text-green-900'}`}
                          title={t.estado ? (prestamos > 0 ? 'Tiene préstamos asociados' : 'Desactivar') : 'Activar'}
                          aria-label={`${t.estado ? 'Desactivar' : 'Activar'} ${t.nombre}`}
                        >
                          {t.estado ? <PowerOff className="h-4 w-4" /> : <Power className="h-4 w-4" />}
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {visibles.length === 0 && (
          <div className="py-12 text-center text-gray-500">
            <DollarSign className="mx-auto mb-4 h-12 w-12 text-gray-300" />
            No se encontraron tipos de préstamo
          </div>
        )}
      </Card>

      <Modal
        open={modal !== null}
        onClose={() => setModal(null)}
        title={modal === 'nuevo' ? 'Nuevo tipo de préstamo' : 'Editar tipo de préstamo'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setModal(null)} disabled={guardando}>
              Cancelar
            </Button>
            <Button onClick={() => void guardar()} disabled={guardando}>
              {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Guardar'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {errorModal && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{errorModal}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Código" value={f.codigo} maxLength={10} disabled={modal !== 'nuevo'} onChange={(e) => setF({ ...f, codigo: e.target.value })} />
            <Input label="Nombre" value={f.nombre} maxLength={100} onChange={(e) => setF({ ...f, nombre: e.target.value })} />
            <Input label="Interés mensual (%)" inputMode="decimal" value={f.interes} onChange={(e) => setF({ ...f, interes: e.target.value })} />
            <Input label="Mora mensual (%)" inputMode="decimal" value={f.mora} onChange={(e) => setF({ ...f, mora: e.target.value })} />
          </div>
          <Input label="Descripción" value={f.descripcion} onChange={(e) => setF({ ...f, descripcion: e.target.value })} />
          {modal === 'nuevo' ? (
            <div className="space-y-2 text-sm text-gray-700">
              {(
                [
                  ['lleva_inicial', 'Lleva inicial'],
                  ['permite_fiadores', 'Admite fiadores'],
                  ['respaldo_divisas', 'Sólo lo respaldan las cuentas en divisas'],
                ] as const
              ).map(([campo, texto]) => (
                <label key={campo} className="flex items-center gap-2">
                  <input type="checkbox" checked={f[campo]} onChange={(e) => setF({ ...f, [campo]: e.target.checked })} />
                  {texto}
                </label>
              ))}
            </div>
          ) : (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
              El interés nuevo vale para los préstamos que se otorguen desde ahora; los ya otorgados conservan el suyo. La
              mora nueva se aplica también a los préstamos vigentes.
            </p>
          )}
        </div>
      </Modal>
    </div>
  )
}
