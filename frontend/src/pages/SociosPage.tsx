import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Contact,
  Download,
  Edit2,
  Eye,
  Filter,
  HardHat,
  MapPin,
  MoreVertical,
  Phone,
  Plus,
  Search,
  UserX,
  X,
} from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { PrintableListado, seImprimePorPartes } from '../components/print/PrintableListado'
import { SortableHeader } from '../components/ui/SortableHeader'
import * as sociosService from '../services/sociosService'
import * as fondoService from '../services/fondoService'
import type { BeneficiarioFondo } from '../services/fondoService'
import { formatearFecha, normalizarFechaParaInput } from '../utils/formatters'
import { validarCedula } from '../utils/cedula'
import { DistintivoTrabajadorTriunfo } from '../components/socios/DistintivoTrabajadorTriunfo'
import { AvalRetiro } from '../components/socios/AvalRetiro'
import { nombreUbicacion } from '../utils/ubicacion'
import { valorEnMayusculas } from '../utils/mayusculas'
import { getErrorCode, getErrorMessage } from '../services/api'
import * as personasService from '../services/personasService'
import type { ResultadoIdentificacion } from '../services/personasService'
import { useEnterNavigation } from '../hooks/useEnterNavigation'
import { usePermissions } from '../store/authStore'
import { prepararFoto } from '../utils/imagen'
import { useNombresCne, claseAvisoCne } from '../hooks/useNombresCne'

/** Sector: socio particular, con ahorro. Feria: socio de feria, sólo salud */
type TipoUbicacion = 'sector' | 'feria'

interface Ubicacion {
  id: number
  codigo: string
  nombre: string
  tipo: TipoUbicacion
  estado?: boolean
  direccion: string | null
}

interface Socio {
  id: number
  codigo_socio: string
  cedula: string
  nombre: string
  apellido: string
  sexo: string | null
  fecha_nacimiento: string | null
  direccion: string | null
  telefono: string | null
  email: string | null
  fecha_inscripcion: string
  estado: 'activo' | 'suspendido' | 'retirado' | 'invalido'
  /** Desde y hasta cuando corren los dias de suspension por atraso */
  suspendido_desde?: string | null
  suspendido_hasta?: string | null
  es_delegado: boolean
  /** Empleado de la cooperativa El Triunfo (no el trabajador de feria) */
  es_trabajador_triunfo?: boolean
  fecha_ingreso_trabajo?: string | null
  aval_retiro_usd?: string | number
  ubicacion_id: number | null
  autorizado_nombre: string | null
  autorizado_cedula: string | null
  notas: string | null
  foto_url: string | null
  foto: string | null // Base64 de la foto
  ubicacion?: Ubicacion
  _count?: {
    beneficiarios: number
    cuentas_ahorro: number
    prestamos: number
  }
  /** Expediente de trabajador vigente de la misma persona, si lo tiene */
  trabajador?: { codigo: string; feria: string | null } | null
  /** Nula mientras la cédula esté pendiente de revisión: sin ella no hay ficha completa */
  persona_id?: number | null
}

/** Campos que se llenan solos al consultar la cedula */
type CampoAutollenado = 'nombre' | 'apellido' | 'sexo' | 'fecha_nacimiento' | 'telefono' | 'email' | 'direccion'

interface SocioFormData {
  codigo_socio: string
  cedula: string
  nombre: string
  apellido: string
  sexo: string
  fecha_nacimiento: string
  direccion: string
  telefono: string
  email: string
  fecha_inscripcion: string
  ubicacion_id: number | null
  autorizado_nombre: string
  autorizado_cedula: string
  es_delegado: boolean
  es_trabajador_triunfo: boolean
  /** Desde cuándo trabaja en El Triunfo (29/12) */
  fecha_ingreso_trabajo: string
  notas: string
  foto?: string // Base64 de la foto
  /** Aval de retiro en USD: sólo trabajadores del Triunfo, al editar (04/12) */
  aval_retiro_usd: string
}

/** Beneficiarios de un servicio (funeraria o salud), clasificados por estado del acuerdo */
interface BeneficiariosDeServicio {
  total: number
  activos: number
  suspendidos: number
  lista: { id: number; cedula: string; nombre: string; parentesco: string; estado: 'activo' | 'suspendido' }[]
}

/**
 * El campo notas del socio mezcla la observacion de la oficina con lineas que
 * escribio el sistema: retiros y reactivaciones ("[RETIRO] ..."), traspasos de
 * acuerdos ("[TRASPASO ...] ..."), y el motivo y la fecha de retiro que la
 * migracion agrego al final de la observacion del sistema viejo. Todo eso ya
 * se ve en el historial; la cooperativa pidio ver ahi solo la observacion
 * (07/11 y 16/11).
 */
