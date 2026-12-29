/**
 * ============================================
 * PAGE: PRESTAMOS
 * ============================================
 * El sistema viejo reparte esto en cinco items de menu: Prestamos, Prestamos
 * por Cobrar, Cobrados, Morosos y Emitidos. Aca conviven en una pantalla con
 * un filtro de cartera, mas la ficha del prestamo con su plan de pagos.
 *
 * Antes de otorgar se simula: el socio ve la cuota y el total a pagar sin que
 * se cree nada, que hoy se calcula a mano.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  DollarSign,
  Search,
  PlusCircle,
  Loader2,
  AlertTriangle,
  X,
  Eye,
  Calculator,
  TrendingDown,
  CheckCircle2,
  Users,
  Printer,
  Wallet,
  RotateCcw,
  ChevronUp,
  ChevronDown,
} from 'lucide-react'
import { Card } from '../components/ui/Card'
import { DiferencialCambiario } from '../components/prestamos/DiferencialCambiario'
import { FichaFiador } from '../components/prestamos/FichaFiador'
import { Button } from '../components/ui/Button'
import { esReversableHoy } from '../utils/reversoDelDia'
import { Badge } from '../components/ui/Badge'
import { FiltroFechas } from '../components/ui/FiltroFechas'
import { CobrosPrestamos } from '../components/prestamos/CobrosPrestamos'
import { textoRango, type RangoFechas } from '../utils/rangoFechas'
import { PrintableListado } from '../components/print/PrintableListado'
import { PrintableLibretaPrestamo } from '../components/print/PrintableLibretaPrestamo'
import { PrintablePagarePrestamo } from '../components/print/PrintablePagarePrestamo'
import * as prestamosService from '../services/prestamosService'
import * as sociosService from '../services/sociosService'
import type {
  AbonoPrestamo,
  FilaCartera,
  PrestamoDetalle,
  ReporteCartera,
  Simulacion,
  TipoPrestamo,
} from '../services/prestamosService'
import type { Socio, AvalRetiro as AvalRetiroSocio } from '../services/sociosService'
import { getErrorMessage } from '../services/api'
import { formatearFecha } from '../utils/formatters'
import { usePermissions } from '../store/authStore'
import { useEnterNavigation } from '../hooks/useEnterNavigation'
import { DistintivoTrabajadorTriunfo } from '../components/socios/DistintivoTrabajadorTriunfo'

const controlClass =
  'w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm text-neutral-900 outline-none transition-all focus:border-primary-500 focus:ring-2 focus:ring-primary-100'

const labelClass = 'block text-sm font-medium text-neutral-700'

const money = (v: number | string | null | undefined): string =>
  Number(v ?? 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// El interés diario es de céntimos: con 2 decimales $0,0667 se vería $0,07
const money4 = (v: number | string | null | undefined): string =>
  Number(v ?? 0).toLocaleString('es-VE', { minimumFractionDigits: 4, maximumFractionDigits: 4 })

const VISTAS = [
  // Los que esperan la reunion de los martes
  { id: 'solicitudes', label: 'En solicitud' },
  { id: 'por_cobrar', label: 'Por cobrar' },
  { id: 'morosos', label: 'Morosos' },
  { id: 'cobrados', label: 'Cobrados' },
  { id: 'emitidos', label: 'Todos los emitidos' },
]

/** Los abonos recibidos, no préstamos: tiene su propia pantalla */
const VISTA_COBROS = 'cobros'

/** Qué fecha se busca en cada vista */
const ETIQUETA_FECHA: Record<string, string> = { solicitudes: 'Solicitado', cobrados: 'Terminado de pagar' }

const badgeEstado = (estado: string) => {
  if (estado === 'solicitado') return <Badge variant="warning">En solicitud</Badge>
  if (estado === 'aprobado') return <Badge variant="info">Aprobado</Badge>
  if (estado === 'saldado') return <Badge variant="success">Saldado</Badge>
  if (estado === 'moroso') return <Badge variant="error">Moroso</Badge>
  if (estado === 'cancelado') return <Badge variant="neutral">Cancelado</Badge>
  if (estado === 'refinanciado') return <Badge variant="warning">Refinanciado</Badge>
  return <Badge variant="info">Activo</Badge>
}

// El dia de Venezuela: toISOString daba el dia siguiente despues de las 8 pm
const hoyISO = (): string => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Caracas' })

