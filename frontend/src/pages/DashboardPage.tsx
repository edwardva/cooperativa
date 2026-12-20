import { useAuth } from '@/hooks/useAuth'
import { usePermissions } from '@/store/authStore'
import { useNavigate } from 'react-router-dom'
import { Card, CardHeader, CardContent } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { 
  Users, 
  DollarSign, 
  Wallet,
  ClipboardList,
  UserPlus,
  FileText,
  Sparkles,
  Shield,
  HeartPulse,
  Loader2,
  AlertCircle,
} from 'lucide-react'
import { useState, useEffect } from 'react'
import * as dashboardService from '../services/dashboardService'
import type { EstadisticasDashboard } from '../services/dashboardService'

/**
 * Página de Dashboard principal
 */
export default function DashboardPage() {
  const { user } = useAuth()
  const { hasPermission } = usePermissions()
  const navigate = useNavigate()

  // Estados
  const [estadisticas, setEstadisticas] = useState<EstadisticasDashboard | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Cargar datos al montar el componente
  useEffect(() => {
    const cargarDatos = async () => {
      try {
        setLoading(true)
        setError(null)

        const estadisticasRes = await dashboardService.obtenerEstadisticas()

        if (estadisticasRes.success) {
          setEstadisticas(estadisticasRes.data)
        } else {
          throw new Error(estadisticasRes.error?.message || 'Error al cargar estadísticas')
        }
      } catch (err) {
        console.error('Error cargando dashboard:', err)
        setError(err instanceof Error ? err.message : 'Error al cargar datos del dashboard')
      } finally {
        setLoading(false)
      }
    }

    void cargarDatos()
  }, [])

  if (!user) return null

  const bs = (n: number) => `Bs\u00a0${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const usd = (n: number) => `$${n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const entero = (n: number) => n.toLocaleString('es-VE')

  // Estado de carga
  if (loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="text-center">
          <Loader2 className="w-8 h-8 animate-spin mx-auto mb-4 text-primary-600" />
          <p className="text-gray-600">Cargando dashboard...</p>
        </div>
      </div>
    )
  }

  // Estado de error
  if (error || !estadisticas) {
    return (
      <div className="flex items-center justify-center h-96">
        <Card className="max-w-md">
          <CardContent>
            <div className="text-center">
              <AlertCircle className="w-12 h-12 text-error-600 mx-auto mb-4" />
              <h3 className="text-lg font-semibold mb-2">Error al cargar el dashboard</h3>
              <p className="text-gray-600 mb-4">{error || 'Error desconocido'}</p>
              <Button onClick={() => window.location.reload()}>
                Reintentar
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  const { socios, prestamos, ahorro, colectas } = estadisticas
  const stats = [
    {
      title: 'Socios',
      value: entero(socios.total),
      verde: null,
      detalle: `${entero(socios.activos)} activos · ${entero(socios.nuevos_hoy)} inscritos hoy`,
      icon: Users,
      color: 'primary' as const,
    },
    {
      title: 'Préstamos por cobrar',
      value: bs(prestamos.monto_total_bs),
      verde: usd(prestamos.monto_total_usd),
      detalle: `${entero(prestamos.total_activos)} vigentes · ${entero(prestamos.en_solicitud)} en solicitud`,
      icon: DollarSign,
      color: 'secondary' as const,
    },
    {
      title: 'Ahorro en bolívares',
      value: bs(ahorro.saldo_cuentas_bs),
      verde: `${usd(ahorro.saldo_cuentas_usd)} en cuentas en divisas`,
      detalle: `${entero(ahorro.cuentas_activas)} cuentas activas`,
      icon: Wallet,
      color: 'accent' as const,
    },
    {
      title: 'Colecta de hoy',
      value: bs(colectas.hoy_bs),
      verde: usd(colectas.hoy_usd),
      detalle: `${entero(colectas.hoy)} cobros hoy · ${entero(colectas.semana)} en 7 días`,
      icon: ClipboardList,
      color: 'neutral' as const,
    },
  ]

  // Accesos directos. Cada uno lleva a la pantalla de su nombre y solo se
  // muestra si el rol puede usarla, igual que el menu lateral. Registrar socio
  // y nuevo prestamo abren directamente el formulario (?nuevo=1).
  const acciones = [
    { label: 'Nueva Colecta', path: '/colecta', icon: ClipboardList, modulo: 'colecta', accion: 'read' },
    { label: 'Registrar Socio', path: '/socios?nuevo=1', icon: UserPlus, modulo: 'socios', accion: 'create' },
    { label: 'Nuevo Préstamo', path: '/prestamos?nuevo=1', icon: FileText, modulo: 'prestamos', accion: 'create' },
    { label: 'Ahorro', path: '/ahorro', icon: Wallet, modulo: 'ahorro', accion: 'read' },
    { label: 'Funeraria', path: '/funeraria', icon: Shield, modulo: 'funeraria', accion: 'read' },
    { label: 'Salud', path: '/salud', icon: HeartPulse, modulo: 'salud', accion: 'read' },
    { label: 'Salud por Feria', path: '/salud/pago-feria', icon: HeartPulse, modulo: 'salud_feria', accion: 'read' },
  ].filter((a) => hasPermission(a.modulo, a.accion))

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <section className="overflow-hidden rounded-[2rem] border border-white/70 bg-[linear-gradient(135deg,_rgb(var(--c-white)/0.95),_rgb(var(--c-primary-50)/0.9))] p-6 shadow-[0_20px_60px_rgba(0,0,0,0.06)] md:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl space-y-4">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary-100 bg-white px-4 py-2 text-sm text-primary-700 shadow-sm">
              <Sparkles className="h-4 w-4" />
              Vista general de la operación
            </div>
            <div>
              <h1 className="text-4xl font-semibold tracking-tight text-neutral-900">
                ¡Hola, {user.nombre}!
              </h1>
              <p className="mt-3 max-w-xl text-base leading-7 text-neutral-600">
                Este es el resumen de hoy de la Cooperativa El Triunfo.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-3xl border border-white bg-white/80 p-3 shadow-sm sm:gap-3 sm:p-4">
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wide text-neutral-500 sm:text-xs sm:tracking-[0.2em]">Socios</p>
              <p className="mt-2 truncate text-lg font-semibold text-neutral-900 sm:text-2xl">
                {entero(socios.total)}
              </p>
            </div>
            <div className="min-w-0 border-x border-neutral-200 px-2 sm:px-4">
              <p className="text-[10px] uppercase tracking-wide text-neutral-500 sm:text-xs sm:tracking-[0.2em]">Préstamos</p>
              <p className="mt-2 truncate text-lg font-semibold text-neutral-900 sm:text-2xl">
                {entero(prestamos.total_activos)}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wide text-neutral-500 sm:text-xs sm:tracking-[0.2em]">Cobros hoy</p>
              <p className="mt-2 truncate text-lg font-semibold text-secondary-700 sm:text-2xl">
                {entero(colectas.hoy)}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
        {stats.map((stat) => {
          const Icon = stat.icon
          const colorClasses = {
            primary: 'bg-primary-100 text-primary-600',
            secondary: 'bg-secondary-100 text-secondary-600',
            accent: 'bg-accent-100 text-accent-600',
            neutral: 'bg-neutral-100 text-neutral-600'
          }
          
          return (
            <Card key={stat.title} hover className="group bg-white/90 backdrop-blur-sm">
              <CardContent>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium text-neutral-600">{stat.title}</p>
                  <div
                    className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl border border-white/70 shadow-sm ${colorClasses[stat.color]}`}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                </div>
                <p className="mt-2 break-words text-xl font-bold tabular-nums text-neutral-900 2xl:text-2xl">{stat.value}</p>
                {stat.verde && <p className="text-sm font-medium text-emerald-600">{stat.verde}</p>}
                <p className="mt-2 text-sm text-neutral-500">{stat.detalle}</p>
              </CardContent>
            </Card>
          )
        })}
      </div>

      {/* Quick Actions */}
      {acciones.length > 0 && (
        <Card glass>
          <CardHeader title="Acciones Rápidas" description="Accesos directos a las tareas más comunes" />
          <CardContent>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {acciones.map((a, i) => {
                const Icon = a.icon
                return (
                  <Button
                    key={a.path}
                    variant={i === 0 ? 'primary' : 'outline'}
                    size="lg"
                    className={i === 0 ? 'justify-start shadow-sm' : 'justify-start bg-white/80'}
                    onClick={() => navigate(a.path)}
                  >
                    <Icon className="w-5 h-5" />
                    {a.label}
                  </Button>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
