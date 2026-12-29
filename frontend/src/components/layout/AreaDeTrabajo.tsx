/**
 * ============================================
 * PESTAÑAS DE TRABAJO
 * ============================================
 *
 * Pedido de la cooperativa (29/11): como en el sistema viejo, moverse entre
 * funciones sin perder lo que se está escribiendo. Ejemplo: Nuevo préstamo a
 * medio llenar, ir a Socios a buscar el expediente del fiador y volver.
 *
 * Cómo funciona:
 *   - Cada opción del menú abre su función en una pestaña, o la activa si ya
 *     estaba abierta. Hasta MAX_PESTANAS a la vez.
 *   - Las pestañas que no se ven siguen montadas (sólo ocultas): al volver,
 *     todo sigue como se dejó.
 *   - Cada pestaña tiene su propia dirección (`<Routes location>`): lo que
 *     pasa en una (por ejemplo ?nuevo=1) no dispara nada en las otras.
 *   - Las ventanas emergentes de una pestaña quedan dentro de ella: el panel
 *     lleva `transform`, que hace de marco a los `position: fixed` de adentro.
 *     Así ya no bloquean el menú ni las otras pestañas.
 *   - Al cerrar una pestaña en la que se escribió algo, se pregunta antes.
 *   - Al recargar el navegador se reabren las mismas pestañas, sin lo escrito.
 *
 * Al imprimir, globals.css le quita a los paneles el marco y el recorte, para
 * que los impresos salgan igual que antes.
 */
import { useEffect, useMemo, useRef } from 'react'
import type { ComponentType } from 'react'
import { Routes, Route, matchPath, useLocation, useNavigate } from 'react-router-dom'
import type { Location } from 'react-router-dom'
import { ArrowLeft, X } from 'lucide-react'
import { create } from 'zustand'
import { useAuthStore, usePermissions } from '../../store/authStore'

import DashboardPage from '../../pages/DashboardPage'
import { ParametrosPage } from '../../pages/ParametrosPage'
import { FeriasPage } from '../../pages/FeriasPage'
import { TiposCuentaPage } from '../../pages/TiposCuentaPage'
import { UsuariosPage } from '../../pages/UsuariosPage'
import { MorosidadPage } from '../../pages/MorosidadPage'
import { TablerosPage } from '../../pages/TablerosPage'
import { TiposPrestamoPage } from '../../pages/TiposPrestamoPage'
import { ReportesPage } from '../../pages/ReportesPage'
import { SemanasColectaPage } from '../../pages/SemanasColectaPage'
import { SociosPage } from '../../pages/SociosPage'
import { AhorroPage } from '../../pages/AhorroPage'
import FunerariaPage from '../../pages/FunerariaPage'
import SaludPage from '../../pages/SaludPage'
import AsambleasPage from '../../pages/AsambleasPage'
import MultasPage from '../../pages/MultasPage'
import FondoPage from '../../pages/FondoPage'
import ColectaPage from '../../pages/ColectaPage'
import PrestamosPage from '../../pages/PrestamosPage'
import ColectaReportesPage from '../../pages/ColectaReportesPage'
import CajeroDigitalPage from '../../pages/CajeroDigitalPage'
import TrabajadoresPage from '../../pages/TrabajadoresPage'
import SaludFeriaPage from '../../pages/SaludFeriaPage'
import PersonaFichaPage from '../../pages/PersonaFichaPage'
import AuditoriaPage from '../../pages/AuditoriaPage'
import ConsultaServiciosPage from '../../pages/ConsultaServiciosPage'
import InventarioPage from '../../pages/InventarioPage'

export const MAX_PESTANAS = 8

interface Pantalla {
  patron: string
  titulo: string
  Componente: ComponentType
}