export default function PrestamosPage() {
  // Toda impresion pasa por la vista previa (pedido de la cooperativa, 16/11)
  const [vistaPrevia, setVistaPrevia] = useState(false)
  const { hasPermission } = usePermissions()
  const puedeOtorgar = hasPermission('prestamos', 'create')
  const puedeAbonar = hasPermission('prestamos', 'update')
  const puedeReversar = hasPermission('prestamos', 'delete')
  const puedeAprobar = hasPermission('prestamos', 'approve')
  const alEnter = useEnterNavigation()

  const [vista, setVista] = useState('por_cobrar')
  const [cartera, setCartera] = useState<ReporteCartera | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [busqueda, setBusqueda] = useState('')
  const [fechas, setFechas] = useState<RangoFechas>({ desde: '', hasta: '' })
  const pedidoCartera = useRef(0)

  const [detalle, setDetalle] = useState<PrestamoDetalle | null>(null)
  /** Libreta del prestamo en vista previa: movimientos o encabezado del socio */
  const [libretaPrestamo, setLibretaPrestamo] = useState<'movimientos' | 'encabezado' | null>(null)
  // Pagaré para imprimir: se abre solo al otorgar y desde la ficha (03/12)
  const [pagare, setPagare] = useState<PrestamoDetalle | null>(null)
  const [cargandoDetalle, setCargandoDetalle] = useState(false)

  // --- Alta ---
  const [modalNuevo, setModalNuevo] = useState(false)
  const [tipos, setTipos] = useState<TipoPrestamo[]>([])
  const [cedulaSocio, setCedulaSocio] = useState('')
  const [socioElegido, setSocioElegido] = useState<Socio | null>(null)
  const [tipoId, setTipoId] = useState<number | ''>('')
  const [monto, setMonto] = useState('')
  const [fechaDesembolso, setFechaDesembolso] = useState(hoyISO())
  // Inicial: con ahorro en divisas, en bolivares, o mezclando las dos
  const [inicialAhorro, setInicialAhorro] = useState('')
  const [inicialBs, setInicialBs] = useState('')
  // La inicial de su bolsillo en dólares: se descuenta del préstamo (03/12)
  const [inicialEfectivo, setInicialEfectivo] = useState('')
  // Aval de retiro del trabajador que respalda el préstamo (04/12)
  const [avalUsado, setAvalUsado] = useState('')
  const [avalSocio, setAvalSocio] = useState<AvalRetiroSocio | null>(null)
  // Cuánto bloquear de su ahorro y cuántos bolívares se entregan (29/12): lo
  // escribe la cooperativa; vacío, lo calcula el sistema
  const [bloqueoAhorro, setBloqueoAhorro] = useState('')
  const [entregaBs, setEntregaBs] = useState('')
  const [ahorroLibreSocio, setAhorroLibreSocio] = useState<number | null>(null)
  const [simulacion, setSimulacion] = useState<Simulacion | null>(null)
  // Con lo que cada fiador tenía bloqueado y disponible al agregarlo (03/12)
  const [fiadores, setFiadores] = useState<
    { socio: Socio; monto: string; bloqueado_usd?: number; disponible_usd?: number }[]
  >([])
  // Ficha del fiador en ventana: al buscarlo, antes de agregarlo, y para
  // volver a verla desde la lista (01/12)
  const [fichaFiador, setFichaFiador] = useState<{ socio: Socio; soloVer: boolean } | null>(null)
  const [cedulaFiador, setCedulaFiador] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [errorForm, setErrorForm] = useState('')

  // --- Aprobacion en la reunion de los martes ---
  const [aprobando, setAprobando] = useState(false)
  const [fechaEntrega, setFechaEntrega] = useState(hoyISO())
  const [aprobInicialAhorro, setAprobInicialAhorro] = useState('')
  const [aprobInicialBs, setAprobInicialBs] = useState('')
  const [aprobInicialEfectivo, setAprobInicialEfectivo] = useState('')
  const [aprobEntregaBs, setAprobEntregaBs] = useState('')

  // --- Abono ---
  const [modalAbono, setModalAbono] = useState(false)
  const [montoAbono, setMontoAbono] = useState('')
  const [abonando, setAbonando] = useState(false)

  // --- Reverso de abono ---
  const [abonoAReversar, setAbonoAReversar] = useState<AbonoPrestamo | null>(null)
  const [motivoReverso, setMotivoReverso] = useState('')
  const [reversando, setReversando] = useState(false)

  const cargar = useCallback(async () => {
    if (vista === VISTA_COBROS) return
    // Cambiando rápido de vista o de fecha, sólo vale la última respuesta
    const pedido = ++pedidoCartera.current
    const vigente = () => pedido === pedidoCartera.current
    setCargando(true)
    setError('')
    try {
      const r = await prestamosService.obtenerCartera(vista, fechas)
      if (r.success && vigente()) setCartera(r.data)
    } catch (err) {
      if (vigente()) {
        setCartera(null)
        setError(getErrorMessage(err) || 'Error al cargar la cartera')
      }
    } finally {
      if (vigente()) setCargando(false)
    }
  }, [vista, fechas])

  useEffect(() => {
    void cargar()
  }, [cargar])

  useEffect(() => {
    void (async () => {
      try {
        const r = await prestamosService.obtenerTiposPrestamo()
        if (r.success) setTipos(r.data.filter((t) => t.estado))
      } catch {
        // el selector queda vacio; el error se ve al intentar simular
      }
    })()
  }, [])

  // ============================================
  // SIMULACION: se recalcula sola al cambiar los datos
  // ============================================
  useEffect(() => {
    const m = parseFloat(monto)
    if (!tipoId || !m || m <= 0) {
      setSimulacion(null)
      return
    }

    // Cómo paga la inicial cambia lo que debe (03/12): lo de su bolsillo se
    // descuenta del préstamo, lo cubierto con ahorro no
    const escribioInicial = inicialAhorro !== '' || inicialEfectivo !== '' || inicialBs !== ''
    const tipoMoneda = tipos.find((x) => x.id === Number(tipoId))?.moneda
    const t = window.setTimeout(async () => {
      try {
        const r = await prestamosService.simular({
          tipo_prestamo_id: Number(tipoId),
          monto_usd: m,
          fecha_desembolso: fechaDesembolso,
          ...(escribioInicial
            ? {
                inicial_ahorro_usd: parseFloat(inicialAhorro) || 0,
                inicial_efectivo_usd: tipoMoneda === 'USD' ? parseFloat(inicialEfectivo) || 0 : 0,
                inicial_efectivo_bs: tipoMoneda === 'USD' ? 0 : parseFloat(inicialBs) || 0,
              }
            : {}),
        })
        if (r.success) {
          setSimulacion(r.data)
          setErrorForm('')
        }
      } catch (err) {
        setSimulacion(null)
        setErrorForm(getErrorMessage(err) || '')
      }
    }, 350)
    return () => window.clearTimeout(t)
  }, [tipoId, tipos, monto, fechaDesembolso, inicialAhorro, inicialEfectivo, inicialBs])

  /**
   * Por expediente primero, que es como se trabaja en la oficina (01/12); si
   * no hay ningún expediente así, por cédula. Los ceros a la izquierda del
   * expediente no importan (00005 = 5).
   */
  const buscarSocio = async (termino: string, para: 'titular' | 'fiador') => {
    const texto = termino.trim()
    if (!texto) return
    try {
      // Búsqueda exacta: el expediente tal cual, y con o sin los ceros de la
      // izquierda (los viejos van con 5 dígitos: 00005)
      const sinCeros = texto.replace(/^0+/, '')
      const variantes = [...new Set([texto, sinCeros.padStart(5, '0'), sinCeros])].filter(Boolean)
      let candidatos: Socio[] = []
      for (const codigo of variantes) {
        const r = await sociosService.buscarSocioPorExpediente(codigo).catch(() => null)
        if (r?.success && r.data) {
          candidatos = [r.data]
          break
        }
      }
      if (candidatos.length === 0) {
        const soloDigitos = texto.replace(/\D/g, '')
        const c = soloDigitos ? await sociosService.buscarSocioPorCedula(soloDigitos) : null
        candidatos = c?.success ? c.data : []
      }
      const activos = candidatos.filter((s) => s.estado === 'activo')
      if (activos.length > 1) {
        setErrorForm(
          `La cédula tiene ${activos.length} expedientes activos (${activos.map((s) => s.codigo_socio).join(', ')}): busque por expediente`
        )
        return
      }
      const encontrado = activos[0] ?? null
      if (!encontrado) {
        setErrorForm(
          candidatos.length
            ? `El socio ${candidatos[0]!.codigo_socio} no está activo (${candidatos[0]!.estado})`
            : 'No se encontró un socio con ese expediente ni esa cédula'
        )
        return
      }
      setErrorForm('')
      if (para === 'titular') {
        setSocioElegido(encontrado)
        setCedulaSocio('')
      } else {
        if (encontrado.id === socioElegido?.id) {
          setErrorForm('El socio no puede ser fiador de su propio prestamo')
          return
        }
        if (fiadores.some((f) => f.socio.id === encontrado.id)) {
          setErrorForm('Ese fiador ya esta en la lista')
          return
        }
        // Primero se ve su ficha y ahí se escribe con cuánto respalda
        setFichaFiador({ socio: encontrado, soloVer: false })
      }
    } catch (err) {
      setErrorForm(getErrorMessage(err) || 'Error al buscar el socio')
    }
  }

  const abrirNuevo = () => {
    setSocioElegido(null)
    setCedulaSocio('')
    setTipoId(tipos[0]?.id ?? '')
    setMonto('')
    setFechaDesembolso(hoyISO())
    setSimulacion(null)
    setInicialAhorro('')
    setInicialBs('')
    setInicialEfectivo('')
    setAvalUsado('')
    setAvalSocio(null)
    setBloqueoAhorro('')
    setEntregaBs('')
    setFiadores([])
    setErrorForm('')
    setModalNuevo(true)
  }

  // "Nuevo Préstamo" desde el Dashboard llega con ?nuevo=1. Se espera a que
  // carguen los tipos para que el formulario abra con el primero elegido.
  const [searchParams, setSearchParams] = useSearchParams()
  useEffect(() => {
    if (searchParams.get('nuevo') !== '1' || tipos.length === 0) return
    if (puedeOtorgar) abrirNuevo()
    setSearchParams({}, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, tipos])

  const otorgar = async () => {
    if (!socioElegido) {
      setErrorForm('Busque y seleccione al socio titular')
      return
    }
    if (!simulacion) {
      setErrorForm('Indique el tipo y el monto para calcular las cuotas')
      return
    }

    setGuardando(true)
    setErrorForm('')
    try {
      const r = await prestamosService.crearPrestamo({
        socio_id: socioElegido.id,
        tipo_prestamo_id: Number(tipoId),
        monto_usd: parseFloat(monto),
        fecha_desembolso: fechaDesembolso,
        fiadores: fiadores
          .filter((f) => parseFloat(f.monto) > 0)
          .map((f) => ({ socio_id: f.socio.id, monto_garantizado_usd: parseFloat(f.monto) })),
        inicial_ahorro_usd: sinInicial ? 0 : parseFloat(inicialAhorro) || 0,
        inicial_efectivo_usd: sinInicial || tipoElegido?.moneda !== 'USD' ? 0 : parseFloat(inicialEfectivo) || 0,
        inicial_efectivo_bs: sinInicial || tipoElegido?.moneda === 'USD' ? 0 : parseFloat(inicialBs) || 0,
        aval_retiro_usd: usaAval ? parseFloat(avalUsado) || 0 : 0,
        bloqueo_ahorro_usd: bloqueoAhorro.trim() === '' ? null : parseFloat(bloqueoAhorro) || 0,
        // El de divisas se entrega en divisas, en físico (29/12): no lleva bolívares
        monto_entrega_bs: tipoElegido?.moneda !== 'USD' && parseFloat(entregaBs) > 0 ? parseFloat(entregaBs) : null,
        // Línea blanca no lleva fiadores, ni el trabajador en gastos médicos
        ...(tipoElegido?.permite_fiadores === false || directoTrabajador ? { fiadores: [] } : {}),
      })
      if (!r.success) throw new Error('No fue posible otorgar el prestamo')
      setModalNuevo(false)
      // El que no cubre el monto con su ahorro espera la reunion de los martes
      if (r.data?.estado === 'solicitado') {
        window.alert(
          `El prestamo ${r.data.numero_prestamo} queda EN SOLICITUD: el socio no cubre el monto con su ahorro. ` +
            'Se entrega cuando lo aprueben en la reunion.'
        )
      }
      // Recien otorgado se muestra el pagare para imprimirlo y firmarlo (03/12)
      if (r.data) setPagare(r.data)
      await cargar()
    } catch (err) {
      setErrorForm(getErrorMessage(err) || 'Error al otorgar el prestamo')
    } finally {
      setGuardando(false)
    }
  }

  const aprobar = async () => {
    if (!detalle) return
    setAprobando(true)
    try {
      const r = await prestamosService.aprobarPrestamo(detalle.id, {
        fecha_entrega: fechaEntrega,
        inicial_ahorro_usd: detalle.tipo_prestamo.sin_inicial ? 0 : parseFloat(aprobInicialAhorro) || 0,
        inicial_efectivo_usd:
          detalle.tipo_prestamo.sin_inicial || detalle.tipo_prestamo.moneda !== 'USD' ? 0 : parseFloat(aprobInicialEfectivo) || 0,
        inicial_efectivo_bs: detalle.tipo_prestamo.sin_inicial || detalle.tipo_prestamo.moneda === 'USD' ? 0 : parseFloat(aprobInicialBs) || 0,
        monto_entrega_bs: detalle.tipo_prestamo.moneda !== 'USD' && parseFloat(aprobEntregaBs) > 0 ? parseFloat(aprobEntregaBs) : null,
      })
      if (!r.success) throw new Error('No fue posible aprobar el prestamo')
      setDetalle(r.data)
      setAprobInicialAhorro('')
      setAprobInicialBs('')
      setAprobInicialEfectivo('')
      setAprobEntregaBs('')
      await cargar()
    } catch (err) {
      window.alert(getErrorMessage(err) || 'Error al aprobar el prestamo')
    } finally {
      setAprobando(false)
    }
  }

  /** La reunión no aprueba: se cancela y se libera lo bloqueado a los fiadores */
  const rechazar = async () => {
    if (!detalle) return
    const motivo = window.prompt(`Motivo por el que no se aprueba el préstamo ${detalle.numero_prestamo}:`)
    if (!motivo || motivo.trim().length < 3) return
    setAprobando(true)
    try {
      const r = await prestamosService.rechazarPrestamo(detalle.id, motivo.trim())
      if (!r.success) throw new Error('No fue posible rechazar la solicitud')
      setDetalle(r.data)
      await cargar()
    } catch (err) {
      window.alert(getErrorMessage(err) || 'Error al rechazar la solicitud')
    } finally {
      setAprobando(false)
    }
  }

  const abrirDetalle = async (fila: Pick<FilaCartera, 'id'>) => {
    setCargandoDetalle(true)
    try {
      const r = await prestamosService.obtenerPrestamo(fila.id)
      if (r.success) setDetalle(r.data)
    } catch (err) {
      window.alert(getErrorMessage(err) || 'Error al abrir el prestamo')
    } finally {
      setCargandoDetalle(false)
    }
  }

  const confirmarAbono = async () => {
    if (!detalle) return
    const m = parseFloat(montoAbono)
    if (!m || m <= 0) return

    setAbonando(true)
    try {
      const r = await prestamosService.registrarAbono(detalle.id, m)
      if (!r.success) throw new Error('No fue posible registrar el abono')
      setModalAbono(false)
      setMontoAbono('')
      const actualizado = await prestamosService.obtenerPrestamo(detalle.id)
      if (actualizado.success) setDetalle(actualizado.data)
      await cargar()
    } catch (err) {
      window.alert(getErrorMessage(err) || 'Error al registrar el abono')
    } finally {
      setAbonando(false)
    }
  }

  const cerrarReverso = () => {
    setAbonoAReversar(null)
    setMotivoReverso('')
  }

  const confirmarReverso = async () => {
    if (!detalle || !abonoAReversar) return
    const motivo = motivoReverso.trim()
    if (motivo.length < 5) return

    setReversando(true)
    try {
      const r = await prestamosService.reversarAbono(detalle.id, abonoAReversar.id, motivo)
      if (!r.success) throw new Error('No fue posible reversar el abono')
      cerrarReverso()
      const actualizado = await prestamosService.obtenerPrestamo(detalle.id)
      if (actualizado.success) setDetalle(actualizado.data)
      await cargar()
    } catch (err) {
      window.alert(getErrorMessage(err) || 'Error al reversar el abono')
    } finally {
      setReversando(false)
    }
  }

  const filas = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    if (!cartera) return []
    if (!q) return cartera.filas
    return cartera.filas.filter(
      (f) =>
        f.numero_prestamo.toLowerCase().includes(q) ||
        f.codigo_socio.toLowerCase().includes(q) ||
        f.cedula.includes(q) ||
        f.socio.toLowerCase().includes(q)
    )
  }, [cartera, busqueda])

  // Los totales son los de los préstamos que se están viendo, también al buscar
  const resumenVisto = {
    cantidad: filas.length,
    otorgado: filas.reduce((t, f) => t + f.monto_original_usd, 0),
    porCobrar: filas.reduce((t, f) => t + f.deuda_total_usd, 0),
    mora: filas.reduce((t, f) => t + f.saldo_mora_usd, 0),
  }

  const filasImpresion = filas.map((f) => [
    formatearFecha(f.fecha_desembolso),
    f.numero_prestamo,
    f.codigo_socio,
    f.socio,
    f.tipo,
    money(f.monto_original_usd),
    money(f.deuda_total_usd),
    `${f.cuotas_pagadas}/${f.cuotas_totales}`,
    String(f.cuotas_vencidas),
    f.estado,
  ])

  const tipoElegido = tipos.find((t) => t.id === Number(tipoId))
  // Préstamo en divisas (03/12): sólo respaldan las cuentas en divisas
  const enDivisas = !!tipoElegido?.respaldo_divisas
  // Gastos médicos, divisas y efectivo no llevan inicial: los cubre el ahorro
  const sinInicial = !!tipoElegido?.sin_inicial
  // Gastos médicos y medicamentos (04/12): al trabajador del Triunfo, directo y sin fianza
  const directoTrabajador = !!tipoElegido?.trabajador_sin_fianza && !!socioElegido?.es_trabajador_triunfo
  // Aval de retiro (04/12): trabajador, en divisas, efectivo y línea blanca
  const usaAval = !!tipoElegido?.admite_aval_retiro && !!socioElegido?.es_trabajador_triunfo

  // Ahorro libre del socio en la moneda que respalda este tipo (29/12)
  const respaldoDivisas = !!tipoElegido?.respaldo_divisas
  useEffect(() => {
    setAhorroLibreSocio(null)
    if (!socioElegido || !tipoElegido) return
    let vigente = true
    prestamosService
      .obtenerFichaFiador(socioElegido.id, respaldoDivisas)
      .then((r) => {
        if (!vigente) return
        const cuentas = r.data.cuentas.filter((c) => c.cuenta_para_respaldo !== false)
        setAhorroLibreSocio(Math.round(cuentas.reduce((a, c) => a + c.disponible_usd, 0) * 100) / 100)
      })
      .catch(() => undefined) // sin el dato sólo falta la ayuda; el servidor valida igual
    return () => {
      vigente = false
    }
  }, [socioElegido, tipoElegido, respaldoDivisas])
  // Gastos médicos (15/12): el directo es para el trabajador; al socio que no lo
  // es le corresponde el tipo con interés y respaldo parcial
  const tipoParaSocios = tipos.find((t) => t.respaldo_parcial && t.estado)
  const avisoTipoGastosMedicos = !socioElegido
    ? null
    : tipoElegido?.trabajador_sin_fianza && !socioElegido.es_trabajador_triunfo && tipoParaSocios
      ? `${tipoElegido.nombre} es para los trabajadores del Triunfo. Para este socio use "${tipoParaSocios.nombre}".`
      : tipoElegido?.respaldo_parcial && socioElegido.es_trabajador_triunfo
        ? `${tipoElegido.nombre} es para socios que no son trabajadores. Al trabajador se le da gastos médicos directo, sin fianza.`
        : null
  useEffect(() => {
    if (tipoElegido?.permite_fiadores === false || directoTrabajador) setFiadores([])
  }, [tipoElegido?.permite_fiadores, directoTrabajador])
  useEffect(() => {
    setAvalSocio(null)
    if (!socioElegido?.es_trabajador_triunfo) return
    let vigente = true
    sociosService
      .obtenerAvalRetiro(socioElegido.id)
      .then((r) => {
        if (vigente) setAvalSocio(r.data)
      })
      .catch(() => undefined)
    return () => {
      vigente = false
    }
  }, [socioElegido?.id, socioElegido?.es_trabajador_triunfo])

  return (
    <div className="space-y-5">
      {/* ENCABEZADO */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold text-neutral-900">Prestamos</h1>
          <p className="mt-1 text-sm text-neutral-600">
            Cartera, plan de pagos y abonos. Los pagos se aplican en orden mora, interes y capital.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          {vista !== VISTA_COBROS && (
            <Button variant="outline" onClick={() => setVistaPrevia(true)}>
              <Printer className="h-4 w-4" />
              Imprimir
            </Button>
          )}
          {puedeOtorgar && (
            <Button onClick={abrirNuevo}>
              <PlusCircle className="h-4 w-4" />
              Nuevo prestamo
            </Button>
          )}
        </div>
      </div>

      {/* RESUMEN DE CARTERA */}
      {vista !== VISTA_COBROS && (
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Prestamos</p>
          <p className="mt-2 text-3xl font-bold text-neutral-900">{resumenVisto.cantidad}</p>
          <p className="mt-1 text-sm text-neutral-500">{VISTAS.find((v) => v.id === vista)?.label}</p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Otorgado</p>
          <p className="mt-2 text-3xl font-bold text-neutral-900">
            ${money(resumenVisto.otorgado)}
          </p>
          <p className="mt-1 text-sm text-neutral-500">Capital original</p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary-700">Por cobrar</p>
          <p className="mt-2 text-3xl font-bold text-primary-700">
            ${money(resumenVisto.porCobrar)}
          </p>
          <p className="mt-1 text-sm text-primary-700">Capital + interes + mora</p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-rose-600">Mora</p>
          <p className="mt-2 text-3xl font-bold text-rose-600">${money(resumenVisto.mora)}</p>
          <p className="mt-1 text-sm text-rose-700">Acumulada</p>
        </Card>
      </div>
      )}

      {/* FILTRO DE CARTERA */}
      <div className="flex flex-wrap gap-2 border-b border-neutral-200">
        {[...VISTAS, { id: VISTA_COBROS, label: 'Cobros por fecha' }].map((v) => (
          <button
            key={v.id}
            onClick={() => setVista(v.id)}
            className={`border-b-2 px-4 py-2.5 text-sm font-medium transition ${
              vista === v.id
                ? 'border-primary-600 text-primary-700'
                : 'border-transparent text-neutral-500 hover:text-neutral-800'
            }`}
          >
            {v.label}
          </button>
        ))}
      </div>

      {vista === VISTA_COBROS ? (
        <CobrosPrestamos onVerPrestamo={(id) => void abrirDetalle({ id })} />
      ) : (
      <>
      <Card className="space-y-4 p-4">
        <FiltroFechas
          etiqueta={ETIQUETA_FECHA[vista] ?? 'Otorgado'}
          valor={fechas}
          onCambiar={setFechas}
          permiteTodas
        />
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por numero, expediente, cedula o socio..."
            className="w-full rounded-xl border border-neutral-200 bg-white py-2.5 pl-10 pr-3 text-sm outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
          />
        </div>
      </Card>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      {/* TABLA */}
      <Card padding="none" className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-neutral-200">
            <thead className="bg-neutral-50">
              <tr className="text-xs font-medium uppercase tracking-wider text-neutral-500">
                <th className="px-4 py-3 text-left">Prestamo</th>
                <th className="px-4 py-3 text-left">Socio</th>
                <th className="px-4 py-3 text-left">Tipo</th>
                <th className="px-4 py-3 text-right">Otorgado</th>
                <th className="px-4 py-3 text-right">Deuda</th>
                <th className="px-4 py-3 text-center">Cuotas</th>
                <th className="px-4 py-3 text-center">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 bg-white">
              {cargando ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center">
                    <div className="flex items-center justify-center gap-2 text-neutral-500">
                      <Loader2 className="h-5 w-5 animate-spin" />
                      <span>Cargando cartera...</span>
                    </div>
                  </td>
                </tr>
              ) : filas.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-neutral-500">
                    {fechas.desde || fechas.hasta ? 'No hay prestamos en estas fechas' : 'No hay prestamos en esta vista'}
                  </td>
                </tr>
              ) : (
                filas.map((f) => (
                  <tr
                    key={f.id}
                    onClick={() => void abrirDetalle(f)}
                    className="cursor-pointer transition-colors hover:bg-primary-50/40"
                  >
                    <td className="whitespace-nowrap px-4 py-3">
                      <p className="font-mono text-sm font-semibold text-neutral-900">{f.numero_prestamo}</p>
                      <p className="text-xs text-neutral-500">{formatearFecha(f.fecha_desembolso)}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-sm font-medium text-neutral-900">{f.socio}</p>
                      <p className="text-xs text-neutral-500">
                        {f.codigo_socio} · {f.cedula}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-sm text-neutral-600">{f.tipo}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right text-sm text-neutral-600">
                      ${money(f.monto_original_usd)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <p className="text-sm font-semibold text-neutral-900">${money(f.deuda_total_usd)}</p>
                      {f.saldo_mora_usd > 0 && (
                        <p className="text-xs text-rose-600">mora ${money(f.saldo_mora_usd)}</p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-center">
                      <span className="text-sm text-neutral-900">
                        {f.cuotas_pagadas}/{f.cuotas_totales}
                      </span>
                      {f.cuotas_vencidas > 0 && (
                        <p className="text-xs text-rose-600">{f.cuotas_vencidas} vencida(s)</p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-center">{badgeEstado(f.estado)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      </>
      )}

      {pagare && (
        <PrintablePagarePrestamo prestamo={pagare} vistaPrevia onCerrarVistaPrevia={() => setPagare(null)} />
      )}

      {detalle && libretaPrestamo && (
        <PrintableLibretaPrestamo
          prestamo={detalle}
          modo={libretaPrestamo}
          onCerrarVistaPrevia={() => setLibretaPrestamo(null)}
        />
      )}

      <PrintableListado

        vistaPrevia={vistaPrevia}

        onCerrarVistaPrevia={() => setVistaPrevia(false)}
        titulo={`Prestamos — ${VISTAS.find((v) => v.id === vista)?.label}`}
        subtitulo="Cartera de prestamos"
        filtros={[
          { label: 'Vista', value: VISTAS.find((v) => v.id === vista)?.label ?? vista },
          { label: ETIQUETA_FECHA[vista] ?? 'Otorgado', value: textoRango(fechas) },
          { label: 'Busqueda', value: busqueda || 'Sin busqueda' },
        ]}
        resumenes={[
          { label: 'Prestamos', value: String(filas.length) },
          { label: 'Otorgado', value: `$${money(resumenVisto.otorgado)}` },
          { label: 'Por cobrar', value: `$${money(resumenVisto.porCobrar)}` },
          { label: 'Mora', value: `$${money(resumenVisto.mora)}` },
        ]}
        columnas={['Fecha', 'Prestamo', 'Expediente', 'Socio', 'Tipo', 'Otorgado', 'Deuda', 'Cuotas', 'Vencidas', 'Estado']}
        columnasMayusculas={['Socio']}
        filas={filasImpresion}
        totales={['TOTAL', '', '', '', '', money(resumenVisto.otorgado), money(resumenVisto.porCobrar), '', '', '']}
      />

      {/* ================= MODAL: NUEVO PRESTAMO ================= */}
      {modalNuevo && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <Card
            padding="none"
            className="flex max-h-[calc(100vh-2rem)] w-full max-w-4xl flex-col overflow-hidden border-neutral-200"
          >
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 px-6 py-4">
              <div>
                <h2 className="text-xl font-semibold text-neutral-900">Nuevo prestamo</h2>
                <p className="mt-1 text-sm text-neutral-500">
                  La cuota se calcula sola. Nada se guarda hasta confirmar.
                </p>
              </div>
              <button
                onClick={() => setModalNuevo(false)}
                className="rounded-lg p-2 text-neutral-500 transition hover:bg-neutral-100"
                aria-label="Cerrar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5" onKeyDown={alEnter}>
              {/* Titular */}
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                  Socio titular
                </p>
                {socioElegido ? (
                  <div className="flex items-center justify-between rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3">
                    <div>
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-neutral-900">
                        {socioElegido.apellido}, {socioElegido.nombre}
                        {socioElegido.es_trabajador_triunfo && <DistintivoTrabajadorTriunfo compacto />}
                      </p>
                      <p className="text-xs text-neutral-500">
                        {socioElegido.codigo_socio} · {socioElegido.cedula}
                      </p>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => setSocioElegido(null)}>
                      Cambiar
                    </Button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      value={cedulaSocio}
                      onChange={(e) => setCedulaSocio(e.target.value)}
                      data-enter-propio onKeyDown={(e) => e.key === 'Enter' && void buscarSocio(cedulaSocio, 'titular')}
                      placeholder="Expediente o cédula del socio"
                      className={controlClass}
                    />
                    <Button onClick={() => void buscarSocio(cedulaSocio, 'titular')}>
                      <Search className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>

              {/* Condiciones */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <label className={labelClass}>
                  <span className="mb-1.5 block">Tipo</span>
                  <select
                    value={tipoId}
                    onChange={(e) => setTipoId(e.target.value ? Number(e.target.value) : '')}
                    className={controlClass}
                  >
                    <option value="">Seleccione...</option>
                    {tipos.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.nombre}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={labelClass}>
                  <span className="mb-1.5 block">Monto USD</span>
                  <input
                    type="number"
                    step="0.01"
                    min={0}
                    value={monto}
                    onChange={(e) => setMonto(e.target.value)}
                    className={`${controlClass} font-semibold`}
                  />
                </label>
                <label className={labelClass}>
                  <span className="mb-1.5 block">Cuotas</span>
                  {/* Las cuotas salen de la tabla por monto: no se eligen */}
                  <input
                    value={simulacion ? `${simulacion.cuotas} cada ${simulacion.dias_por_cuota} dias` : 'segun el monto'}
                    readOnly
                    className={controlClass}
                  />
                </label>
                <label className={labelClass}>
                  <span className="mb-1.5 block">Fecha de entrega</span>
                  <input
                    type="date"
                    value={fechaDesembolso}
                    onChange={(e) => setFechaDesembolso(e.target.value)}
                    className={controlClass}
                  />
                </label>
              </div>

              {tipoElegido && (
                <p className="rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
                  {tipoElegido.nombre}: {simulacion ? `${simulacion.tasa_interes_mensual}% mensual` : 'interes mensual'}{' '}
                  sobre el saldo, cobrado por dia. Sin recargo por atraso: aviso a los 21 dias y moroso a los 30.
                </p>
              )}
              {avisoTipoGastosMedicos && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  {avisoTipoGastosMedicos}
                </p>
              )}

              {/* Simulacion */}
              {simulacion && (
                <div className="rounded-xl border-2 border-primary-200 bg-primary-50/50 p-4">
                  <div className="flex items-center gap-2">
                    <Calculator className="h-4 w-4 text-primary-600" />
                    <p className="text-xs font-semibold uppercase tracking-wide text-primary-700">
                      Simulacion
                    </p>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-5">
                    <div>
                      <p className="text-xs text-neutral-600">{simulacion.cuotas} cuotas de</p>
                      <p className="text-xl font-bold text-neutral-900">
                        ${money(simulacion.cuota_capital_usd)}
                      </p>
                      <p className="text-xs text-neutral-500">{money(simulacion.cuota_capital_bs)} Bs</p>
                    </div>
                    {/* Sin inicial: el 100% debe estar en el ahorro (03/12) */}
                    {simulacion.sin_inicial ? (
                      <div>
                        <p className="text-xs text-neutral-600">
                          {simulacion.respaldo_divisas ? 'Respaldo en divisas' : 'Respaldo en bolívares'}
                        </p>
                        <p className="text-xl font-bold text-neutral-900">
                          ${money(simulacion.respaldo_exigido_usd ?? simulacion.monto_usd)}
                        </p>
                        <p className="text-xs text-neutral-500">el {simulacion.porcentaje_respaldo ?? 100}% del monto</p>
                      </div>
                    ) : (
                      <div>
                        <p className="text-xs text-neutral-600">Inicial ({simulacion.inicial_porcentaje}%)</p>
                        <p className="text-xl font-bold text-neutral-900">${money(simulacion.inicial_usd)}</p>
                        <p className="text-xs text-neutral-500">{money(simulacion.inicial_bs)} Bs</p>
                      </div>
                    )}
                    <div>
                      <p className="text-xs text-neutral-600">Interes estimado</p>
                      <p className="text-xl font-bold text-primary-700">
                        ${money(simulacion.total_interes_estimado_usd)}
                      </p>
                      <p className="text-xs text-neutral-500">depende del dia de pago</p>
                    </div>
                    <div>
                      <p className="text-xs text-neutral-600">Interes diario</p>
                      <p className="text-xl font-bold text-neutral-900">${money4(simulacion.interes_diario_usd)}</p>
                      <p className="text-xs text-neutral-500">${money(simulacion.interes_mensual_usd)} al mes</p>
                    </div>
                    <div>
                      <p className="text-xs text-neutral-600">Vence</p>
                      <p className="text-sm font-medium text-neutral-900">
                        {formatearFecha(
                          String(simulacion.plan[simulacion.plan.length - 1]?.fecha_vencimiento ?? '')
                        )}
                      </p>
                    </div>
                  </div>
                  {simulacion.interes_diario_usd != null && (
                    <p className="mt-3 text-xs text-neutral-600">
                      {simulacion.tasa_interes_mensual}% mensual sobre el saldo de $
                      {money(simulacion.saldo_deudor_usd)} = ${money(simulacion.interes_mensual_usd)} al mes, entre 30
                      dias = ${money4(simulacion.interes_diario_usd)} por dia. Baja a medida que se paga.
                    </p>
                  )}
                  {simulacion.interes_primera_cuota_usd != null && (
                    <p className="mt-1 text-xs text-neutral-800">
                      <span className="font-semibold">Primera cuota, a los {simulacion.dias_por_cuota} dias:</span> $
                      {money(simulacion.cuota_capital_usd)} de capital + ${money(simulacion.interes_primera_cuota_usd)} de
                      interes ({simulacion.dias_por_cuota} × ${money4(simulacion.interes_diario_usd)}) ={' '}
                      <span className="font-semibold">
                        ${money(simulacion.cuota_capital_usd + simulacion.interes_primera_cuota_usd)}
                      </span>
                      . El interes de las siguientes es menor, porque se calcula sobre lo que se sigue debiendo.
                    </p>
                  )}
                </div>
              )}

              {/* Sin inicial: lo respalda el ahorro del socio o los fiadores */}
              {simulacion?.sin_inicial && (
                <div className="rounded-xl border border-neutral-200 p-4 text-xs text-neutral-600">
                  <p className="font-semibold uppercase tracking-wide text-neutral-500">Sin inicial</p>
                  <p className="mt-1">
                    {(simulacion.porcentaje_respaldo ?? 100) < 100
                      ? `Por ser gastos médicos a un socio que no es trabajador, se respalda el ${simulacion.porcentaje_respaldo} % del préstamo (porcentaje de Parámetros). `
                      : ''}
                    El {simulacion.porcentaje_respaldo ?? 100} % (${money(simulacion.respaldo_exigido_usd ?? simulacion.monto_usd)}) queda respaldado por el ahorro
                    {simulacion.respaldo_divisas ? ' en divisas' : ' en bolívares'} del socio, que permanece bloqueado mientras el
                    préstamo esté vigente. Si el ahorro no es suficiente, la diferencia la respaldan los fiadores con su ahorro
                    {simulacion.respaldo_divisas ? ' en divisas' : ' en bolívares'}, cada uno por el monto que acuerde.
                  </p>
                </div>
              )}

              {/* Inicial: se paga al llevarse el producto */}
              {simulacion && !simulacion.sin_inicial && (
                <div className="rounded-xl border border-neutral-200 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                    Inicial a pagar: ${money(simulacion.inicial_usd)}
                  </p>
                  {/* Dos formas de pagarla, y no da lo mismo (03/12) */}
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-neutral-600">
                    <li>
                      <span className="font-medium">Con ahorro:</span> el monto queda bloqueado en su cuenta de ahorro y el
                      crédito se otorga por el monto total.
                    </li>
                    <li>
                      <span className="font-medium">Con recursos propios:</span> se descuenta del monto del préstamo y reduce
                      el saldo a financiar. Puede aportar más que la inicial; en ese caso el préstamo se otorga por la diferencia.
                    </li>
                  </ul>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {/* Siempre en la moneda del préstamo, nunca mezclando (04/12) */}
                    <label className={labelClass}>
                      <span className="mb-1.5 block">
                        Con ahorro en {tipoElegido?.moneda === 'USD' ? 'divisas' : 'bolívares'} (USD)
                      </span>
                      <input type="number" min={0} step="0.01" value={inicialAhorro} onChange={(e) => setInicialAhorro(e.target.value)} className={controlClass} />
                    </label>
                    {tipoElegido?.moneda === 'USD' && (
                      <label className={labelClass}>
                        <span className="mb-1.5 block">Con recursos propios en divisas (USD)</span>
                        <input type="number" min={0} step="0.01" value={inicialEfectivo} onChange={(e) => setInicialEfectivo(e.target.value)} className={controlClass} />
                      </label>
                    )}
                    {tipoElegido?.moneda !== 'USD' && (
                      <label className={labelClass}>
                        <span className="mb-1.5 block">Con recursos propios en bolívares (Bs)</span>
                        <input type="number" min={0} step="0.01" value={inicialBs} onChange={(e) => setInicialBs(e.target.value)} className={controlClass} />
                      </label>
                    )}
                  </div>
                  {/* Con ahorro sólo se bloquea hasta la inicial: lo de más hay que
                      ponerlo con recursos propios, que sí baja el préstamo (15/12) */}
                  {(parseFloat(inicialAhorro) || 0) > simulacion.inicial_usd + 0.009 && (
                    <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      Con ahorro se aplica hasta la inicial (${money(simulacion.inicial_usd)}). Para abonar más, use recursos
                      propios: se descuenta del préstamo.
                    </p>
                  )}
                  {simulacion.saldo_deudor_usd != null && (
                    <p className="mt-3 rounded-lg bg-neutral-50 px-3 py-2 text-sm text-neutral-800">
                      Crédito: <span className="font-semibold">${money(simulacion.saldo_deudor_usd)}</span> en{' '}
                      {simulacion.cuotas} cuotas de ${money(simulacion.cuota_capital_usd)}
                      {simulacion.saldo_deudor_usd >= simulacion.monto_usd - 0.009
                        ? ' (monto total)'
                        : ` (monto total menos $${money(simulacion.monto_usd - simulacion.saldo_deudor_usd)} aportados con recursos propios)`}
                      .
                    </p>
                  )}
                </div>
              )}

              {/* Aval de retiro del trabajador (04/12): respalda sin fianza */}
              {simulacion && usaAval && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-amber-900">Aval de retiro</p>
                  <p className="mt-1 text-xs text-neutral-700">
                    Disponible: <span className="font-semibold">${money(avalSocio?.disponible_usd ?? 0)}</span>
                    {avalSocio && avalSocio.bloqueado_usd > 0 &&
                      ` (de $${money(avalSocio.acumulado_usd)}; $${money(avalSocio.bloqueado_usd)} ya respaldan otros préstamos)`}
                    . Lo que se use respalda el préstamo como el ahorro y por esa parte no hace falta fianza. Queda
                    bloqueado a la vista: el dinero lo maneja contabilidad.
                  </p>
                  {(avalSocio?.disponible_usd ?? 0) > 0 ? (
                    <div className="mt-2 flex flex-wrap items-end gap-2">
                      <label className={labelClass}>
                        <span className="mb-1.5 block">Usar del aval (USD)</span>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={avalUsado}
                          onChange={(e) => setAvalUsado(e.target.value)}
                          className={`${controlClass} max-w-[12rem]`}
                        />
                      </label>
                      <Button
                        variant="outline"
                        onClick={() => setAvalUsado(String(Math.min(avalSocio?.disponible_usd ?? 0, simulacion.monto_usd)))}
                      >
                        Usar lo disponible
                      </Button>
                    </div>
                  ) : (
                    <p className="mt-1 text-xs text-neutral-600">
                      No tiene aval disponible: se carga al editar al socio, con lo que informa contabilidad.
                    </p>
                  )}
                </div>
              )}

              {/* Ahorro a bloquear y bolívares a entregar (29/12): el préstamo se
                  respalda con su ahorro y contabilidad transfiere en bolívares */}
              {simulacion && socioElegido && (() => {
                const libre = ahorroLibreSocio ?? 0
                const inicialConAhorro = sinInicial ? 0 : Math.min(parseFloat(inicialAhorro) || 0, simulacion.inicial_usd)
                const conFiadores = tipoElegido?.permite_fiadores !== false && !directoTrabajador
                const automatico = conFiadores
                  ? Math.max(inicialConAhorro, Math.min(libre, (simulacion.respaldo_exigido_usd ?? simulacion.monto_usd) - (usaAval ? parseFloat(avalUsado) || 0 : 0)))
                  : inicialConAhorro
                const escrito = bloqueoAhorro.trim() === '' ? null : parseFloat(bloqueoAhorro) || 0
                const bloquea = Math.max(0, Math.round((escrito ?? Math.min(automatico, libre)) * 100) / 100)
                const bsCalculado = Math.round(simulacion.monto_usd * simulacion.tasa_cambio * 100) / 100
                return (
                  <div className="rounded-xl border border-neutral-200 p-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                      Ahorro del socio y entrega
                    </p>
                    {conFiadores && (
                      <>
                        <div className="mt-2 grid grid-cols-3 gap-2 rounded-lg bg-neutral-50 px-3 py-2 text-sm">
                          <div>
                            <p className="text-xs text-neutral-500">Disponible en {respaldoDivisas ? 'divisas' : 'bolívares'}</p>
                            <p className="font-semibold tabular-nums">{ahorroLibreSocio === null ? '…' : `$${money(libre)}`}</p>
                          </div>
                          <div>
                            <p className="text-xs text-neutral-500">Se bloquea</p>
                            <p className="font-semibold tabular-nums text-amber-800">${money(bloquea)}</p>
                          </div>
                          <div>
                            <p className="text-xs text-neutral-500">Le queda libre</p>
                            <p className={`font-semibold tabular-nums ${libre - bloquea < -0.009 ? 'text-rose-600' : ''}`}>${money(libre - bloquea)}</p>
                          </div>
                        </div>
                        <label className={`${labelClass} mt-3 block`}>
                          <span className="mb-1.5 block">
                            Monto a bloquear de su ahorro en {respaldoDivisas ? 'divisas' : 'bolívares'} (USD)
                          </span>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={bloqueoAhorro}
                            onChange={(e) => setBloqueoAhorro(e.target.value)}
                            placeholder={`Automático: ${money(Math.min(automatico, libre))}`}
                            className={controlClass}
                          />
                        </label>
                        {escrito !== null && escrito > libre + 0.009 && (
                          <p className="mt-2 text-xs text-rose-600">Tiene ${money(libre)} disponible: no se puede bloquear más.</p>
                        )}
                        {escrito !== null && escrito + 0.009 < inicialConAhorro && (
                          <p className="mt-2 text-xs text-rose-600">Pone ${money(inicialConAhorro)} de inicial con ahorro: hay que bloquear por lo menos eso.</p>
                        )}
                        {escrito !== null && escrito + 0.009 < Math.min(automatico, libre) && escrito <= libre && (
                          <p className="mt-2 text-xs text-amber-800">Lo que no cubra su ahorro lo tienen que respaldar los fiadores.</p>
                        )}
                      </>
                    )}
                    {tipoElegido?.moneda === 'USD' ? (
                      // En divisas se entrega el dinero en físico (29/12); línea
                      // blanca entrega el producto y no lleva esta línea
                      tipoElegido.sin_inicial && (
                        <p className="mt-3 rounded-lg bg-white px-3 py-2 text-sm text-neutral-700">
                          Se entrega en <span className="font-semibold">divisas, en físico</span>: ${money(simulacion.monto_usd)}. No lleva
                          bolívares.
                        </p>
                      )
                    ) : (
                      <label className={`${labelClass} mt-3 block`}>
                        <span className="mb-1.5 block">Bolívares a entregar (contabilidad transfiere; va en el pagaré)</span>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={entregaBs}
                          onChange={(e) => setEntregaBs(e.target.value)}
                          placeholder={`${money(bsCalculado)} (a tasa ${money(simulacion.tasa_cambio)})`}
                          className={controlClass}
                        />
                      </label>
                    )}
                  </div>
                )
              })()}

              {/* Fiadores: línea blanca no lleva, la respalda la inicial (03/12) */}
              {tipoElegido?.permite_fiadores === false || directoTrabajador ? (
                <p className="rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
                  {directoTrabajador
                    ? `${tipoElegido?.nombre}: al trabajador del Triunfo se le da directo, sin fianza.`
                    : `${tipoElegido?.nombre} no lleva fiadores: lo respalda la inicial.`}
                </p>
              ) : (
              <div>
                <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                  <Users className="h-4 w-4" />
                  Fiadores
                  {tipoElegido?.requiere_fiadores && <span className="text-rose-600">(obligatorio)</span>}
                </p>

                <div className="flex gap-2">
                  <input
                    value={cedulaFiador}
                    onChange={(e) => setCedulaFiador(e.target.value)}
                    data-enter-propio onKeyDown={(e) => e.key === 'Enter' && void buscarSocio(cedulaFiador, 'fiador')}
                    placeholder="Expediente o cédula del fiador"
                    className={controlClass}
                  />
                  <Button variant="outline" onClick={() => void buscarSocio(cedulaFiador, 'fiador')}>
                    Agregar
                  </Button>
                </div>

                {fiadores.length > 0 && (
                  <div className="mt-3 space-y-2">
                    {fiadores.map((f, i) => (
                      <div
                        key={f.socio.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-neutral-200 bg-white px-4 py-2.5"
                      >
                        <div className="flex items-center gap-3">
                          {/* Se liberan de a uno, en este orden (confirmado) */}
                          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary-50 text-xs font-semibold text-primary-700">
                            {i + 1}°
                          </span>
                          <div>
                            <p className="text-sm font-medium text-neutral-900">
                              {f.socio.apellido}, {f.socio.nombre}
                            </p>
                            <p className="text-xs text-neutral-500">{f.socio.codigo_socio}</p>
                            {f.disponible_usd != null && (
                              <p className="text-xs">
                                <span className="text-amber-700">Bloqueado ${money(f.bloqueado_usd)}</span>
                                {' · '}
                                <span className="text-emerald-700">
                                  Disponible ${money(f.disponible_usd)}
                                  {enDivisas ? ' en divisas' : ' en bolívares'}
                                </span>
                                {parseFloat(f.monto) > (f.disponible_usd ?? 0) + 0.009 && (
                                  <span className="ml-1 font-medium text-red-600">saldo insuficiente</span>
                                )}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            title="Liberar antes"
                            disabled={i === 0}
                            onClick={() =>
                              setFiadores((prev) => {
                                const lista = [...prev]
                                ;[lista[i - 1], lista[i]] = [lista[i]!, lista[i - 1]!]
                                return lista
                              })
                            }
                            className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-100 disabled:opacity-30"
                          >
                            <ChevronUp className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            title="Liberar despues"
                            disabled={i === fiadores.length - 1}
                            onClick={() =>
                              setFiadores((prev) => {
                                const lista = [...prev]
                                ;[lista[i], lista[i + 1]] = [lista[i + 1]!, lista[i]!]
                                return lista
                              })
                            }
                            className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-100 disabled:opacity-30"
                          >
                            <ChevronDown className="h-4 w-4" />
                          </button>
                          <input
                            type="number"
                            step="0.01"
                            min={0}
                            value={f.monto}
                            onChange={(e) =>
                              setFiadores((prev) =>
                                prev.map((x, j) => (j === i ? { ...x, monto: e.target.value } : x))
                              )
                            }
                            placeholder="Respalda USD"
                            title="Con cuánto lo respalda este fiador: no tiene que ser todo lo que tiene"
                            className="w-32 rounded-lg border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-primary-500"
                          />
                          <button
                            type="button"
                            title="Ver cuentas y disponible"
                            onClick={() => setFichaFiador({ socio: f.socio, soloVer: true })}
                            className="rounded-lg p-2 text-neutral-500 hover:bg-neutral-100"
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => setFiadores((prev) => prev.filter((_, j) => j !== i))}
                            className="rounded-lg p-2 text-neutral-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                    <p className="text-xs text-neutral-500">
                      Cada fiador decide con cuánto respalda (no tiene que ser todo su ahorro). Ese monto se bloquea en
                      su cuenta al registrar el préstamo y se libera a medida que se paga, o si la solicitud no se
                      aprueba. Si uno no alcanza, agregue otro.
                    </p>
                  </div>
                )}
              </div>
              )}
            </div>

            <div className="border-t border-neutral-200 px-6 py-4">
              {errorForm && (
                <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {errorForm}
                </div>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setModalNuevo(false)} disabled={guardando}>
                  Cancelar
                </Button>
                <Button onClick={() => void otorgar()} disabled={guardando || !simulacion || !socioElegido}>
                  {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <DollarSign className="h-4 w-4" />}
                  {guardando ? 'Otorgando...' : 'Otorgar prestamo'}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* ================= MODAL: FICHA DEL PRESTAMO ================= */}
      {(detalle || cargandoDetalle) && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <Card
            padding="none"
            className="flex max-h-[calc(100vh-2rem)] w-full max-w-4xl flex-col overflow-hidden border-neutral-200"
          >
            <div className="flex items-start justify-between gap-3 border-b border-neutral-200 px-6 py-4">
              <div>
                <h2 className="text-xl font-semibold text-neutral-900">
                  {detalle ? detalle.numero_prestamo : 'Cargando...'}
                </h2>
                {detalle && (
                  <p className="mt-1 text-sm text-neutral-500">
                    {detalle.socio.apellido}, {detalle.socio.nombre} · {detalle.socio.codigo_socio} ·{' '}
                    {detalle.tipo_prestamo.nombre}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                {detalle && (
                  <Button size="sm" variant="outline" onClick={() => setPagare(detalle)}>
                    <Printer className="h-4 w-4" />
                    Pagaré
                  </Button>
                )}
                {/* Actualizar Libreta y Encabezado Libreta del sistema actual */}
                {detalle && detalle.estado !== 'solicitado' && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => setLibretaPrestamo('movimientos')}>
                      <Printer className="h-4 w-4" />
                      Libreta
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setLibretaPrestamo('encabezado')}>
                      <Printer className="h-4 w-4" />
                      Enc. Libreta
                    </Button>
                  </>
                )}
                {detalle && detalle.estado !== 'saldado' && puedeAbonar && (
                  <Button size="sm" onClick={() => setModalAbono(true)}>
                    <Wallet className="h-4 w-4" />
                    Abonar
                  </Button>
                )}
                <button
                  onClick={() => {
                    setDetalle(null)
                    setLibretaPrestamo(null)
                  }}
                  className="rounded-lg p-2 text-neutral-500 transition hover:bg-neutral-100"
                  aria-label="Cerrar"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {detalle && (
              <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5" onKeyDown={alEnter}>
                {/* Saldos */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  {[
                    // Lo que se financió (el monto menos la inicial): es el que
                    // va en la fila de entrega de la libreta (03/12)
                    {
                      label: 'Monto deudor',
                      valor:
                        detalle.resumen.monto_deudor_usd ??
                        Number(detalle.monto_original_usd) - Number(detalle.inicial_usd ?? 0),
                      color: 'text-neutral-900',
                    },
                    { label: 'Saldo deudor', valor: detalle.saldo_capital_usd, color: 'text-neutral-900' },
                    { label: 'Interes', valor: detalle.saldo_interes_usd, color: 'text-neutral-900' },
                    { label: 'Mora', valor: detalle.saldo_mora_usd, color: 'text-rose-600' },
                    { label: 'Deuda total', valor: detalle.resumen.deuda_total_usd, color: 'text-primary-700' },
                  ].map((s) => (
                    <div key={s.label} className="rounded-lg bg-neutral-50 px-3 py-2.5">
                      <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">{s.label}</p>
                      <p className={`mt-1 text-lg font-bold ${s.color}`}>${money(s.valor)}</p>
                    </div>
                  ))}
                </div>
                {Number(detalle.aval_retiro_usd ?? 0) > 0 && (
                  <p className="-mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    Lo respalda el aval de retiro del trabajador:{' '}
                    <span className="font-semibold">${money(detalle.aval_retiro_usd ?? 0)}</span>, bloqueado a la vista
                    mientras se deba.
                  </p>
                )}
                {detalle.resumen.interes_diario_usd != null && (
                  <p className="-mt-2 text-xs text-neutral-600">
                    Interes que corre hoy: {Number(detalle.tasa_interes_mensual ?? 0)}% mensual sobre $
                    {money(detalle.saldo_capital_usd)} = ${money(detalle.resumen.interes_mensual_usd)} al mes, entre 30
                    dias = <span className="font-semibold">${money4(detalle.resumen.interes_diario_usd)} por dia</span>.
                  </p>
                )}
                {detalle.resumen.proxima_cuota && (
                  <div className="rounded-lg border border-primary-200 bg-primary-50/50 px-4 py-3 text-sm">
                    <p className="font-semibold text-neutral-900">
                      Cuota {detalle.resumen.proxima_cuota.numero}, vence el{' '}
                      {formatearFecha(detalle.resumen.proxima_cuota.fecha_vencimiento)}: $
                      {money(detalle.resumen.proxima_cuota.total_usd)}
                    </p>
                    <p className="mt-0.5 text-xs text-neutral-600">
                      ${money(detalle.resumen.proxima_cuota.capital_usd)} de capital + $
                      {money(detalle.resumen.proxima_cuota.interes_usd)} de interes a esa fecha
                      {detalle.resumen.proxima_cuota.mora_usd > 0 &&
                        ` + $${money(detalle.resumen.proxima_cuota.mora_usd)} de mora`}
                      . El interes no es fijo: se calcula por dia sobre el saldo, asi que si paga antes, o abona mas de la
                      cuota, paga menos.
                    </p>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-4 rounded-lg border border-neutral-200 px-4 py-3">
                  <div className="flex-1">
                    <div className="flex justify-between text-xs text-neutral-600">
                      <span>
                        {detalle.resumen.cuotas_pagadas} de {detalle.resumen.cuotas_totales} cuotas
                      </span>
                      <span>{detalle.resumen.avance_porcentaje}%</span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-neutral-200">
                      <div
                        className="h-full rounded-full bg-primary-600 transition-all"
                        style={{ width: `${detalle.resumen.avance_porcentaje}%` }}
                      />
                    </div>
                  </div>
                  {badgeEstado(detalle.estado)}
                </div>

                {/* Cuanto se lleva cobrado de mas por los cambios de la tasa */}
                <DiferencialCambiario datos={detalle.diferencial_cambiario} />

                {/* Fiadores */}
                {detalle.estado === 'solicitado' && (
                  <div className="rounded-xl border-2 border-amber-200 bg-amber-50/60 p-4">
                    <p className="text-sm font-semibold text-amber-900">Espera la reunion de los martes</p>
                    <p className="mt-1 text-xs text-amber-800">
                      Al aprobarlo se entrega:{' '}
                      {detalle.tipo_prestamo.sin_inicial
                        ? 'no lleva inicial,'
                        : `se cobra la inicial de $${money(detalle.inicial_usd ?? 0)},`}{' '}
                      y queda el plan de {detalle.cantidad_cuotas ?? 0} cuotas. El ahorro del socio
                      {Number(detalle.inicial_ahorro_usd ?? 0) + Number(detalle.garantia_propia_usd ?? 0) > 0 &&
                        ` ($${money(Number(detalle.inicial_ahorro_usd ?? 0) + Number(detalle.garantia_propia_usd ?? 0))})`}{' '}
                      y lo que respalda cada fiador ya están bloqueados desde la solicitud; si no se aprueba, al rechazarla
                      se liberan.
                    </p>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <label className={labelClass}>
                        <span className="mb-1.5 block">Fecha de entrega</span>
                        <input type="date" value={fechaEntrega} onChange={(e) => setFechaEntrega(e.target.value)} className={controlClass} />
                      </label>
                      {!detalle.tipo_prestamo.sin_inicial && (
                        <label className={labelClass}>
                          <span className="mb-1.5 block">
                            Inicial con ahorro en {detalle.tipo_prestamo.moneda === 'USD' ? 'divisas' : 'bolívares'} (USD)
                          </span>
                          <input type="number" min={0} step="0.01" value={aprobInicialAhorro} onChange={(e) => setAprobInicialAhorro(e.target.value)} className={controlClass} />
                        </label>
                      )}
                      {!detalle.tipo_prestamo.sin_inicial && detalle.tipo_prestamo.moneda === 'USD' && (
                        <label className={labelClass}>
                          <span className="mb-1.5 block">Inicial con recursos propios en divisas (USD)</span>
                          <input type="number" min={0} step="0.01" value={aprobInicialEfectivo} onChange={(e) => setAprobInicialEfectivo(e.target.value)} className={controlClass} />
                        </label>
                      )}
                      {!detalle.tipo_prestamo.sin_inicial && detalle.tipo_prestamo.moneda !== 'USD' && (
                        <label className={labelClass}>
                          <span className="mb-1.5 block">Inicial con recursos propios en bolívares (Bs)</span>
                          <input type="number" min={0} step="0.01" value={aprobInicialBs} onChange={(e) => setAprobInicialBs(e.target.value)} className={controlClass} />
                        </label>
                      )}
                    </div>
                    {detalle.tipo_prestamo.moneda !== 'USD' && (
                    <label className={`${labelClass} mt-3 block`}>
                      <span className="mb-1.5 block">Bolívares a entregar (va en el pagaré)</span>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={aprobEntregaBs}
                        onChange={(e) => setAprobEntregaBs(e.target.value)}
                        placeholder={
                          detalle.monto_entrega_bs != null
                            ? `${money(Number(detalle.monto_entrega_bs))} (lo escrito al solicitar)`
                            : 'El monto a la tasa de la solicitud'
                        }
                        className={controlClass}
                      />
                    </label>
                    )}
                    {puedeAprobar && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button onClick={() => void aprobar()} isLoading={aprobando}>
                          Aprobar y entregar
                        </Button>
                        <Button variant="outline" onClick={() => void rechazar()} disabled={aprobando}>
                          Rechazar solicitud
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                {detalle.fiadores.length > 0 && (
                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                      Fiadores
                    </p>
                    <div className="space-y-1.5">
                      {[...detalle.fiadores]
                        .sort((a, b) => (a.orden ?? 1) - (b.orden ?? 1))
                        .map((f) => (
                        <div
                          key={f.id}
                          className="flex items-center justify-between rounded-lg bg-neutral-50 px-3 py-2 text-sm"
                        >
                          <span className="text-neutral-800">
                            {f.orden ?? 1}° · {f.socio.apellido}, {f.socio.nombre} · {f.socio.codigo_socio}
                          </span>
                          <span className="flex items-center gap-2">
                            {/* "Liberado" no se entendía (03/12): se dice qué pasó con su ahorro */}
                            {f.estado === 'liberado' ? (
                              <>
                                <span className="text-neutral-600">respaldó ${money(f.monto_garantizado_usd)}</span>
                                <Badge variant="success">Ya no es fiador: su ahorro quedó libre</Badge>
                              </>
                            ) : (
                              <>
                                <span className="text-neutral-600">
                                  ${money(f.monto_bloqueado_usd)} bloqueado de ${money(f.monto_garantizado_usd)} que respalda
                                </span>
                                <Badge variant="warning">Respaldando</Badge>
                              </>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Plan de pagos */}
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                    Plan de pagos
                  </p>
                  <div className="max-h-64 overflow-x-auto overflow-y-auto rounded-lg border border-neutral-200">
                    <table className="min-w-full divide-y divide-neutral-200 text-sm">
                      <thead className="sticky top-0 bg-neutral-50">
                        <tr className="text-xs uppercase tracking-wider text-neutral-500">
                          <th className="px-3 py-2 text-left">Cuota</th>
                          <th className="px-3 py-2 text-left">Vence</th>
                          <th className="px-3 py-2 text-right">Capital</th>
                          <th className="px-3 py-2 text-right">Interes</th>
                          <th className="px-3 py-2 text-right">Total</th>
                          <th className="px-3 py-2 text-center">Estado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-100">
                        {detalle.plan_pagos.map((c) => (
                          <tr key={c.numero_cuota} className={c.estado === 'vencida' ? 'bg-rose-50/50' : ''}>
                            <td className="px-3 py-2 font-mono">{c.numero_cuota}</td>
                            <td className="px-3 py-2 text-neutral-600">
                              {formatearFecha(c.fecha_vencimiento)}
                            </td>
                            <td className="px-3 py-2 text-right">${money(c.monto_capital_usd)}</td>
                            <td className="px-3 py-2 text-right text-neutral-600">
                              ${money(c.monto_interes_usd)}
                            </td>
                            <td className="px-3 py-2 text-right font-medium">${money(c.monto_total_usd)}</td>
                            <td className="px-3 py-2 text-center">
                              {c.estado === 'pagada' ? (
                                <CheckCircle2 className="mx-auto h-4 w-4 text-emerald-600" />
                              ) : c.estado === 'vencida' ? (
                                <AlertTriangle className="mx-auto h-4 w-4 text-rose-600" />
                              ) : (
                                <span className="text-xs text-neutral-400">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Abonos */}
                {detalle.abonos.length > 0 && (
                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                      Abonos ({detalle.abonos.length})
                    </p>
                    <div className="space-y-1.5">
                      {detalle.abonos.map((a) => (
                        <div
                          key={a.id}
                          className={`rounded-lg px-3 py-2 text-sm ${a.reversado ? 'bg-red-50/60' : 'bg-neutral-50'}`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-2 text-neutral-700">
                              {formatearFecha(a.fecha_abono)}
                              {a.reversado && <Badge variant="error">Reversado</Badge>}
                            </span>
                            <span
                              className={`font-semibold ${a.reversado ? 'text-neutral-400 line-through' : 'text-neutral-900'}`}
                            >
                              ${money(a.monto_usd)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-neutral-500">
                            mora ${money(a.aplicado_mora_usd)} · interes ${money(a.aplicado_interes_usd)} ·
                            capital ${money(a.aplicado_capital_usd)}
                          </p>
                          {a.reversado ? (
                            <p className="mt-1 text-xs text-red-700">
                              {a.fecha_reverso ? `${formatearFecha(a.fecha_reverso)} · ` : ''}
                              {a.motivo_reverso}
                            </p>
                          ) : a.colecta_id ? (
                            <p className="mt-1 text-xs text-neutral-500">
                              Cobrado en la colecta #{a.colecta_id}: se reversa desde la colecta
                            </p>
                          ) : (
                            puedeReversar &&
                            detalle.estado !== 'cancelado' &&
                            esReversableHoy(a.fecha_abono) && (
                              <button
                                onClick={() => setAbonoAReversar(a)}
                                className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:underline"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                Reversar
                              </button>
                            )
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ================= MODAL: ABONO ================= */}
      {modalAbono && detalle && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <Card padding="none" className="w-full max-w-md overflow-hidden border-neutral-200">
            <div className="border-b border-neutral-200 px-6 py-4">
              <h2 className="text-xl font-semibold text-neutral-900">Registrar abono</h2>
              <p className="mt-1 text-sm text-neutral-500">{detalle.numero_prestamo}</p>
            </div>

            <div className="space-y-4 px-6 py-5" onKeyDown={alEnter}>
              <div className="rounded-lg bg-neutral-50 px-3 py-2.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-neutral-600">Mora</span>
                  <span className="font-medium">${money(detalle.saldo_mora_usd)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-600">Interes</span>
                  <span className="font-medium">${money(detalle.saldo_interes_usd)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-600">Capital</span>
                  <span className="font-medium">${money(detalle.saldo_capital_usd)}</span>
                </div>
                <div className="mt-1.5 flex justify-between border-t border-neutral-200 pt-1.5">
                  <span className="font-semibold text-neutral-800">Deuda total</span>
                  <span className="font-bold text-neutral-900">
                    ${money(detalle.resumen.deuda_total_usd)}
                  </span>
                </div>
              </div>

              <label className={labelClass}>
                <span className="mb-1.5 block">Monto a abonar (USD)</span>
                <input
                  id="monto-abono-prestamo"
                  type="number"
                  step="0.01"
                  min={0}
                  max={detalle.resumen.deuda_total_usd}
                  value={montoAbono}
                  onChange={(e) => setMontoAbono(e.target.value)}
                  autoFocus
                  className={`${controlClass} text-lg font-bold`}
                />
              </label>

              <div className="flex flex-wrap gap-2">
                {/* Una o varias cuotas (03/12): el capital de cada una más el
                interés corrido hasta hoy y la mora, que se pagan una sola vez */}
                {[1, 2, 3].map((n) => {
                  const capital = Math.min(n * Number(detalle.cuota_semanal_usd), Number(detalle.saldo_capital_usd))
                  const total =
                    Math.round(
                      (capital + Number(detalle.saldo_interes_usd) + Number(detalle.saldo_mora_usd)) * 100
                    ) / 100
                  // Si con menos cuotas ya se salda, no se ofrecen más
                  if (n > 1 && (n - 1) * Number(detalle.cuota_semanal_usd) >= Number(detalle.saldo_capital_usd))
                    return null
                  return (
                    <Button key={n} variant="outline" size="sm" onClick={() => setMontoAbono(String(total))}>
                      {n === 1 ? 'Una cuota' : `${n} cuotas`} (${money(total)})
                    </Button>
                  )
                })}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setMontoAbono(String(detalle.resumen.deuda_total_usd))}
                >
                  Saldar todo
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setMontoAbono('')
                    document.getElementById('monto-abono-prestamo')?.focus()
                  }}
                >
                  Otro monto
                </Button>
              </div>

              <p className="flex items-start gap-2 rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
                <TrendingDown className="mt-0.5 h-4 w-4 flex-shrink-0" />
                Puede abonar varias cuotas u otro monto, por ejemplo redondear la cuota hacia arriba. Se aplica en orden: primero
                mora, luego interes y el resto al capital, asi que lo que pase de la cuota baja el saldo y el interes
                que sigue.
              </p>
            </div>

            <div className="flex justify-end gap-2 border-t border-neutral-200 px-6 py-4">
              <Button variant="ghost" onClick={() => setModalAbono(false)} disabled={abonando}>
                Cancelar
              </Button>
              <Button onClick={() => void confirmarAbono()} disabled={abonando || !parseFloat(montoAbono)}>
                {abonando ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Confirmar abono
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* ================= MODAL: REVERSO DE ABONO ================= */}
      {fichaFiador && (
        <FichaFiador
          socioId={fichaFiador.socio.id}
          soloVer={fichaFiador.soloVer}
          soloDivisas={enDivisas}
          onCerrar={() => setFichaFiador(null)}
          onAgregar={(montoFiador, saldos) => {
            setFiadores((prev) => [...prev, { socio: fichaFiador.socio, monto: montoFiador, ...saldos }])
            setCedulaFiador('')
            setFichaFiador(null)
          }}
        />
      )}

      {abonoAReversar && detalle && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
          <Card padding="none" className="w-full max-w-md overflow-hidden border-neutral-200">
            <div className="border-b border-neutral-200 px-6 py-4">
              <h2 className="text-xl font-semibold text-neutral-900">Reversar abono</h2>
              <p className="mt-1 text-sm text-neutral-500">
                {detalle.numero_prestamo} · abono del {formatearFecha(abonoAReversar.fecha_abono)}
              </p>
            </div>

            <div className="space-y-4 px-6 py-5" onKeyDown={alEnter}>
              {/* Impacto antes de confirmar */}
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
                <p className="flex items-start gap-2 font-medium">
                  <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
                  La deuda vuelve a subir ${money(abonoAReversar.monto_usd)}
                </p>
                <p className="mt-1 text-xs">
                  mora +${money(abonoAReversar.aplicado_mora_usd)} · interes +$
                  {money(abonoAReversar.aplicado_interes_usd)} · capital +$
                  {money(abonoAReversar.aplicado_capital_usd)}. Las cuotas que este abono cubria vuelven a
                  quedar pendientes. El abono no se borra: queda marcado como reversado.
                </p>
                {detalle.estado === 'saldado' && (
                  <p className="mt-1 text-xs font-medium">El prestamo esta saldado y volvera a quedar activo.</p>
                )}
              </div>

              <label className={labelClass}>
                <span className="mb-1.5 block">Motivo del reverso</span>
                <textarea
                  value={motivoReverso}
                  onChange={(e) => setMotivoReverso(e.target.value)}
                  rows={3}
                  maxLength={500}
                  autoFocus
                  placeholder="Ej.: el monto se cargo dos veces"
                  className={controlClass}
                />
                <span className="mt-1 block text-xs text-neutral-500">Minimo 5 caracteres.</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-neutral-200 px-6 py-4">
              <Button variant="ghost" onClick={cerrarReverso} disabled={reversando}>
                Cancelar
              </Button>
              <Button
                variant="danger"
                onClick={() => void confirmarReverso()}
                disabled={reversando || motivoReverso.trim().length < 5}
              >
                {reversando ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                Confirmar reverso
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
