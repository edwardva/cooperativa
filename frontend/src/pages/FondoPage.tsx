/**
 * FONDO DE LOS TRABAJADORES DE EL TRIUNFO
 *
 * Confirmado por la cooperativa el 24/10: fondo común de todos los
 * trabajadores. Entra lo que se consigue (ventas de pollo, queso, chucherías)
 * y sale como ayuda que no se devuelve, según el porcentaje del concepto (p.
 * ej. lentes 70 %). Lo autoriza el cajero; queda el historial de quién se lo
 * llevó, el motivo y el monto. En bolívares, con el $ al lado sólo como
 * referencia.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, HandCoins, Loader2, Plus, Printer, Search, X } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { esReversableHoy } from '../utils/reversoDelDia'
import { Modal } from '../components/ui/Modal'
import { PrintableListado } from '../components/print/PrintableListado'
import * as fondoService from '../services/fondoService'
import type {
  AbonoReintegro,
  BeneficiarioFondo,
  ConceptoFondo,
  MovimientoFondo,
  ParentescoFondo,
  PrestamoReintegro,
  ResumenFondo,
} from '../services/fondoService'
import * as sociosService from '../services/sociosService'
import type { Socio } from '../services/sociosService'
import { getErrorMessage } from '../services/api'
import { usePermissions } from '../store/authStore'
import { DistintivoTrabajadorTriunfo } from '../components/socios/DistintivoTrabajadorTriunfo'
import { useNombresCne, claseAvisoCne } from '../hooks/useNombresCne'

const money = (v: number | string | null | undefined) =>
  Number(v ?? 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const numero = (t: string) => Number(t.replace(/\./g, '').replace(',', '.'))

const pad = (n: number) => String(n).padStart(2, '0')
const hoy = new Date()
const hoyISO = `${hoy.getFullYear()}-${pad(hoy.getMonth() + 1)}-${pad(hoy.getDate())}`
const inicioMes = `${hoyISO.slice(0, 8)}01`

const control =
  'w-full rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm outline-none focus:border-primary-400 focus:ring-2 focus:ring-primary-100'
const etiqueta = 'mb-1 block text-sm font-medium text-neutral-700'

/**
 * Un porcentaje como lo escriben: "80", "80%", "80,5" o "80.5". Antes se leía
 * como monto en bolívares ("80%" no era número) y quedaba en 100 sin avisar.
 */
const leerPorcentaje = (t: string): number | null => {
  const limpio = t.replace(/%/g, '').replace(/\s/g, '').replace(',', '.')
  if (!limpio) return null
  const n = Number(limpio)
  return Number.isFinite(n) && n >= 1 && n <= 100 ? Math.round(n * 100) / 100 : null
}

/** El porcentaje que dice el nombre ("REINTEGRO DEL 80%"), si dice alguno */
const porcentajeDelNombre = (nombre: string): number | null => {
  const m = nombre.match(/(\d+(?:[.,]\d+)?)\s*%/)
  return m?.[1] ? Number(m[1].replace(',', '.')) : null
}

/** Suma de una columna de los ítems de un aporte */
const sumar = (ms: MovimientoFondo[], campo: 'gasto_total_bs' | 'monto_bs' | 'monto_usd') =>
  Math.round(ms.reduce((a, m) => a + Number(m[campo] ?? 0), 0) * 100) / 100

const nombreParentesco = (p: ParentescoFondo) => fondoService.PARENTESCOS.find((x) => x.valor === p)?.texto ?? p

/** Bolívares en negrita; el dólar chico y en verde, sólo de referencia */
const Bs = ({ bs, usd, grande = false }: { bs: number | string; usd?: number | string; grande?: boolean }) => (
  <span className="whitespace-nowrap">
    <span className={grande ? 'text-2xl font-extrabold text-neutral-900' : 'font-semibold text-neutral-900'}>Bs {money(bs)}</span>
    {usd !== undefined && (
      <span className={`ml-2 font-medium text-emerald-600 ${grande ? 'text-base' : 'text-xs'}`}>${money(usd)}</span>
    )}
  </span>
)

type Pestana = 'movimientos' | 'ingreso' | 'ayuda' | 'familiares' | 'conceptos'

/**
 * Buscador de trabajador, en Aportes y Familiares. Busca mientras se escribe y
 * sólo entre los socios marcados como trabajadores de El Triunfo (04/12): el
 * fondo es sólo de ellos.
 */
