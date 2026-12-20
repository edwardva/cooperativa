/**
 * ============================================
 * PAGE: COLECTA
 * ============================================
 * Rediseno del modulo de colecta del sistema viejo.
 *
 * Sistema viejo: hub de accesos que abria cada funcion en un iframe dentro de
 * una pestana. Se entraba por NUMERO DE CUENTA (01-08-00-121753) y habia una
 * pantalla por servicio, asi que un socio que pagaba ahorro + funeraria + salud
 * obligaba al cajero a repetir la busqueda tres veces en tres pantallas.
 *
 * Aca: una sola busqueda por cedula o expediente trae TODO lo cobrable del
 * socio; el cajero marca lo que paga, ve el total en USD y Bs en vivo, y cobra
 * todo con un boton. La caja se cierra desde la misma pantalla.
 */

import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown,
  Search,
  Wallet,
  Shield,
  HeartPulse,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Printer,
  Calculator,
  X,
  ArrowRight,
  Receipt,
  Lock,
  DollarSign,
  ListChecks,
  Search as SearchIcon,
  Scale,
  FolderSearch,
  CalendarDays,
  Undo2,
} from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Badge } from '../components/ui/Badge'
import * as colectaService from '../services/colectaService'
import { cargarAnosConfirmados, periodoDeFecha } from '../services/semanasColectaService'
import { CierreDelAno } from '../components/colecta/CierreDelAno'
import { CierresCaja } from '../components/colecta/CierresCaja'
import { ListadoCobros } from '../components/colecta/ListadoCobros'
import { ReversoCobro } from '../components/colecta/ReversoCobro'
import { ConciliacionCaja } from '../components/colecta/ConciliacionCaja'
import type {
  AsambleaOpcion,
  Cobrable,
  DetalleColectaEnvio,
  Colecta,
  PaqueteSemanal,
  PrevioCierre,
  ResumenDia,
  SocioColecta,
  TarifasColecta,
} from '../services/colectaService'
import { getErrorMessage } from '../services/api'
import { usePermissions } from '../store/authStore'
import { useEnterNavigation } from '../hooks/useEnterNavigation'
import { MovimientosDelDia } from '../components/colecta/MovimientosDelDia'
import { ColectaClasica } from '../components/colecta/ColectaClasica'
import { AvisoAbono } from '../components/colecta/AvisoAbono'
import { SituacionSocio } from '../components/colecta/SituacionSocio'
import {
  EnlaceHistorial,
  HistorialRapidoModal,
  type ConsultaHistorial,
} from '../components/colecta/HistorialRapido'
import { HistorialSuspensiones } from '../components/colecta/HistorialSuspensiones'
import { PaqueteSemanalCard } from '../components/colecta/PaqueteSemanal'
import { PrintableReciboColecta } from '../components/print/PrintableReciboColecta'
import { PrintableLibretaAhorro } from '../components/print/PrintableLibretaAhorro'
// Columnas de solo fecha: con new Date() salen un dia antes en Venezuela (UTC-4)
import { fechaCorta } from '../components/colecta/presentacion'
import { capitalDeCuota, cobroDeAbono } from '../components/colecta/abonoPrestamo'
import { DistintivoTrabajadorTriunfo } from '../components/socios/DistintivoTrabajadorTriunfo'

const controlClass =
  'w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 outline-none transition-all placeholder:text-neutral-400 focus:border-primary-500 focus:ring-2 focus:ring-primary-100'

/** Lo que el cajero marco para cobrar, por referencia del cobrable */
interface LineaCobro {
  monto_usd: string
  semanas: number
}

const claveCobrable = (c: Cobrable): string => `${c.tipo}-${c.referencia_id}`

const iconoServicio = (tipo: Cobrable['tipo']) => {
  if (tipo === 'ahorro') return <Wallet className="h-4 w-4 text-primary-600" />
  if (tipo === 'funeraria') return <Shield className="h-4 w-4 text-indigo-600" />
  if (tipo === 'prestamo') return <DollarSign className="h-4 w-4 text-emerald-600" />
  return <HeartPulse className="h-4 w-4 text-rose-600" />
}

const etiquetaServicio = (tipo: Cobrable['tipo']): string =>
  ({
    ahorro: 'Ahorro',
    funeraria: 'Funeraria',
    salud: 'Salud',
    prestamo: 'Prestamo',
  })[tipo]

const redondear = (v: number): number => Math.round(v * 100) / 100

const money = (valor: number, decimales = 2): string =>
  valor.toLocaleString('es-VE', {
    minimumFractionDigits: decimales,
    maximumFractionDigits: decimales,
  })

function OpcionesColecta({
  titulo,
  resumen,
  children,
}: {
  titulo: string
  resumen: string
  children: ReactNode
}) {
  return (
    <details className="group rounded-xl border border-neutral-200 bg-white shadow-sm">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 [&::-webkit-details-marker]:hidden">
        <span>
          <span className="block text-sm font-semibold text-neutral-900">{titulo}</span>
          <span className="mt-1 block text-xs text-neutral-500">{resumen}</span>
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-neutral-500 transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-neutral-100 p-4">{children}</div>
    </details>
  )
}