/** Las funciones que se pueden abrir en pestaña. El orden importa: lo más específico primero */
const PANTALLAS: Pantalla[] = [
  { patron: '/dashboard', titulo: 'Dashboard', Componente: DashboardPage },
  { patron: '/tableros', titulo: 'Tableros', Componente: TablerosPage },
  { patron: '/socios', titulo: 'Socios', Componente: SociosPage },
  { patron: '/ficha/:id', titulo: 'Ficha', Componente: PersonaFichaPage },
  { patron: '/trabajadores', titulo: 'Socio trabajador', Componente: TrabajadoresPage },
  { patron: '/ahorro', titulo: 'Ahorro', Componente: AhorroPage },
  { patron: '/prestamos', titulo: 'Préstamos', Componente: PrestamosPage },
  { patron: '/colecta/reportes', titulo: 'Reportes Colecta', Componente: ColectaReportesPage },
  { patron: '/colecta', titulo: 'Colecta', Componente: ColectaPage },
  { patron: '/cajero-digital', titulo: 'Cajero Digital', Componente: CajeroDigitalPage },
  { patron: '/funeraria', titulo: 'Funeraria', Componente: FunerariaPage },
  { patron: '/salud/pago-feria', titulo: 'Salud por Feria', Componente: SaludFeriaPage },
  { patron: '/inventario', titulo: 'Inventario', Componente: InventarioPage },
  { patron: '/salud', titulo: 'Salud', Componente: SaludPage },
  { patron: '/consulta', titulo: 'Consulta', Componente: ConsultaServiciosPage },
  { patron: '/asambleas', titulo: 'Asambleas', Componente: AsambleasPage },
  { patron: '/multas', titulo: 'Multas', Componente: MultasPage },
  { patron: '/fondo', titulo: 'Fondo trabajadores', Componente: FondoPage },
  { patron: '/morosidad', titulo: 'Morosidad', Componente: MorosidadPage },
  { patron: '/reportes', titulo: 'Reportes', Componente: ReportesPage },
  { patron: '/semanas-colecta', titulo: 'Semanas Colecta', Componente: SemanasColectaPage },
  { patron: '/ferias', titulo: 'Sectores y ferias', Componente: FeriasPage },
  { patron: '/tipos-cuenta', titulo: 'Tipos de Cuenta', Componente: TiposCuentaPage },
  { patron: '/tipos-prestamo', titulo: 'Tipos de Préstamo', Componente: TiposPrestamoPage },
  { patron: '/usuarios', titulo: 'Usuarios', Componente: UsuariosPage },
  { patron: '/parametros', titulo: 'Parámetros', Componente: ParametrosPage },
  { patron: '/auditoria', titulo: 'Auditoría', Componente: AuditoriaPage },
]

const pantallaDe = (pathname: string) =>
  PANTALLAS.find((p) => matchPath({ path: p.patron, end: true }, pathname)) ?? null

type Lugar = Pick<Location, 'pathname' | 'search' | 'hash' | 'state' | 'key'>

interface Pestana {
  /** La ruta sin parámetros: una pestaña por función (y una por ficha) */
  clave: string
  lugar: Lugar
  /** Se escribió algo: al cerrar se pregunta */
  sucia: boolean
}

interface EstadoPestanas {
  pestanas: Pestana[]
  activa: string | null
  poner: (pestanas: Pestana[], activa: string | null) => void
}

const usePestanas = create<EstadoPestanas>((set) => ({
  pestanas: [],
  activa: null,
  poner: (pestanas, activa) => set({ pestanas, activa }),
}))

const hrefDe = (l: Pick<Lugar, 'pathname' | 'search' | 'hash'>) => `${l.pathname}${l.search}${l.hash}`

// Recordar qué pestañas había, por usuario, para reabrirlas al recargar.
// Sólo la lista: lo escrito en ellas no se guarda.
const claveGuardado = (usuarioId: number | undefined) => `pestanas.v1.${usuarioId ?? 'anon'}`
const leerGuardadas = (usuarioId: number | undefined): Array<{ pathname: string; search: string }> => {
  try {
    const crudo = localStorage.getItem(claveGuardado(usuarioId))
    const lista = crudo ? (JSON.parse(crudo) as Array<{ pathname: string; search: string }>) : []
    return Array.isArray(lista) ? lista.filter((p) => typeof p?.pathname === 'string' && pantallaDe(p.pathname)) : []
  } catch {
    return []
  }
}
const guardar = (usuarioId: number | undefined, pestanas: Pestana[]) => {
  try {
    localStorage.setItem(
      claveGuardado(usuarioId),
      JSON.stringify(pestanas.map((p) => ({ pathname: p.lugar.pathname, search: p.lugar.search })))
    )
  } catch {
    // Sin almacenamiento (ventana privada): no se recuerdan, nada más
  }
}

const lugarNuevo = (pathname: string, search = ''): Lugar => ({
  pathname,
  search,
  hash: '',
  state: null,
  key: `restaurada-${pathname}`,
})