const BuscarSocio = ({ onElegir }: { onElegir: (s: Socio) => void }) => {
  const [q, setQ] = useState('')
  const [resultados, setResultados] = useState<Socio[]>([])
  const [buscando, setBuscando] = useState(false)
  const [error, setError] = useState('')
  // Lo que se buscó por última vez: Enter elige si quedó uno solo
  const [buscado, setBuscado] = useState('')

  useEffect(() => {
    const termino = q.trim()
    if (!termino) {
      setResultados([])
      setError('')
      setBuscado('')
      return
    }
    let vigente = true
    const t = window.setTimeout(async () => {
      setBuscando(true)
      try {
        const r = await sociosService.obtenerSocios({ search: termino, limit: 10, es_trabajador_triunfo: true })
        if (!vigente) return
        setResultados(r.data)
        setBuscado(termino)
        setError(r.data.length === 0 ? 'No hay ningún trabajador de El Triunfo con ese expediente, cédula o nombre' : '')
      } catch (err) {
        if (vigente) setError(getErrorMessage(err) || 'No se pudo buscar')
      } finally {
        if (vigente) setBuscando(false)
      }
    }, 300)
    return () => {
      vigente = false
      window.clearTimeout(t)
    }
  }, [q])

  const elegir = (s: Socio) => {
    onElegir(s)
    setResultados([])
    setQ('')
  }
  // Enter: el único resultado, o el de ese expediente exacto (00005 = 5)
  const elegirConEnter = () => {
    if (buscado !== q.trim()) return
    const exp = q.trim().replace(/^0+/, '')
    const exacto = resultados.find((s) => s.codigo_socio.replace(/^0+/, '') === exp || s.cedula === q.trim())
    const unico = resultados.length === 1 ? resultados[0] : undefined
    const s = exacto ?? unico
    if (s) elegir(s)
  }
  return (
    <div>
      <div className="flex items-center gap-2">
        <div className="relative w-full max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && elegirConEnter()}
            placeholder="Expediente, cédula o nombre del trabajador"
            className={`${control} pl-9`}
          />
        </div>
        {buscando && <Loader2 className="h-4 w-4 animate-spin text-neutral-400" />}
      </div>
      <p className="mt-1 text-xs text-neutral-500">Sólo aparecen los socios marcados como trabajadores de El Triunfo.</p>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      {resultados.length > 0 && (
        <ul className="mt-2 divide-y divide-neutral-100 rounded-xl border border-neutral-200">
          {resultados.map((s) => (
            <li key={s.id}>
              <button onClick={() => elegir(s)} className="w-full px-3 py-2 text-left text-sm hover:bg-primary-50">
                <span className="font-mono text-primary-700">{s.codigo_socio}</span>{' '}
                <span className="uppercase">{s.apellido}, {s.nombre}</span>{' '}
                <span className="text-neutral-500">C.I. {s.cedula} · {s.ubicacion?.codigo ?? 'sin sector'}</span>
                {s.es_trabajador_triunfo && <DistintivoTrabajadorTriunfo compacto className="ml-2" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function FondoPage() {
  const { hasPermission } = usePermissions()
  const puedeRegistrar = hasPermission('fondo', 'create')
  const puedeEditar = hasPermission('fondo', 'update')
  // Los conceptos y sus porcentajes, sólo el administrador (04/12)
  const puedeConceptos = hasPermission('fondo', 'conceptos')
  const puedeReversar = hasPermission('fondo', 'delete')

  const [pestana, setPestana] = useState<Pestana>('movimientos')
  const [resumen, setResumen] = useState<ResumenFondo | null>(null)
  const [conceptos, setConceptos] = useState<ConceptoFondo[]>([])
  const [error, setError] = useState('')
  const [comprobante, setComprobante] = useState<MovimientoFondo | null>(null)
  // El aviso verde es solo para lo que se acaba de registrar; el boton
  // Comprobante de la tabla abre directo la vista previa (antes ponia el aviso
  // arriba de la pagina, fuera de la vista, y parecia no hacer nada)
  const [recienRegistrado, setRecienRegistrado] = useState(false)
  // Hoja de impresion en pantalla antes de mandar a la impresora (07/11)
  const [vistaPrevia, setVistaPrevia] = useState(false)
  // Al cerrar la hoja de un comprobante recién registrado se termina ahí: no
  // vuelve a salir la ventana de confirmación
  const cerrarVistaPrevia = useCallback(() => {
    setVistaPrevia(false)
    setRecienRegistrado(false)
  }, [])

  const cargarResumen = useCallback(async () => {
    try {
      setResumen(await fondoService.obtenerResumen())
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudo leer el saldo del fondo')
    }
  }, [])
  const cargarConceptos = useCallback(async () => {
    try {
      setConceptos(await fondoService.obtenerConceptos())
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudieron leer los conceptos')
    }
  }, [])

  useEffect(() => {
    void cargarResumen()
    void cargarConceptos()
  }, [cargarResumen, cargarConceptos])

  const usd = (bs: number) => (resumen && resumen.tasa > 0 ? bs / resumen.tasa : undefined)

  // ---------------------------------------------------------------- Movimientos
  const [desde, setDesde] = useState(inicioMes)
  const [hasta, setHasta] = useState(hoyISO)
  const [tipo, setTipo] = useState<'' | 'ingreso' | 'egreso'>('')
  const [movs, setMovs] = useState<Awaited<ReturnType<typeof fondoService.obtenerMovimientos>> | null>(null)
  // En pantalla de 10 en 10, los más recientes primero (01/12). Los totales
  // del período y el listado impreso siguen tomando todos.
  const POR_PAGINA = 10
  const [paginaMov, setPaginaMov] = useState(1)
  useEffect(() => setPaginaMov(1), [movs])
  const totalMovs = movs?.movimientos.length ?? 0
  const paginasMov = Math.max(1, Math.ceil(totalMovs / POR_PAGINA))
  const movsPagina = (movs?.movimientos ?? []).slice((paginaMov - 1) * POR_PAGINA, paginaMov * POR_PAGINA)
  const [cargandoMovs, setCargandoMovs] = useState(false)

  const cargarMovimientos = useCallback(async () => {
    setCargandoMovs(true)
    try {
      setMovs(await fondoService.obtenerMovimientos({ desde, hasta, tipo: tipo || undefined }))
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudieron cargar los movimientos')
    } finally {
      setCargandoMovs(false)
    }
  }, [desde, hasta, tipo])

  useEffect(() => {
    if (pestana === 'movimientos') void cargarMovimientos()
  }, [pestana, cargarMovimientos])

  const reversar = async (m: MovimientoFondo) => {
    const motivo = window.prompt(
      m.grupo_id
        ? `El movimiento N° ${m.id} es parte de un aporte: se reversa el aporte completo y, si se abonó a un préstamo de gastos médicos, también ese abono. Motivo:`
        : `Motivo para reversar el movimiento N° ${m.id}:`
    )
    if (!motivo || motivo.trim().length < 5) return
    try {
      await fondoService.reversar(m.id, motivo.trim())
      void cargarMovimientos()
      void cargarResumen()
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudo reversar')
    }
  }

  // ------------------------------------------------------------------- Ingreso
  const conceptosIngreso = conceptos.filter((c) => c.tipo === 'ingreso' && c.activo)
  const conceptosEgreso = conceptos.filter((c) => c.tipo === 'egreso' && c.activo)
  const [ing, setIng] = useState({ concepto_id: '', monto: '', entregado_por: '', referencia: '', descripcion: '' })
  const [guardando, setGuardando] = useState(false)
  const [errorForm, setErrorForm] = useState('')

  const guardarIngreso = async () => {
    const monto = numero(ing.monto)
    if (!ing.concepto_id || !(monto > 0)) {
      setErrorForm('Elija el concepto y escriba el monto en bolívares')
      return
    }
    setGuardando(true)
    setErrorForm('')
    try {
      const m = await fondoService.registrarIngreso({
        concepto_id: Number(ing.concepto_id),
        monto_bs: monto,
        entregado_por: ing.entregado_por || null,
        referencia: ing.referencia || null,
        descripcion: ing.descripcion || null,
      })
      setComprobante(m)
      setRecienRegistrado(true)
      setIng({ concepto_id: ing.concepto_id, monto: '', entregado_por: '', referencia: '', descripcion: '' })
      void cargarResumen()
    } catch (err) {
      setErrorForm(getErrorMessage(err) || 'No se pudo registrar el ingreso')
    } finally {
      setGuardando(false)
    }
  }

  // -------------------------------------------------------------------- Ayuda
  const [socio, setSocio] = useState<Socio | null>(null)
  const [familiares, setFamiliares] = useState<BeneficiarioFondo[]>([])
  const [historial, setHistorial] = useState<MovimientoFondo[]>([])
  const [ayuda, setAyuda] = useState({ beneficiario_id: '', motivo: '' })
  // Un aporte es un listado de ítems (04/12): cada factura con su concepto y
  // su porcentaje. Se van agregando y se muestran abajo antes de entregar.
  const itemVacio = { concepto_id: '', factura: '', monto: '' }
  const [itemNuevo, setItemNuevo] = useState(itemVacio)
  const [items, setItems] = useState<{ concepto: ConceptoFondo; factura: string; gasto: number }[]>([])
  const [errorItem, setErrorItem] = useState('')
  // Los ítems del aporte recién entregado, para su comprobante
  const [itemsAporte, setItemsAporte] = useState<MovimientoFondo[]>([])
  // Gastos médicos (05/12): el reintegro se abona al préstamo abierto del
  // trabajador, que así lo salda para poder sacar otro
  const [prestamoReintegro, setPrestamoReintegro] = useState<PrestamoReintegro | null>(null)
  const [abonarPrestamo, setAbonarPrestamo] = useState(true)
  const [abonoAporte, setAbonoAporte] = useState<AbonoReintegro | null>(null)
  // El abono se ve en el comprobante del aporte recién entregado
  const abonoComprobante =
    abonoAporte && comprobante?.grupo_id && itemsAporte.some((i) => i.grupo_id === comprobante.grupo_id) ? abonoAporte : null
  // Los ítems del aporte del comprobante abierto: los recién entregados, o los
  // del mismo grupo en el listado de movimientos o en el historial (04/12)
  const itemsComprobante = useMemo(() => {
    if (!comprobante || comprobante.tipo !== 'egreso') return []
    const g = comprobante.grupo_id
    if (!g) return [comprobante]
    const delGrupo = (ms: MovimientoFondo[]) => ms.filter((m) => m.grupo_id === g)
    const encontrados = [itemsAporte, movs?.movimientos ?? [], historial].map(delGrupo).find((ms) => ms.length > 0)
    return (encontrados ?? [comprobante]).slice().sort((a, b) => a.id - b.id)
  }, [comprobante, itemsAporte, movs, historial])

  const elegirSocio = async (s: Socio) => {
    setSocio(s)
    setErrorForm('')
    setPrestamoReintegro(null)
    try {
      const [f, h, p] = await Promise.all([
        fondoService.obtenerBeneficiarios(s.id),
        fondoService.obtenerMovimientos({ socio_id: s.id, tipo: 'egreso' }),
        // Sin permiso de aportes no hace falta: sólo se usa al entregar uno
        puedeRegistrar && s.es_trabajador_triunfo ? fondoService.obtenerPrestamoReintegro(s.id) : Promise.resolve(null),
      ])
      setFamiliares(f)
      setHistorial(h.movimientos)
      setPrestamoReintegro(p)
      setAbonarPrestamo(true)
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudo cargar al trabajador')
    }
  }

  // El porcentaje es siempre el del concepto: no se escribe a mano (28/11)
  const pctDe = (c: ConceptoFondo) => (c.porcentaje != null ? Number(c.porcentaje) : 100)
  const cubreDe = (gasto: number, c: ConceptoFondo) => Math.round(gasto * pctDe(c)) / 100
  const gastoAyuda = Math.round(items.reduce((a, i) => a + i.gasto, 0) * 100) / 100
  const cubreFondo = Math.round(items.reduce((a, i) => a + cubreDe(i.gasto, i.concepto), 0) * 100) / 100
  const agregarItem = () => {
    const concepto = conceptosEgreso.find((c) => String(c.id) === itemNuevo.concepto_id)
    const gasto = numero(itemNuevo.monto)
    if (!concepto || !(gasto > 0)) {
      setErrorItem('Elija el concepto y escriba el monto de la factura')
      return
    }
    setItems((is) => [...is, { concepto, factura: itemNuevo.factura.trim(), gasto }])
    setItemNuevo(itemVacio)
    setErrorItem('')
  }
  // La marca la pone la oficina en el socio (09/11); antes se deducía del sector
  const noEsTrabajador = !!socio && !socio.es_trabajador_triunfo

  const guardarAyuda = async () => {
    if (socio && !socio.es_trabajador_triunfo) {
      setErrorForm('Sólo los trabajadores de El Triunfo pueden recibir aportes del fondo')
      return
    }
    if (itemNuevo.concepto_id || itemNuevo.monto) {
      setErrorForm('Hay un ítem escrito sin agregar: tóquelo con "Agregar" o bórrelo')
      return
    }
    if (!socio || items.length === 0 || !ayuda.motivo.trim()) {
      setErrorForm('Agregue al menos un ítem (concepto y monto de la factura) y escriba el motivo')
      return
    }
    setGuardando(true)
    setErrorForm('')
    try {
      const creados = await fondoService.registrarAporte({
        socio_id: socio.id,
        beneficiario_id: ayuda.beneficiario_id ? Number(ayuda.beneficiario_id) : null,
        descripcion: ayuda.motivo.trim(),
        items: items.map((i) => ({ concepto_id: i.concepto.id, gasto_bs: i.gasto, factura_numero: i.factura || null })),
        abonar_prestamo_id: prestamoReintegro && abonarPrestamo ? prestamoReintegro.id : null,
      })
      setItemsAporte(creados.items)
      setAbonoAporte(creados.abono)
      if (creados.items[0]) setComprobante(creados.items[0])
      setRecienRegistrado(true)
      setAyuda({ beneficiario_id: '', motivo: '' })
      setItems([])
      void cargarResumen()
      void elegirSocio(socio)
    } catch (err) {
      setErrorForm(getErrorMessage(err) || 'No se pudo registrar el aporte')
    } finally {
      setGuardando(false)
    }
  }

  // ---------------------------------------------------------------- Familiares
  const familiarVacio = { id: 0, cedula: '', nombre: '', apellido: '', parentesco: 'hijo' as ParentescoFondo, fecha_nacimiento: '', telefono: '' }
  const [editFam, setEditFam] = useState<typeof familiarVacio | null>(null)
  // Familiar nuevo: nombres del CNE al escribir la cédula (15/12)
  const cneFamiliar = useNombresCne(editFam?.cedula ?? '', {
    activo: editFam !== null && editFam.id === 0,
    alEncontrar: (datos) =>
      setEditFam((f) => f && { ...f, nombre: datos.nombres.toUpperCase(), apellido: datos.apellidos.toUpperCase() }),
  })

  const guardarFamiliar = async () => {
    if (!socio || !editFam) return
    if (!editFam.nombre.trim() || !editFam.apellido.trim()) {
      setErrorForm('Escriba nombre y apellido')
      return
    }
    setGuardando(true)
    setErrorForm('')
    const datos = {
      cedula: editFam.cedula.trim() || null,
      nombre: editFam.nombre.trim(),
      apellido: editFam.apellido.trim(),
      parentesco: editFam.parentesco,
      fecha_nacimiento: editFam.fecha_nacimiento || null,
      telefono: editFam.telefono.trim() || null,
    }
    try {
      if (editFam.id) await fondoService.actualizarBeneficiario(editFam.id, datos)
      else await fondoService.crearBeneficiario({ socio_id: socio.id, ...datos })
      setEditFam(null)
      setFamiliares(await fondoService.obtenerBeneficiarios(socio.id))
    } catch (err) {
      setErrorForm(getErrorMessage(err) || 'No se pudo guardar el familiar')
    } finally {
      setGuardando(false)
    }
  }

  const bajaFamiliar = async (b: BeneficiarioFondo) => {
    if (!socio || !window.confirm(`¿Quitar a ${b.nombre} ${b.apellido} del fondo?`)) return
    try {
      await fondoService.darDeBajaBeneficiario(b.id)
      setFamiliares(await fondoService.obtenerBeneficiarios(socio.id))
    } catch (err) {
      setError(getErrorMessage(err) || 'No se pudo quitar el familiar')
    }
  }

  // ----------------------------------------------------------------- Conceptos
  // Alta y edición en el mismo formulario: id 0 es uno nuevo (04/12)
  const conceptoVacio = { id: 0, tipo: 'egreso' as 'ingreso' | 'egreso', nombre: '', porcentaje: '' }
  const [editConcepto, setEditConcepto] = useState(conceptoVacio)
  const [errorConcepto, setErrorConcepto] = useState('')
  const [guardandoConcepto, setGuardandoConcepto] = useState(false)
  // Gasto de ejemplo para ver el cálculo antes de guardar
  const [gastoEjemplo, setGastoEjemplo] = useState('1000')
  const porcentajeEditado = leerPorcentaje(editConcepto.porcentaje)
  const guardarConcepto = async () => {
    const nombre = editConcepto.nombre.trim()
    if (nombre.length < 2) {
      setErrorConcepto('Escriba el nombre del concepto')
      return
    }
    if (editConcepto.tipo === 'egreso' && porcentajeEditado === null) {
      setErrorConcepto('Escriba el porcentaje del gasto que cubre el fondo: un número entre 1 y 100')
      return
    }
    setGuardandoConcepto(true)
    setErrorConcepto('')
    try {
      const porcentaje = editConcepto.tipo === 'egreso' ? porcentajeEditado : null
      if (editConcepto.id) await fondoService.actualizarConcepto(editConcepto.id, { nombre, porcentaje })
      else await fondoService.crearConcepto({ tipo: editConcepto.tipo, nombre, porcentaje })
      setEditConcepto({ ...conceptoVacio, tipo: editConcepto.tipo })
      void cargarConceptos()
    } catch (err) {
      setErrorConcepto(getErrorMessage(err) || 'No se pudo guardar el concepto')
    } finally {
      setGuardandoConcepto(false)
    }
  }
  const editarConcepto = (c: ConceptoFondo) => {
    setErrorConcepto('')
    setEditConcepto({
      id: c.id,
      tipo: c.tipo,
      nombre: c.nombre,
      porcentaje: c.porcentaje != null ? String(Number(c.porcentaje)).replace('.', ',') : '',
    })
  }

  // ---------------------------------------------------------------- Impresión
  const filasListado = useMemo(
    () =>
      (movs?.movimientos ?? []).map((m) => [
        String(m.id),
        new Date(m.fecha).toLocaleString('es-VE'),
        m.tipo === 'ingreso' ? 'Ingreso' : 'Aporte',
        m.concepto.nombre,
        m.tipo === 'egreso' && m.socio ? `${m.socio.apellido}, ${m.socio.nombre}` : (m.entregado_por ?? ''),
        m.descripcion ?? '',
        `${m.tipo === 'egreso' ? '-' : ''}Bs ${money(m.monto_bs)}`,
        m.reversado ? 'Reversado' : '',
      ]),
    [movs]
  )

  const pestanas: [Pestana, string, boolean][] = [
    ['movimientos', 'Movimientos', true],
    ['ingreso', 'Registrar ingreso', puedeRegistrar],
    ['ayuda', 'Aportes', puedeRegistrar],
    ['familiares', 'Familiares', true],
    ['conceptos', 'Conceptos y porcentajes', true],
  ]

  return (
    <div className="space-y-6">
      {/* Lo que sale por la impresora: el comprobante o el listado */}
      {comprobante ? (
        <PrintableListado
          titulo={`Fondo de trabajadores · ${comprobante.tipo === 'ingreso' ? 'Ingreso' : 'Aporte'} N° ${comprobante.id}`}
          subtitulo={new Date(comprobante.fecha).toLocaleString('es-VE')}
          tituloFiltros="Datos del comprobante"
          filtros={
            comprobante.tipo === 'ingreso'
              ? [
                  { label: 'Concepto', value: comprobante.concepto.nombre },
                  { label: 'Entregado por', value: comprobante.entregado_por ?? '' },
                  { label: 'Referencia', value: comprobante.referencia ?? '' },
                  { label: 'Descripción', value: comprobante.descripcion ?? '' },
                ]
              : [
                  { label: 'Trabajador', value: comprobante.socio ? `${comprobante.socio.apellido}, ${comprobante.socio.nombre} (Exp. ${comprobante.socio.codigo_socio})` : '' },
                  { label: 'Para', value: comprobante.beneficiario ? `${comprobante.beneficiario.apellido}, ${comprobante.beneficiario.nombre}`.toUpperCase() + ` (${nombreParentesco(comprobante.beneficiario.parentesco)})` : 'El mismo trabajador' },
                  { label: 'Motivo', value: comprobante.descripcion ?? '' },
                  ...(abonoComprobante
                    ? [
                        {
                          label: 'Abonado al préstamo',
                          value:
                            `${abonoComprobante.numero_prestamo}: Bs ${money(abonoComprobante.monto_bs)} ($${money(abonoComprobante.monto_usd)})` +
                            (abonoComprobante.saldado ? ' · SALDADO' : ''),
                        },
                        { label: 'Se le entrega', value: `Bs ${money(abonoComprobante.entregar_bs)}` },
                      ]
                    : []),
                ]
          }
          // Sin "A cargo del trabajador" (28/11): el comprobante es del dinero
          // que sale del fondo. Un renglón por ítem del aporte (04/12)
          columnas={
            comprobante.tipo === 'ingreso'
              ? ['Monto Bs', 'Referencia $']
              : ['Concepto', 'Factura', 'Gasto Bs', 'Cubre el fondo', 'Entrega el fondo Bs', 'Referencia $']
          }
          filas={
            comprobante.tipo === 'ingreso'
              ? [[`Bs ${money(comprobante.monto_bs)}`, `$${money(comprobante.monto_usd)}`]]
              : [
                  ...itemsComprobante.map((i) => [
                    i.concepto.nombre,
                    i.factura_numero ?? '',
                    `Bs ${money(i.gasto_total_bs)}`,
                    `${money(i.porcentaje)} %`,
                    `Bs ${money(i.monto_bs)}`,
                    `$${money(i.monto_usd)}`,
                  ]),
                  ...(itemsComprobante.length > 1
                    ? [[
                        'TOTAL',
                        '',
                        `Bs ${money(sumar(itemsComprobante, 'gasto_total_bs'))}`,
                        '',
                        `Bs ${money(sumar(itemsComprobante, 'monto_bs'))}`,
                        `$${money(sumar(itemsComprobante, 'monto_usd'))}`,
                      ]]
                    : []),
                ]
          }
          vistaPrevia={vistaPrevia}
          onCerrarVistaPrevia={cerrarVistaPrevia}
        >
          {/* Firmas centradas sobre su línea, como el recibo de ahorro (28/11) */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '64px', marginTop: '56px', padding: '0 32px' }}>
            {(comprobante.tipo === 'ingreso'
              ? [{ etiqueta: 'Entregado por', cedula: true }, { etiqueta: 'Recibido por (Caja)', cedula: false }]
              : [{ etiqueta: 'Firma del Trabajador', cedula: true }, { etiqueta: 'Entregado por (Caja)', cedula: false }]
            ).map((f) => (
              <div key={f.etiqueta} style={{ textAlign: 'center', fontSize: '12px' }}>
                <div style={{ borderTop: '1px solid #111827', paddingTop: '6px', fontWeight: 600 }}>{f.etiqueta}</div>
                {f.cedula && <div style={{ marginTop: '8px' }}>C.I.: ____________________</div>}
              </div>
            ))}
          </div>
        </PrintableListado>
      ) : (
        <PrintableListado
          titulo="Fondo de los trabajadores de El Triunfo"
          subtitulo={movs ? `Movimientos del ${movs.desde.split('-').reverse().join('/')} al ${movs.hasta.split('-').reverse().join('/')}` : ''}
          filtros={[{ label: 'Tipo', value: tipo === 'ingreso' ? 'Ingresos' : tipo === 'egreso' ? 'Aportes' : 'Todos' }]}
          resumenes={[
            { label: 'Ingresos', value: `Bs ${money(movs?.ingresos_bs)}` },
            { label: 'Aportes', value: `Bs ${money(movs?.egresos_bs)}` },
            { label: 'Saldo del fondo', value: `Bs ${money(resumen?.saldo_bs)}` },
          ]}
          columnas={['N°', 'Fecha', 'Tipo', 'Concepto', 'Trabajador / Entregó', 'Motivo', 'Monto', 'Estado']}
          filas={filasListado}
          vistaPrevia={vistaPrevia}
          onCerrarVistaPrevia={cerrarVistaPrevia}
        />
      )}

      <section className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-semibold text-neutral-900">
            <HandCoins className="h-7 w-7 text-primary-600" />
            Fondo de trabajadores
          </h1>
          <p className="mt-1 text-sm text-neutral-600">
            Fondo común de los trabajadores de El Triunfo: recibe los ingresos que se obtienen y los otorga como aportes a los trabajadores.
          </p>
        </div>
        <Card className="min-w-[16rem] p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500">Saldo del fondo</p>
          {resumen ? <Bs bs={resumen.saldo_bs} usd={resumen.saldo_usd} grande /> : <Loader2 className="h-5 w-5 animate-spin" />}
          {resumen && (
            <p className="mt-1 text-xs text-neutral-500">
              Entró Bs {money(resumen.ingresos_bs)} · salió Bs {money(resumen.egresos_bs)}
            </p>
          )}
        </Card>
      </section>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
          <button className="ml-auto" onClick={() => setError('')} aria-label="Cerrar">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Confirmacion en ventana al registrar (28/11): con el aviso arriba de
          la pagina quedaban con la duda de si se habia guardado. Desde aqui
          deciden si imprimen el comprobante para su registro del fondo. */}
      <Modal
        open={!!comprobante && recienRegistrado && !vistaPrevia}
        onClose={() => { setComprobante(null); setRecienRegistrado(false) }}
        size="sm"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => { setComprobante(null); setRecienRegistrado(false) }}>
              No imprimir
            </Button>
            <Button onClick={() => setVistaPrevia(true)}>
              <Printer className="h-4 w-4" />
              Imprimir comprobante
            </Button>
          </div>
        }
      >
        {comprobante && (
          <div className="space-y-4">
            <div className="flex flex-col items-center text-center">
              <CheckCircle2 className="h-12 w-12 text-emerald-600" />
              <h2 className="mt-2 text-xl font-semibold text-neutral-900">
                {comprobante.tipo === 'ingreso' ? 'Ingreso registrado' : 'Aporte registrado'}
              </h2>
              <p className="text-sm text-neutral-500">
                N° {comprobante.id} · {new Date(comprobante.fecha).toLocaleString('es-VE')}
              </p>
            </div>
            <dl className="space-y-1.5 rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-sm">
              {(comprobante.tipo === 'ingreso'
                ? [
                    ['Concepto', comprobante.concepto.nombre],
                    ['Entregado por', comprobante.entregado_por],
                    ['Referencia', comprobante.referencia],
                    ['Descripción', comprobante.descripcion],
                  ]
                : [
                    ['Trabajador', comprobante.socio ? `${comprobante.socio.apellido}, ${comprobante.socio.nombre}` : null],
                    ['Para', comprobante.beneficiario ? `${comprobante.beneficiario.apellido}, ${comprobante.beneficiario.nombre}`.toUpperCase() : 'El mismo trabajador'],
                    ['Motivo', comprobante.descripcion],
                    ...itemsComprobante.map((i) => [
                      `${i.concepto.nombre} (${money(i.porcentaje)} %)${i.factura_numero ? ` · Fact. ${i.factura_numero}` : ''}`,
                      `Bs ${money(i.monto_bs)}`,
                    ]),
                  ]
              )
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4">
                    <dt className="text-neutral-500">{k}</dt>
                    <dd className="text-right font-medium text-neutral-900">{v}</dd>
                  </div>
                ))}
              <div className="flex items-baseline justify-between gap-4 border-t border-neutral-200 pt-2">
                <dt className="text-neutral-500">{comprobante.tipo === 'ingreso' ? 'Monto' : 'Pone el fondo'}</dt>
                <dd>
                  {comprobante.tipo === 'ingreso' ? (
                    <Bs bs={comprobante.monto_bs} usd={comprobante.monto_usd} />
                  ) : (
                    <Bs bs={sumar(itemsComprobante, 'monto_bs')} usd={sumar(itemsComprobante, 'monto_usd')} />
                  )}
                </dd>
              </div>
              {abonoComprobante && (
                <>
                  <div className="flex justify-between gap-4">
                    <dt className="text-neutral-500">Abonado al préstamo {abonoComprobante.numero_prestamo}</dt>
                    <dd className="text-right font-medium text-neutral-900">
                      Bs {money(abonoComprobante.monto_bs)} (${money(abonoComprobante.monto_usd)})
                    </dd>
                  </div>
                  {abonoComprobante.saldado && (
                    <p className="text-right text-xs font-semibold text-emerald-700">Préstamo saldado: puede solicitar uno nuevo</p>
                  )}
                  <div className="flex justify-between gap-4">
                    <dt className="text-neutral-500">Monto a entregar</dt>
                    <dd className="text-right font-semibold text-neutral-900">Bs {money(abonoComprobante.entregar_bs)}</dd>
                  </div>
                </>
              )}
            </dl>
            <p className="text-center text-sm text-neutral-600">¿Desea imprimir el comprobante?</p>
          </div>
        )}
      </Modal>

      <div className="flex flex-wrap gap-1 border-b border-neutral-200 print:hidden">
        {pestanas.filter(([, , visible]) => visible).map(([valor, texto]) => (
          <button
            key={valor}
            onClick={() => {
              setPestana(valor)
              setErrorForm('')
            }}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
              pestana === valor ? 'border-primary-500 text-primary-700' : 'border-transparent text-neutral-500 hover:text-neutral-800'
            }`}
          >
            {texto}
          </button>
        ))}
      </div>

      <div className="print:hidden">
        {pestana === 'movimientos' && (
          <div className="space-y-4">
            <Card className="flex flex-wrap items-end gap-3 p-4">
              <label className="text-sm">
                <span className={etiqueta}>Desde</span>
                <input type="date" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} className={control} />
              </label>
              <label className="text-sm">
                <span className={etiqueta}>Hasta</span>
                <input type="date" value={hasta} min={desde} max={hoyISO} onChange={(e) => setHasta(e.target.value)} className={control} />
              </label>
              <label className="text-sm">
                <span className={etiqueta}>Tipo</span>
                <select value={tipo} onChange={(e) => setTipo(e.target.value as typeof tipo)} className={control}>
                  <option value="">Todos</option>
                  <option value="ingreso">Ingresos</option>
                  <option value="egreso">Aportes</option>
                </select>
              </label>
              <Button variant="outline" onClick={() => { setComprobante(null); setRecienRegistrado(false); setVistaPrevia(true) }} className="ml-auto">
                <Printer className="h-4 w-4" />
                Imprimir listado
              </Button>
            </Card>
            {movs && (
              <p className="text-sm text-neutral-600">
                En el período: entró <Bs bs={movs.ingresos_bs} usd={usd(movs.ingresos_bs)} /> · salió{' '}
                <Bs bs={movs.egresos_bs} usd={usd(movs.egresos_bs)} />
              </p>
            )}
            <Card className="overflow-x-auto p-0">
              {cargandoMovs ? (
                <div className="flex items-center justify-center gap-2 py-10 text-neutral-500">
                  <Loader2 className="h-5 w-5 animate-spin" /> Cargando...
                </div>
              ) : (
                <table className="min-w-full text-sm">
                  <thead className="bg-neutral-50 text-left text-xs font-semibold uppercase tracking-wider text-neutral-500">
                    <tr>
                      <th className="px-4 py-3">N°</th>
                      <th className="px-4 py-3">Fecha</th>
                      <th className="px-4 py-3">Concepto</th>
                      <th className="px-4 py-3">Trabajador / Entregó</th>
                      <th className="px-4 py-3">Motivo</th>
                      <th className="px-4 py-3 text-right">Monto</th>
                      <th className="px-4 py-3" />
                    </tr>
                  </thead>
                  <tbody>
                    {movsPagina.map((m) => (
                      // Reversado: sin tachar, basta la etiqueta (pedido de la cooperativa, 01/12)
                      <tr key={m.id} className={`border-t border-neutral-100 ${m.reversado ? 'bg-red-50/40 text-neutral-500' : ''}`}>
                        <td className="px-4 py-2">{m.id}</td>
                        <td className="px-4 py-2 whitespace-nowrap">{new Date(m.fecha).toLocaleString('es-VE')}</td>
                        <td className="px-4 py-2">
                          <span className={`mr-2 rounded-full px-2 py-0.5 text-xs font-medium ${m.tipo === 'ingreso' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                            {m.tipo === 'ingreso' ? 'Ingreso' : 'Aporte'}
                          </span>
                          {m.concepto.nombre}
                          {m.reversado && (
                            <span
                              className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700"
                              title={m.motivo_reverso ?? undefined}
                            >
                              Reversado
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 uppercase">
                          {m.tipo === 'egreso' && m.socio ? (
                            <>
                              {m.socio.apellido}, {m.socio.nombre}
                              {m.beneficiario && (
                                <span className="block text-xs normal-case text-neutral-500">
                                  para {m.beneficiario.nombre} {m.beneficiario.apellido} ({nombreParentesco(m.beneficiario.parentesco)})
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="normal-case">{m.entregado_por ?? ''}</span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-neutral-600">
                          {m.descripcion}
                          {m.tipo === 'egreso' && m.gasto_total_bs && (
                            <span className="block text-xs text-neutral-500">
                              Gasto Bs {money(m.gasto_total_bs)} · el fondo cubre {money(m.porcentaje)} %
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right">
                          <span className={m.tipo === 'egreso' ? 'text-amber-700' : ''}>{m.tipo === 'egreso' ? '−' : ''}</span>
                          <Bs bs={m.monto_bs} usd={m.monto_usd} />
                        </td>
                        <td className="px-4 py-2 text-right">
                          <div className="flex justify-end gap-1">
                            <Button size="sm" variant="ghost" onClick={() => { setComprobante(m); setRecienRegistrado(false); setVistaPrevia(true) }}>Comprobante</Button>
                            {puedeReversar && !m.reversado && esReversableHoy(m.fecha) && (
                              <Button size="sm" variant="ghost" onClick={() => void reversar(m)}>Reversar</Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {(movs?.movimientos.length ?? 0) === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-10 text-center text-neutral-500">Sin movimientos en esas fechas.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
              {totalMovs > POR_PAGINA && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 px-4 py-3 text-sm text-neutral-600">
                  <span>
                    Mostrando {(paginaMov - 1) * POR_PAGINA + 1}–{Math.min(paginaMov * POR_PAGINA, totalMovs)} de {totalMovs} movimientos
                  </span>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="outline" disabled={paginaMov <= 1} onClick={() => setPaginaMov(paginaMov - 1)}>
                      <ChevronLeft className="h-4 w-4" />
                      Más recientes
                    </Button>
                    <span className="tabular-nums">Página {paginaMov} de {paginasMov}</span>
                    <Button size="sm" variant="outline" disabled={paginaMov >= paginasMov} onClick={() => setPaginaMov(paginaMov + 1)}>
                      Más antiguos
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          </div>
        )}

        {pestana === 'ingreso' && (
          <Card className="max-w-2xl p-6">
            <h2 className="mb-4 text-lg font-semibold text-neutral-900">Registrar ingreso al fondo</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="text-sm">
                <span className={etiqueta}>Concepto *</span>
                <select value={ing.concepto_id} onChange={(e) => setIng({ ...ing, concepto_id: e.target.value })} className={control} autoFocus>
                  <option value="">Elegir...</option>
                  {conceptosIngreso.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </select>
              </label>
              <label className="text-sm">
                <span className={etiqueta}>Monto en bolívares *</span>
                <input value={ing.monto} onChange={(e) => setIng({ ...ing, monto: e.target.value })} inputMode="decimal" placeholder="0,00" className={control} />
                {numero(ing.monto) > 0 && usd(numero(ing.monto)) !== undefined && (
                  <span className="mt-1 block text-xs text-emerald-600">≈ ${money(usd(numero(ing.monto)))} de referencia</span>
                )}
              </label>
              <label className="text-sm">
                <span className={etiqueta}>Entregado por</span>
                <input value={ing.entregado_por} onChange={(e) => setIng({ ...ing, entregado_por: e.target.value })} maxLength={100} className={control} />
              </label>
              <label className="text-sm">
                <span className={etiqueta}>Referencia</span>
                <input value={ing.referencia} onChange={(e) => setIng({ ...ing, referencia: e.target.value })} maxLength={50} className={control} />
              </label>
              <label className="text-sm sm:col-span-2">
                <span className={etiqueta}>Descripción</span>
                <input value={ing.descripcion} onChange={(e) => setIng({ ...ing, descripcion: e.target.value })} maxLength={1000} placeholder="Ej.: venta de pollo del sábado" className={control} />
              </label>
            </div>
            {errorForm && <p className="mt-3 text-sm text-red-600">{errorForm}</p>}
            <div className="mt-5 flex justify-end">
              <Button onClick={() => void guardarIngreso()} disabled={guardando}>{guardando ? 'Guardando...' : 'Registrar ingreso'}</Button>
            </div>
          </Card>
        )}

        {pestana === 'ayuda' && (
          <div className="space-y-4">
            <Card className="p-4">
              <p className="mb-2 text-sm font-semibold text-neutral-800">Trabajador que pide el aporte</p>
              <BuscarSocio onElegir={(s) => void elegirSocio(s)} />
              {socio && (
                <div className="mt-3">
                  <p className="text-lg font-bold uppercase text-neutral-900">
                    {socio.apellido}, {socio.nombre}
                    <span className="ml-2 text-sm font-semibold normal-case text-neutral-500">Exp. {socio.codigo_socio} · C.I. {socio.cedula}</span>
                  </p>
                  {noEsTrabajador && (
                    <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      No está marcado como trabajador de El Triunfo en su ficha de socio: no puede recibir aportes del fondo.
                    </p>
                  )}
                </div>
              )}
            </Card>

            {socio && (
              <Card className={`max-w-3xl p-6 ${noEsTrabajador ? 'opacity-60' : ''}`}>
                {/* Un socio que no es trabajador de El Triunfo no recibe aportes:
                    se lo puede buscar, pero el formulario queda inhabilitado */}
                <fieldset disabled={noEsTrabajador} className="grid grid-cols-1 gap-4 disabled:cursor-not-allowed sm:grid-cols-2">
                  <label className="text-sm">
                    <span className={etiqueta}>Para</span>
                    <select value={ayuda.beneficiario_id} onChange={(e) => setAyuda({ ...ayuda, beneficiario_id: e.target.value })} className={control}>
                      <option value="">El mismo trabajador</option>
                      {familiares.map((f) => (
                        <option key={f.id} value={f.id}>{f.nombre} {f.apellido} ({nombreParentesco(f.parentesco)})</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm">
                    <span className={etiqueta}>Motivo *</span>
                    <input value={ayuda.motivo} onChange={(e) => setAyuda({ ...ayuda, motivo: e.target.value })} maxLength={1000} placeholder="Ej.: cristales para los lentes de la hija" className={control} />
                  </label>
                  {/* Ítems del aporte (04/12): cada factura con su concepto y su
                      porcentaje; se van agregando al listado de abajo */}
                  <div className="sm:col-span-2">
                    <span className={etiqueta}>Ítems del aporte *</span>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_9rem_9rem_auto]">
                      <select
                        value={itemNuevo.concepto_id}
                        onChange={(e) => setItemNuevo({ ...itemNuevo, concepto_id: e.target.value })}
                        className={control}
                        aria-label="Concepto"
                      >
                        <option value="">Concepto...</option>
                        {conceptosEgreso.map((c) => (
                          <option key={c.id} value={c.id}>{c.nombre} · cubre {money(pctDe(c))} %</option>
                        ))}
                      </select>
                      <input
                        value={itemNuevo.factura}
                        onChange={(e) => setItemNuevo({ ...itemNuevo, factura: e.target.value })}
                        maxLength={50}
                        placeholder="N° de factura"
                        className={control}
                      />
                      <input
                        value={itemNuevo.monto}
                        onChange={(e) => setItemNuevo({ ...itemNuevo, monto: e.target.value })}
                        onKeyDown={(e) => e.key === 'Enter' && agregarItem()}
                        inputMode="decimal"
                        placeholder="Monto Bs"
                        className={control}
                      />
                      <Button type="button" variant="outline" onClick={agregarItem}>
                        <Plus className="h-4 w-4" />
                        Agregar
                      </Button>
                    </div>
                    {errorItem && <p className="mt-1 text-sm text-red-600">{errorItem}</p>}
                    {items.length > 0 && (
                      <table className="mt-3 w-full text-sm">
                        <thead>
                          <tr className="border-b border-neutral-200 text-left text-xs uppercase tracking-wider text-neutral-500">
                            <th className="py-1.5 pr-2">Concepto</th>
                            <th className="py-1.5 pr-2">Factura</th>
                            <th className="py-1.5 pr-2 text-right">Gasto</th>
                            <th className="py-1.5 pr-2 text-right">Entrega el fondo</th>
                            <th className="w-8" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-100">
                          {items.map((i, n) => (
                            <tr key={n}>
                              <td className="py-1.5 pr-2">
                                {i.concepto.nombre} <span className="text-xs text-neutral-500">({money(pctDe(i.concepto))} %)</span>
                              </td>
                              <td className="py-1.5 pr-2 text-neutral-600">{i.factura || '—'}</td>
                              <td className="py-1.5 pr-2 text-right tabular-nums">Bs {money(i.gasto)}</td>
                              <td className="py-1.5 pr-2 text-right font-semibold tabular-nums">Bs {money(cubreDe(i.gasto, i.concepto))}</td>
                              <td className="text-right">
                                <button
                                  type="button"
                                  onClick={() => setItems((is) => is.filter((_, j) => j !== n))}
                                  className="rounded-lg p-1 text-neutral-500 hover:bg-red-50 hover:text-red-600"
                                  aria-label="Quitar ítem"
                                >
                                  <X className="h-4 w-4" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-neutral-200 font-semibold">
                            <td className="py-1.5 pr-2" colSpan={2}>
                              {items.length} {items.length === 1 ? 'ítem' : 'ítems'}
                            </td>
                            <td className="py-1.5 pr-2 text-right tabular-nums">Bs {money(gastoAyuda)}</td>
                            <td className="py-1.5 pr-2 text-right tabular-nums">Bs {money(cubreFondo)}</td>
                            <td />
                          </tr>
                        </tfoot>
                      </table>
                    )}
                  </div>
                </fieldset>
                {!noEsTrabajador && items.length > 0 && (
                  // Sólo lo que sale del fondo; lo que pone el trabajador no se
                  // muestra ni se imprime (pedido de la cooperativa, 29/11)
                  <div className="mt-4 rounded-xl bg-neutral-50 p-4">
                    <div>
                      <p className="text-xs uppercase tracking-wider text-neutral-500">Entrega el fondo en total</p>
                      <Bs bs={cubreFondo} usd={usd(cubreFondo)} grande />
                    </div>
                    {resumen && cubreFondo > resumen.saldo_bs && (
                      <p className="mt-2 text-sm text-red-600">El saldo del fondo (Bs {money(resumen.saldo_bs)}) es insuficiente para este aporte.</p>
                    )}
                  </div>
                )}
                {prestamoReintegro && (
                  <label className="mt-4 flex items-start gap-3 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4"
                      checked={abonarPrestamo}
                      onChange={(e) => setAbonarPrestamo(e.target.checked)}
                    />
                    <span>
                      <span className="font-semibold">
                        Abonar el reintegro al préstamo {prestamoReintegro.numero_prestamo} de {prestamoReintegro.tipo}
                      </span>
                      <span className="block text-sky-800">
                        Saldo pendiente a la fecha: ${money(prestamoReintegro.deuda_usd)}
                        {resumen && ` (Bs ${money(prestamoReintegro.deuda_usd * resumen.tasa)})`}. El aporte del fondo se
                        abona al préstamo en lugar de entregarse al trabajador; si cubre el saldo, el excedente se le entrega y
                        queda habilitado para solicitar un nuevo préstamo. Esta operación no pasa por caja.
                      </span>
                    </span>
                  </label>
                )}
                {errorForm && <p className="mt-3 text-sm text-red-600">{errorForm}</p>}
                <div className="mt-5 flex justify-end">
                  <Button onClick={() => void guardarAyuda()} disabled={guardando || noEsTrabajador}>
                    {guardando ? 'Guardando...' : prestamoReintegro && abonarPrestamo ? 'Registrar y abonar al préstamo' : 'Entregar aporte'}
                  </Button>
                </div>
              </Card>
            )}

            {socio && (
              <Card className="p-4">
                <p className="mb-2 text-sm font-semibold text-neutral-800">Aportes que ha recibido</p>
                {historial.length === 0 ? (
                  <p className="text-sm text-neutral-500">Todavía no ha recibido aportes del fondo.</p>
                ) : (
                  <ul className="divide-y divide-neutral-100 text-sm">
                    {historial.map((h) => (
                      <li key={h.id} className={`flex flex-wrap justify-between gap-2 py-1.5 ${h.reversado ? 'text-neutral-500' : ''}`}>
                        <span>
                          {new Date(h.fecha).toLocaleDateString('es-VE')} · {h.concepto.nombre} · {h.descripcion}
                          {h.beneficiario ? ` (para ${h.beneficiario.nombre})` : ''}
                          {h.reversado && (
                            <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700" title={h.motivo_reverso ?? undefined}>
                              Reversado
                            </span>
                          )}
                        </span>
                        <Bs bs={h.monto_bs} />
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            )}
          </div>
        )}

        {pestana === 'familiares' && (
          <div className="space-y-4">
            <Card className="p-4">
              <p className="mb-2 text-sm font-semibold text-neutral-800">Trabajador</p>
              <BuscarSocio onElegir={(s) => void elegirSocio(s)} />
              <p className="mt-2 text-xs text-neutral-500">
                Pueden estar en el fondo los padres, el cónyuge y los hijos, sin límite de edad. Un familiar puede estar en el fondo de dos trabajadores.
              </p>
            </Card>
            {socio && (
              <Card className="p-4">
                <div className="mb-3 flex items-center justify-between">
                  <p className="text-lg font-bold uppercase text-neutral-900">
                    {socio.apellido}, {socio.nombre}
                    <span className="ml-2 text-sm font-semibold normal-case text-neutral-500">Exp. {socio.codigo_socio}</span>
                  </p>
                  {puedeRegistrar && !noEsTrabajador && (
                    <Button size="sm" onClick={() => setEditFam({ ...familiarVacio })}>
                      <Plus className="h-4 w-4" />
                      Agregar familiar
                    </Button>
                  )}
                </div>
                {noEsTrabajador && (
                  <p className="mb-3 flex items-center gap-1.5 text-sm text-amber-700">
                    <AlertTriangle className="h-4 w-4" />
                    No está marcado como trabajador de El Triunfo en su ficha de socio, así que no puede agregar familiares al fondo.
                  </p>
                )}
                {familiares.length === 0 ? (
                  <p className="text-sm text-neutral-500">No tiene familiares registrados en el fondo.</p>
                ) : (
                  <table className="min-w-full text-sm">
                    <thead className="text-left text-xs font-semibold uppercase tracking-wider text-neutral-500">
                      <tr>
                        <th className="py-2">Nombre</th>
                        <th className="py-2">Parentesco</th>
                        <th className="py-2">Cédula</th>
                        <th className="py-2">Nacimiento</th>
                        <th className="py-2">Teléfono</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {familiares.map((f) => (
                        <tr key={f.id} className="border-t border-neutral-100">
                          <td className="py-2 uppercase">{f.apellido}, {f.nombre}</td>
                          <td className="py-2">{nombreParentesco(f.parentesco)}</td>
                          <td className="py-2">{f.cedula ?? ''}</td>
                          <td className="py-2">{f.fecha_nacimiento ? f.fecha_nacimiento.slice(0, 10).split('-').reverse().join('/') : ''}</td>
                          <td className="py-2">{f.telefono ?? ''}</td>
                          <td className="py-2 text-right">
                            {puedeEditar && !noEsTrabajador && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setEditFam({
                                    id: f.id,
                                    cedula: f.cedula ?? '',
                                    nombre: f.nombre,
                                    apellido: f.apellido,
                                    parentesco: f.parentesco,
                                    fecha_nacimiento: f.fecha_nacimiento ? f.fecha_nacimiento.slice(0, 10) : '',
                                    telefono: f.telefono ?? '',
                                  })
                                }
                              >
                                Editar
                              </Button>
                            )}
                            {puedeReversar && (
                              <Button size="sm" variant="ghost" onClick={() => void bajaFamiliar(f)}>Quitar</Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Card>
            )}
          </div>
        )}

        {pestana === 'conceptos' && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {(['egreso', 'ingreso'] as const).map((t) => (
              <Card key={t} className="p-4">
                <p className="mb-2 text-sm font-semibold text-neutral-800">
                  {t === 'egreso' ? 'Gastos que cubre el fondo (y en qué porcentaje)' : 'Orígenes de los ingresos'}
                </p>
                {t === 'egreso' && (
                  <p className="mb-2 text-xs text-neutral-500">
                    Ejemplo sobre un gasto de Bs {money(1000)}: monto que cubre el fondo y monto a cargo del trabajador. Cada aporte
                    guarda el porcentaje con el que se calculó; cambiarlo aquí no toca los aportes ya entregados.
                  </p>
                )}
                <ul className="divide-y divide-neutral-100 text-sm">
                  {conceptos.filter((c) => c.tipo === t).map((c) => {
                    const pct = Number(c.porcentaje ?? 100)
                    const dice = porcentajeDelNombre(c.nombre)
                    return (
                    <li key={c.id} className={`flex flex-wrap items-center justify-between gap-2 py-2 ${c.activo ? '' : 'text-neutral-400'}`}>
                      <span>
                        {c.nombre}
                        {t === 'egreso' && <span className="ml-2 font-semibold text-primary-700">{money(pct)} %</span>}
                        {!c.activo && <span className="ml-2 text-xs">(inactivo)</span>}
                        {t === 'egreso' && (
                          <span className="block text-xs text-neutral-500">
                            Fondo Bs {money(10 * pct)} · a cargo del trabajador Bs {money(1000 - 10 * pct)}
                          </span>
                        )}
                        {t === 'egreso' && dice !== null && Math.abs(dice - pct) > 0.001 && (
                          <span className="mt-0.5 flex items-center gap-1 text-xs font-medium text-amber-700">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            El nombre dice {money(dice)} % pero calcula con {money(pct)} %
                          </span>
                        )}
                      </span>
                      {puedeConceptos && (
                        <span className="flex gap-1">
                          <Button size="sm" variant="ghost" onClick={() => editarConcepto(c)}>Editar</Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void fondoService.actualizarConcepto(c.id, { activo: !c.activo }).then(cargarConceptos)}
                          >
                            {c.activo ? 'Desactivar' : 'Activar'}
                          </Button>
                        </span>
                      )}
                    </li>
                    )
                  })}
                </ul>
              </Card>
            ))}
            {puedeConceptos ? (
              <Card className="p-4 lg:col-span-2">
                <p className="mb-3 text-sm font-semibold text-neutral-800">
                  {editConcepto.id ? `Editar "${conceptos.find((c) => c.id === editConcepto.id)?.nombre ?? ''}"` : 'Nuevo concepto'}
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[10rem_1fr_10rem]">
                  <label className="text-sm">
                    <span className={etiqueta}>Tipo</span>
                    <select
                      value={editConcepto.tipo}
                      disabled={!!editConcepto.id}
                      onChange={(e) => setEditConcepto({ ...editConcepto, tipo: e.target.value as 'ingreso' | 'egreso' })}
                      className={control}
                    >
                      <option value="egreso">Gasto (aporte)</option>
                      <option value="ingreso">Ingreso</option>
                    </select>
                  </label>
                  <label className="text-sm">
                    <span className={etiqueta}>Nombre *</span>
                    <input
                      value={editConcepto.nombre}
                      onChange={(e) => setEditConcepto({ ...editConcepto, nombre: e.target.value })}
                      placeholder={editConcepto.tipo === 'egreso' ? 'Ej.: Reintegro de medicinas' : 'Ej.: Venta de pollo'}
                      maxLength={100}
                      className={control}
                    />
                  </label>
                  {editConcepto.tipo === 'egreso' && (
                    <label className="text-sm">
                      <span className={etiqueta}>Cubre el fondo (%) *</span>
                      <input
                        value={editConcepto.porcentaje}
                        onChange={(e) => setEditConcepto({ ...editConcepto, porcentaje: e.target.value })}
                        placeholder="Ej.: 80"
                        inputMode="decimal"
                        className={control}
                      />
                    </label>
                  )}
                </div>
                {/* El cálculo, a la vista antes de guardar (04/12) */}
                {editConcepto.tipo === 'egreso' && (
                  <div className="mt-3 rounded-xl bg-neutral-50 p-3 text-sm">
                    {porcentajeEditado === null ? (
                      <p className={editConcepto.porcentaje ? 'text-red-600' : 'text-neutral-500'}>
                        {editConcepto.porcentaje
                          ? 'El porcentaje debe ser un número entre 1 y 100.'
                          : 'Escriba el porcentaje para ver el cálculo.'}
                      </p>
                    ) : (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="text-neutral-600">Con un gasto de Bs</span>
                        <input
                          value={gastoEjemplo}
                          onChange={(e) => setGastoEjemplo(e.target.value)}
                          inputMode="decimal"
                          className={`${control} w-28 py-1`}
                        />
                        <span>
                          el fondo cubre{' '}
                          <span className="font-semibold text-primary-700">
                            Bs {money(Math.round((numero(gastoEjemplo) || 0) * porcentajeEditado) / 100)}
                          </span>{' '}
                          ({money(porcentajeEditado)} %) y el monto a cargo del trabajador es{' '}
                          <span className="font-semibold">
                            Bs {money((numero(gastoEjemplo) || 0) - Math.round((numero(gastoEjemplo) || 0) * porcentajeEditado) / 100)}
                          </span>
                          .
                        </span>
                      </div>
                    )}
                    {(() => {
                      const dice = porcentajeDelNombre(editConcepto.nombre)
                      return dice !== null && porcentajeEditado !== null && Math.abs(dice - porcentajeEditado) > 0.001 ? (
                        <p className="mt-2 flex items-center gap-1 text-xs font-medium text-amber-700">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          El nombre dice {money(dice)} % y el porcentaje es {money(porcentajeEditado)} %: el cálculo usa el porcentaje.
                        </p>
                      ) : null
                    })()}
                  </div>
                )}
                {errorConcepto && <p className="mt-3 text-sm text-red-600">{errorConcepto}</p>}
                <div className="mt-3 flex justify-end gap-2">
                  {editConcepto.id !== 0 && (
                    <Button variant="ghost" onClick={() => { setEditConcepto(conceptoVacio); setErrorConcepto('') }}>
                      Cancelar
                    </Button>
                  )}
                  <Button onClick={() => void guardarConcepto()} disabled={guardandoConcepto}>
                    {editConcepto.id ? <CheckCircle2 className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                    {guardandoConcepto ? 'Guardando...' : editConcepto.id ? 'Guardar cambios' : 'Agregar concepto'}
                  </Button>
                </div>
              </Card>
            ) : (
              <p className="text-sm text-neutral-500 lg:col-span-2">Los conceptos y sus porcentajes los crea y cambia el administrador.</p>
            )}
          </div>
        )}
      </div>

      {/* Alta y edición de un familiar */}
      {editFam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 print:hidden">
          <Card className="w-full max-w-lg p-6">
            <div className="flex items-start justify-between">
              <h2 className="text-lg font-semibold text-neutral-900">{editFam.id ? 'Editar familiar' : 'Agregar familiar al fondo'}</h2>
              <button onClick={() => setEditFam(null)} aria-label="Cerrar" className="rounded-full p-1 text-neutral-500 hover:bg-neutral-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className={etiqueta}>Nombre *</span>
                <input value={editFam.nombre} onChange={(e) => setEditFam({ ...editFam, nombre: e.target.value })} maxLength={100} className={control} autoFocus />
              </label>
              <label className="text-sm">
                <span className={etiqueta}>Apellido *</span>
                <input value={editFam.apellido} onChange={(e) => setEditFam({ ...editFam, apellido: e.target.value })} maxLength={100} className={control} />
              </label>
              <label className="text-sm">
                <span className={etiqueta}>Parentesco *</span>
                <select value={editFam.parentesco} onChange={(e) => setEditFam({ ...editFam, parentesco: e.target.value as ParentescoFondo })} className={control}>
                  {fondoService.PARENTESCOS.map((p) => <option key={p.valor} value={p.valor}>{p.texto}</option>)}
                </select>
              </label>
              <label className="text-sm">
                <span className={etiqueta}>Cédula</span>
                <input value={editFam.cedula} onChange={(e) => setEditFam({ ...editFam, cedula: e.target.value.replace(/\D/g, '') })} maxLength={11} className={control} />
                {cneFamiliar.consultando && <span className="mt-1 block text-xs text-neutral-500">Consultando el CNE…</span>}
                {cneFamiliar.aviso && <span className={`mt-1 block ${claseAvisoCne(cneFamiliar.aviso)}`}>{cneFamiliar.aviso.texto}</span>}
              </label>
              <label className="text-sm">
                <span className={etiqueta}>Fecha de nacimiento</span>
                <input type="date" value={editFam.fecha_nacimiento} max={hoyISO} onChange={(e) => setEditFam({ ...editFam, fecha_nacimiento: e.target.value })} className={control} />
              </label>
              <label className="text-sm">
                <span className={etiqueta}>Teléfono</span>
                <input value={editFam.telefono} onChange={(e) => setEditFam({ ...editFam, telefono: e.target.value })} maxLength={100} className={control} />
              </label>
            </div>
            {errorForm && <p className="mt-3 text-sm text-red-600">{errorForm}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setEditFam(null)} disabled={guardando}>Cancelar</Button>
              <Button onClick={() => void guardarFamiliar()} disabled={guardando}>{guardando ? 'Guardando...' : 'Guardar'}</Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