export default function ColectaPage() {
  const navegar = useNavigate()
  const { hasPermission } = usePermissions()
  const puedeCobrar = hasPermission('colecta', 'create')

  const [pestana, setPestana] = useState<'cobrar' | 'movimientos'>('cobrar')

  // Disposicion de la pantalla. La cooperativa pidio ver la colecta "muy
  // parecido a la vista del sistema actual": horizontal y sin desplazarse. En
  // vez de un segundo modulo de colecta —que duplicaria la logica que escribe
  // dinero— es la MISMA pantalla dispuesta de otra forma, y cada quien elige.
  // Se recuerda en el navegador para que la caja no tenga que elegir cada dia.
  const [disposicion, setDisposicion] = useState<'clasica' | 'nueva'>(() => {
    try {
      return localStorage.getItem('colecta.disposicion') === 'nueva' ? 'nueva' : 'clasica'
    } catch {
      // Navegador sin almacenamiento disponible: se arranca en la clasica
      return 'clasica'
    }
  })

  const cambiarDisposicion = (valor: 'clasica' | 'nueva') => {
    setDisposicion(valor)
    try {
      localStorage.setItem('colecta.disposicion', valor)
    } catch {
      // Que no se recuerde no impide usarla
    }
  }

  // --- Busqueda ---
  const campoBusqueda = useRef<HTMLInputElement>(null)
  const campoSemanas = useRef<HTMLInputElement>(null)
  const campoAdicional = useRef<HTMLInputElement>(null)
  // Ventanita con los ultimos movimientos de la cuenta o el prestamo (09/11)
  const [historial, setHistorial] = useState<ConsultaHistorial | null>(null)
  const botonCobrar = useRef<HTMLButtonElement>(null)
  const [termino, setTermino] = useState('')
  const [buscando, setBuscando] = useState(false)
  const [error, setError] = useState('')
  // Del día: préstamos. De la semana: ahorro, funeraria y salud (17/12)
  const [tasa, setTasa] = useState<number | null>(null)
  const [tasaSemanal, setTasaSemanal] = useState<{ tasa: number; configurada: boolean } | null>(null)
  const [candidatos, setCandidatos] = useState<SocioColecta[]>([])
  // Solo para los modales: la pantalla de cobro tiene su propio flujo de teclado
  // (Enter busca, Ctrl+Enter cobra, F2 vuelve al buscador)
  const alEnter = useEnterNavigation()
  // La busqueda por nombre se corta en 20 resultados
  const [truncado, setTruncado] = useState(false)
  const [socio, setSocio] = useState<SocioColecta | null>(null)

  // --- Driver del cobro: las semanas multiplican los tres servicios ---
  const [semanas, setSemanas] = useState(1)
  // Semana y año del calendario de colecta: del 28 al 31/12/2026 ya es la 1 de 2027
  const [semanaCobro, setSemanaCobro] = useState(() => periodoDeFecha(new Date()).semana)
  const [anoCobro, setAnoCobro] = useState(() => periodoDeFecha(new Date()).ano)
  // Si la funeraria cerró el año en 53, la semana en curso puede ser otra:
  // se recalcula apenas llegan los años confirmados
  useEffect(() => {
    void cargarAnosConfirmados().then(() => {
      const actual = periodoDeFecha(new Date())
      setSemanaCobro(actual.semana)
      setAnoCobro(actual.ano)
    })
  }, [])
  const [referencia, setReferencia] = useState('')
  const [adicionalAhorro, setAdicionalAhorro] = useState('0')
  const [asambleas, setAsambleas] = useState<AsambleaOpcion[]>([])
  const [asambleaId, setAsambleaId] = useState<number | ''>('')
  // Sí o No sobre esa asamblea: el No queda como inasistencia en su historial
  const [asistioAsamblea, setAsistioAsamblea] = useState(true)

  // --- Reintegros: cargo por reactivar un acuerdo suspendido ---
  const [reintegros, setReintegros] = useState<Record<string, string>>({})

  // --- Paquete semanal: lo calcula el backend con las tarifas de parametros ---
  const [paquete, setPaquete] = useState<PaqueteSemanal | null>(null)
  const [calculandoPaquete, setCalculandoPaquete] = useState(false)
  const [tarifas, setTarifas] = useState<TarifasColecta | null>(null)
  const [semanaActualTexto, setSemanaActualTexto] = useState('')

  // --- Carrito de cobro ---
  const [lineas, setLineas] = useState<Record<string, LineaCobro>>({})
  const [observaciones, setObservaciones] = useState('')
  const [cobrando, setCobrando] = useState(false)
  const [recibo, setRecibo] = useState<Colecta | null>(null)
  // Ventana con el resumen de lo cobrado, apenas se registra: la tarjeta del
  // recibo queda arriba de la pagina y desde el boton Enviar no se ve, solo se
  // ve la pantalla en cero (observacion del 16/11)
  const [ventanaRecibo, setVentanaRecibo] = useState(false)
  const [imprimiendoRecibo, setImprimiendoRecibo] = useState(false)

  // --- Libreta de ahorro para imprimir ---
  const [libreta, setLibreta] = useState<{
    datos: colectaService.LibretaAhorro
    modo: 'movimientos' | 'encabezado'
  } | null>(null)
  const [cargandoLibreta, setCargandoLibreta] = useState(false)

  // --- Jornada ---
  const [resumenDia, setResumenDia] = useState<ResumenDia | null>(null)
  // Supervisora y administración ven además lo de todas las cajas (confirmado
  // el 23/10). Los cajeros no tienen `update` en colecta; ellos dos sí.
  const veTodasLasCajas = hasPermission('colecta', 'update')
  const [resumenTodas, setResumenTodas] = useState<ResumenDia | null>(null)
  const [previoCierre, setPrevioCierre] = useState<PrevioCierre | null>(null)
  const [modalCierre, setModalCierre] = useState(false)
  // Conciliación de caja (15/12): lo cobrado por tipo contra lo contado en físico
  const [modalConciliacion, setModalConciliacion] = useState(false)
  // Cierres ya hechos, buscados por fecha, y el que está abierto (19/12)
  const [modalCierres, setModalCierres] = useState(false)
  const [cierreAbierto, setCierreAbierto] = useState<number | null>(null)
  const [versionCierres, setVersionCierres] = useState(0)
  // Reverso: pregunta el expediente; el listado ya no tiene botones (19/12)
  const [modalReverso, setModalReverso] = useState(false)
  const puedeReversar = hasPermission('colecta', 'delete')
  // Los cobros que se van a cerrar, para verlos antes de confirmar
  const [cobrosPorCerrar, setCobrosPorCerrar] = useState<colectaService.MovimientoCierre[] | null>(null)
  const [obsCierre, setObsCierre] = useState('')
  const [cerrando, setCerrando] = useState(false)

  const cargarResumen = useCallback(async () => {
    try {
      const [resp, previo, todas] = await Promise.all([
        colectaService.listarColectas({ solo_mias: true }),
        colectaService.obtenerPrevioCierre(),
        veTodasLasCajas ? colectaService.listarColectas({ solo_mias: false }) : Promise.resolve(null),
      ])
      if (resp.success) setResumenDia(resp.data.resumen)
      if (previo.success) setPrevioCierre(previo.data)
      if (todas?.success) setResumenTodas(todas.data.resumen)
    } catch {
      // El resumen es informativo; su fallo no debe bloquear el cobro
    }
  }, [veTodasLasCajas])

  useEffect(() => {
    if (!modalCierre) return setCobrosPorCerrar(null)
    colectaService
      .obtenerConciliacion()
      .then((r) => setCobrosPorCerrar(r.data.movimientos))
      // El cierre no depende del listado: sin él se puede cerrar igual
      .catch(() => setCobrosPorCerrar([]))
  }, [modalCierre])

  useEffect(() => {
    void cargarResumen()
    campoBusqueda.current?.focus()
  }, [cargarResumen])

  // ============================================
  // BUSQUEDA
  // ============================================
  const buscar = async () => {
    const valor = termino.trim()
    if (!valor) return

    setBuscando(true)
    setError('')
    setCandidatos([])
    setTruncado(false)
    setSocio(null)
    setLineas({})
    setRecibo(null)

    try {
      const respuesta = await colectaService.buscarSocio(valor)
      if (!respuesta.success) throw new Error('No fue posible buscar')

      setTasa(respuesta.data.tasa)
      setTasaSemanal({
        tasa: respuesta.data.tasa_semanal,
        configurada: respuesta.data.tasa_semanal_configurada,
      })
      setAsambleas(respuesta.data.asambleas ?? [])
      // Tarifas de solo lectura y semana en curso: se muestran, no se editan
      setTarifas(respuesta.data.tarifas ?? null)
      setSemanaActualTexto(respuesta.data.semana_actual_texto ?? '')
      const hallados = respuesta.data.encontrados
      setTruncado(respuesta.data.truncado ?? false)

      if (hallados.length === 0) {
        setError(`No se encontro ningun socio con "${valor}"`)
      } else if (hallados.length === 1) {
        // Un solo resultado: se selecciona solo, sin un click extra
        seleccionarSocio(hallados[0]!)
      } else {
        setCandidatos(hallados)
      }
    } catch (err) {
      setError(getErrorMessage(err) || 'Error al buscar el socio')
    } finally {
      setBuscando(false)
    }
  }

  /**
   * Al elegir socio, las semanas arrancan en lo que hace falta para ponerlo al
   * dia. El importe NO se arma aqui: lo calcula el backend con las tarifas de
   * parametros, para que la pantalla y el cobro nunca discrepen.
   */
  const seleccionarSocio = (elegido: SocioColecta) => {
    setSocio(elegido)
    setCandidatos([])
    setAsambleaId('')
    setAsistioAsamblea(true)
    setAdicionalAhorro('0')
    setReintegros({})
    // El carrito manual queda solo para lo voluntario: abonos a prestamo
    setLineas({})
    setPaquete(elegido.paquete_sugerido ?? null)

    setSemanas(Math.max(elegido.semanas_para_ponerse_al_dia || 1, 1))

    // El foco salta a "Semanas a cobrar": es lo unico que el cajero suele
    // corregir antes de cobrar, y evita tener que buscar el campo con el mouse
    window.setTimeout(() => {
      campoSemanas.current?.focus()
      campoSemanas.current?.select()
    }, 50)
  }

  /**
   * El desglose lo calcula el BACKEND cada vez que cambian las semanas o el
   * ahorro adicional.
   *
   * Antes la pantalla multiplicaba la cuota por las semanas por su cuenta. Eso
   * abre la puerta a que muestre un importe y cobre otro; ahora el numero que
   * ve el cajero sale del mismo calculo que ejecuta el cobro.
   */
  useEffect(() => {
    if (!socio) {
      setPaquete(null)
      return
    }

    let vigente = true
    // Pequena espera: el cajero teclea las semanas y no hace falta una
    // consulta por cada digito
    const temporizador = window.setTimeout(async () => {
      setCalculandoPaquete(true)
      try {
        const respuesta = await colectaService.calcularPaquete({
          socio_id: socio.id,
          semanas,
          ahorro_adicional_bs: parseFloat(adicionalAhorro) || 0,
        })
        if (!respuesta.success) throw new Error('No se pudo calcular el cobro')
        if (vigente) setPaquete(respuesta.data)
      } catch {
        if (vigente) {
          setPaquete(null)
          setError(
            'No se pudo actualizar el total. Cambie las semanas o busque de nuevo al asociado para reintentar.'
          )
        }
      } finally {
        if (vigente) setCalculandoPaquete(false)
      }
    }, 250)

    return () => {
      vigente = false
      window.clearTimeout(temporizador)
    }
  }, [socio, semanas, adicionalAhorro])

  /**
   * Vuelve a traer al socio despues de cobrarle: cobertura, saldo y libreta ya
   * con el cobro aplicado. Si falla, se queda lo que habia; el recibo ya esta.
   */
  const refrescarSocio = async (actual: SocioColecta) => {
    try {
      for (const termino of [actual.cedula, actual.codigo_socio]) {
        if (!termino) continue
        const respuesta = await colectaService.buscarSocio(termino)
        const mismo = respuesta.success
          ? respuesta.data.encontrados.find((c) => c.id === actual.id)
          : undefined
        if (mismo) {
          setSocio(mismo)
          return
        }
      }
    } catch {
      // Informativo: no tapa el recibo
    }
  }

  const limpiar = () => {
    setTermino('')
    setSocio(null)
    setCandidatos([])
    setLineas({})
    setPaquete(null)
    setObservaciones('')
    setError('')
    setRecibo(null)
    setVentanaRecibo(false)
    campoBusqueda.current?.focus()
  }

  // ============================================
  // CARRITO
  // ============================================
  const alternarLinea = (cobrable: Cobrable) => {
    const clave = claveCobrable(cobrable)
    setLineas((prev) => {
      const copia = { ...prev }
      if (copia[clave]) {
        delete copia[clave]
      } else {
        const semanas = Math.max(cobrable.semanas_sin_pago ?? 0, 1)
        copia[clave] = {
          monto_usd: String(
            cobrable.tipo === 'prestamo' ? capitalDeCuota(cobrable) : (cobrable.monto_sugerido_usd ?? '')
          ),
          semanas: cobrable.tipo === 'ahorro' ? 0 : semanas,
        }
      }
      return copia
    })
  }

  const cambiarMonto = (cobrable: Cobrable, valor: string) => {
    const clave = claveCobrable(cobrable)
    setLineas((prev) => ({
      ...prev,
      [clave]: { ...(prev[clave] ?? { semanas: 1 }), monto_usd: valor },
    }))
  }

  const adicional = parseFloat(adicionalAhorro) || 0

  const totalReintegros = useMemo(
    () => Object.values(reintegros).reduce((acc, v) => acc + (parseFloat(v) || 0), 0),
    [reintegros]
  )

  /**
   * Abonos a prestamo: lo unico que sigue siendo un carrito manual. A lo que
   * escribe el cajero se le suma el interes de cada prestamo (17/12).
   */
  const abonos = useMemo(
    () =>
      (socio?.cobrables ?? [])
        .filter((c) => c.tipo === 'prestamo')
        .map((c) => cobroDeAbono(c, lineas[claveCobrable(c)]?.monto_usd))
        .filter((a) => a.total > 0),
    [socio, lineas]
  )
  const totalVoluntario = redondear(abonos.reduce((acc, a) => acc + a.total, 0))
  const interesVoluntario = redondear(abonos.reduce((acc, a) => acc + a.interes, 0))

  // El paquete ya incluye el ahorro adicional: se le pasa al calcularlo, asi
  // que sumarlo aqui otra vez lo duplicaria.
  const totalPaquete = paquete?.totales.total_usd ?? 0

  const totalUsd = useMemo(
    () => redondear(totalPaquete + totalVoluntario + totalReintegros),
    [totalPaquete, totalVoluntario, totalReintegros]
  )
  // Bs del paquete tal cual (el ahorro adicional viene en Bs exactos), mas los
  // abonos a la tasa del dia y los reintegros a la de la semana. Cada renglon se
  // redondea solo, igual que al registrarlo: el total no puede diferir en centimos
  const totalBs = useMemo(
    () =>
      redondear(
        (paquete?.totales.total_bs ?? 0) +
          abonos.reduce((acc, a) => acc + redondear(a.total * (tasa ?? 0)), 0) +
          Object.values(reintegros).reduce(
            (acc, v) => acc + redondear((parseFloat(v) || 0) * (tasaSemanal?.tasa ?? 0)),
            0
          )
      ),
    [paquete, abonos, reintegros, tasa, tasaSemanal]
  )
  const cantidadLineas = (paquete?.renglones.length ?? 0) + Object.keys(lineas).length

  const cobrar = async () => {
    if (!socio || cantidadLineas === 0 || calculandoPaquete || !paquete || cobrando) return

    // El paquete semanal viaja completo: ahorro obligatorio (con el adicional
    // ya sumado) y TODOS los servicios contratados. El backend rechaza un
    // paquete parcial, asi que armarlo aqui a mano no tendria sentido.
    const detalles: DetalleColectaEnvio[] = (paquete?.renglones ?? [])
      // Los renglones de salud en 0 tambien viajan: salud se cobra una vez por
      // grupo familiar y las demas personas avanzan su cobertura con ese pago
      .filter((r) => r.monto_usd > 0 || r.monto_bs > 0 || r.servicio === 'salud')
      .map((r) => ({
        servicio: r.servicio,
        referencia_id: r.referencia_id,
        monto_usd: r.monto_usd,
        // El ahorro viaja tambien en Bs: el adicional se escribio en Bs y asi
        // se cobra exacto, sin el redondeo de pasar por los dolares
        ...(r.servicio === 'ahorro' ? { monto_bs: r.monto_bs } : {}),
        ...(r.servicio !== 'ahorro' ? { semanas: r.semanas } : {}),
      }))

    // Abonos a prestamo: operacion voluntaria, aparte del paquete semanal
    for (const cobrable of socio.cobrables) {
      if (cobrable.tipo !== 'prestamo') continue
      // Con el interes ya sumado: el backend lo aplica primero y el resto al capital
      const monto = cobroDeAbono(cobrable, lineas[claveCobrable(cobrable)]?.monto_usd).total
      if (monto > 0) {
        detalles.push({
          servicio: 'prestamo',
          referencia_id: cobrable.referencia_id,
          monto_usd: monto,
        })
      }
    }

    // Los reintegros viajan como renglones propios: no cubren semanas y
    // reactivan el acuerdo suspendido
    for (const cobrable of socio.cobrables) {
      const monto = parseFloat(reintegros[claveCobrable(cobrable)] ?? '') || 0
      if (monto > 0 && cobrable.tipo !== 'ahorro') {
        detalles.push({
          servicio: cobrable.tipo as 'funeraria' | 'salud',
          referencia_id: cobrable.referencia_id,
          monto_usd: monto,
          es_reintegro: true,
          concepto: 'Reintegro por reactivacion',
        })
      }
    }

    if (detalles.length === 0) {
      setError('Indique al menos un monto mayor a cero')
      return
    }

    setCobrando(true)
    setError('')
    try {
      const respuesta = await colectaService.registrarColecta({
        socio_id: socio.id,
        semanas,
        semana_cobro: semanaCobro,
        ano_cobro: anoCobro,
        referencia: referencia || null,
        asamblea_id: asambleaId === '' ? null : Number(asambleaId),
        asistio_asamblea: asistioAsamblea,
        // Oficina del socio y canal presencial: alimentan el cuadre por
        // oficina y el consolidado (req. 9)
        ubicacion_id: socio.ubicacion?.id ?? null,
        canal: 'presencial',
        detalles,
        observaciones: observaciones || null,
      })
      if (!respuesta.success) throw new Error('No fue posible registrar la colecta')

      setRecibo(respuesta.data)
      setVentanaRecibo(true)
      setLineas({})
      setReferencia('')
      setAdicionalAhorro('0')
      setAsambleaId('')
      setAsistioAsamblea(true)
      setReintegros({})
      setObservaciones('')
      // El socio SE QUEDA en pantalla, con sus datos ya actualizados: la
      // cooperativa necesita ver lo cobrado para chequear que quedo bien
      // (observacion del 07/11). Las semanas quedan en 0 para que un segundo
      // Enviar no cobre otra vez lo mismo.
      setSemanas(0)
      // Sin paquete no se puede volver a enviar hasta que se recalcule en 0
      setPaquete(null)
      await Promise.all([cargarResumen(), refrescarSocio(socio)])
    } catch (err) {
      setError(getErrorMessage(err) || 'Error al registrar la colecta')
    } finally {
      setCobrando(false)
    }
  }

  /**
   * Atajos de teclado. En una caja el mouse es el cuello de botella, asi que
   * el ciclo completo (buscar -> semanas -> cobrar) se hace sin soltarlo:
   *   F2         volver al buscador
   *   Ctrl+Enter cobrar
   *   Esc        limpiar y empezar de nuevo
   */
  useEffect(() => {
    const alPresionar = (e: KeyboardEvent) => {
      if (pestana !== 'cobrar') return
      // Con el cierre o la conciliación abiertos no hay atajos de cobro: un
      // Ctrl+Enter ahí no debe cobrar (15/12)
      if (modalCierre || modalConciliacion || modalCierres || modalReverso || cierreAbierto !== null) return
      // Esc cierra la hoja que se va a imprimir, no el cobro que hay debajo
      if (libreta || imprimiendoRecibo) return

      // Con el resumen del cobro abierto, Esc solo lo cierra y no se cobra nada
      if (ventanaRecibo) {
        if (e.key === 'Escape') {
          e.preventDefault()
          setVentanaRecibo(false)
        }
        return
      }

      if (e.key === 'F2') {
        e.preventDefault()
        campoBusqueda.current?.focus()
        campoBusqueda.current?.select()
        return
      }

      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        if (socio && totalUsd > 0 && !cobrando) void cobrar()
        return
      }

      // Esc no debe interferir mientras se escribe en un modal
      if (e.key === 'Escape') {
        limpiar()
      }
    }

    window.addEventListener('keydown', alPresionar)
    return () => window.removeEventListener('keydown', alPresionar)
  })

  // ============================================
  // CIERRE
  // ============================================
  const confirmarCierre = async () => {
    setCerrando(true)
    try {
      const respuesta = await colectaService.cerrarCaja(obsCierre || null)
      if (!respuesta.success) throw new Error('No fue posible cerrar la caja')
      setModalCierre(false)
      setObsCierre('')
      // Queda a la vista lo que se acaba de cerrar, para revisarlo e imprimirlo
      setCierreAbierto(respuesta.data.id)
      await cargarResumen()
    } catch (err) {
      setError(getErrorMessage(err) || 'Error al cerrar la caja')
    } finally {
      setCerrando(false)
    }
  }

  /**
   * Prestamos del socio. Es lo unico que queda como carrito manual: abonar es
   * una operacion VOLUNTARIA, separada de la obligacion de pagar juntos los
   * conceptos semanales de la colecta.
   */
  const prestamos = useMemo(
    () => (socio?.cobrables ?? []).filter((c) => c.tipo === 'prestamo'),
    [socio]
  )

  /** Cuentas de ahorro, con su saldo y sus ultimos movimientos */
  const cuentasAhorro = useMemo(
    () => (socio?.cobrables ?? []).filter((c) => c.tipo === 'ahorro'),
    [socio]
  )

  /**
   * Libreta de ahorro: la cuenta que recibe el ahorro obligatorio (la del
   * paquete) o, si no hay, la primera del socio.
   */
  const imprimirLibreta = async (modo: 'movimientos' | 'encabezado') => {
    const cuentaId =
      paquete?.renglones.find((r) => r.servicio === 'ahorro')?.referencia_id ??
      cuentasAhorro[0]?.referencia_id
    if (!cuentaId) {
      setError('El socio no tiene cuenta de ahorro para imprimir la libreta')
      return
    }
    setCargandoLibreta(true)
    try {
      const respuesta = await colectaService.obtenerLibretaAhorro(cuentaId)
      if (!respuesta.success) throw new Error('No se pudo cargar la libreta')
      setLibreta({ datos: respuesta.data, modo })
    } catch (err) {
      setError(getErrorMessage(err) || 'Error al cargar la libreta')
    } finally {
      setCargandoLibreta(false)
    }
  }

  /** Acuerdos suspendidos: son los unicos que admiten un reintegro */
  const suspendidos = useMemo(
    () =>
      (socio?.cobrables ?? []).filter(
        (c) => (c.tipo === 'funeraria' || c.tipo === 'salud') && c.estado === 'suspendido'
      ),
    [socio]
  )

  /**
   * Lo cobrado, por concepto, para que la caja revise el registro sin salir de
   * la pantalla (observacion del 07/11). Salud viaja con un renglon por
   * persona del grupo y solo uno lleva el monto: aqui se ve como uno solo.
   */
  const conceptosRecibo = useMemo(() => {
    if (!recibo) return []
    const filas = new Map<
      string,
      {
        etiqueta: string
        cantidad: number
        semanas: number | null
        hasta: string
        hastaOrden: number
        bs: number
        usd: number
      }
    >()
    for (const d of recibo.detalles) {
      const clave = d.es_reintegro ? `${d.servicio}-reintegro` : d.servicio
      const etiqueta = d.es_reintegro
        ? `Reintegro ${etiquetaServicio(d.servicio).toLowerCase()}`
        : etiquetaServicio(d.servicio)
      const fila = filas.get(clave) ?? {
        etiqueta,
        cantidad: 0,
        semanas: null,
        hasta: '',
        hastaOrden: 0,
        bs: 0,
        usd: 0,
      }
      fila.bs += Number(d.monto_bs)
      fila.usd += Number(d.monto_usd)
      if (Number(d.monto_usd) > 0 || d.servicio !== 'salud') fila.cantidad += 1
      if (d.semanas) fila.semanas = Math.max(fila.semanas ?? 0, d.semanas)
      if (d.cobertura_ano_despues && d.cobertura_semana_despues) {
        // La cobertura mas lejana del concepto
        const orden = d.cobertura_ano_despues * 100 + d.cobertura_semana_despues
        if (orden > fila.hastaOrden) {
          fila.hastaOrden = orden
          fila.hasta = `S${String(d.cobertura_semana_despues).padStart(2, '0')}/${d.cobertura_ano_despues}`
        }
      }
      filas.set(clave, fila)
    }
    return [...filas.values()]
  }, [recibo])

  // Lo cobrado: lo comparten la tarjeta del recibo y la ventana del resumen
  const detalleRecibo = recibo && (
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 h-6 w-6 flex-shrink-0 text-emerald-600" />
                  <div>
                    <p className="text-lg font-semibold text-emerald-900">
                      Colecta #{recibo.id} registrada
                      {recibo.numero_del_dia != null && (
                        <span className="ml-2 rounded-full bg-emerald-100 px-2.5 py-0.5 align-middle text-sm font-semibold text-emerald-800">
                          Movimiento {recibo.numero_del_dia} del socio hoy
                        </span>
                      )}
                    </p>
                    <p className="mt-1 text-sm text-emerald-800 print:uppercase">
                      {recibo.socio?.apellido}, {recibo.socio?.nombre} ·{' '}
                      {recibo.socio?.codigo_socio}
                    </p>
                    <p className="mt-2 text-sm text-emerald-700">
                      {recibo.detalles.length} concepto(s) ·{' '}
                      <strong>Bs {money(Number(recibo.monto_total_bs))}</strong> ·{' '}
                      ${money(Number(recibo.monto_total_usd))}
                    </p>
                    {(recibo.referencia || recibo.observaciones) && (
                      <p className="mt-1 text-sm text-emerald-800">
                        {recibo.referencia && <>Referencia: {recibo.referencia}</>}
                        {recibo.referencia && recibo.observaciones && ' · '}
                        {recibo.observaciones && <>Notas: {recibo.observaciones}</>}
                      </p>
                    )}
                    {conceptosRecibo.length > 0 && (
                      <table className="mt-3 min-w-[22rem] border-collapse text-sm">
                        <thead>
                          <tr className="text-xs text-emerald-700">
                            <th className="py-1 pr-4 text-left font-medium">Concepto</th>
                            <th className="py-1 pr-4 text-right font-medium">Semanas</th>
                            <th className="py-1 pr-4 text-left font-medium">Cubierto hasta</th>
                            <th className="py-1 pr-4 text-right font-medium">Bs</th>
                            <th className="py-1 text-right font-medium">$</th>
                          </tr>
                        </thead>
                        <tbody className="text-emerald-900">
                          {conceptosRecibo.map((c) => (
                            <tr key={c.etiqueta} className="border-t border-emerald-200/70">
                              <td className="py-1 pr-4">
                                {c.etiqueta}
                                {c.cantidad > 1 && <span className="text-emerald-700"> ({c.cantidad})</span>}
                              </td>
                              <td className="py-1 pr-4 text-right tabular-nums">{c.semanas ?? '—'}</td>
                              <td className="py-1 pr-4">{c.hasta || '—'}</td>
                              <td className="py-1 pr-4 text-right font-semibold tabular-nums">{money(c.bs)}</td>
                              <td className="py-1 text-right tabular-nums">{money(c.usd)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    {recibo.correo_enviado_a && (
                      <p className="mt-1 text-xs text-emerald-700 print:hidden">
                        Se envió el detalle al correo {recibo.correo_enviado_a}
                      </p>
                    )}
                  </div>
                </div>
  )

  // Recibo del ultimo cobro: va en las dos disposiciones
  const tarjetaRecibo = recibo && (
            <Card className="border-emerald-200 bg-emerald-50/50 p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                {detalleRecibo}
                {/* Primero la hoja en pantalla; desde alli se imprime (16/11) */}
                <Button variant="outline" onClick={() => setImprimiendoRecibo(true)}>
                  <Printer className="h-4 w-4" />
                  Imprimir recibo
                </Button>
              </div>
            </Card>
  )

  // ============================================
  // RENDER
  // ============================================
  return (
    <div className="space-y-5">
      {libreta && (
        <PrintableLibretaAhorro
          libreta={libreta.datos}
          modo={libreta.modo}
          onCerrarVistaPrevia={() => setLibreta(null)}
        />
      )}
      <HistorialRapidoModal consulta={historial} onClose={() => setHistorial(null)} />

      {imprimiendoRecibo && recibo && (
        <PrintableReciboColecta recibo={recibo} conceptos={conceptosRecibo} onCerrar={() => setImprimiendoRecibo(false)} />
      )}

      {/* Resumen del cobro recien registrado, para revisarlo antes de seguir */}
      {ventanaRecibo && recibo && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm print:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Resumen del cobro"
        >
          <Card
            padding="none"
            className="flex max-h-[calc(100vh-2rem)] w-full max-w-2xl flex-col overflow-hidden border-emerald-200"
          >
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 px-6 py-4">
              <div>
                <h2 className="text-xl font-semibold text-neutral-900">Cobro registrado</h2>
                <p className="mt-1 text-sm text-neutral-500">Revise que lo cobrado esté bien antes de seguir.</p>
              </div>
              <button
                onClick={() => setVentanaRecibo(false)}
                className="rounded-lg p-2 text-neutral-500 transition hover:bg-neutral-100"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="overflow-y-auto bg-emerald-50/50 px-6 py-5">{detalleRecibo}</div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-neutral-200 px-6 py-4">
              <Button variant="outline" onClick={() => setImprimiendoRecibo(true)}>
                <Printer className="h-4 w-4" />
                Imprimir recibo
              </Button>
              <Button autoFocus onClick={() => setVentanaRecibo(false)}>
                Aceptar
              </Button>
            </div>
          </Card>
        </div>
      )}
      <CierreDelAno modo="aviso" />

      {/* ENCABEZADO + ESTADO DE LA JORNADA */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold text-neutral-900">Colecta</h1>
          <p className="mt-1 text-sm text-neutral-600">
            Cobros y atención al asociado en un solo lugar.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {tasa !== null && (
            <div className="rounded-xl border border-neutral-200 bg-white px-4 py-2">
              <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">
                Tasa del día · préstamos
              </p>
              <p className="text-sm font-semibold text-neutral-900">{money(tasa, 4)} Bs/USD</p>
            </div>
          )}
          {tasaSemanal && (
            <div
              className={`rounded-xl border px-4 py-2 ${
                tasaSemanal.configurada ? 'border-neutral-200 bg-white' : 'border-amber-200 bg-amber-50'
              }`}
            >
              <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">
                Tasa de la semana · ahorro, funeraria y salud
              </p>
              <p className="text-sm font-semibold text-neutral-900">
                {money(tasaSemanal.tasa, 4)} Bs/USD
                {!tasaSemanal.configurada && (
                  <span className="ml-1.5 font-medium text-amber-700">sin cargar: se usa la del día</span>
                )}
              </p>
            </div>
          )}
          <div className="rounded-xl border border-neutral-200 bg-white px-4 py-2">
            {/* Lo de este cajero, sin lo reversado: es lo mismo que cuadra en su cierre */}
            <p className="text-xs font-medium uppercase tracking-wide text-neutral-500" title="Lo cobrado hoy por usted, sin contar lo reversado">
              Cobrado hoy en su caja
            </p>
            {/* Bolívares primero, como lo prefiere la cooperativa; el $ de referencia */}
            <p className="text-sm font-semibold text-neutral-900">
              Bs {money(resumenDia?.total_bs ?? 0)}
              <span className="ml-1.5 font-medium text-emerald-600">${money(resumenDia?.total_usd ?? 0)}</span>
            </p>
          </div>
          {/* Contador para el cierre de caja (09/11): a la vista, no en letra chica */}
          <div className="rounded-xl border border-primary-200 bg-primary-50 px-4 py-2 text-center">
            <p className="text-xs font-medium uppercase tracking-wide text-primary-700" title="Cobros de hoy en su caja, sin contar lo reversado">
              Movimientos hoy
            </p>
            <p className="text-xl font-bold tabular-nums text-primary-800">{resumenDia?.cantidad ?? 0}</p>
          </div>
          {veTodasLasCajas && resumenTodas && (
            <div className="rounded-xl border border-neutral-200 bg-white px-4 py-2">
              <p className="text-xs font-medium uppercase tracking-wide text-neutral-500" title="Lo cobrado hoy por todos los cajeros, sin contar lo reversado">
                Hoy, todas las cajas
              </p>
              <p className="text-sm font-semibold text-neutral-900">
                Bs {money(resumenTodas.total_bs)}
                <span className="ml-1.5 font-medium text-emerald-600">${money(resumenTodas.total_usd)}</span>
                <span className="font-normal text-neutral-500"> · {resumenTodas.cantidad} operaciones</span>
              </p>
            </div>
          )}
          {puedeReversar && (
            <Button variant="outline" onClick={() => setModalReverso(true)}>
              <Undo2 className="h-4 w-4" />
              Reversar un cobro
            </Button>
          )}
          <Button variant="outline" onClick={() => setModalConciliacion(true)}>
            <Scale className="h-4 w-4" />
            Cuadrar caja
          </Button>
          <Button variant="outline" onClick={() => setModalCierres(true)}>
            <FolderSearch className="h-4 w-4" />
            Ver cierres
          </Button>
          <Button variant="outline" onClick={() => navegar('/colecta/reportes?vista=dia')}>
            <CalendarDays className="h-4 w-4" />
            Recibido por día
          </Button>
          <Button
            variant="outline"
            onClick={() => setModalCierre(true)}
            disabled={!previoCierre || previoCierre.cantidad_transacciones === 0}
          >
            <Lock className="h-4 w-4" />
            Cerrar caja
            {previoCierre && previoCierre.cantidad_transacciones > 0 && (
              <span className="ml-1 rounded-full bg-primary-100 px-2 py-0.5 text-xs font-semibold text-primary-700">
                {previoCierre.cantidad_transacciones}
              </span>
            )}
          </Button>
        </div>
      </div>

      {/* PESTANAS: cobrar y lo cobrado hoy conviven en la misma pantalla */}
      <div className="flex gap-2 border-b border-neutral-200">
        {[
          { id: 'cobrar' as const, label: 'Cobrar', icon: SearchIcon },
          {
            id: 'movimientos' as const,
            label: 'Movimientos de hoy',
            icon: ListChecks,
          },
        ].map((item) => {
          const activa = pestana === item.id
          return (
            <button
              key={item.id}
              onClick={() => setPestana(item.id)}
              className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                activa
                  ? 'border-primary-600 text-primary-700'
                  : 'border-transparent text-neutral-500 hover:text-neutral-800'
              }`}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
            </button>
          )
        })}

        {/* Misma colecta, dos disposiciones. La clasica reproduce la pantalla
            del sistema actual; la nueva es la guiada por pasos. */}
        {pestana === 'cobrar' && (
          <div className="ml-auto flex items-center gap-1 self-center rounded-lg bg-neutral-100 p-0.5">
            {([
              { id: 'clasica' as const, label: 'Vista clásica' },
              { id: 'nueva' as const, label: 'Vista guiada' },
            ]).map((v) => (
              <button
                key={v.id}
                onClick={() => cambiarDisposicion(v.id)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                  disposicion === v.id
                    ? 'bg-white text-neutral-900 shadow-sm'
                    : 'text-neutral-500 hover:text-neutral-800'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {pestana === 'movimientos' && (
        <MovimientosDelDia version={resumenDia?.cantidad ?? 0} />
      )}

      {/* Disposicion clasica: todo el socio a la vez, como el sistema actual.
          Recibe el mismo estado y los mismos manejadores que la guiada — no
          calcula ni cobra nada por su cuenta. */}
      {pestana === 'cobrar' && disposicion === 'clasica' && tarjetaRecibo}
      {pestana === 'cobrar' && disposicion === 'clasica' && (
        <ColectaClasica
          termino={termino}
          onTermino={setTermino}
          onBuscar={() => void buscar()}
          buscando={buscando}
          socio={socio}
          semanas={semanas}
          onSemanas={setSemanas}
          semanaCobro={semanaCobro}
          anoCobro={anoCobro}
          ultimaSemanaTexto={socio?.ultima_semana_pagada_texto ?? ''}
          referencia={referencia}
          onReferencia={setReferencia}
          notas={observaciones}
          onNotas={setObservaciones}
          asambleas={asambleas}
          asambleaId={asambleaId}
          onAsamblea={(id, asistio = true) => {
            setAsambleaId(id)
            setAsistioAsamblea(asistio)
          }}
          asistioAsamblea={asistioAsamblea}
          adicionalAhorro={adicionalAhorro}
          onAdicionalAhorro={setAdicionalAhorro}
          paquete={paquete}
          tasa={tasa}
          totalUsd={totalUsd}
          totalBs={totalBs}
          onLibreta={(modo) => void imprimirLibreta(modo)}
          imprimiendoLibreta={cargandoLibreta}
          onReverso={() => setModalReverso(true)}
          puedeReversar={puedeReversar}
          // El mismo carrito de abonos que usa la disposicion nueva (03/12)
          abonoPrestamo={(p) => lineas[claveCobrable(p)]?.monto_usd ?? ''}
          onAbonoPrestamo={(p, valor) =>
            setLineas((prev) => {
              const copia = { ...prev }
              if (valor === '') delete copia[claveCobrable(p)]
              else copia[claveCobrable(p)] = { semanas: 0, monto_usd: valor }
              return copia
            })
          }
          totalPrestamos={totalVoluntario}
          interesPrestamos={interesVoluntario}
          onCobrar={() => void cobrar()}
          cobrando={cobrando}
          puedeCobrar={puedeCobrar && !!paquete && !calculandoPaquete}
        />
      )}

      {pestana === 'cobrar' && disposicion === 'nueva' && (
        <>
          <ol aria-label="Pasos del cobro" className="grid grid-cols-3 gap-2">
            {['Buscar asociado', 'Preparar cobro', 'Revisar y cobrar'].map((paso, index) => (
              <li
                key={paso}
                className={`flex items-center gap-2 rounded-xl px-3 py-3 text-xs sm:text-sm ${
                  (socio ? index > 0 : index === 0)
                    ? 'bg-primary-50 font-semibold text-primary-800'
                    : 'bg-neutral-100 text-neutral-500'
                }`}
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-xs font-bold">
                  {index + 1}
                </span>
                {paso}
              </li>
            ))}
          </ol>
          {/* BUSCADOR: el punto de entrada unico */}
          <Card className="p-5">
            <div className="flex flex-wrap gap-3">
              <div className="relative min-w-0 basis-64 flex-1">
                <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-neutral-400" />
                <input
                  aria-label="Cédula, número de expediente o nombre del asociado"
                  ref={campoBusqueda}
                  value={termino}
                  onChange={(e) => setTermino(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void buscar()
                    if (e.key === 'Escape') limpiar()
                  }}
                  placeholder="Cédula, expediente o nombre"
                  className="w-full rounded-xl border border-neutral-200 bg-white py-3.5 pl-12 pr-4 text-lg outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
                />
              </div>
              <Button
                onClick={() => void buscar()}
                disabled={buscando || !termino.trim() || cobrando}
                className="px-6"
              >
                {buscando ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Search className="h-5 w-5" />
                )}
                Buscar
              </Button>
              {(socio || candidatos.length > 0 || recibo) && (
                <Button variant="ghost" onClick={limpiar}>
                  <X className="h-4 w-4" />
                  Siguiente asociado
                </Button>
              )}
            </div>
            <p className="mt-2 text-xs text-neutral-500">
              Presione Enter para buscar · F2 para volver al buscador
            </p>
          </Card>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0" />
              <p>{error}</p>
            </div>
          )}

          {!socio && !recibo && !buscando && candidatos.length === 0 && !error && (
            <div className="rounded-2xl border border-dashed border-neutral-300 bg-neutral-50 px-6 py-12 text-center">
              <Search className="mx-auto mb-4 h-8 w-8 text-primary-500" />
              <h2 className="text-lg font-semibold text-neutral-900">
                Comience por buscar al asociado
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-neutral-500">
                Consulte sus servicios, indique cuántas semanas desea pagar y revise el total antes
                de registrar el cobro.
              </p>
            </div>
          )}
          {/* VARIOS RESULTADOS: expedientes con la misma cedula o busqueda por nombre */}
          {candidatos.length > 0 && (
            <Card className="p-5">
              <p className="mb-3 text-sm font-medium text-neutral-700">
                {truncado
                  ? `Hay mas de ${candidatos.length} coincidencias y se muestran las primeras. Agregue otro nombre o apellido, o busque por cedula.`
                  : `${candidatos.length} coincidencias. Elija cual:`}
              </p>
              <div className="space-y-2">
                {candidatos.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => seleccionarSocio(c)}
                    className="flex w-full items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white px-4 py-3 text-left transition hover:border-primary-400 hover:bg-primary-50/40"
                  >
                    <div>
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-neutral-900 print:uppercase">
                        {c.apellido}, {c.nombre}
                        {c.es_trabajador_triunfo && <DistintivoTrabajadorTriunfo compacto />}
                      </p>
                      <p className="text-xs text-neutral-500">
                        {c.codigo_socio} · CI {c.cedula} · {c.estado} · {c.cobrables.length} servicio(s)
                      </p>
                    </div>
                    <ArrowRight className="h-4 w-4 text-neutral-400" />
                  </button>
                ))}
              </div>
            </Card>
          )}

          {/* RECIBO DE LA ULTIMA COLECTA */}
          {tarjetaRecibo}

          {/* FICHA DEL SOCIO + COBRABLES */}
          {socio && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              {/* Columna izquierda: lo cobrable */}
              <div className="space-y-4 lg:col-span-2">
                <Card className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-semibold text-neutral-900 print:uppercase">
                        {socio.apellido}, {socio.nombre}
                      </h2>
                      <p className="mt-1 text-sm text-neutral-500">
                        Expediente {socio.codigo_socio} · C.I. {socio.cedula}
                        {socio.ubicacion &&
                          ` · ${socio.ubicacion.direccion || socio.ubicacion.codigo}`}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {socio.es_trabajador_triunfo && <DistintivoTrabajadorTriunfo />}
                      {(socio.movimientos_hoy ?? 0) > 0 && (
                        <span
                          className="inline-flex items-center rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-800"
                          title="Cobros de hoy de este socio, sin contar los reversados"
                        >
                          Hoy: {socio.movimientos_hoy} movimiento(s)
                        </span>
                      )}
                      {socio.trabajador && (
                        <span
                          className="inline-flex items-center rounded-full bg-purple-50 px-2.5 py-1 text-xs font-medium text-purple-700"
                          title="La misma persona tiene expediente de trabajador de feria"
                        >
                          Trabajador de feria {socio.trabajador.codigo}
                          {socio.trabajador.feria ? ` · ${socio.trabajador.feria}` : ''}
                        </span>
                      )}
                      {socio.alertas.socio_retirado && (
                        <Badge variant="error">
                          {/inasistencia/i.test(socio.alertas.motivo_retiro ?? '')
                            ? 'Retirado por inasistencia a la asamblea'
                            : 'Socio retirado'}
                        </Badge>
                      )}
                      {socio.alertas.acuerdos_suspendidos > 0 && (
                        <Badge variant="warning">
                          {socio.alertas.acuerdos_suspendidos} acuerdo(s) suspendido(s)
                        </Badge>
                      )}
                      {socio.alertas.servicios_a_revisar > 0 && (
                        <Badge variant="warning">
                          {socio.alertas.servicios_a_revisar} servicio(s) a revisar
                        </Badge>
                      )}
                      {/* Fianzas: parte de su ahorro esta comprometida (req. 5) */}
                      {socio.alertas.ahorro_bloqueado_usd > 0 && (
                        <Badge variant="warning">
                          ${money(socio.alertas.ahorro_bloqueado_usd)} bloqueado por fianza
                        </Badge>
                      )}
                    </div>
                  </div>
                </Card>

                {/*
              Situacion por servicio: hasta cuando esta pagado cada uno, cuando
              pago por ultima vez y cuanto debe. Un resumen por servicio, no una
              fila por semana adeudada (req. 1).
            */}
                <OpcionesColecta
                  key={`situacion-${socio.id}`}
                  titulo="Estado y cobertura de los servicios"
                  resumen={`Última semana pagada: ${socio.ultima_semana_pagada_texto} · ${socio.atraso} semana(s) de atraso`}
                >
                  <SituacionSocio
                    servicios={socio.servicios ?? []}
                    semanaActualTexto={semanaActualTexto}
                    tasa={tasaSemanal?.tasa ?? null}
                  />
                </OpcionesColecta>

                {/* Cada 21 dias debe abonar a sus prestamos; se avisa desde el 18 */}
                <AvisoAbono aviso={socio.aviso_abono_prestamo} />

                {/* Si ha estado suspendido y por que: pesa al decidir un prestamo */}
                <HistorialSuspensiones
                  key={`historial-${socio.id}`}
                  historial={socio.historial_estados ?? []}
                  vecesSuspendido={socio.veces_suspendido ?? 0}
                />

                {/* PERIODO Y SEMANAS: el driver de todo el cobro */}
                <Card className="p-5">
                  <h3 className="text-lg font-semibold text-neutral-900">
                    ¿Cuántas semanas desea pagar?
                  </h3>
                  <p className="mb-4 mt-1 text-sm text-neutral-500">
                    El ahorro obligatorio y los servicios contratados se calculan juntos.
                  </p>
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="text-sm font-medium text-neutral-700">
                      <span className="mb-1.5 block">Semanas a cobrar *</span>
                      <input
                        type="number"
                        min={0}
                        max={104}
                        ref={campoSemanas}
                        value={semanas}
                        // 0 = solo ahorro adicional, sin cobrar servicios (07/11)
                        onChange={(e) => setSemanas(Math.max(0, Number(e.target.value) || 0))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            botonCobrar.current?.focus()
                          }
                        }}
                        className={`${controlClass} text-lg font-bold`}
                      />
                    </label>
                    <Button variant="outline" onClick={() => setSemanas(1)}>
                      1 semana
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() =>
                        setSemanas(Math.max(socio.semanas_para_ponerse_al_dia || 1, 1))
                      }
                    >
                      Poner al día · {Math.max(socio.semanas_para_ponerse_al_dia || 1, 1)}
                    </Button>
                    {/* Depositar en ahorro sin pagar semanas (pedido del 09/11) */}
                    {cuentasAhorro.length > 0 && (
                      <Button
                        variant={semanas === 0 ? 'primary' : 'outline'}
                        onClick={() => {
                          setSemanas(0)
                          window.setTimeout(() => campoAdicional.current?.focus(), 0)
                        }}
                      >
                        Solo abonar a ahorro
                      </Button>
                    )}
                  </div>
                  {socio?.socio_nuevo && (socio.semanas_minimas ?? 0) > 0 && (
                    <p
                      className={`mt-2 rounded-lg border px-3 py-2 text-xs ${
                        semanas > 0 && semanas < (socio.semanas_minimas ?? 0)
                          ? 'border-rose-200 bg-rose-50 text-rose-800'
                          : 'border-sky-200 bg-sky-50 text-sky-900'
                      }`}
                    >
                      Socio nuevo: se cobra la semana en curso y al menos una semana más (mínimo{' '}
                      {socio.semanas_minimas} semanas).
                    </p>
                  )}
                  {/* El abono a ahorro va siempre a la vista: es lo que se usa cuando
                      al socio le sobra dinero despues de pagar sus semanas */}
                  {cuentasAhorro.length > 0 && (
                    <div className="mt-4 flex flex-wrap items-end gap-3 rounded-lg border border-neutral-200 bg-neutral-50/60 px-4 py-3">
                      <label className="text-sm font-medium text-neutral-700">
                        <span className="mb-1.5 block">Abonar a ahorro (Bs)</span>
                        <input
                          ref={campoAdicional}
                          type="number"
                          step="0.01"
                          min={0}
                          value={adicionalAhorro}
                          onChange={(e) => setAdicionalAhorro(e.target.value)}
                          onFocus={(e) => e.target.select()}
                          className="w-40 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm tabular-nums outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
                        />
                      </label>
                      <p className="pb-2 text-xs text-neutral-500">
                        {semanas === 0
                          ? 'Solo abono a ahorro: no se cobran semanas ni servicios.'
                          : `Se suma al cobro de ${semanas} semana(s). Opcional, sin tope de monto.`}
                      </p>
                    </div>
                  )}
                  <div className="mt-4">
                    <OpcionesColecta
                      titulo="Período y referencia del recibo"
                      resumen={`Semana ${semanaCobro} de ${anoCobro}${referencia ? ` · Ref. ${referencia}` : ' · Referencia opcional'}`}
                    >
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <label className="text-sm font-medium text-neutral-700">
                          <span className="mb-1.5 block">Semana de cobro</span>
                          <input
                            type="number"
                            min={1}
                            max={53}
                            value={semanaCobro}
                            onChange={(e) => setSemanaCobro(Number(e.target.value) || 1)}
                            className={controlClass}
                          />
                        </label>
                        <label className="text-sm font-medium text-neutral-700">
                          <span className="mb-1.5 block">Año de cobro</span>
                          <input
                            type="number"
                            min={2020}
                            max={2100}
                            value={anoCobro}
                            onChange={(e) =>
                              setAnoCobro(Number(e.target.value) || new Date().getFullYear())
                            }
                            className={controlClass}
                          />
                        </label>
                        <label className="text-sm font-medium text-neutral-700">
                          <span className="mb-1.5 block">Referencia</span>
                          <input
                            value={referencia}
                            onChange={(e) => setReferencia(e.target.value)}
                            placeholder="N° recibo"
                            className={controlClass}
                          />
                        </label>
                      </div>
                    </OpcionesColecta>
                  </div>

                  <p className="mt-2 text-xs text-neutral-500">
                    Las semanas multiplican por igual el ahorro y cada servicio contratado. Arranca
                    en lo que hace falta para ponerlo al dia ({socio.semanas_para_ponerse_al_dia}{' '}
                    semana
                    {socio.semanas_para_ponerse_al_dia === 1 ? '' : 's'}).
                    {tarifas && (
                      <>
                        {' '}
                        Las semanas pendientes se suman a las adelantadas; la politica admite{' '}
                        {tarifas.max_semanas_adelanto} de adelanto.
                      </>
                    )}
                  </p>

                  {/* Tarifas vigentes, de SOLO LECTURA: se cambian en Parametros */}
                  {tarifas && (
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
                      <span className="font-medium text-neutral-500">Tarifas semanales</span>
                      <span className="tabular-nums">Ahorro ${money(tarifas.ahorro_usd)}</span>
                      <span className="tabular-nums">
                        Funeraria ${money(tarifas.funeraria_usd)}
                      </span>
                      <span className="tabular-nums">Salud ${money(tarifas.salud_usd)}</span>
                      <span className="text-neutral-400">Se configuran en Parámetros</span>
                    </div>
                  )}

                  {/* Asistencia a asamblea: la caja es donde se ve al socio */}
                  {asambleas.length > 0 && (
                    <label className="mt-4 block text-sm font-medium text-neutral-700">
                      <span className="mb-1.5 block">Asistió a la asamblea</span>
                      <select
                        value={asambleaId}
                        onChange={(e) =>
                          setAsambleaId(e.target.value === '' ? '' : Number(e.target.value))
                        }
                        className={controlClass}
                      >
                        <option value="">No registrar asistencia</option>
                        {asambleas.map((a) => {
                          const yaAsistio = socio.asambleas_asistidas.includes(a.id)
                          return (
                            <option key={a.id} value={a.id} disabled={yaAsistio}>
                              {a.titulo} · {fechaCorta(a.fecha, true)}
                              {yaAsistio ? ' (ya registrada)' : ''}
                            </option>
                          )
                        })}
                      </select>
                    </label>
                  )}
                </Card>

                {/*
              DESGLOSE DEL COBRO SEMANAL

              Ya no hay casillas por servicio. El cliente fue explicito: los
              servicios contratados se pagan juntos con el ahorro obligatorio,
              y no se puede elegir pagar solo uno. Lo unico que decide el cajero
              es la cantidad de semanas; el importe lo calcula el backend.
            */}
                <PaqueteSemanalCard
                  paquete={paquete}
                  cargando={calculandoPaquete}
                  semanas={semanas}
                />

                {/* AHORRO: saldo, ahorro adicional y ultimos movimientos */}
                {cuentasAhorro.length > 0 && (
                  <OpcionesColecta
                    key={`Movimientos de ahorro-${socio.id}`}
                    titulo="Movimientos de ahorro"
                    resumen={` ${cuentasAhorro.length} cuenta(s) · ${adicional > 0 ? `${money(adicional)} Bs adicional incluido` : 'Saldo y últimos movimientos'}`}
                  >
                    <div className="flex items-center gap-2 border-b border-neutral-200 bg-neutral-50 px-5 py-3">
                      <Wallet className="h-4 w-4 text-primary-600" />
                      <h3 className="text-sm font-semibold text-neutral-800">Ahorro</h3>
                      <span className="text-xs text-neutral-500">({cuentasAhorro.length})</span>
                    </div>


                    <div className="divide-y divide-neutral-100">
                      {cuentasAhorro.map((cuenta) => (
                        <div key={claveCobrable(cuenta)} className="px-5 py-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <p className="text-sm font-medium text-neutral-900">
                                <EnlaceHistorial
                                  onClick={() => setHistorial({ servicio: 'ahorro', id: cuenta.referencia_id })}
                                >
                                  {cuenta.titulo}
                                </EnlaceHistorial>
                              </p>
                              <p className="text-xs text-neutral-500">{cuenta.detalle}</p>
                            </div>
                            <div className="text-right tabular-nums">
                              <p className="text-sm font-semibold text-neutral-900">
                                ${money(cuenta.saldo_usd ?? 0)}
                              </p>
                              <p className="text-xs text-neutral-500">
                                {money(cuenta.saldo_bs ?? 0)} Bs
                              </p>
                              {(cuenta.bloqueado_usd ?? 0) > 0 && (
                                <p className="mt-1 text-xs text-amber-700">
                                  Disponible ${money(cuenta.disponible_usd ?? 0)} · $
                                  {money(cuenta.bloqueado_usd ?? 0)} en fianza
                                </p>
                              )}
                            </div>
                          </div>

                          {/*
                        La libreta, como la lee el personal en el sistema
                        actual: item, fecha, documento, importe y el saldo con
                        el que quedo la cuenta. El cajero digital se marca
                        aparte, que es lo que alli se ve como CAJ_DIG.
                      */}
                          {(cuenta.movimientos_recientes?.length ?? 0) > 0 && (
                            <div className="mt-3 overflow-x-auto border-t border-neutral-100 pt-2">
                              <table className="min-w-full text-xs">
                                <thead>
                                  <tr className="text-[10px] uppercase tracking-wide text-neutral-400">
                                    <th className="py-1 pr-3 text-left font-medium">Item</th>
                                    <th className="py-1 pr-3 text-left font-medium">Fecha</th>
                                    <th className="py-1 pr-3 text-left font-medium">Doc.</th>
                                    <th className="py-1 pr-3 text-left font-medium">Tipo</th>
                                    <th className="py-1 pr-3 text-right font-medium">Monto Bs</th>
                                    <th className="py-1 text-right font-medium">Saldo Bs</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {cuenta.movimientos_recientes!.map((m) => (
                                    <tr key={m.id} className="border-t border-neutral-50">
                                      <td className="py-1 pr-3 tabular-nums text-neutral-500">
                                        {m.item}
                                      </td>
                                      <td className="whitespace-nowrap py-1 pr-3 text-neutral-600">
                                        {new Date(m.fecha).toLocaleDateString('es-VE')}
                                      </td>
                                      <td className="whitespace-nowrap py-1 pr-3">
                                        {m.canal === 'digital' ? (
                                          <span className="rounded bg-primary-50 px-1.5 py-0.5 font-medium text-primary-700">
                                            CAJ_DIG
                                          </span>
                                        ) : (
                                          <span className="text-neutral-500">{m.documento}</span>
                                        )}
                                      </td>
                                      <td className="py-1 pr-3 text-neutral-600">{m.tipo}</td>
                                      <td className="py-1 pr-3 text-right tabular-nums font-medium text-neutral-800">
                                        {money(m.monto_bs)}
                                      </td>
                                      <td className="py-1 text-right tabular-nums text-neutral-600">
                                        {money(m.saldo_bs)}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </OpcionesColecta>
                )}

                {/* PRESTAMOS: abonar es voluntario y va aparte del paquete */}
                {prestamos.length > 0 && (
                  <OpcionesColecta
                    key={`Abonar a préstamos-${socio.id}`}
                    titulo="Abonar a préstamos"
                    resumen={`${prestamos.length} préstamo(s) · ${totalVoluntario > 0 ? `$${money(totalVoluntario)} en abonos incluidos` : 'Seleccione un préstamo para agregar un abono'}`}
                  >
                    <div className="flex items-center gap-2 border-b border-neutral-200 bg-neutral-50 px-5 py-3">
                      <DollarSign className="h-4 w-4 text-emerald-600" />
                      <h3 className="text-sm font-semibold text-neutral-800">Préstamos</h3>
                      <span className="text-xs text-neutral-500">
                        ({prestamos.length}) · abono voluntario
                      </span>
                    </div>

                    <div className="divide-y divide-neutral-100">
                      {prestamos.map((prestamo) => {
                        const clave = claveCobrable(prestamo)
                        const linea = lineas[clave]
                        const marcado = Boolean(linea)
                        const cobro = cobroDeAbono(prestamo, linea?.monto_usd)

                        return (
                          <div
                            key={clave}
                            className={`px-5 py-4 transition ${marcado ? 'bg-primary-50/40' : ''}`}
                          >
                            <div className="flex flex-wrap items-start gap-4">
                              <input
                                type="checkbox"
                                aria-label={`Agregar abono a ${prestamo.categoria ?? prestamo.titulo}, pagaré ${prestamo.numero_pagare ?? 'sin número'}`}
                                checked={marcado}
                                onChange={() => alternarLinea(prestamo)}
                                className="mt-1 h-5 w-5 rounded border-neutral-300 text-primary-600 focus:ring-primary-500"
                              />

                              <div className="min-w-[200px] flex-1">
                                <p className="text-sm font-medium text-neutral-900">
                                  {prestamo.categoria ?? prestamo.titulo}
                                </p>
                                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                                  <span className="font-mono">
                                    <EnlaceHistorial
                                      onClick={() => setHistorial({ servicio: 'prestamo', id: prestamo.referencia_id })}
                                    >
                                      {prestamo.numero_pagare ?? 'Ver historial'}
                                    </EnlaceHistorial>
                                  </span>
                                  {/* La moneda va aparte de la categoria: en el
                                  sistema actual son dos campos distintos, y eso
                                  resuelve la duda de si "divisa" era un tipo de
                                  prestamo (no lo es, es la moneda). */}
                                  <span className="rounded bg-neutral-100 px-1.5 py-0.5 font-medium text-neutral-700">
                                    {prestamo.moneda === 'USD' ? 'Divisas' : 'Bolivares'}
                                  </span>
                                  <span>
                                    Otorgado{' '}
                                    {prestamo.fecha_desembolso
                                      ? fechaCorta(prestamo.fecha_desembolso, true)
                                      : '—'}
                                  </span>
                                  {/* El dato por el que hoy hay que abrir otra
                                  pantalla: cuando pago por ultima vez */}
                                  {prestamo.fecha_ultimo_abono ? (
                                    <span className="font-medium text-neutral-700">
                                      Ultimo abono{' '}
                                      {new Date(prestamo.fecha_ultimo_abono).toLocaleDateString(
                                        'es-VE'
                                      )}
                                    </span>
                                  ) : (
                                    <span className="text-amber-700">Sin abonos</span>
                                  )}
                                </div>

                                {/* Monto, abonado y saldo en LAS DOS monedas, como
                                en el sistema actual, y en columnas alineadas
                                para que no se amontonen ni se corten. */}
                                <div className="mt-2 overflow-x-auto">
                                  <table className="min-w-full text-xs">
                                    <thead>
                                      <tr className="text-[10px] uppercase tracking-wide text-neutral-400">
                                        <th className="py-1 pr-3 text-left font-medium"></th>
                                        <th className="py-1 pr-4 text-right font-medium">Bs</th>
                                        <th className="py-1 text-right font-medium">USD</th>
                                      </tr>
                                    </thead>
                                    <tbody className="tabular-nums">
                                      <tr>
                                        <td className="py-0.5 pr-3 text-neutral-500">Monto</td>
                                        <td className="py-0.5 pr-4 text-right text-neutral-700">
                                          {money(prestamo.monto_original_bs ?? 0)}
                                        </td>
                                        <td className="py-0.5 text-right text-neutral-700">
                                          {money(prestamo.monto_original_usd ?? 0)}
                                        </td>
                                      </tr>
                                      <tr>
                                        <td className="py-0.5 pr-3 text-neutral-500">Abonado</td>
                                        <td className="py-0.5 pr-4 text-right text-neutral-700">
                                          {money(prestamo.abonado_bs ?? 0)}
                                        </td>
                                        <td className="py-0.5 text-right text-neutral-700">
                                          {money(prestamo.abonado_usd ?? 0)}
                                        </td>
                                      </tr>
                                      <tr className="border-t border-neutral-100">
                                        <td className="py-0.5 pr-3 font-medium text-neutral-700">
                                          Saldo
                                        </td>
                                        <td className="py-0.5 pr-4 text-right font-semibold text-neutral-900">
                                          {money(prestamo.saldo_bs ?? 0)}
                                        </td>
                                        <td className="py-0.5 text-right font-semibold text-neutral-900">
                                          {money(prestamo.saldo_usd ?? 0)}
                                        </td>
                                      </tr>
                                      {(prestamo.saldo_mora_usd ?? 0) > 0 && (
                                        <tr>
                                          <td className="py-0.5 pr-3 text-error-600">Mora</td>
                                          <td className="py-0.5 pr-4 text-right text-error-600">
                                            —
                                          </td>
                                          <td className="py-0.5 text-right font-medium text-error-600">
                                            {money(prestamo.saldo_mora_usd ?? 0)}
                                          </td>
                                        </tr>
                                      )}
                                    </tbody>
                                  </table>
                                </div>
                              </div>

                              {marcado && (
                                <div className="flex flex-wrap items-end gap-3">
                                  {/* La cuota de hoy (capital + interes corrido + mora) es la
                                  sugerencia; el socio puede abonar otro monto (03/12) */}
                                  {prestamo.monto_sugerido_usd != null && (
                                    <button
                                      type="button"
                                      onClick={() => cambiarMonto(prestamo, String(capitalDeCuota(prestamo)))}
                                      className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-700 hover:bg-neutral-50"
                                      title="Capital de la cuota más el interés corrido hasta hoy"
                                    >
                                      Cuota de hoy ${money(prestamo.monto_sugerido_usd)}
                                    </button>
                                  )}
                                  {/* Varias cuotas de una vez (03/12): un capital por
                                  cuota, el interés y la mora una sola vez */}
                                  {prestamo.monto_sugerido_usd != null &&
                                    (prestamo.cuota_semanal_usd ?? 0) > 0 &&
                                    [2, 3]
                                      .filter((n) => (n - 1) * (prestamo.cuota_semanal_usd ?? 0) < (prestamo.saldo_capital_usd ?? 0))
                                      .map((n) => {
                                        const total =
                                          Math.round(
                                            (prestamo.monto_sugerido_usd! +
                                              Math.min(
                                                (n - 1) * (prestamo.cuota_semanal_usd ?? 0),
                                                Math.max(
                                                  0,
                                                  (prestamo.saldo_capital_usd ?? 0) - (prestamo.cuota_semanal_usd ?? 0)
                                                )
                                              )) *
                                              100
                                          ) / 100
                                        return (
                                          <button
                                            key={n}
                                            type="button"
                                            onClick={() => cambiarMonto(prestamo, String(redondear(total - (prestamo.interes_a_cobrar_usd ?? 0))))}
                                            className="rounded-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-700 hover:bg-neutral-50"
                                          >
                                            {n} cuotas ${money(total)}
                                          </button>
                                        )
                                      })}
                                  <label className="text-xs font-medium text-neutral-600">
                                    <span className="mb-1 block">Abono a capital USD (u otro monto)</span>
                                    <input
                                      type="number"
                                      step="0.01"
                                      min={0}
                                      value={linea!.monto_usd}
                                      onChange={(e) => cambiarMonto(prestamo, e.target.value)}
                                      className="w-32 rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm font-semibold tabular-nums outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
                                    />
                                  </label>
                                  <div className="pb-2 text-xs tabular-nums text-neutral-500">
                                    {cobro.interes > 0 &&
                                      `+ interés $${money(cobro.interes)} = $${money(cobro.total)} `}
                                    = {money(cobro.total * (tasa ?? 0))} Bs
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </OpcionesColecta>
                )}

                {/* REINTEGROS: solo tienen sentido en acuerdos suspendidos */}
                {suspendidos.length > 0 && (
                  <Card padding="none" className="overflow-hidden">
                    <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-5 py-3">
                      <AlertTriangle className="h-4 w-4 text-amber-600" />
                      <h3 className="text-sm font-semibold text-amber-900">Acuerdos suspendidos</h3>
                    </div>

                    <div className="divide-y divide-neutral-100">
                      {suspendidos.map((cobrable) => {
                        const clave = claveCobrable(cobrable)
                        return (
                          <div key={clave} className="flex flex-wrap items-end gap-3 px-5 py-4">
                            <div className="min-w-[200px] flex-1">
                              <p className="text-sm font-medium text-neutral-900">
                                {etiquetaServicio(cobrable.tipo)} · {cobrable.titulo}
                              </p>
                              <p className="text-xs text-neutral-500">{cobrable.detalle}</p>
                            </div>
                            <label className="text-xs font-medium text-amber-900">
                              <span className="mb-1 block">Reintegro (USD)</span>
                              <input
                                type="number"
                                step="0.01"
                                min={0}
                                value={reintegros[clave] ?? ''}
                                onChange={(e) =>
                                  setReintegros((prev) => ({
                                    ...prev,
                                    [clave]: e.target.value,
                                  }))
                                }
                                placeholder="0.00"
                                className="w-32 rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm tabular-nums outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-100"
                              />
                            </label>
                            <p className="pb-2 text-xs text-amber-800">
                              Cargo por reactivar. No cubre semanas de atraso.
                            </p>
                          </div>
                        )
                      })}
                    </div>
                  </Card>
                )}
              </div>

              {/* Columna derecha: el total, siempre a la vista */}
              <div className="lg:sticky lg:top-20 lg:self-start">
                <Card className="p-5">
                  <div className="flex items-center gap-2">
                    <Calculator className="h-5 w-5 text-primary-600" />
                    <h3 className="text-sm font-semibold uppercase tracking-wide text-neutral-500">
                      Revisar y cobrar
                    </h3>
                  </div>

                  <p className="mt-4 break-words text-3xl font-bold tabular-nums text-neutral-900">
                    ${money(totalUsd)}
                  </p>
                  <p className="mt-1 text-lg text-neutral-600">{money(totalBs)} Bs</p>
                  <p className="mt-1 text-xs text-neutral-500">
                    {cantidadLineas} concepto(s) · {semanas} semana(s) · tasa de la semana{' '}
                    {money(tasaSemanal?.tasa ?? 0, 4)}
                    {totalVoluntario > 0 && ` · préstamos a ${money(tasa ?? 0, 4)}`}
                  </p>

                  {/*
                Desglose por concepto. Los subtotales de ahorro, funeraria y
                salud salen del paquete que calculo el backend, asi que la
                pantalla no puede mostrar un numero y cobrar otro.
              */}
                  <div className="mt-4 space-y-2 border-t border-neutral-200 pt-4">
                    {paquete &&
                      (
                        [
                          ['ahorro', paquete.totales.ahorro_usd, paquete.totales.ahorro_bs],
                          [
                            'funeraria',
                            paquete.totales.funeraria_usd,
                            paquete.totales.funeraria_bs,
                          ],
                          ['salud', paquete.totales.salud_usd, paquete.totales.salud_bs],
                        ] as const
                      ).map(([tipo, usd, bs]) => {
                        if (usd === 0) return null
                        return (
                          <div key={tipo} className="rounded-lg bg-neutral-50 px-3 py-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="flex items-center gap-1.5 text-sm font-medium text-neutral-800">
                                {iconoServicio(tipo)}
                                {etiquetaServicio(tipo)}
                              </span>
                              <span className="text-sm font-semibold tabular-nums text-neutral-900">
                                ${money(usd)}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs tabular-nums text-neutral-500">
                              {money(bs)} Bs · {semanas} semana(s)
                              {tipo === 'ahorro' && adicional > 0
                                ? ` · incluye ${money(adicional)} Bs adicional`
                                : ''}
                            </p>
                          </div>
                        )
                      })}

                    {/* Abonos a prestamo: voluntarios, fuera del paquete semanal */}
                    {totalVoluntario > 0 && (
                      <div className="rounded-lg bg-neutral-50 px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 text-sm font-medium text-neutral-800">
                            {iconoServicio('prestamo')}
                            {etiquetaServicio('prestamo')}
                          </span>
                          <span className="text-sm font-semibold tabular-nums text-neutral-900">
                            ${money(totalVoluntario)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-neutral-500">
                          Abono voluntario
                          {interesVoluntario > 0 && ` · incluye $${money(interesVoluntario)} de interés`}
                        </p>
                      </div>
                    )}

                    {totalReintegros > 0 && (
                      <div className="rounded-lg bg-amber-50 px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium text-amber-900">Reintegros</span>
                          <span className="text-sm font-semibold tabular-nums text-amber-900">
                            ${money(totalReintegros)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-amber-700">
                          Reactivacion de acuerdos suspendidos
                        </p>
                      </div>
                    )}

                    {totalUsd === 0 && (
                      <p className="text-sm text-neutral-400">Indique las semanas a cobrar</p>
                    )}
                  </div>

                  <label className="mt-4 block text-xs font-medium text-neutral-600">
                    <span className="mb-1 block">Observaciones</span>
                    <textarea
                      value={observaciones}
                      onChange={(e) => setObservaciones(e.target.value)}
                      rows={2}
                      className={`${controlClass} resize-y`}
                      placeholder="Opcional"
                    />
                  </label>

                  <Button
                    ref={botonCobrar}
                    onClick={() => void cobrar()}
                    disabled={
                      !puedeCobrar || totalUsd <= 0 || cobrando || calculandoPaquete || !paquete
                    }
                    className="mt-4 w-full justify-center py-3 text-base"
                  >
                    {cobrando ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <Receipt className="h-5 w-5" />
                    )}
                    {cobrando
                      ? 'Registrando...'
                      : calculandoPaquete
                        ? 'Calculando total…'
                        : `Registrar cobro · $${money(totalUsd)}`}
                  </Button>

                  {!puedeCobrar && (
                    <p className="mt-2 text-center text-xs text-neutral-500">
                      Su usuario no tiene permiso para cobrar
                    </p>
                  )}
                </Card>
              </div>
            </div>
          )}
        </>
      )}

      <ConciliacionCaja
        open={modalConciliacion}
        onClose={() => setModalConciliacion(false)}
        onCerrarCaja={() => {
          setModalConciliacion(false)
          setModalCierre(true)
        }}
      />

      <CierresCaja
        open={modalCierres}
        onClose={() => setModalCierres(false)}
        onAbrir={setCierreAbierto}
        version={versionCierres}
      />
      {/* Va después de la lista: se abre encima y al cerrarlo se vuelve a ella */}
      <ConciliacionCaja
        open={cierreAbierto !== null}
        cierreId={cierreAbierto}
        onClose={() => setCierreAbierto(null)}
        onCambio={() => setVersionCierres((v) => v + 1)}
      />

      <ReversoCobro
        open={modalReverso}
        onClose={() => setModalReverso(false)}
        onReversado={() => {
          void cargarResumen()
          // El socio en pantalla vuelve a como estaba antes del cobro
          if (socio) void refrescarSocio(socio)
        }}
      />

      {/* MODAL: CIERRE DE CAJA */}
      {modalCierre && previoCierre && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <Card
            padding="none"
            className="flex max-h-[calc(100vh-2rem)] w-full max-w-4xl flex-col overflow-hidden border-neutral-200"
          >
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 px-6 py-4">
              <div>
                <h2 className="text-xl font-semibold text-neutral-900">Cerrar caja</h2>
                <p className="mt-1 text-sm text-neutral-500">
                  {previoCierre.cantidad_transacciones} operacion(es) desde el ultimo cierre
                </p>
              </div>
              <button
                onClick={() => setModalCierre(false)}
                className="rounded-lg p-2 text-neutral-500 transition hover:bg-neutral-100"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5" onKeyDown={alEnter}>
              <div className="space-y-2">
                {[
                  {
                    label: 'Ahorro',
                    usd: previoCierre.totales.ahorro_usd,
                    bs: previoCierre.totales.ahorro_bs,
                  },
                  {
                    label: 'Funeraria',
                    usd: previoCierre.totales.funeraria_usd,
                    bs: previoCierre.totales.funeraria_bs,
                  },
                  {
                    label: 'Salud',
                    usd: previoCierre.totales.salud_usd,
                    bs: previoCierre.totales.salud_bs,
                  },
                  {
                    label: 'Préstamos',
                    usd: previoCierre.totales.prestamos_usd,
                    bs: previoCierre.totales.prestamos_bs,
                  },
                ].map((fila) => (
                  <div
                    key={fila.label}
                    className="flex items-center justify-between rounded-lg bg-neutral-50 px-4 py-2.5"
                  >
                    <span className="text-sm text-neutral-700">{fila.label}</span>
                    <span className="text-sm font-medium text-neutral-900">
                      Bs {money(fila.bs)}
                      <span className="ml-1.5 text-xs text-emerald-600">${money(fila.usd)}</span>
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between rounded-lg border-2 border-primary-200 bg-primary-50 px-4 py-3">
                <span className="text-sm font-semibold text-primary-900">Total general</span>
                <span className="text-lg font-bold text-primary-900">
                  Bs {money(previoCierre.totales.total_bs)}
                  <span className="ml-2 text-sm font-medium text-emerald-600">
                    ${money(previoCierre.totales.total_usd)}
                  </span>
                </span>
              </div>

              {cobrosPorCerrar ? (
                <ListadoCobros movimientos={cobrosPorCerrar} />
              ) : (
                <p className="text-center text-sm text-neutral-500">Cargando los cobros...</p>
              )}

              <label className="block text-sm font-medium text-neutral-700">
                <span className="mb-1.5 block">Observaciones del cierre</span>
                <textarea
                  value={obsCierre}
                  onChange={(e) => setObsCierre(e.target.value)}
                  rows={3}
                  className={`${controlClass} resize-y`}
                  placeholder="Diferencias, novedades del turno..."
                />
              </label>

              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                <p>
                  Los cobros de un cierre ya no se reversan. El dinero contado y las observaciones sí se
                  pueden corregir después, en «Ver cierres».
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-neutral-200 px-6 py-4">
              <Button variant="ghost" onClick={() => setModalCierre(false)} disabled={cerrando}>
                Cancelar
              </Button>
              {/* Conciliar e imprimir antes de cerrar (15/12) */}
              <Button
                variant="outline"
                onClick={() => {
                  setModalCierre(false)
                  setModalConciliacion(true)
                }}
                disabled={cerrando}
              >
                <Scale className="h-4 w-4" />
                Cuadrar caja e imprimir
              </Button>
              <Button onClick={() => void confirmarCierre()} disabled={cerrando}>
                {cerrando ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Lock className="h-4 w-4" />
                )}
                Confirmar cierre
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