/**
 * ¿Lo que se escribió es un dato (monto, nombre, motivo...) y no un buscador o
 * un filtro? Sólo los datos hacen preguntar antes de cerrar la pestaña.
 */
const esCaptura = (objetivo: EventTarget): boolean => {
  if (!(objetivo instanceof HTMLInputElement || objetivo instanceof HTMLTextAreaElement)) return false
  if (objetivo instanceof HTMLTextAreaElement) return true
  const tipo = objetivo.type
  if (['search', 'date', 'month', 'checkbox', 'radio', 'file'].includes(tipo)) return false
  const pista = `${objetivo.placeholder} ${objetivo.getAttribute('aria-label') ?? ''}`.toLowerCase()
  return !pista.includes('buscar')
}

/** Título de la pestaña: el de la función; en la ficha, con su número */
const tituloDe = (p: Pestana) => {
  const pantalla = pantallaDe(p.lugar.pathname)
  if (!pantalla) return p.clave
  if (pantalla.patron === '/ficha/:id') {
    const id = matchPath(pantalla.patron, p.lugar.pathname)?.params.id
    return `Ficha ${id ?? ''}`.trim()
  }
  return pantalla.titulo
}

/** Barra de pestañas, arriba del contenido */
export function BarraPestanas() {
  const { pestanas, activa } = usePestanas()
  const navigate = useNavigate()
  const usuarioId = useAuthStore((s) => s.user?.id)

  if (pestanas.length === 0) return null
  // `idx` lo lleva el enrutador: 0 es la primera pantalla de la sesión
  const hayAnterior = ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0

  const cerrar = (clave: string) => {
    const p = pestanas.find((x) => x.clave === clave)
    if (!p) return
    if (
      p.sucia &&
      !window.confirm(`En "${tituloDe(p)}" se escribieron datos. Si no se guardaron, se van a perder. ¿Cerrar la pestaña?`)
    )
      return
    const indice = pestanas.findIndex((x) => x.clave === clave)
    const resto = pestanas.filter((x) => x.clave !== clave)
    if (clave !== activa) {
      usePestanas.getState().poner(resto, activa)
      guardar(usuarioId, resto)
      return
    }
    // Se cerró la que estaba a la vista: pasa a la de al lado
    const siguiente = resto[Math.min(indice, resto.length - 1)]
    usePestanas.getState().poner(resto, siguiente?.clave ?? null)
    guardar(usuarioId, resto)
    navigate(siguiente ? hrefDe(siguiente.lugar) : '/dashboard')
  }

  return (
    <div className="barra-pestanas border-b border-neutral-200 bg-white/70 px-2 backdrop-blur-sm sm:px-4">
      <div className="flex items-end gap-1 overflow-x-auto pt-2" role="tablist">
        {/* Retroceder, siempre en el mismo sitio (pedido del 20/12) */}
        <button
          type="button"
          onClick={() => navigate(-1)}
          disabled={!hayAnterior}
          title="Volver a la pantalla anterior"
          className="mb-1 mr-1 inline-flex flex-shrink-0 items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-sm font-medium text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ArrowLeft className="h-4 w-4" />
          Volver
        </button>
        {pestanas.map((p) => {
          const esActiva = p.clave === activa
          return (
            <div
              key={p.clave}
              role="tab"
              aria-selected={esActiva}
              className={`group flex flex-shrink-0 items-center gap-1 rounded-t-xl border px-3 py-1.5 text-sm transition ${
                esActiva
                  ? 'border-neutral-200 border-b-white bg-white font-semibold text-primary-700 shadow-sm'
                  : 'border-transparent text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
              }`}
            >
              <button
                type="button"
                className="max-w-[11rem] truncate"
                title={tituloDe(p)}
                onClick={() => navigate(hrefDe(p.lugar))}
                onAuxClick={(e) => e.button === 1 && cerrar(p.clave)}
              >
                {p.sucia && <span className="mr-1 text-primary-600" title="Tiene datos escritos">●</span>}
                {tituloDe(p)}
              </button>
              <button
                type="button"
                onClick={() => cerrar(p.clave)}
                className="rounded p-0.5 text-neutral-400 hover:bg-neutral-200 hover:text-neutral-700"
                aria-label={`Cerrar ${tituloDe(p)}`}
                title="Cerrar pestaña"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )
        })}
        <span className="ml-auto hidden flex-shrink-0 pb-2 text-xs text-neutral-400 sm:block">
          {pestanas.length}/{MAX_PESTANAS}
        </span>
      </div>
    </div>
  )
}