const esLineaDelSistema = (linea: string): boolean =>
  /^\s*\[(RETIRO|REACTIVADO|TRASPASO)\b/.test(linea) ||
  /^\s*(Motivo retiro|Fecha retiro):/.test(linea) ||
  /^\s*IMPORTADO COMO INVALIDO/.test(linea)

/** La observacion de la oficina, sin las lineas que escribio el sistema */
const notasDeOficina = (notas: string | null | undefined): string =>
  (notas ?? '')
    .split('\n')
    .filter((linea) => !esLineaDelSistema(linea))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/**
 * Al guardar la ficha se reponen las lineas del sistema que el formulario no
 * muestra: el backend lee el motivo de retiro migrado para no reactivar a un
 * socio fallecido, y el traspaso queda como constancia en el expediente.
 */
const unirConLineasDelSistema = (observacion: string, notasOriginales: string | null | undefined): string =>
  [
    observacion.trim(),
    ...(notasOriginales ?? '').split('\n').filter(esLineaDelSistema).map((linea) => linea.trim()),
  ]
    .filter(Boolean)
    .join('\n')

type MotivoRetiro = 'Fallecimiento' | 'Renuncia' | 'Pasividad' | 'Inasistencia a asambleas'

const MOTIVOS_RETIRO: { value: MotivoRetiro; label: string; descripcion: string }[] = [
  {
    value: 'Fallecimiento',
    label: 'Fallecimiento',
    descripcion: 'El socio ha fallecido.',
  },
  {
    value: 'Renuncia',
    label: 'Renuncia',
    descripcion: 'El socio renuncia voluntariamente a su condicion de asociado.',
  },
  {
    value: 'Pasividad',
    label: 'Pasividad mayor a 6 meses',
    descripcion: 'Pasividad mayor a 6 meses (artículo 5, literal c).',
  },
  {
    // Motivo propio, separado de Pasividad (confirmado el 23/10)
    value: 'Inasistencia a asambleas',
    label: 'Inasistencia a asambleas',
    descripcion:
      'Faltó a las asambleas dos años seguidos. Se le descuenta del ahorro la multa que deba y el resto del ahorro se le devuelve. Para volver, paga la multa y lo reactiva la administración.',
  },
]

interface RetiroSocioFormData {
  fecha_retiro: string
  motivo_retiro: MotivoRetiro | ''
}

interface Estadisticas {
  totalSocios: number
  sociosActivos: number
  sociosRetirados: number
}

const getFechaHoy = (): string => new Date().toISOString().slice(0, 10)

const labelClass = 'space-y-1.5 text-sm font-medium text-neutral-700'

const controlClass =
  'w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 outline-none transition-all placeholder:text-neutral-400 focus:border-primary-500 focus:ring-2 focus:ring-primary-100'

const selectClass = `${controlClass} appearance-none bg-[url('data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2020%2020%22%20fill%3D%22none%22%3E%3Cpath%20d%3D%22M7%207l3%203%203-3%22%20stroke%3D%22%239CA3AF%22%20stroke-width%3D%221.5%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E')] bg-[length:1.25rem] bg-[center_right_0.5rem] bg-no-repeat pr-10`

const seccionClass = 'space-y-4 rounded-xl border border-neutral-200 bg-neutral-50/60 p-4'

const tituloSeccionClass = 'text-sm font-semibold uppercase tracking-wide text-neutral-500'


const emptyForm = (): SocioFormData => ({
  codigo_socio: '',
  cedula: '',
  nombre: '',
  apellido: '',
  sexo: '',
  fecha_nacimiento: '',
  direccion: '',
  telefono: '',
  email: '',
  fecha_inscripcion: getFechaHoy(),
  ubicacion_id: null,
  autorizado_nombre: '',
  autorizado_cedula: '',
  es_delegado: false,
  es_trabajador_triunfo: false,
  fecha_ingreso_trabajo: '',
  notas: '',
  aval_retiro_usd: '',
})

/** "Ahorrista 00123 (activo) · Trabajador T-000004 (activo, F01)" */
const resumenExpedientes = (r: ResultadoIdentificacion): string => {
  const socios = r.persona
    ? r.persona.socios.map((s) => `Ahorrista ${s.codigo_socio} (${s.estado})`)
    : r.socios_sin_persona.map((s) => `Ahorrista ${s.codigo_socio} (${s.estado})`)
  const trabajadores = (r.persona?.trabajadores ?? []).map(
    (t) =>
      `Trabajador ${t.codigo_trabajador} (${t.estado}${
        t.feria_actual ? `, ${t.feria_actual.direccion?.trim() || t.feria_actual.nombre || t.feria_actual.codigo}` : ''
      })`
  )
  return [...socios, ...trabajadores].join(' · ')
}


/** Ventana de aviso sobre el formulario del socio: se cierra con Entendido o Enter */
const AvisoFormulario = ({
  titulo,
  children,
  onCerrar,
}: {
  titulo: string
  children: React.ReactNode
  onCerrar: () => void
}) => (
  <div
    className="fixed inset-0 z-[110] flex items-center justify-center bg-neutral-900/40 p-4"
    role="alertdialog"
    aria-modal="true"
    aria-label={titulo}
  >
    <Card className="w-full max-w-md border-neutral-200">
      <h2 className="text-lg font-semibold text-neutral-900">{titulo}</h2>
      <div className="mt-2 text-sm text-neutral-700">{children}</div>
      <div className="mt-5 flex justify-end">
        <Button autoFocus onClick={onCerrar}>
          Entendido
        </Button>
      </div>
    </Card>
  </div>
)

export const SociosPage = () => {
  // El rol de consulta ve e imprime, pero no da de alta, edita ni retira
  const { hasPermission } = usePermissions()
  const puedeCrear = hasPermission('socios', 'create')
  const puedeModificar = hasPermission('socios', 'update')
  const puedeRegistrarTrabajador = hasPermission('trabajadores', 'create')
  // El cajero puede marcar a un socio como trabajador de El Triunfo (acuerdo
  // del 29/12/2026); quitar la marca sigue siendo de quien puede modificar
  const puedeMarcarTrabajador = hasPermission('socios', 'marcar_trabajador')
  // Devolver un retirado a activo (p. ej. faltó dos años a la asamblea y la
  // oficina acepta sus motivos): sólo el administrador
  const puedeReactivarRetirado = hasPermission('socios', 'reactivar_retirado')
  const [reactivando, setReactivando] = useState<{
    socio: Socio
    motivo: string
    error: string
    procesando: boolean
  } | null>(null)
  const [socios, setSocios] = useState<Socio[]>([])
  const [ubicaciones, setUbicaciones] = useState<Ubicacion[]>([])
  const [busqueda, setBusqueda] = useState('')
  const [filtroEstado, setFiltroEstado] = useState('')
  const [filtroUbicacion, setFiltroUbicacion] = useState('')
  const [filtroDelegado, setFiltroDelegado] = useState(false)
  // Sólo los trabajadores de El Triunfo (pedido del 09/11)
  const [filtroTriunfo, setFiltroTriunfo] = useState(false)
  // Lo que se manda a la impresora: todos los socios del filtro, no sólo la página
  const [impresion, setImpresion] = useState<{ soloDelegados: boolean; socios: sociosService.Socio[] } | null>(null)
  const [preparandoImpresion, setPreparandoImpresion] = useState<'listado' | 'delegados' | null>(null)
  const [errorImpresion, setErrorImpresion] = useState('')
  const [loading, setLoading] = useState(true)
  const [modalAbierto, setModalAbierto] = useState(false)
  const [modalDetalleAbierto, setModalDetalleAbierto] = useState(false)
  const [modalRetiroAbierto, setModalRetiroAbierto] = useState(false)
  const [socioSeleccionado, setSocioSeleccionado] = useState<Socio | null>(null)
  const [socioDetalle, setSocioDetalle] = useState<Socio | null>(null)
  // Familiares en el fondo de los trabajadores, sólo para consulta (se editan en Fondo)
  const [familiaresFondo, setFamiliaresFondo] = useState<{
    socioId: number
    lista: BeneficiarioFondo[]
    /** Esta en un sector de trabajadores de El Triunfo: la seccion se ve aunque este vacia */
    esTrabajador: boolean
  } | null>(null)
  // Fecha y motivo del retiro del socio en el detalle (16/11): lo arma el
  // backend con el historial o, si vino retirado del sistema viejo, las notas
  const [retiroDetalle, setRetiroDetalle] = useState<{
    socioId: number
    fecha: string | null
    motivo: string | null
  } | null>(null)
  const [beneficiariosPorServicio, setBeneficiariosPorServicio] = useState<{
    socioId: number
    funeraria: BeneficiariosDeServicio
    salud: BeneficiariosDeServicio
  } | null>(null)
  const [socioParaRetiro, setSocioParaRetiro] = useState<Socio | null>(null)
  const [modoEdicion, setModoEdicion] = useState(false)
  const [formData, setFormData] = useState<SocioFormData>(emptyForm)
  // Particular (sector, con ahorro) o de feria (sólo salud): decide qué lista se ofrece
  const [tipoSocio, setTipoSocio] = useState<TipoUbicacion>('sector')
  const [formRetiro, setFormRetiro] = useState<RetiroSocioFormData>({
    fecha_retiro: getFechaHoy(),
    motivo_retiro: '',
  })
  const [errorFormulario, setErrorFormulario] = useState('')
  // Expediente ya registrado: va en ventana emergente, no en el pie del
  // formulario, donde pasaba desapercibido (observacion del 20/11)
  const [expedienteOcupado, setExpedienteOcupado] = useState<string | null>(null)
  const campoExpediente = useRef<HTMLInputElement>(null)
  const [errorRetiro, setErrorRetiro] = useState('')
  const [procesandoRetiro, setProcesandoRetiro] = useState(false)
  const [menuAbiertoId, setMenuAbiertoId] = useState<number | null>(null)
  // El menú se posiciona sobre la ventana: dentro de la tabla (overflow) se cortaba en las últimas filas
  const [posicionMenu, setPosicionMenu] = useState<{ top?: number; bottom?: number; right: number }>({ right: 0 })

  useEffect(() => {
    if (menuAbiertoId === null) return
    const cerrar = () => setMenuAbiertoId(null)
    window.addEventListener('scroll', cerrar, true)
    window.addEventListener('resize', cerrar)
    return () => {
      window.removeEventListener('scroll', cerrar, true)
      window.removeEventListener('resize', cerrar)
    }
  }, [menuAbiertoId])

  const alternarMenu = (socioId: number, boton: HTMLElement) => {
    if (menuAbiertoId === socioId) {
      setMenuAbiertoId(null)
      return
    }
    const r = boton.getBoundingClientRect()
    const right = window.innerWidth - r.right
    // Sin espacio debajo para las opciones, abre hacia arriba
    setPosicionMenu(window.innerHeight - r.bottom < 280 ? { bottom: window.innerHeight - r.top + 4, right } : { top: r.bottom + 4, right })
    setMenuAbiertoId(socioId)
  }
  const [fotoPreview, setFotoPreview] = useState<string | null>(null)
  // Fase 2: la cedula se consulta al salir del campo para no duplicar a la persona
  const [identificacion, setIdentificacion] = useState<ResultadoIdentificacion | null>(null)
  // Resultado de la consulta al CNE al salir del campo cedula (solo en altas)
  const [avisoCne, setAvisoCne] = useState<{ encontrado: boolean; texto: string } | null>(null)
  const [consultandoCne, setConsultandoCne] = useState(false)
  // Nombres y apellidos que dio el CNE para la cédula escrita: no se pueden
  // cambiar a mano (04/12). Al cambiar la cédula se sueltan y se vuelve a consultar.
  const [nombresCne, setNombresCne] = useState<{ cedula: string; nombre: string; apellido: string } | null>(null)
  // Persona autorizada: su nombre del CNE al escribir la cédula (15/12)
  const cneAutorizado = useNombresCne(formData.autorizado_cedula, {
    activo: modalAbierto && formData.autorizado_cedula !== (socioSeleccionado?.autorizado_cedula ?? ''),
    alEncontrar: (datos) =>
      setFormData((f) => ({ ...f, autorizado_nombre: `${datos.nombres} ${datos.apellidos}`.toUpperCase() })),
  })
  // Lo que se lleno solo (CNE o ficha de la persona) y con que cedula. Si el
  // operador corrige la cedula, eso se borra y se vuelve a consultar: antes se
  // quedaban los nombres de la primera cedula (observacion del 07/11). Lo que
  // el operador escribio a mano no se toca.
  const autollenado = useRef<{ cedula: string; campos: Partial<Record<CampoAutollenado, string>> }>({
    cedula: '',
    campos: {},
  })
  const [searchParams, setSearchParams] = useSearchParams()
  const alEnter = useEnterNavigation()
  const navigate = useNavigate()
  
  // Estados de paginación
  const [paginaActual, setPaginaActual] = useState(1)
  const [totalPaginas, setTotalPaginas] = useState(1)
  const [totalRegistros, setTotalRegistros] = useState(0)
  const [registrosPorPagina, setRegistrosPorPagina] = useState(20)
  
  // Estados de ordenamiento
  const [sortField, setSortField] = useState<string>('codigo_socio')
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc')
  
  // Estadísticas del backend
  const [estadisticasBackend, setEstadisticasBackend] = useState<Estadisticas | null>(null)

  // Cargar estadísticas (una sola vez al montar)
  useEffect(() => {
    const cargarEstadisticas = async () => {
      try {
        const response = await sociosService.obtenerEstadisticasSocios()
        if (response.success) {
          setEstadisticasBackend({
            totalSocios: response.data.totalSocios,
            sociosActivos: response.data.sociosActivos,
            sociosRetirados: response.data.sociosRetirados,
          })
        }
      } catch (err) {
        console.warn('No se pudieron cargar las estadísticas:', err)
      }
    }
    
    // Cargar ubicaciones (opcional)
    const cargarUbicaciones = async () => {
      try {
        const ubicacionesResponse = await sociosService.obtenerUbicaciones()
        if (ubicacionesResponse.success) {
          setUbicaciones(ubicacionesResponse.data)
        }
      } catch (ubicError) {
        console.warn('No se pudieron cargar las ubicaciones (permisos insuficientes):', ubicError)
      }
    }
    
    void cargarEstadisticas()
    void cargarUbicaciones()
  }, [])
  
  // Cargar socios cuando cambian los filtros o la página
  useEffect(() => {
    const cargarSocios = async () => {
      setLoading(true)
      
      try {
        const sociosResponse = await sociosService.obtenerSocios({
          page: paginaActual,
          limit: registrosPorPagina,
          search: busqueda || undefined,
          estado: filtroEstado || undefined,
          ubicacion_id: filtroUbicacion ? Number(filtroUbicacion) : undefined,
          es_delegado: filtroDelegado || undefined,
          es_trabajador_triunfo: filtroTriunfo || undefined,
        })

        if (sociosResponse.success) {
          setSocios(sociosResponse.data)
          setTotalPaginas(sociosResponse.meta.totalPages)
          setTotalRegistros(sociosResponse.meta.total)
        }
      } catch (err) {
        console.error('Error cargando socios:', err)
      } finally {
        setLoading(false)
      }
    }

    void cargarSocios()
  }, [paginaActual, busqueda, filtroEstado, filtroUbicacion, filtroDelegado, filtroTriunfo, registrosPorPagina])

  // Con los datos listos se muestra la vista previa (16/11: toda impresion
  // pasa por la hoja en pantalla); al terminar de imprimir se descarta
  useEffect(() => {
    // Por partes no se descarta: queda abierta en la parte siguiente
    if (!impresion || seImprimePorPartes(impresion.socios.length)) return
    const limpiar = () => setImpresion(null)
    window.addEventListener('afterprint', limpiar)
    return () => window.removeEventListener('afterprint', limpiar)
  }, [impresion])

  const imprimir = async (soloDelegados: boolean) => {
    setErrorImpresion('')
    setPreparandoImpresion(soloDelegados ? 'delegados' : 'listado')
    try {
      const respuesta = await sociosService.obtenerSociosParaImprimir({
        search: busqueda || undefined,
        estado: filtroEstado || undefined,
        ubicacion_id: filtroUbicacion ? Number(filtroUbicacion) : undefined,
        es_delegado: soloDelegados || filtroDelegado || undefined,
        es_trabajador_triunfo: filtroTriunfo || undefined,
      })
      if (respuesta.data.length === 0) {
        setErrorImpresion(soloDelegados ? 'No hay delegados con los filtros actuales.' : 'No hay socios con los filtros actuales.')
        return
      }
      setImpresion({ soloDelegados, socios: respuesta.data })
    } catch (err) {
      setErrorImpresion(getErrorMessage(err) || 'No se pudo preparar el listado para imprimir.')
    } finally {
      setPreparandoImpresion(null)
    }
  }

  // Usar estadísticas del backend o calcular locales como fallback
  const estadisticas = useMemo<Estadisticas>(() => {
    if (estadisticasBackend) {
      return estadisticasBackend
    }
    
    // Fallback: Mostrar solo el total de la página actual si no hay estadísticas del backend
    // No calculamos activos/retirados porque solo tenemos los de la página actual
    return {
      totalSocios: totalRegistros || socios.length,
      sociosActivos: 0, // Se mostrará cuando cargue del backend
      sociosRetirados: 0, // Se mostrará cuando cargue del backend
    }
  }, [socios, estadisticasBackend, totalRegistros])

  const sociosFiltrados = useMemo(() => {
    let resultado = socios.filter((socio) => {
      const matchBusqueda =
        !busqueda ||
        socio.codigo_socio.toLowerCase().includes(busqueda.toLowerCase()) ||
        socio.cedula.includes(busqueda) ||
        socio.nombre.toLowerCase().includes(busqueda.toLowerCase()) ||
        socio.apellido.toLowerCase().includes(busqueda.toLowerCase()) ||
        (socio.telefono ?? '').includes(busqueda)

      const matchEstado = !filtroEstado || socio.estado === filtroEstado
      const matchUbicacion = !filtroUbicacion || socio.ubicacion_id === Number(filtroUbicacion)
      const matchDelegado = !filtroDelegado || socio.es_delegado
      const matchTriunfo = !filtroTriunfo || Boolean(socio.es_trabajador_triunfo)

      return matchBusqueda && matchEstado && matchUbicacion && matchDelegado && matchTriunfo
    })

    // Aplicar ordenamiento
    resultado.sort((a, b) => {
      let compareA: any = a[sortField as keyof Socio]
      let compareB: any = b[sortField as keyof Socio]

      // Manejar campos anidados
      if (sortField === 'ubicacion') {
        compareA = a.ubicacion?.direccion ?? ''
        compareB = b.ubicacion?.direccion ?? ''
      }

      // Manejar valores nulos
      if (compareA === null || compareA === undefined) compareA = ''
      if (compareB === null || compareB === undefined) compareB = ''

      // Comparación
      if (typeof compareA === 'string') {
        compareA = compareA.toLowerCase()
        compareB = compareB.toLowerCase()
      }

      if (compareA < compareB) return sortOrder === 'asc' ? -1 : 1
      if (compareA > compareB) return sortOrder === 'asc' ? 1 : -1
      return 0
    })

    return resultado
  }, [socios, busqueda, filtroEstado, filtroUbicacion, filtroDelegado, filtroTriunfo, sortField, sortOrder])

  // Función para manejar el ordenamiento
  const handleSort = (field: string) => {
    if (sortField === field) {
      // Alternar entre asc y desc
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc')
    } else {
      // Nuevo campo, empezar con asc
      setSortField(field)
      setSortOrder('asc')
    }
  }

  const cargarSocios = async () => {
    setLoading(true)

    try {
      const sociosResponse = await sociosService.obtenerSocios({
        page: paginaActual,
        limit: registrosPorPagina,
        search: busqueda || undefined,
        estado: filtroEstado || undefined,
        ubicacion_id: filtroUbicacion ? Number(filtroUbicacion) : undefined,
        es_delegado: filtroDelegado || undefined,
        es_trabajador_triunfo: filtroTriunfo || undefined,
      })

      if (sociosResponse.success) {
        setSocios(sociosResponse.data)
        setTotalPaginas(sociosResponse.meta.totalPages)
        setTotalRegistros(sociosResponse.meta.total)
      }
    } catch (err) {
      console.error('Error cargando socios:', err)
    } finally {
      setLoading(false)
    }
  }

  const getEstadoBadge = (estado: Socio['estado']) => {
    const config = {
      activo: {
        icon: CheckCircle2,
        cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        txt: 'Activo',
      },
      // Por atraso: los dias de suspension corren aunque pague antes
      suspendido: {
        icon: AlertCircle,
        cls: 'bg-amber-50 text-amber-700 border-amber-200',
        txt: 'Suspendido',
      },
      retirado: {
        icon: UserX,
        cls: 'bg-red-50 text-red-700 border-red-200',
        txt: 'Retirado',
      },
      invalido: {
        icon: AlertCircle,
        cls: 'bg-purple-50 text-purple-700 border-purple-200',
        txt: 'Inválido',
      },
    }[estado]

    const Icon = config.icon
    return (
      <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium ${config.cls}`}>
        <Icon className="h-3.5 w-3.5" />
        {config.txt}
      </span>
    )
  }

  const abrirModalNuevo = (cedula = '') => {
    autollenado.current = { cedula: '', campos: {} }
    setNombresCne(null)
    setModoEdicion(false)
    setSocioSeleccionado(null)
    setFormData({ ...emptyForm(), cedula })
    setTipoSocio('sector')
    setIdentificacion(null)
    setAvisoCne(null)
    setFotoPreview(null)
    setErrorFormulario('')
    setExpedienteOcupado(null)
    setModalAbierto(true)
  }

  const abrirModalEditar = (socio: Socio) => {
    setModoEdicion(true)
    setNombresCne(null)
    setAvisoCne(null)
    setSocioSeleccionado(socio)
    setFormData({
      codigo_socio: socio.codigo_socio,
      cedula: socio.cedula,
      nombre: socio.nombre,
      apellido: socio.apellido,
      sexo: socio.sexo ?? '',
      fecha_nacimiento: normalizarFechaParaInput(socio.fecha_nacimiento),
      direccion: socio.direccion ?? '',
      telefono: socio.telefono ?? '',
      email: socio.email ?? '',
      fecha_inscripcion: normalizarFechaParaInput(socio.fecha_inscripcion),
      ubicacion_id: socio.ubicacion_id,
      autorizado_nombre: socio.autorizado_nombre ?? '',
      autorizado_cedula: socio.autorizado_cedula ?? '',
      es_delegado: socio.es_delegado ?? false,
      es_trabajador_triunfo: socio.es_trabajador_triunfo ?? false,
      fecha_ingreso_trabajo: normalizarFechaParaInput(socio.fecha_ingreso_trabajo),
      aval_retiro_usd: Number(socio.aval_retiro_usd ?? 0) > 0 ? String(Number(socio.aval_retiro_usd)) : '',
      // Solo la observacion; las lineas del sistema se reponen al guardar
      notas: notasDeOficina(socio.notas),
      foto: socio.foto ?? undefined,
    })
    setTipoSocio(ubicaciones.find((u) => u.id === socio.ubicacion_id)?.tipo ?? 'sector')
    setFotoPreview(socio.foto)
    setErrorFormulario('')
    setExpedienteOcupado(null)
    setModalAbierto(true)
  }

  // Marcar o desmarcar al trabajador de El Triunfo sin abrir el formulario
  const [guardandoTriunfo, setGuardandoTriunfo] = useState(false)
  const cambiarTrabajadorTriunfo = async (socio: Socio, valor: boolean) => {
    // Al quitar la marca sale del fondo con todos sus familiares (20/11): se
    // avisa antes, porque la lista del fondo se da de baja completa
    if (!valor) {
      const cuantos = familiaresFondo?.socioId === socio.id ? familiaresFondo.lista.length : null
      const familiares =
        cuantos === null
          ? ' y los familiares que tenga registrados ahí'
          : cuantos > 0
            ? ` junto con sus ${cuantos} familiar(es) registrados ahí`
            : ''
      const ok = window.confirm(
        `Al quitar la marca, ${socio.apellido}, ${socio.nombre} sale del fondo de trabajadores${familiares}.\n\n` +
          'Funeraria y salud no cambian. ¿Continuar?'
      )
      if (!ok) return
    }
    setGuardandoTriunfo(true)
    try {
      // Sin socios:update (el cajero) se usa el endpoint que sólo marca
      if (valor && !puedeModificar) {
        await sociosService.marcarTrabajadorTriunfo(socio.id)
      } else {
        await sociosService.actualizarSocio(socio.id, { es_trabajador_triunfo: valor })
      }
      const marcar = (s: Socio) => (s.id === socio.id ? { ...s, es_trabajador_triunfo: valor } : s)
      setSocios((lista) => lista.map(marcar))
      setSocioDetalle((actual) => (actual ? marcar(actual) : actual))
      // Sin la marca, el servidor ya dio de baja a los familiares del fondo
      setFamiliaresFondo((f) =>
        f && f.socioId === socio.id ? { ...f, esTrabajador: valor, lista: valor ? f.lista : [] } : f
      )
    } catch (err) {
      window.alert(getErrorMessage(err) || 'No se pudo guardar el cambio')
    } finally {
      setGuardandoTriunfo(false)
    }
  }

  const abrirModalDetalle = (socio: Socio) => {
    setMenuAbiertoId(null)
    setSocioDetalle(socio)
    setBeneficiariosPorServicio(null)
    setRetiroDetalle(null)
    setFamiliaresFondo(null)
    setModalDetalleAbierto(true)
    if (hasPermission('fondo', 'read')) {
      fondoService
        .obtenerBeneficiarios(socio.id)
        .then((lista) =>
          setFamiliaresFondo({
            socioId: socio.id,
            lista,
            esTrabajador: Boolean(socio.es_trabajador_triunfo),
          })
        )
        .catch(() => {
          // Sin fondo visible no se muestra la sección
        })
    }
    // Los beneficiarios de funeraria y de salud se cuentan aparte: el listado
    // sólo trae el total
    sociosService
      .obtenerSocioPorId(socio.id)
      .then((r) => {
        const datos = r.data as {
          beneficiarios_por_servicio?: { funeraria: BeneficiariosDeServicio; salud: BeneficiariosDeServicio }
          retiro?: { fecha: string | null; motivo: string | null } | null
        }
        const conteo = datos.beneficiarios_por_servicio
        if (conteo) setBeneficiariosPorServicio({ socioId: socio.id, ...conteo })
        if (datos.retiro) setRetiroDetalle({ socioId: socio.id, ...datos.retiro })
      })
      .catch(() => {
        // Si falla queda el total del listado
      })
  }

  const abrirModalRetiro = (socio: Socio) => {
    setMenuAbiertoId(null)
    setSocioParaRetiro(socio)
    setFormRetiro({
      fecha_retiro: getFechaHoy(),
      motivo_retiro: '',
    })
    setErrorRetiro('')
    setModalRetiroAbierto(true)
  }

  // Expedientes de la cedula consultada en el alta
  const expedientesDeCedula = identificacion
    ? identificacion.persona?.socios ?? identificacion.socios_sin_persona
    : []
  /** Expediente vigente en el mismo tipo de lugar: con el, el alta se rechaza */
  const expedienteQueOcupa = expedientesDeCedula.find(
    (e) => (e.estado === 'activo' || e.estado === 'suspendido') && (e.ubicacion?.tipo ?? 'sector') === tipoSocio
  )
  const soloRetirados =
    expedientesDeCedula.length > 0 &&
    expedientesDeCedula.every((e) => e.estado === 'retirado' || e.estado === 'invalido') &&
    (identificacion?.persona?.trabajadores ?? []).every((t) => t.estado === 'retirado')

  const actualizarCampo = (campo: keyof SocioFormData, valor: string | boolean | number | null) => {
    setFormData((prev) => ({ ...prev, [campo]: valor }))
  }

  /**
   * Llena con datos de la cedula consultada: los de la persona ya registrada o
   * los del CNE. Pisan lo que hubiera (04/12): si el formulario ya estaba lleno
   * y se cambia la cedula, tienen que quedar los datos del socio correcto.
   */
  const autollenar = (cedula: string, valores: Partial<Record<CampoAutollenado, string>>) => {
    setFormData((prev) => {
      // Si la cedula cambio mientras se consultaba, no se pisa nada
      if (validarCedula(prev.cedula).cedula !== cedula) return prev
      const previo = autollenado.current.cedula === cedula ? autollenado.current.campos : {}
      const campos: Partial<Record<CampoAutollenado, string>> = { ...previo }
      const siguiente = { ...prev }
      for (const [campo, valor] of Object.entries(valores) as [CampoAutollenado, string][]) {
        if (!valor) continue
        siguiente[campo] = valor
        campos[campo] = valor
      }
      autollenado.current = { cedula, campos }
      return siguiente
    })
  }

  /** Al corregir la cedula se quita lo que habia llenado la anterior */
  const cambiarCedula = (valor: string) => {
    const { campos } = autollenado.current
    autollenado.current = { cedula: '', campos: {} }
    setNombresCne(null)
    setFormData((prev) => {
      const siguiente = { ...prev, cedula: valor }
      for (const [campo, puesto] of Object.entries(campos) as [CampoAutollenado, string][]) {
        if (prev[campo] === puesto) siguiente[campo] = ''
      }
      return siguiente
    })
  }

  /**
   * En un alta, al salir del campo cedula: si la persona ya existe se completan
   * los campos vacios con sus datos y se muestra que expedientes tiene. Sin
   * permiso de personas (403) el formulario sigue funcionando como antes.
   */
  const consultarCedula = async (cedula = formData.cedula) => {
    // Al editar (04/12): con otra cedula se traen sus nombres del CNE, para que
    // no quede una cedula con los nombres de otra persona
    if (modoEdicion) {
      const revision = validarCedula(cedula)
      if (revision.valida && cedula !== socioSeleccionado?.cedula) void consultarCne(revision.cedula)
      return
    }
    const revision = validarCedula(cedula)
    if (!revision.valida) {
      setIdentificacion(null)
      setAvisoCne(null)
      return
    }
    let yaRegistrada = false
    try {
      const r = await personasService.buscarPorIdentificacion(revision.cedula)
      setIdentificacion(r.data)
      const persona = r.data.persona
      yaRegistrada = !!persona
      if (persona) {
        autollenar(revision.cedula, {
          nombre: persona.nombres,
          apellido: persona.apellidos,
          sexo: persona.sexo ?? '',
          fecha_nacimiento: persona.fecha_nacimiento?.slice(0, 10) ?? '',
          telefono: persona.telefono ?? '',
          email: persona.email ?? '',
          direccion: persona.direccion ?? '',
        })
      }
    } catch {
      setIdentificacion(null)
    }

    // Persona nueva: nombres y apellidos del CNE. Solo llena lo que este vacio,
    // y si el servicio falla se sigue a mano, como siempre.
    if (!yaRegistrada) void consultarCne(revision.cedula)
  }

  const consultarCne = async (cedula: string) => {
    setConsultandoCne(true)
    setAvisoCne(null)
    try {
      const r = await sociosService.consultarCne(cedula)
      if (!r.data.disponible) return
      const datos = r.data.datos
      if (!datos) {
        setAvisoCne({ encontrado: false, texto: 'La cédula no aparece en el CNE: escriba los datos a mano.' })
        return
      }
      autollenar(cedula, { nombre: datos.nombres, apellido: datos.apellidos })
      setNombresCne({ cedula, nombre: datos.nombres, apellido: datos.apellidos })
      setAvisoCne({
        encontrado: true,
        texto: `Datos del CNE: ${datos.nombres} ${datos.apellidos}${datos.estado ? ` · ${datos.estado}` : ''}. Nombres y apellidos no se pueden cambiar.`,
      })
    } catch {
      // Sin aviso: el alta sigue a mano
    } finally {
      setConsultandoCne(false)
    }
  }

  // "Inscribir como ahorrista" desde la ficha del trabajador llega con ?nuevo=1&cedula=
  useEffect(() => {
    if (searchParams.get('nuevo') !== '1') return
    const cedula = searchParams.get('cedula') ?? ''
    abrirModalNuevo(cedula)
    void consultarCedula(cedula)
    setSearchParams({}, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])

  const manejarCambioFoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const entrada = e.target
    const archivo = entrada.files?.[0]
    // Limpiar para que se pueda volver a elegir el mismo archivo
    entrada.value = ''
    if (!archivo) {
      return
    }

    if (!archivo.type.startsWith('image/')) {
      setErrorFormulario('El archivo debe ser una imagen (JPG o PNG)')
      return
    }

    if (archivo.size > 10 * 1024 * 1024) {
      setErrorFormulario('La imagen debe pesar menos de 10 MB')
      return
    }

    // Se reduce antes de guardarla (ver utils/imagen.ts): así entra en el
    // límite del servidor aunque venga directo de la cámara del teléfono
    try {
      const base64 = await prepararFoto(archivo)
      setFormData((prev) => ({ ...prev, foto: base64 }))
      setFotoPreview(base64)
      setErrorFormulario('')
    } catch (err) {
      setErrorFormulario(err instanceof Error ? err.message : 'No se pudo cargar la imagen')
    }
  }

  const eliminarFoto = () => {
    setFormData((prev) => ({ ...prev, foto: undefined }))
    setFotoPreview(null)
  }

  const validarFormulario = (): boolean => {
    if (!formData.codigo_socio.trim()) {
      setErrorFormulario('El expediente (codigo de socio) es obligatorio.')
      return false
    }

    if (!formData.cedula.trim()) {
      setErrorFormulario('La cedula es obligatoria.')
      return false
    }

    // Mismo validador que usa el backend: acepta "V-12.345.678" y normaliza
    const revision = validarCedula(formData.cedula)
    if (!revision.valida) {
      setErrorFormulario(revision.error ?? 'Cedula invalida.')
      return false
    }

    if (!formData.telefono.trim()) {
      setErrorFormulario('El telefono es obligatorio para el listado principal.')
      return false
    }

    if (!formData.nombre.trim() || !formData.apellido.trim()) {
      setErrorFormulario('Nombre y apellido son obligatorios.')
      return false
    }

    if (!formData.ubicacion_id) {
      setErrorFormulario(tipoSocio === 'feria' ? 'Seleccione la feria del socio.' : 'Seleccione el sector del socio.')
      return false
    }

    setErrorFormulario('')
    return true
  }

  /**
   * Al salir del campo Expediente de un socio nuevo se avisa enseguida si ya
   * existe, antes de llenar todo lo demas. Si la consulta falla no se dice
   * nada: al guardar, el servidor lo vuelve a revisar.
   */
  const revisarExpediente = async () => {
    const codigo = formData.codigo_socio.trim()
    if (modoEdicion || !codigo) return
    try {
      const respuesta = await sociosService.buscarSocioPorExpediente(codigo)
      const s = respuesta.data
      if (s) {
        setExpedienteOcupado(
          `El expediente ${s.codigo_socio} ya está registrado a nombre de ` +
            `${s.apellido}, ${s.nombre} (C.I. ${s.cedula}, ${s.estado}).`
        )
      }
    } catch {
      // 404: el expediente esta libre
    }
  }

  const guardarSocio = async () => {
    if (!validarFormulario()) {
      return
    }

    try {
      // Se envia normalizada para que "V-12.345.678" y "12345678" no convivan
      const { aval_retiro_usd: avalEscrito, fecha_ingreso_trabajo: ingresoTrabajo, ...resto } = formData
      const datos = {
        ...resto,
        // La fecha de ingreso al trabajo va sólo con la marca de trabajador
        fecha_ingreso_trabajo: formData.es_trabajador_triunfo ? ingresoTrabajo || null : null,
        // El aval de retiro se manda sólo al editar a un trabajador del Triunfo
        ...(modoEdicion && formData.es_trabajador_triunfo
          ? { aval_retiro_usd: parseFloat(avalEscrito) || 0 }
          : {}),
        cedula: validarCedula(formData.cedula).cedula,
        notas:
          modoEdicion && socioSeleccionado
            ? unirConLineasDelSistema(formData.notas, socioSeleccionado.notas)
            : formData.notas,
      }

      const respuesta =
        modoEdicion && socioSeleccionado
          ? await sociosService.actualizarSocio(socioSeleccionado.id, datos)
          : await sociosService.crearSocio(datos)

      // Se guardo, pero hay algo que quien atiende tiene que saber
      if (respuesta.advertencias?.length) {
        window.alert(`Socio guardado.\n\n${respuesta.advertencias.join('\n\n')}`)
      }
      
      setModalAbierto(false)
      await cargarSocios()
    } catch (error) {
      console.error('Error guardando socio:', error)
      if (getErrorCode(error) === 'CODIGO_DUPLICADO') {
        setExpedienteOcupado(getErrorMessage(error))
        return
      }
      // El backend explica el motivo (cedula duplicada, invalida, expediente en uso)
      setErrorFormulario(getErrorMessage(error) || 'Error al guardar el socio. Por favor, intente nuevamente.')
    }
  }

  const confirmarRetiro = async () => {
    if (!socioParaRetiro) {
      return
    }

    if (!formRetiro.motivo_retiro) {
      setErrorRetiro('Seleccione el motivo del retiro')
      return
    }

    setProcesandoRetiro(true)
    setErrorRetiro('')

    try {
      const response = await sociosService.retirarSocio(socioParaRetiro.id, {
        fecha_retiro: formRetiro.fecha_retiro,
        motivo_retiro: formRetiro.motivo_retiro,
        descontar_multa: true,
      })

      if (!response.success) {
        throw new Error('No fue posible retirar el socio')
      }
      // Multa descontada, multa pendiente o ahorro por devolver
      if (response.advertencias?.length) window.alert(response.advertencias.join('\n'))

      setModalRetiroAbierto(false)
      setSocioParaRetiro(null)
      await cargarSocios()
    } catch (err) {
      // El motivo real del servidor (préstamo vigente, saldo, etc.)
      const mensaje = getErrorMessage(err) || 'Error al retirar el socio'
      setErrorRetiro(mensaje)
    } finally {
      setProcesandoRetiro(false)
    }
  }

  const descripcionMotivoRetiro =
    MOTIVOS_RETIRO.find((motivo) => motivo.value === formRetiro.motivo_retiro)?.descripcion ?? ''

  const nombreFeria = (ubicacion: Ubicacion): string =>
    ubicacion.direccion || ubicacion.nombre || ubicacion.codigo

  const filtrosImpresion = [
    { label: 'Búsqueda', value: busqueda || 'Sin búsqueda' },
    { label: 'Estado', value: filtroEstado || 'Todos los estados' },
    {
      label: 'Sector o feria',
      value: filtroUbicacion
        ? (() => {
            const feria = ubicaciones.find((u) => String(u.id) === filtroUbicacion)
            return feria ? nombreFeria(feria) : 'Todos los sectores y ferias'
          })()
        : 'Todos los sectores y ferias',
    },
    {
      label: 'Delegados',
      value: impresion?.soloDelegados || filtroDelegado ? 'Sólo delegados' : 'Todos',
    },
    ...(filtroTriunfo ? [{ label: 'Trabajadores', value: 'Sólo trabajadores de El Triunfo' }] : []),
  ]

  // Se imprime lo que trajo `imprimir` (todos los del filtro); la página en
  // pantalla sólo hasta que se pide
  const sociosAImprimir = impresion?.socios ?? sociosFiltrados
  const filasImpresion = sociosAImprimir.map((socio) => [
    socio.codigo_socio,
    socio.cedula,
    `${socio.apellido}, ${socio.nombre}`,
    socio.telefono ?? 'Sin teléfono',
    formatearFecha(socio.fecha_inscripcion),
    socio.estado,
    socio.ubicacion ? nombreFeria(socio.ubicacion as Ubicacion) : 'Sin sector ni feria',
    socio.es_delegado ? 'Sí' : 'No',
    socio.es_trabajador_triunfo ? 'Sí' : 'No',
  ])

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-primary-100 bg-[linear-gradient(135deg,rgba(255,107,28,0.08),rgba(58,122,44,0.06))] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-semibold text-neutral-900">Socios y Ferias</h1>
            <p className="mt-1 text-sm text-neutral-600">
              Gestion centralizada de expediente, cedula, telefono y ubicacion de feria.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => { setBusqueda(''); setFiltroEstado(''); setFiltroUbicacion(''); setFiltroDelegado(false); setFiltroTriunfo(false); setPaginaActual(1) }}>
              Limpiar filtros
            </Button>
            <Button variant="secondary" onClick={() => void imprimir(false)} disabled={preparandoImpresion !== null}>
              <Download className="h-4 w-4" />
              {preparandoImpresion === 'listado' ? 'Preparando...' : 'Imprimir listado'}
            </Button>
            <Button variant="secondary" onClick={() => void imprimir(true)} disabled={preparandoImpresion !== null}>
              <Download className="h-4 w-4" />
              {preparandoImpresion === 'delegados' ? 'Preparando...' : 'Imprimir delegados'}
            </Button>
            {puedeCrear && (
              <Button onClick={() => abrirModalNuevo()}>
                <Plus className="h-4 w-4" />
                Nuevo socio
              </Button>
            )}
          </div>
        </div>
      </section>

      {errorImpresion && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {errorImpresion}
        </div>
      )}

      <PrintableListado
        vistaPrevia={impresion !== null}
        onCerrarVistaPrevia={() => setImpresion(null)}
        titulo={impresion?.soloDelegados ? 'Listado de Delegados' : 'Listado de Socios y Ferias'}
        subtitulo="Reporte generado con los filtros actuales del módulo de socios"
        filtros={filtrosImpresion}
        resumenes={[
          { label: impresion?.soloDelegados ? 'Delegados' : 'Socios en el listado', value: String(sociosAImprimir.length) },
          { label: 'Total sistema', value: String(estadisticas.totalSocios) },
          { label: 'Activos', value: String(estadisticas.sociosActivos) },
          { label: 'Retirados', value: String(estadisticas.sociosRetirados) },
        ]}
        columnas={['Expediente', 'Cédula', 'Socio', 'Teléfono', 'Fecha ingreso', 'Estado', 'Sector o feria', 'Delegado', 'Trab. El Triunfo']}
        columnasMayusculas={['Socio']}
        filas={filasImpresion}
      />

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Card className="border-primary-100">
          <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Total socios</p>
          <p className="mt-2 text-3xl font-semibold text-neutral-900">{estadisticas.totalSocios}</p>
          <p className="mt-1 text-sm text-neutral-500">Registros en sistema</p>
        </Card>

        <Card className="border-emerald-200 bg-emerald-50/40">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">Activos</p>
          <p className="mt-2 text-3xl font-semibold text-emerald-700">{estadisticas.sociosActivos}</p>
          <p className="mt-1 text-sm text-emerald-700/80">Al dia en pagos</p>
        </Card>

        <Card className="border-red-200 bg-red-50/40">
          <p className="text-xs font-semibold uppercase tracking-wider text-red-700">Retirados</p>
          <p className="mt-2 text-3xl font-semibold text-red-700">{estadisticas.sociosRetirados}</p>
          <p className="mt-1 text-sm text-red-700/80">Estado historico</p>
        </Card>
      </section>

      <section className="grid grid-cols-1 gap-5">
        <div className="space-y-4">
          <Card className="border-neutral-200">
            {/* Fila 1: buscador y selectores, todos de la misma altura.
                Fila 2: los filtros de casilla como botones que se encienden. */}
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-12">
                <div className="relative md:col-span-2 lg:col-span-6">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
                  <input
                    value={busqueda}
                    onChange={(e) => { setBusqueda(e.target.value); setPaginaActual(1) }}
                    placeholder="Buscar por expediente, cédula, nombre o teléfono"
                    className="h-11 w-full rounded-xl border border-neutral-200 bg-white pl-10 pr-3 text-sm text-neutral-800 outline-none transition focus:border-primary-400 focus:ring-2 focus:ring-primary-100"
                  />
                </div>

                <div className="relative lg:col-span-3">
                  <Filter className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
                  <select
                    value={filtroEstado}
                    onChange={(e) => { setFiltroEstado(e.target.value); setPaginaActual(1) }}
                    className="h-11 w-full appearance-none truncate rounded-xl border border-neutral-200 bg-white pl-10 pr-9 text-sm text-neutral-800 outline-none transition focus:border-primary-400 focus:ring-2 focus:ring-primary-100"
                  >
                    <option value="">Todos los estados</option>
                    <option value="activo">Activo</option>
                    <option value="suspendido">Suspendido</option>
                    <option value="retirado">Retirado</option>
                    <option value="invalido">Inválido</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
                </div>

                <div className="relative lg:col-span-3">
                  <MapPin className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
                  <select
                    value={filtroUbicacion}
                    onChange={(e) => { setFiltroUbicacion(e.target.value); setPaginaActual(1) }}
                    className="h-11 w-full appearance-none truncate rounded-xl border border-neutral-200 bg-white pl-10 pr-9 text-sm text-neutral-800 outline-none transition focus:border-primary-400 focus:ring-2 focus:ring-primary-100"
                  >
                    <option value="">Todos los sectores y ferias</option>
                    {(['sector', 'feria'] as const).map((tipo) => (
                      <optgroup key={tipo} label={tipo === 'sector' ? 'Sectores' : 'Ferias'}>
                        {ubicaciones.filter((u) => u.tipo === tipo).map((ubicacion) => (
                          <option key={ubicacion.id} value={ubicacion.id}>
                            {nombreFeria(ubicacion)}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label
                  className={`inline-flex h-10 cursor-pointer select-none items-center gap-2.5 whitespace-nowrap rounded-full border px-4 text-sm font-medium transition ${
                    filtroDelegado
                      ? 'border-primary-300 bg-primary-50 text-primary-800'
                      : 'border-neutral-200 bg-white text-neutral-700 hover:border-neutral-300'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={filtroDelegado}
                    onChange={(e) => { setFiltroDelegado(e.target.checked); setPaginaActual(1) }}
                    className="h-4 w-4 rounded border-neutral-300 text-primary-600 focus:ring-primary-200"
                  />
                  Sólo delegados
                </label>

                <label
                  className={`inline-flex h-10 cursor-pointer select-none items-center gap-2.5 whitespace-nowrap rounded-full border px-4 text-sm font-medium transition ${
                    filtroTriunfo
                      ? 'border-amber-300 bg-amber-100 text-amber-900'
                      : 'border-amber-200 bg-amber-50/60 text-amber-900 hover:border-amber-300'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={filtroTriunfo}
                    onChange={(e) => { setFiltroTriunfo(e.target.checked); setPaginaActual(1) }}
                    className="h-4 w-4 rounded border-amber-300 text-amber-600 focus:ring-amber-200"
                  />
                  Sólo trabajadores El Triunfo
                </label>
              </div>
            </div>
          </Card>

          <Card className="overflow-hidden border-neutral-200 p-0">
            <div className="overflow-x-auto">
              <table className="min-w-full">
                <thead className="bg-neutral-50">
                  <tr className="border-b border-neutral-200 text-left text-xs font-semibold uppercase tracking-wider text-neutral-500">
                    <SortableHeader
                      label="Expediente"
                      field="codigo_socio"
                      currentSortField={sortField}
                      currentSortOrder={sortOrder}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Cédula"
                      field="cedula"
                      currentSortField={sortField}
                      currentSortOrder={sortOrder}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Socio"
                      field="apellido"
                      currentSortField={sortField}
                      currentSortOrder={sortOrder}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Teléfono"
                      field="telefono"
                      currentSortField={sortField}
                      currentSortOrder={sortOrder}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Fecha ing"
                      field="fecha_inscripcion"
                      currentSortField={sortField}
                      currentSortOrder={sortOrder}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Estado"
                      field="estado"
                      currentSortField={sortField}
                      currentSortOrder={sortOrder}
                      onSort={handleSort}
                    />
                    <th className="w-12 px-2 py-3 text-right"></th>
                  </tr>
                </thead>
                <tbody>
                  {loading && (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-sm text-neutral-500">
                        Cargando socios...
                      </td>
                    </tr>
                  )}

                  {!loading && sociosFiltrados.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-sm text-neutral-500">
                        No hay socios para los filtros seleccionados.
                      </td>
                    </tr>
                  )}

                  {!loading &&
                    sociosFiltrados.map((socio) => (
                      <tr
                        key={socio.id}
                        // Clic en la fila abre el detalle de una vez (pedido del 15/10);
                        // "Ver detalle" del menú sigue estando
                        onClick={(e) => {
                          // El menú de acciones (y su fondo para cerrarlo) vive dentro de la fila
                          if ((e.target as HTMLElement).closest('button, a, input, select, label, [data-menu-socio]')) return
                          abrirModalDetalle(socio)
                        }}
                        title="Clic para ver el detalle"
                        className="cursor-pointer border-b border-neutral-100 text-sm text-neutral-700 hover:bg-primary-50/40"
                      >
                        <td className="px-4 py-3">
                          <div className="font-mono text-sm font-semibold text-primary-700">{socio.codigo_socio}</div>
                          {socio.es_delegado && (
                            <span className="mt-1 inline-flex rounded-full bg-secondary-100 px-2 py-0.5 text-xs font-semibold text-secondary-800">
                              Delegado
                            </span>
                          )}
                          {socio.trabajador && (
                            <span
                              className="mt-1 ml-1 inline-flex rounded-full bg-purple-50 px-2 py-0.5 text-xs font-semibold text-purple-700"
                              title={`Trabajador de feria ${socio.trabajador.codigo}${socio.trabajador.feria ? `: ${socio.trabajador.feria}` : ''}`}
                            >
                              Trabajador de feria
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-medium text-neutral-900">{socio.cedula}</td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-neutral-900">
                            {socio.apellido}, {socio.nombre}
                          </p>
                          {socio.es_trabajador_triunfo && <DistintivoTrabajadorTriunfo compacto className="my-0.5" />}
                          <p className="text-xs text-neutral-500">{socio.ubicacion?.direccion ?? 'Sin feria'}</p>
                        </td>
                        <td className="px-4 py-3">
                          <div className="inline-flex items-center gap-1.5 text-neutral-700">
                            <Phone className="h-3.5 w-3.5 text-neutral-400" />
                            {socio.telefono ?? 'Sin telefono'}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-neutral-800">{formatearFecha(socio.fecha_inscripcion)}</p>
                        </td>
                        <td className="px-4 py-3">
                          {getEstadoBadge(socio.estado)}
                          {/* Confirmado: se muestra desde y hasta cuando esta suspendido */}
                          {socio.estado === 'suspendido' && socio.suspendido_hasta && (
                            <p className="mt-1 whitespace-nowrap text-xs text-amber-700">
                              {socio.suspendido_desde ? `${formatearFecha(socio.suspendido_desde)} al ` : 'hasta '}
                              {formatearFecha(socio.suspendido_hasta)}
                            </p>
                          )}
                        </td>
                        <td className="px-2 py-3">
                          <div className="relative flex items-center justify-end">
                            <button
                              onClick={(e) => alternarMenu(socio.id, e.currentTarget)}
                              className="rounded-lg p-2 text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-800"
                              title="Acciones"
                            >
                              <MoreVertical className="h-4 w-4" />
                            </button>
                            
                            {menuAbiertoId === socio.id && (
                              <>
                                <div
                                  data-menu-socio
                                  className="fixed inset-0 z-10"
                                  onClick={() => setMenuAbiertoId(null)}
                                />
                                <div
                                  data-menu-socio
                                  className="fixed z-20 w-60 rounded-lg border border-neutral-200 bg-white shadow-lg"
                                  style={posicionMenu}
                                >
                                  <div className="py-1">
                                    <button
                                      onClick={() => {
                                        abrirModalDetalle(socio)
                                      }}
                                      className="flex w-full items-center gap-3 px-4 py-2 text-sm text-neutral-700 transition hover:bg-neutral-50"
                                    >
                                      <Eye className="h-4 w-4 text-neutral-500" />
                                      <span>Ver detalle</span>
                                    </button>
                                    <button
                                      onClick={() => {
                                        setMenuAbiertoId(null)
                                        if (socio.persona_id) navigate(`/ficha/${socio.persona_id}`)
                                      }}
                                      disabled={!socio.persona_id}
                                      title={socio.persona_id ? undefined : 'La cédula de este socio está pendiente de revisión'}
                                      className="flex w-full items-center gap-3 px-4 py-2 text-sm text-neutral-700 transition hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
                                    >
                                      <Contact className="h-4 w-4 text-primary-600" />
                                      <span>Ficha completa</span>
                                    </button>
                                    {puedeRegistrarTrabajador && !socio.trabajador && socio.estado === 'activo' && (
                                      <button
                                        onClick={() => {
                                          setMenuAbiertoId(null)
                                          navigate(`/trabajadores?nuevo=1&cedula=${encodeURIComponent(socio.cedula)}`)
                                        }}
                                        className="flex w-full items-center gap-3 px-4 py-2 text-sm text-neutral-700 transition hover:bg-neutral-50"
                                      >
                                        <HardHat className="h-4 w-4 text-purple-600" />
                                        <span>Registrar como trabajador</span>
                                      </button>
                                    )}
                                    {puedeModificar && (
                                      <button
                                        onClick={() => {
                                          setMenuAbiertoId(null)
                                          abrirModalEditar(socio)
                                        }}
                                        className="flex w-full items-center gap-3 px-4 py-2 text-sm text-neutral-700 transition hover:bg-neutral-50"
                                      >
                                        <Edit2 className="h-4 w-4 text-primary-600" />
                                        <span>Editar socio</span>
                                      </button>
                                    )}
                                    {puedeReactivarRetirado && socio.estado === 'retirado' && (
                                      <>
                                        <div className="my-1 border-t border-neutral-200" />
                                        <button
                                          onClick={() => {
                                            setMenuAbiertoId(null)
                                            setReactivando({ socio, motivo: '', error: '', procesando: false })
                                          }}
                                          className="flex w-full items-center gap-3 px-4 py-2 text-sm text-emerald-700 transition hover:bg-emerald-50"
                                        >
                                          <CheckCircle2 className="h-4 w-4" />
                                          <span>Reactivar socio</span>
                                        </button>
                                      </>
                                    )}
                                    {puedeModificar && socio.estado !== 'retirado' && (
                                      <>
                                        <div className="my-1 border-t border-neutral-200" />
                                        <button
                                          onClick={() => abrirModalRetiro(socio)}
                                          className="flex w-full items-center gap-3 px-4 py-2 text-sm text-red-600 transition hover:bg-red-50"
                                        >
                                          <UserX className="h-4 w-4" />
                                          <span>Retirar socio</span>
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            
            {/* Controles de paginación */}
            {!loading && sociosFiltrados.length > 0 && (
              <div className="flex flex-col gap-3 border-t border-gray-200 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="text-sm text-gray-700">
                    Mostrando {(paginaActual - 1) * registrosPorPagina + 1} a{' '}
                    {Math.min(paginaActual * registrosPorPagina, totalRegistros)} de {totalRegistros} socios
                  </div>
                  <select
                    value={registrosPorPagina}
                    onChange={(e) => {
                      setRegistrosPorPagina(Number(e.target.value))
                      setPaginaActual(1)
                    }}
                    className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-sm outline-none focus:border-primary-400 focus:ring-2 focus:ring-primary-100"
                  >
                    <option value={10}>10</option>
                    <option value={20}>20</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    onClick={() => setPaginaActual(paginaActual - 1)}
                    disabled={paginaActual === 1}
                    variant="secondary"
                    className="flex items-center gap-1"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span className="hidden sm:inline">Anterior</span>
                  </Button>

                  <div className="flex flex-wrap gap-1">
                    {Array.from({ length: Math.min(5, totalPaginas) }, (_, i) => {
                      let pageNum: number
                      if (totalPaginas <= 5) {
                        pageNum = i + 1
                      } else if (paginaActual <= 3) {
                        pageNum = i + 1
                      } else if (paginaActual >= totalPaginas - 2) {
                        pageNum = totalPaginas - 4 + i
                      } else {
                        pageNum = paginaActual - 2 + i
                      }

                      return (
                        <Button
                          key={pageNum}
                          onClick={() => setPaginaActual(pageNum)}
                          variant={paginaActual === pageNum ? 'primary' : 'secondary'}
                          className="w-9 h-9 p-0"
                        >
                          {pageNum}
                        </Button>
                      )
                    })}
                  </div>

                  <Button
                    onClick={() => setPaginaActual(paginaActual + 1)}
                    disabled={paginaActual === totalPaginas}
                    variant="secondary"
                    className="flex items-center gap-1"
                  >
                    <span className="hidden sm:inline">Siguiente</span>
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      </section>

      {/*
        En un telefono el modal ocupa la pantalla completa: con margenes y
        esquinas redondeadas se pierden ~40px de alto y otros tantos de ancho
        que hacen falta para el formulario.
      */}
      {/* Avisos del formulario en ventana emergente, encima del formulario
          (que esta en z-[100]): al pie pasaban desapercibidos (20/11) */}
      {modalAbierto && expedienteOcupado && (
        <AvisoFormulario
          titulo="Expediente ya registrado"
          onCerrar={() => {
            setExpedienteOcupado(null)
            // De vuelta al campo, con el numero seleccionado para corregirlo
            window.setTimeout(() => campoExpediente.current?.select(), 0)
          }}
        >
          <p>{expedienteOcupado}</p>
          <p className="mt-2 text-neutral-500">Indique otro número de expediente para el nuevo socio.</p>
        </AvisoFormulario>
      )}
      {modalAbierto && !expedienteOcupado && errorFormulario && (
        <AvisoFormulario titulo="Revise los datos del socio" onCerrar={() => setErrorFormulario('')}>
          {/* Un renglón por campo mal escrito, como lo arma getErrorMessage */}
          <p className="whitespace-pre-line">{errorFormulario}</p>
        </AvisoFormulario>
      )}

      {modalAbierto && (
        <div className="fixed inset-0 z-[100] m-0 flex items-stretch justify-center bg-neutral-900/40 backdrop-blur-sm sm:items-center sm:p-4">
          <Card
            padding="none"
            className="flex h-full w-full max-w-5xl flex-col overflow-hidden rounded-none border-neutral-200 sm:h-auto sm:max-h-[calc(100vh-2rem)] sm:rounded-2xl"
          >
            {/*
              La cabecera se comprime en movil: el titulo baja de tamano, la
              descripcion se oculta (es de ayuda, no de uso) y "Cerrar" pasa a
              ser un icono. Antes ocupaba una quinta parte de la pantalla y
              empujaba los campos fuera de la vista.
            */}
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 bg-white px-4 py-3 sm:px-6 sm:py-4">
              <div className="min-w-0">
                <h2 className="truncate text-lg font-semibold text-neutral-900 sm:text-2xl">
                  {modoEdicion ? `Editar socio ${socioSeleccionado?.codigo_socio ?? ''}` : 'Nuevo socio'}
                </h2>
                <p className="mt-1 hidden text-sm text-neutral-500 sm:block">
                  Completa los datos principales para que aparezcan en listados de ahorro y reportes.
                </p>
              </div>
              <button
                onClick={() => setModalAbierto(false)}
                aria-label="Cerrar"
                className="flex-shrink-0 rounded-lg border border-neutral-200 p-2 text-neutral-600 transition hover:bg-neutral-50 sm:px-3 sm:py-1.5"
              >
                <X className="h-4 w-4 sm:hidden" />
                <span className="hidden text-sm sm:inline">Cerrar</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5" onKeyDown={alEnter}>
              <div className="grid grid-cols-1 gap-5">
              {/* Fila 1: Datos principales + Foto */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                {/* Datos principales - Ocupa 2 columnas */}
                <div className={`${seccionClass} lg:col-span-2`}>
                  <p className={tituloSeccionClass}>Datos principales</p>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className={labelClass}>
                    <span>Expediente *</span>
                    {/* El cursor arranca aquí: sin esto quedaba en el botón "Nuevo socio" de
                        atrás, y el primer Enter lo volvía a apretar en vez de pasar de campo */}
                    <input
                      autoFocus
                      ref={campoExpediente}
                      value={formData.codigo_socio}
                      onChange={(e) => actualizarCampo('codigo_socio', valorEnMayusculas(e))}
                      onBlur={() => void revisarExpediente()}
                      className={controlClass}
                    />
                  </label>

                  <label className={labelClass}>
                    <span>Cedula *</span>
                    <input
                      value={formData.cedula}
                      onChange={(e) => {
                        cambiarCedula(e.target.value.replace(/\D/g, ''))
                        setIdentificacion(null)
                        setAvisoCne(null)
                      }}
                      onBlur={() => void consultarCedula()}
                      className={controlClass}
                    />
                  </label>

                  {/* Los del CNE no se cambian a mano (04/12) */}
                  <label className={labelClass}>
                    <span>Nombres *{nombresCne && <span className="ml-1 text-xs font-normal text-emerald-700">(CNE)</span>}</span>
                    <input
                      value={formData.nombre}
                      readOnly={!!nombresCne}
                      title={nombresCne ? 'Viene del CNE: no se puede cambiar' : undefined}
                      onChange={(e) => actualizarCampo('nombre', valorEnMayusculas(e))}
                      className={`${controlClass} ${nombresCne ? 'cursor-not-allowed bg-neutral-100 text-neutral-700' : ''}`}
                    />
                  </label>

                  <label className={labelClass}>
                    <span>Apellidos *{nombresCne && <span className="ml-1 text-xs font-normal text-emerald-700">(CNE)</span>}</span>
                    <input
                      value={formData.apellido}
                      readOnly={!!nombresCne}
                      title={nombresCne ? 'Viene del CNE: no se puede cambiar' : undefined}
                      onChange={(e) => actualizarCampo('apellido', valorEnMayusculas(e))}
                      className={`${controlClass} ${nombresCne ? 'cursor-not-allowed bg-neutral-100 text-neutral-700' : ''}`}
                    />
                  </label>

                  <label className={labelClass}>
                    <span>Sexo</span>
                    <select
                      value={formData.sexo}
                      onChange={(e) => actualizarCampo('sexo', e.target.value)}
                      className={selectClass}
                    >
                      <option value="" className="text-neutral-500">Seleccionar...</option>
                      <option value="M" className="py-2">Masculino</option>
                      <option value="F" className="py-2">Femenino</option>
                    </select>
                  </label>

                  <label className={labelClass}>
                    <span>Telefono *</span>
                    <input
                      value={formData.telefono}
                      onChange={(e) => actualizarCampo('telefono', e.target.value)}
                      className={controlClass}
                    />
                  </label>

                  <label className={labelClass}>
                    <span>Correo</span>
                    <input
                      type="email"
                      value={formData.email}
                      onChange={(e) => actualizarCampo('email', e.target.value)}
                      className={controlClass}
                    />
                  </label>

                  <label className={labelClass}>
                    <span>Fecha ingreso</span>
                    <input
                      type="date"
                      value={formData.fecha_inscripcion}
                      onChange={(e) => actualizarCampo('fecha_inscripcion', e.target.value)}
                      className={controlClass}
                    />
                  </label>

                  <label className={labelClass}>
                    <span>Fecha nacimiento</span>
                    <input
                      type="date"
                      value={formData.fecha_nacimiento}
                      onChange={(e) => actualizarCampo('fecha_nacimiento', e.target.value)}
                      className={controlClass}
                    />
                  </label>

                  <label className={`${labelClass} sm:col-span-2`}>
                    <span>Direccion</span>
                    <input
                      value={formData.direccion}
                      onChange={(e) => actualizarCampo('direccion', valorEnMayusculas(e))}
                      className={controlClass}
                    />
                  </label>
                  </div>

                  {(consultandoCne || avisoCne) && (
                    <p
                      className={`rounded-lg border px-3 py-2 text-sm ${
                        consultandoCne
                          ? 'border-neutral-200 bg-neutral-50 text-neutral-600'
                          : avisoCne?.encontrado
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : 'border-amber-200 bg-amber-50 text-amber-900'
                      }`}
                    >
                      {consultandoCne ? 'Consultando la cédula en el CNE...' : avisoCne?.texto}
                    </p>
                  )}

                  {identificacion && !modoEdicion && (identificacion.persona || identificacion.socios_sin_persona.length > 0) && (
                    expedienteQueOcupa ? (
                      // Lo que hace fallar el alta, dicho antes de guardar y con
                      // la salida: un expediente que sigue vigente en el mismo
                      // tipo de lugar. Retirado, no estorba (observacion del 07/11)
                      <div role="alert" className="space-y-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                        <p className="font-medium">
                          Esta cédula ya tiene el expediente {expedienteQueOcupa.codigo_socio}{' '}
                          <strong>{expedienteQueOcupa.estado}</strong> en{' '}
                          {tipoSocio === 'feria' ? 'la feria' : 'el sector'}
                          {expedienteQueOcupa.ubicacion ? ` ${nombreUbicacion(expedienteQueOcupa.ubicacion)}` : ''}.
                        </p>
                        <p>
                          Una cédula solo puede estar en {tipoSocio === 'feria' ? 'una feria' : 'un sector'}. Si la
                          persona se fue, primero retire ese expediente (menú del socio → Retirar socio) y después
                          inscríbala con un expediente nuevo.
                        </p>
                        <p className="text-xs">{resumenExpedientes(identificacion)}</p>
                      </div>
                    ) : (
                      <div className="space-y-1 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2.5 text-sm text-sky-900">
                        <p className="font-medium">
                          {soloRetirados
                            ? 'Esta persona estuvo inscrita y se retiró. Puede inscribirla de nuevo con un expediente nuevo; sus datos anteriores se cargan para revisarlos.'
                            : identificacion.persona
                              ? `Persona ya registrada: ${identificacion.persona.nombres} ${identificacion.persona.apellidos}. Se completan sus datos.`
                              : 'Esta cedula ya tiene expedientes de socio.'}
                        </p>
                        <p>{resumenExpedientes(identificacion)}</p>
                      </div>
                    )
                  )}
                </div>

              {/* Sección de foto - Ocupa 1 columna */}
              <div className={seccionClass}>
                <p className={tituloSeccionClass}>Fotografía del socio</p>
                
                <div className="flex flex-col items-center gap-4">
                  {fotoPreview ? (
                    <div className="relative">
                      <img 
                        src={fotoPreview} 
                        alt="Foto del socio" 
                        className="h-32 w-32 rounded-lg object-cover border-2 border-neutral-200"
                      />
                      <button
                        type="button"
                        onClick={eliminarFoto}
                        className="absolute -right-2 -top-2 rounded-full bg-red-500 p-1 text-on-accent hover:bg-red-600 transition"
                      >
                        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  ) : (
                    <div className="flex h-32 w-32 items-center justify-center rounded-lg border-2 border-dashed border-neutral-300 bg-neutral-100">
                      <svg className="h-12 w-12 text-neutral-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                      </svg>
                    </div>
                  )}
                  
                  <label className="cursor-pointer">
                    <span className="rounded-lg border border-primary-400 bg-primary-50 px-4 py-2 text-sm font-medium text-primary-700 hover:bg-primary-100 transition inline-block">
                      {fotoPreview ? 'Cambiar foto' : 'Seleccionar foto'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => void manejarCambioFoto(e)}
                      className="hidden"
                    />
                  </label>
                  
                  <p className="text-xs text-neutral-500 text-center">
                    Formatos: JPG o PNG, hasta 10 MB. Se ajusta al tamaño de la ficha al cargarla
                  </p>
                </div>
              </div>
              </div>
              </div>

            {/* Fila 2: Control interno - Full width */}
            <div className={seccionClass}>
                <p className={tituloSeccionClass}>Control interno y autorizacion</p>

                {/* Primera pregunta de la seccion y con Si/No a la vista: como
                    casilla al final quedaba escondida (observacion del 16/11) */}
                <div className="rounded-lg border-2 border-amber-300 bg-amber-50 px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-neutral-900">¿Es trabajador de El Triunfo? *</p>
                      <p className="text-xs text-neutral-600">
                        Empleado de la cooperativa: le corresponde el Fondo de Trabajadores. No es lo mismo que
                        trabajador de feria.
                      </p>
                    </div>
                    <div role="radiogroup" aria-label="¿Es trabajador de El Triunfo?" className="flex overflow-hidden rounded-lg border border-amber-300 bg-white">
                      {([
                        [true, 'Sí'],
                        [false, 'No'],
                      ] as const).map(([valor, texto]) => {
                        const elegido = formData.es_trabajador_triunfo === valor
                        return (
                          <button
                            key={texto}
                            type="button"
                            role="radio"
                            aria-checked={elegido}
                            // Independiente del tipo de socio: un trabajador de El
                            // Triunfo tambien puede ser socio de feria (16/11)
                            onClick={() => actualizarCampo('es_trabajador_triunfo', valor)}
                            className={`min-w-[4.5rem] px-4 py-2 text-sm font-semibold transition ${
                              elegido
                                ? valor
                                  ? 'bg-amber-500 text-white'
                                  : 'bg-neutral-700 text-white'
                                : 'text-neutral-600 hover:bg-amber-100'
                            }`}
                          >
                            {texto}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  {/* Desde cuándo trabaja en la cooperativa (29/12) */}
                  {formData.es_trabajador_triunfo && (
                    <label className="mt-3 block text-sm font-medium text-neutral-700">
                      <span className="mb-1 block">Fecha de ingreso como trabajador</span>
                      <input
                        type="date"
                        max={getFechaHoy()}
                        value={formData.fecha_ingreso_trabajo}
                        onChange={(e) => actualizarCampo('fecha_ingreso_trabajo', e.target.value)}
                        className={`${controlClass} max-w-xs`}
                      />
                      <span className="mt-1 block text-xs font-normal text-neutral-600">
                        Desde cuándo trabaja en El Triunfo. No es la fecha de inscripción como socio.
                      </span>
                    </label>
                  )}
                  {/* Aval de retiro: lo que informa contabilidad (04/12) */}
                  {modoEdicion && formData.es_trabajador_triunfo && (
                    <label className="mt-3 block text-sm font-medium text-neutral-700">
                      <span className="mb-1 block">Aval de retiro acumulado (USD)</span>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={formData.aval_retiro_usd}
                        onChange={(e) => actualizarCampo('aval_retiro_usd', e.target.value)}
                        placeholder="Lo que informa contabilidad"
                        className={`${controlClass} max-w-xs`}
                      />
                      <span className="mt-1 block text-xs font-normal text-neutral-600">
                        Sus prestaciones acumuladas. Respaldan préstamos de divisas, efectivo y línea blanca sin fianza.
                      </span>
                    </label>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className={labelClass}>
                    <span>Tipo de socio *</span>
                    <select
                      value={tipoSocio}
                      onChange={(e) => {
                        const tipo = e.target.value as TipoUbicacion
                        setTipoSocio(tipo)
                        // La ubicación elegida deja de valer si es del otro tipo
                        const actual = ubicaciones.find((u) => u.id === formData.ubicacion_id)
                        if (actual && actual.tipo !== tipo) actualizarCampo('ubicacion_id', null)
                      }}
                      className={selectClass}
                    >
                      <option value="sector">Particular: con ahorro</option>
                      <option value="feria">De feria: sólo salud</option>
                    </select>
                  </label>

                  <label className={labelClass}>
                    <span>{tipoSocio === 'feria' ? 'Feria *' : 'Sector *'}</span>
                    <select
                      value={formData.ubicacion_id ?? ''}
                      onChange={(e) =>
                        actualizarCampo('ubicacion_id', e.target.value ? Number(e.target.value) : null)
                      }
                      className={selectClass}
                    >
                      <option value="" className="text-neutral-500">
                        {tipoSocio === 'feria' ? 'Seleccione una feria' : 'Seleccione un sector'}
                      </option>
                      {ubicaciones
                        .filter((u) => u.tipo === tipoSocio && (u.estado !== false || u.id === formData.ubicacion_id))
                        .map((ubicacion) => (
                          <option key={ubicacion.id} value={ubicacion.id} className="py-2">
                            {nombreFeria(ubicacion)}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
                <p className="text-xs text-neutral-500">
                  Una cédula puede estar en un sector y en una feria, pero no en dos sectores ni en dos ferias.
                </p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className={labelClass}>
                    <span>Autorizado</span>
                    <input
                      value={formData.autorizado_nombre}
                      onChange={(e) => actualizarCampo('autorizado_nombre', valorEnMayusculas(e))}
                      className={controlClass}
                    />
                  </label>

                  <label className={labelClass}>
                    <span>Cedula de la persona autorizada</span>
                    <input
                      value={formData.autorizado_cedula}
                      onChange={(e) => actualizarCampo('autorizado_cedula', e.target.value.replace(/\D/g, ''))}
                      className={controlClass}
                    />
                    {cneAutorizado.consultando && <span className="mt-1 block text-xs text-neutral-500">Consultando el CNE…</span>}
                    {cneAutorizado.aviso && <span className={`mt-1 block ${claseAvisoCne(cneAutorizado.aviso)}`}>{cneAutorizado.aviso.texto}</span>}
                  </label>
                </div>

                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-neutral-200 bg-white px-4 py-3 transition hover:border-primary-300">
                  <input
                    type="checkbox"
                    checked={formData.es_delegado}
                    onChange={(e) => actualizarCampo('es_delegado', e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-neutral-300 text-primary-600 focus:ring-primary-500"
                  />
                  <span className="space-y-0.5">
                    <span className="block text-sm font-medium text-neutral-800">Es delegado</span>
                    <span className="block text-xs text-neutral-500">
                      Representa a su feria ante la cooperativa. Se muestra en el listado de socios.
                    </span>
                  </span>
                </label>

                <label className={labelClass}>
                  <span>Observación</span>
                  <textarea
                    value={formData.notas}
                    onChange={(e) => actualizarCampo('notas', valorEnMayusculas(e))}
                    rows={4}
                    className={`${controlClass} resize-y`}
                    placeholder="Observación sobre el socio, si la hay"
                  />
                </label>
              </div>
            </div>

            <div className="border-t border-neutral-200 bg-white px-4 py-3 sm:px-6 sm:py-4">

              {/*
                En movil los botones ocupan el ancho completo y se apilan con
                `flex-col-reverse`, que deja Guardar arriba y Cancelar debajo
                sin alterar el orden del DOM: en escritorio la fila sigue
                siendo Cancelar a la izquierda y Guardar a la derecha.
              */}
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
                <Button
                  variant="ghost"
                  onClick={() => setModalAbierto(false)}
                  className="w-full sm:w-auto"
                >
                  Cancelar
                </Button>
                <Button onClick={guardarSocio} className="w-full sm:w-auto">
                  {modoEdicion ? 'Actualizar socio' : 'Guardar socio'}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}

      {modalRetiroAbierto && socioParaRetiro && (
        <div className="fixed top-0 left-0 right-0 bottom-0 m-0 z-[100] flex items-center justify-center bg-neutral-900/40 p-4 backdrop-blur-sm overflow-y-auto">
          <Card className="w-full max-w-lg border-neutral-200 my-8">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-2xl font-semibold text-neutral-900">Registrar retiro</h2>
                <p className="mt-1 text-sm text-neutral-500">
                  {socioParaRetiro.apellido}, {socioParaRetiro.nombre} - {socioParaRetiro.codigo_socio}
                </p>
              </div>
              <button
                onClick={() => setModalRetiroAbierto(false)}
                className="rounded-lg border border-neutral-200 px-3 py-1.5 text-sm text-neutral-600 transition hover:bg-neutral-50"
              >
                Cerrar
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <label className={labelClass}>
                <span>Fecha del retiro</span>
                <input
                  type="date"
                  value={formRetiro.fecha_retiro}
                  onChange={(e) => setFormRetiro((prev) => ({ ...prev, fecha_retiro: e.target.value }))}
                  className={controlClass}
                />
              </label>

              <label className={labelClass}>
                <span>Motivo</span>
                <select
                  value={formRetiro.motivo_retiro}
                  onChange={(e) =>
                    setFormRetiro((prev) => ({
                      ...prev,
                      motivo_retiro: e.target.value as RetiroSocioFormData['motivo_retiro'],
                    }))
                  }
                  className={selectClass}
                >
                  <option value="">Seleccione un motivo...</option>
                  {MOTIVOS_RETIRO.map((motivo) => (
                    <option key={motivo.value} value={motivo.value}>
                      {motivo.label}
                    </option>
                  ))}
                </select>
              </label>

              {descripcionMotivoRetiro && (
                <p className="rounded-lg bg-neutral-50 px-3 py-2 text-sm text-neutral-600">
                  {descripcionMotivoRetiro}
                </p>
              )}

              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                El retiro cambia el estado del socio a retirado y deja el motivo registrado en el historial.
              </div>

              {errorRetiro && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {errorRetiro}
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" onClick={() => setModalRetiroAbierto(false)} disabled={procesandoRetiro}>
                  Cancelar
                </Button>
                <Button onClick={() => void confirmarRetiro()} disabled={procesandoRetiro}>
                  {procesandoRetiro ? 'Procesando...' : 'Confirmar retiro'}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}

      {modalDetalleAbierto && socioDetalle && (
        <div className="fixed top-0 left-0 right-0 bottom-0 m-0 z-[100] flex items-center justify-center bg-neutral-900/40 p-4 backdrop-blur-sm">
          <Card className="max-h-[92vh] w-full max-w-4xl overflow-y-auto border-neutral-200">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="flex flex-wrap items-center gap-2 text-2xl font-semibold text-neutral-900">
                  Detalle del socio
                  {socioDetalle.es_trabajador_triunfo && <DistintivoTrabajadorTriunfo />}
                </h2>
                <p className="mt-1 text-sm text-neutral-500">
                  Vista de solo lectura sin posibilidad de edición.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {socioDetalle.persona_id && (
                  <button
                    onClick={() => navigate(`/ficha/${socioDetalle.persona_id}`)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-primary-200 px-3 py-1.5 text-sm font-medium text-primary-700 transition hover:bg-primary-50"
                  >
                    <Contact className="h-4 w-4" />
                    Ficha completa
                  </button>
                )}
                <button
                  onClick={() => setModalDetalleAbierto(false)}
                  className="rounded-lg border border-neutral-200 px-3 py-1.5 text-sm text-neutral-600 transition hover:bg-neutral-50"
                >
                  Cerrar
                </button>
              </div>
            </div>

            {/* Foto del socio */}
            {socioDetalle.foto && (
              <div className="mt-4 flex justify-center">
                <div className="rounded-xl border-2 border-neutral-200 bg-white p-2">
                  <img 
                    src={socioDetalle.foto} 
                    alt={`Foto de ${socioDetalle.nombre} ${socioDetalle.apellido}`}
                    className="h-40 w-40 rounded-lg object-cover"
                  />
                </div>
              </div>
            )}

            <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className={seccionClass}>
                <p className={tituloSeccionClass}>Identificación</p>
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Expediente</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold text-neutral-900">{socioDetalle.codigo_socio}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Cédula</dt>
                    <dd className="mt-1 text-sm font-semibold text-neutral-900">{socioDetalle.cedula}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Nombre completo</dt>
                    <dd className="mt-1 text-sm font-semibold text-neutral-900">
                      {socioDetalle.apellido}, {socioDetalle.nombre}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Sexo</dt>
                    <dd className="mt-1 text-sm text-neutral-700">{socioDetalle.sexo || 'Sin dato'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Estado</dt>
                    <dd className="mt-1">{getEstadoBadge(socioDetalle.estado)}</dd>
                  </div>
                  {socioDetalle.estado === 'retirado' && (
                    <div className="sm:col-span-2">
                      <dt className="text-xs uppercase tracking-wider text-neutral-500">Retiro</dt>
                      <dd className="mt-1 text-sm text-neutral-700">
                        {retiroDetalle?.socioId === socioDetalle.id ? (
                          <>
                            <span className="font-medium">
                              {retiroDetalle.fecha ? retiroDetalle.fecha.split('-').reverse().join('/') : 'Sin fecha'}
                            </span>
                            {' · '}
                            {retiroDetalle.motivo || 'Sin motivo registrado'}
                          </>
                        ) : (
                          'Sin dato'
                        )}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Delegado</dt>
                    <dd className="mt-1 text-sm text-neutral-700">{socioDetalle.es_delegado ? 'Sí' : 'No'}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Trabajador de El Triunfo</dt>
                    <dd className="mt-1 flex flex-wrap items-center gap-2 text-sm text-neutral-700">
                      {socioDetalle.es_trabajador_triunfo ? <DistintivoTrabajadorTriunfo /> : 'No'}
                      {(puedeModificar ||
                        (puedeMarcarTrabajador &&
                          !socioDetalle.es_trabajador_triunfo &&
                          socioDetalle.estado !== 'retirado')) && (
                        <button
                          type="button"
                          disabled={guardandoTriunfo}
                          onClick={() => void cambiarTrabajadorTriunfo(socioDetalle, !socioDetalle.es_trabajador_triunfo)}
                          className="text-xs font-medium text-primary-700 underline hover:no-underline disabled:opacity-50"
                        >
                          {socioDetalle.es_trabajador_triunfo ? 'Quitar la marca' : 'Marcar como trabajador'}
                        </button>
                      )}
                    </dd>
                  </div>
                  {socioDetalle.es_trabajador_triunfo && (
                    <div className="sm:col-span-2">
                      <AvalRetiro socioId={socioDetalle.id} version={socioDetalle.aval_retiro_usd} />
                    </div>
                  )}
                </dl>
              </div>

              <div className={seccionClass}>
                <p className={tituloSeccionClass}>Contacto y ubicación</p>
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Teléfono</dt>
                    <dd className="mt-1 text-sm text-neutral-700">{socioDetalle.telefono || 'Sin teléfono'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Correo</dt>
                    <dd className="mt-1 text-sm text-neutral-700">{socioDetalle.email || 'Sin correo'}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">
                      {socioDetalle.ubicacion?.tipo === 'feria' ? 'Feria' : 'Sector'}
                    </dt>
                    <dd className="mt-1 text-sm text-neutral-700">
                      {socioDetalle.ubicacion ? `${socioDetalle.ubicacion.codigo} - ${nombreUbicacion(socioDetalle.ubicacion)}` : 'Sin sector'}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Dirección</dt>
                    <dd className="mt-1 text-sm text-neutral-700">{socioDetalle.direccion || 'Sin dirección'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Fecha ingreso</dt>
                    <dd className="mt-1 text-sm text-neutral-700">{formatearFecha(socioDetalle.fecha_inscripcion)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Fecha nacimiento</dt>
                    <dd className="mt-1 text-sm text-neutral-700">
                      {socioDetalle.fecha_nacimiento ? formatearFecha(socioDetalle.fecha_nacimiento) : 'Sin dato'}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className={seccionClass}>
                <p className={tituloSeccionClass}>Autorización y observación</p>
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Autorizado</dt>
                    <dd className="mt-1 text-sm text-neutral-700">{socioDetalle.autorizado_nombre || 'Sin dato'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Cédula autorizado</dt>
                    <dd className="mt-1 text-sm text-neutral-700">{socioDetalle.autorizado_cedula || 'Sin dato'}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Observación</dt>
                    <dd className="mt-1 whitespace-pre-line text-sm text-neutral-700">{notasDeOficina(socioDetalle.notas) || 'Sin observación'}</dd>
                  </div>
                </dl>
              </div>

              <div className={seccionClass}>
                <p className={tituloSeccionClass}>Relaciones registradas</p>
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Beneficiarios</dt>
                    <dd className="mt-1 text-sm text-neutral-700">
                      {beneficiariosPorServicio?.socioId === socioDetalle.id ? (
                        <>
                          Funeraria: <span className="font-semibold">{beneficiariosPorServicio.funeraria.total}</span>
                          <span className="mx-2 text-neutral-300">·</span>
                          Salud: <span className="font-semibold">{beneficiariosPorServicio.salud.total}</span>
                        </>
                      ) : (
                        socioDetalle._count?.beneficiarios ?? 0
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Cuentas de ahorro</dt>
                    <dd className="mt-1 text-sm text-neutral-700">{socioDetalle._count?.cuentas_ahorro ?? 0}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wider text-neutral-500">Préstamos</dt>
                    <dd className="mt-1 text-sm text-neutral-700">{socioDetalle._count?.prestamos ?? 0}</dd>
                  </div>
                </dl>
              </div>
            </div>

            {/* Beneficiarios del fondo de trabajadores de El Triunfo: se ve
                siempre para el trabajador, aunque no tenga ninguno cargado,
                para que se sepa donde van (observacion del 07/11) */}
            {familiaresFondo?.socioId === socioDetalle.id &&
              (familiaresFondo.lista.length > 0 || familiaresFondo.esTrabajador) && (
              <div className={`mt-4 ${seccionClass}`}>
                <p className={tituloSeccionClass}>
                  Beneficiarios del fondo de trabajadores ({familiaresFondo.lista.length})
                </p>
                {familiaresFondo.lista.length === 0 && (
                  <p className="text-sm text-neutral-500">Sin beneficiarios registrados en el fondo.</p>
                )}
                <ul className="divide-y divide-neutral-100">
                  {familiaresFondo.lista.map((f) => (
                    <li key={f.id} className="flex justify-between gap-2 py-1.5 text-sm">
                      <span className="uppercase text-neutral-800">{f.apellido}, {f.nombre}</span>
                      <span className="text-xs text-neutral-500">
                        {fondoService.PARENTESCOS.find((p) => p.valor === f.parentesco)?.texto}
                        {f.cedula ? ` · C.I. ${f.cedula}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-neutral-500">Se agregan y modifican en Fondo trabajadores → Familiares.</p>
              </div>
            )}

            {/* Beneficiarios clasificados por servicio y estado (confirmado el 23/10) */}
            {beneficiariosPorServicio?.socioId === socioDetalle.id && (
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                {([
                  ['Funeraria', beneficiariosPorServicio.funeraria],
                  ['Salud', beneficiariosPorServicio.salud],
                ] as const).map(([titulo, grupo]) => (
                  <div key={titulo} className={seccionClass}>
                    <p className={tituloSeccionClass}>
                      Beneficiarios de {titulo.toLowerCase()} ({grupo.total})
                    </p>
                    <p className="mb-2 text-xs text-neutral-500">
                      <span className="font-semibold text-emerald-700">{grupo.activos} activos</span>
                      <span className="mx-1.5 text-neutral-300">·</span>
                      <span className="font-semibold text-amber-700">{grupo.suspendidos} suspendidos</span>
                    </p>
                    {grupo.lista.length === 0 ? (
                      <p className="text-sm text-neutral-500">Sin beneficiarios en {titulo.toLowerCase()}</p>
                    ) : (
                      <ul className="divide-y divide-neutral-100">
                        {[...grupo.lista]
                          .sort((a, b) => (a.estado === b.estado ? 0 : a.estado === 'activo' ? -1 : 1))
                          .map((b) => (
                            <li key={b.id} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                              <span className="text-neutral-800 uppercase">
                                {b.nombre}
                                <span className="ml-2 text-xs normal-case text-neutral-500">
                                  {b.parentesco} · C.I. {b.cedula}
                                </span>
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                                  b.estado === 'activo' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                                }`}
                              >
                                {b.estado === 'activo' ? 'Activo' : 'Suspendido'}
                              </span>
                            </li>
                          ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="mt-5 flex justify-end">
              <Button variant="outline" onClick={() => setModalDetalleAbierto(false)}>
                Cerrar
              </Button>
            </div>
          </Card>
        </div>
      )}

      {reactivando && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <Card className="w-full max-w-lg p-6">
            <h2 className="text-lg font-semibold text-neutral-900">Reactivar socio retirado</h2>
            <p className="mt-1 text-sm text-neutral-600">
              {reactivando.socio.apellido}, {reactivando.socio.nombre} · Exp. {reactivando.socio.codigo_socio}
            </p>
            <p className="mt-3 text-sm text-neutral-600">
              Vuelve a estar activo con todos sus beneficios. Escriba los motivos que presentó el socio
              y por qué se aceptan: quedan en su historial.
            </p>
            <textarea
              value={reactivando.motivo}
              onChange={(e) => setReactivando({ ...reactivando, motivo: valorEnMayusculas(e) })}
              rows={4}
              autoFocus
              placeholder="Ej.: no asistió en 2025 y 2026 por enfermedad, presentó informe médico"
              className="mt-3 w-full rounded-xl border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-primary-400 focus:ring-2 focus:ring-primary-100"
            />
            {reactivando.error && <p className="mt-2 text-sm text-red-600">{reactivando.error}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setReactivando(null)} disabled={reactivando.procesando}>
                Cancelar
              </Button>
              <Button
                disabled={reactivando.procesando || reactivando.motivo.trim().length < 10}
                onClick={async () => {
                  setReactivando({ ...reactivando, procesando: true, error: '' })
                  try {
                    await sociosService.reactivarSocioRetirado(reactivando.socio.id, reactivando.motivo.trim())
                    setReactivando(null)
                    await cargarSocios()
                  } catch (err) {
                    setReactivando({
                      ...reactivando,
                      procesando: false,
                      error: getErrorMessage(err) || 'No se pudo reactivar el socio',
                    })
                  }
                }}
              >
                {reactivando.procesando ? 'Reactivando...' : 'Reactivar'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
