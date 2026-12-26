/**
 * Piezas que comparten las opciones de Inventario: la barra de botones
 * (Agregar, Modificar, Eliminar, Buscar, Imprimir), la confirmación antes de
 * eliminar y los formatos de montos y fechas.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, AlertTriangle, ChevronLeft, ChevronRight, Edit2, Loader2, Plus, Printer, Search, Trash2, X } from 'lucide-react'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { PrintableListado } from '../print/PrintableListado'
import type { HojaListado } from '../print/BotonImprimirListado'
import { getErrorMessage } from '../../services/api'

/** 1.234,50 */
export const money = (n: number | string | null | undefined) =>
  Number(n ?? 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** "2026-12-22T00:00:00.000Z" → 22/12/2026 (la fecha del día, sin correrla por la zona horaria) */
export const fechaCorta = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '')

/** AAAA-MM-DD para un <input type="date"> */
export const fechaInput = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '')

export const MENSAJE_FECHAS = 'La fecha Desde no puede ser posterior a Hasta'

/** Número escrito con coma o punto decimal ("12,5" o "1.234,50") */
export const leerNumero = (texto: string): number => {
  const t = texto.trim()
  if (!t) return NaN
  const normal = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t
  return Number(normal)
}

export const AvisoError = ({ mensaje, onCerrar }: { mensaje: string; onCerrar?: () => void }) =>
  mensaje ? (
    <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
      <AlertCircle className="h-4 w-4 shrink-0" />
      <span className="flex-1">{mensaje}</span>
      {onCerrar && (
        <button onClick={onCerrar} aria-label="Cerrar aviso">
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  ) : null

interface BarraProps {
  busqueda: string
  onBusqueda: (texto: string) => void
  /** Recibe el texto escrito; se llama sola mientras se escribe y con el campo vacío */
  onBuscar: (texto: string) => void
  placeholder: string
  onAgregar?: () => void
  onModificar?: () => void
  onEliminar?: () => void
  /** Hay un registro elegido en la tabla: habilita Modificar y Eliminar */
  haySeleccion: boolean
  imprimir?: () => HojaListado | Promise<HojaListado>
  /** Más filtros (fechas, categoría) entre el buscador y los botones */
  children?: ReactNode
  /** Botones propios al final de la barra (p. ej. Imprimir sin vista previa) */
  alFinal?: ReactNode
  /** Filtro que va justo al lado del buscador, en la misma línea (p. ej. categoría) */
  junto?: ReactNode
}

/** Espera entre la última tecla y la búsqueda: no se consulta con cada letra al escribir rápido */
const ESPERA_BUSQUEDA_MS = 300

/**
 * Barra de botones de cada opción. Como en Funeraria, la búsqueda se hace
 * mientras se escribe (sin botón Buscar); Enter busca de inmediato y con el
 * campo vacío vuelve a salir el listado completo.
 * Los botones sin permiso no se muestran.
 */
export const BarraAcciones = ({
  busqueda,
  onBusqueda,
  onBuscar,
  placeholder,
  onAgregar,
  onModificar,
  onEliminar,
  haySeleccion,
  imprimir,
  children,
  alFinal,
  junto,
}: BarraProps) => {
  // La función de la opción cambia en cada render: se guarda la última para el temporizador
  const buscarRef = useRef(onBuscar)
  buscarRef.current = onBuscar
  const anterior = useRef(busqueda)
  const [hoja, setHoja] = useState<HojaListado | null>(null)
  const [preparando, setPreparando] = useState(false)

  useEffect(() => {
    // Al abrir la opción el listado ya se carga solo: sólo se busca si el texto cambió
    if (busqueda === anterior.current) return
    anterior.current = busqueda
    // Campo vacío: el listado completo de una vez
    if (!busqueda.trim()) {
      buscarRef.current('')
      return
    }
    const t = window.setTimeout(() => buscarRef.current(busqueda), ESPERA_BUSQUEDA_MS)
    return () => window.clearTimeout(t)
  }, [busqueda])

  const abrirImpresion = async () => {
    if (!imprimir) return
    setPreparando(true)
    try {
      setHoja(await imprimir())
    } catch (err) {
      window.alert(getErrorMessage(err) || 'No fue posible preparar la impresión')
    } finally {
      setPreparando(false)
    }
  }

  // Misma presentación que la pantalla principal de Salud: la búsqueda y al lado
  // los botones de las funciones; los demás filtros en una segunda línea
  return (
    <div className="space-y-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input
            type="search"
            value={busqueda}
            onChange={(e) => onBusqueda(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                onBuscar(busqueda)
              }
            }}
            placeholder={placeholder}
            aria-label="Buscar"
            className="w-full rounded-lg border border-neutral-300 bg-white py-2 pl-10 pr-3 text-base text-neutral-900 placeholder:text-neutral-400 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </div>
        {junto}
        {/* Los botones siempre al final de la línea, pegados al margen derecho */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 lg:ml-auto">
          {onAgregar && (
            <Button size="sm" onClick={onAgregar}>
              <Plus className="h-4 w-4" />
              Agregar
            </Button>
          )}
          {onModificar && (
            <Button size="sm" variant="secondary" onClick={onModificar} disabled={!haySeleccion} title={haySeleccion ? undefined : 'Elija un registro de la lista'}>
              <Edit2 className="h-4 w-4" />
              Modificar
            </Button>
          )}
          {onEliminar && (
            <Button size="sm" variant="danger" onClick={onEliminar} disabled={!haySeleccion} title={haySeleccion ? undefined : 'Elija un registro de la lista'}>
              <Trash2 className="h-4 w-4" />
              Eliminar
            </Button>
          )}
          {imprimir && (
            <Button size="sm" variant="outline" onClick={() => void abrirImpresion()} disabled={preparando} isLoading={preparando}>
              <Printer className="h-4 w-4" />
              Imprimir
            </Button>
          )}
          {alFinal}
        </div>
      </div>
      {children && <div className="flex flex-wrap items-end gap-3">{children}</div>}
      {hoja && <PrintableListado {...hoja} vistaPrevia onCerrarVistaPrevia={() => setHoja(null)} />}
    </div>
  )
}

/** Opciones de "registros por página", las mismas de Funeraria */
const TAMANOS_PAGINA = [5, 10, 20, 50, 100]

/**
 * Lista por páginas en pantalla, como el listado de Funeraria: arranca en 5
 * por página. Vuelve a la primera página cuando cambia la búsqueda (`reinicio`)
 * y no se queda en una página que ya no existe.
 */
export const usePaginacion = <T,>(lista: T[], reinicio: unknown, tamanoInicial = 5) => {
  const [pagina, setPagina] = useState(1)
  const [porPagina, setPorPagina] = useState(tamanoInicial)
  useEffect(() => setPagina(1), [reinicio])
  const totalPaginas = Math.max(1, Math.ceil(lista.length / porPagina))
  const actual = Math.min(pagina, totalPaginas)
  return {
    pagina: actual,
    porPagina,
    totalPaginas,
    total: lista.length,
    visibles: lista.slice((actual - 1) * porPagina, actual * porPagina),
    setPagina,
    setPorPagina: (n: number) => {
      setPorPagina(n)
      setPagina(1)
    },
  }
}

type Paginacion = ReturnType<typeof usePaginacion>

/** Pie de la tabla: "Mostrando 1 a 5 de 23", registros por página, Anterior y Siguiente */
export const PiePaginacion = ({ p }: { p: Pick<Paginacion, 'pagina' | 'porPagina' | 'totalPaginas' | 'total' | 'setPagina' | 'setPorPagina'> }) =>
  p.total === 0 ? null : (
    <div className="border-t border-neutral-200 bg-neutral-50 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <p className="text-sm text-neutral-600">
            Mostrando <span className="font-semibold">{(p.pagina - 1) * p.porPagina + 1}</span> a{' '}
            <span className="font-semibold">{Math.min(p.pagina * p.porPagina, p.total)}</span> de{' '}
            <span className="font-semibold">{p.total}</span>
          </p>
          <select
            value={p.porPagina}
            onChange={(e) => p.setPorPagina(Number(e.target.value))}
            aria-label="Registros por página"
            className="rounded-lg border border-neutral-200 bg-white px-2 py-1 text-sm outline-none focus:border-primary-400 focus:ring-2 focus:ring-primary-100"
          >
            {TAMANOS_PAGINA.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => p.setPagina(Math.max(1, p.pagina - 1))} disabled={p.pagina === 1}>
            <ChevronLeft className="h-4 w-4" />
            Anterior
          </Button>
          <span className="px-2 text-sm text-neutral-600">
            {p.pagina} / {p.totalPaginas}
          </span>
          <Button variant="outline" size="sm" onClick={() => p.setPagina(Math.min(p.totalPaginas, p.pagina + 1))} disabled={p.pagina === p.totalPaginas}>
            Siguiente
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  )

/** Íconos de Modificar (lápiz) y Eliminar (cesta) al final de cada fila, como los beneficiarios de Funeraria */
export const AccionesFila = ({
  nombre,
  onModificar,
  onEliminar,
}: {
  nombre: string
  onModificar?: () => void
  onEliminar?: () => void
}) => (
  <div className="flex items-center justify-end gap-1">
    {onModificar && (
      <button onClick={onModificar} className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-100" title="Modificar" aria-label={`Modificar ${nombre}`}>
        <Edit2 className="h-4 w-4" />
      </button>
    )}
    {onEliminar && (
      <button onClick={onEliminar} className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50" title="Eliminar" aria-label={`Eliminar ${nombre}`}>
        <Trash2 className="h-4 w-4" />
      </button>
    )}
  </div>
)

interface ConfirmarProps {
  /** Lo que se va a eliminar; null cierra la ventana */
  abierto: boolean
  titulo: string
  mensaje: ReactNode
  /** Aviso extra (p. ej. "se devuelven las unidades a la existencia") */
  nota?: string
  textoBoton?: string
  onCancelar: () => void
  onConfirmar: () => Promise<void>
}

/** Ventana de confirmación de todos los Eliminar del módulo */
export const ConfirmarEliminar = ({ abierto, titulo, mensaje, nota, textoBoton = 'Sí, eliminar', onCancelar, onConfirmar }: ConfirmarProps) => {
  const [enviando, setEnviando] = useState(false)
  const [error, setError] = useState('')

  const cerrar = () => {
    if (enviando) return
    setError('')
    onCancelar()
  }
  const confirmar = async () => {
    setEnviando(true)
    setError('')
    try {
      await onConfirmar()
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudo eliminar')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Modal
      open={abierto}
      onClose={cerrar}
      size="sm"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={cerrar} disabled={enviando} autoFocus>
            Cancelar
          </Button>
          <Button variant="danger" onClick={() => void confirmar()} disabled={enviando}>
            {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            {textoBoton}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-col items-center text-center">
          <AlertTriangle className="h-12 w-12 text-red-600" />
          <h2 className="mt-2 text-xl font-semibold text-neutral-900">{titulo}</h2>
          <div className="mt-1 text-sm text-neutral-600">{mensaje}</div>
        </div>
        {nota && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{nota}</p>}
        {error && <AvisoError mensaje={error} />}
      </div>
    </Modal>
  )
}

/** Encabezado de columna de las tablas del módulo */
export const Th = ({ children, derecha }: { children: ReactNode; derecha?: boolean }) => (
  <th className={`px-4 py-3 text-xs font-medium uppercase tracking-wider text-neutral-500 ${derecha ? 'text-right' : 'text-left'}`}>{children}</th>
)

/** Clases de una fila que se elige con un clic */
export const claseFila = (elegida: boolean) =>
  `cursor-pointer transition-colors ${elegida ? 'bg-primary-50 ring-1 ring-inset ring-primary-200' : 'hover:bg-neutral-50'}`

export const Cargando = ({ texto = 'Cargando...' }: { texto?: string }) => (
  <div className="flex h-40 items-center justify-center gap-2 text-neutral-500">
    <Loader2 className="h-5 w-5 animate-spin" />
    <span>{texto}</span>
  </div>
)

export const SinRegistros = ({ texto }: { texto: string }) => <p className="py-12 text-center text-sm text-neutral-500">{texto}</p>