/** Los paneles de cada pestaña: todos montados, sólo se ve la activa */
export function AreaDeTrabajo() {
  const location = useLocation()
  const navigate = useNavigate()
  const { pestanas, activa } = usePestanas()
  const usuarioId = useAuthStore((s) => s.user?.id)
  const restaurado = useRef(false)
  // Todo lleva a /dashboard al entrar; quien no lo tiene (consultor) va a lo suyo
  const { hasPermission } = usePermissions()
  const sinDashboard = !hasPermission('dashboard', 'read') && hasPermission('consulta_servicios', 'read')

  // Cada cambio de dirección abre o activa su pestaña
  useEffect(() => {
    if (sinDashboard && location.pathname === '/dashboard') {
      navigate('/consulta', { replace: true })
      return
    }
    const estado = usePestanas.getState()
    let lista = estado.pestanas

    // Primera vez: las pestañas que había antes de recargar
    if (!restaurado.current) {
      restaurado.current = true
      lista = leerGuardadas(usuarioId)
        .slice(0, MAX_PESTANAS)
        .map((g) => ({ clave: g.pathname, lugar: lugarNuevo(g.pathname, g.search), sucia: false }))
    }

    const pantalla = pantallaDe(location.pathname)
    if (!pantalla) {
      estado.poner(lista, estado.activa)
      navigate(lista[0] ? hrefDe(lista[0].lugar) : '/dashboard', { replace: true })
      return
    }

    const clave = location.pathname
    const lugar: Lugar = {
      pathname: location.pathname,
      search: location.search,
      hash: location.hash,
      state: location.state,
      key: location.key,
    }
    const existente = lista.find((p) => p.clave === clave)
    if (existente) {
      lista = lista.map((p) => (p.clave === clave ? { ...p, lugar } : p))
    } else if (lista.length >= MAX_PESTANAS) {
      const actual = lista.find((p) => p.clave === estado.activa) ?? lista[0]!
      window.alert(`Ya hay ${MAX_PESTANAS} pestañas abiertas. Cierre alguna para abrir "${pantalla.titulo}".`)
      estado.poner(lista, actual.clave)
      navigate(hrefDe(actual.lugar), { replace: true })
      return
    } else {
      lista = [...lista, { clave, lugar, sucia: false }]
    }
    estado.poner(lista, clave)
    guardar(usuarioId, lista)
  }, [location, navigate, usuarioId, sinDashboard])

  const marcarSucia = useMemo(
    () => (clave: string) => {
      const { pestanas: lista, activa: a, poner } = usePestanas.getState()
      if (lista.find((p) => p.clave === clave)?.sucia) return
      poner(
        lista.map((p) => (p.clave === clave ? { ...p, sucia: true } : p)),
        a
      )
    },
    []
  )

  return (
    <div className="area-trabajo relative flex-1 overflow-hidden">
      {pestanas.map((p) => {
        const pantalla = pantallaDe(p.lugar.pathname)
        if (!pantalla) return null
        const { Componente } = pantalla
        const visible = p.clave === activa
        return (
          <div
            key={p.clave}
            className="pestana-panel absolute inset-0"
            // El transform hace de marco a las ventanas emergentes (position: fixed)
            style={{ display: visible ? 'block' : 'none', transform: 'translateZ(0)' }}
            onInput={(e) => esCaptura(e.target) && marcarSucia(p.clave)}
            aria-hidden={!visible}
          >
            <div className="pestana-scroll h-full overflow-y-auto">
              <main className="p-4 sm:p-6">
                <div className="mx-auto max-w-[1600px]">
                  <Routes location={p.lugar}>
                    <Route path={pantalla.patron} element={<Componente />} />
                  </Routes>
                </div>
              </main>
              <footer className="border-t border-neutral-200 bg-white/70 px-4 py-4 backdrop-blur-sm sm:px-6">
                <div className="mx-auto flex max-w-[1600px] flex-col items-center justify-between gap-1 text-center text-sm text-neutral-600 sm:flex-row sm:text-left">
                  <p>© 2026 Cooperativa el Triunfo. Todos los derechos reservados.</p>
                  <p>Versión 1.0.0</p>
                </div>
              </footer>
            </div>
          </div>
        )
      })}
    </div>
  )
}
