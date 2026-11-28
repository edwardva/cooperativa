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
  ArrowUpRight,
  ArrowDownRight,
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

  // Formatear números
  const formatNumber = (num: number): string => {
    if (num >= 1000000) {
      return `$${(num / 1000000).toFixed(1)}M`
    }
    if (num >= 1000) {
      return `$${(num / 1000).toFixed(1)}K`
    }
    return `$${num.toFixed(0)}`
  }

  // Calcular cambios (dummy por ahora - en producción se debe guardar histórico)
  const calcularCambio = (_tipo: string): { change: string; trend: 'up' | 'down' } => {
    // TODO: Implementar cálculo real con histórico
    return { change: '+0', trend: 'up' }
  }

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

  const stats = [
    {
      title: 'Total Socios',
      value: estadisticas.socios.total.toLocaleString(),
      change: `+${estadisticas.socios.nuevos_hoy}`,
      trend: estadisticas.socios.nuevos_hoy > 0 ? 'up' : 'down' as const,
      icon: Users,
      color: 'primary' as const
    },
    {
      title: 'Préstamos Activos',
      value: formatNumber(estadisticas.prestamos.monto_total_usd),
      change: calcularCambio('prestamos').change,
      trend: calcularCambio('prestamos').trend,
      icon: DollarSign,
      color: 'secondary' as const
    },
    {
      title: 'Ahorros Total',
      value: formatNumber(estadisticas.ahorro.total_saldo_usd),
      change: calcularCambio('ahorro').change,
      trend: calcularCambio('ahorro').trend,
      icon: Wallet,
      color: 'accent' as const
    },
    {
      title: 'Colectas Hoy',
      value: estadisticas.colectas.hoy.toString(),
      change: calcularCambio('colectas').change,
      trend: calcularCambio('colectas').trend,
      icon: ClipboardList,
      color: 'neutral' as const
    }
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
                ¡Bienvenido, {user.nombre}!
              </h1>
              <p className="mt-3 max-w-xl text-base leading-7 text-neutral-600">
                Aquí tienes el resumen de hoy para la Cooperativa el Triunfo, con una interfaz más clara y liviana para lectura rápida.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-3xl border border-white bg-white/80 p-3 shadow-sm sm:gap-3 sm:p-4">
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wide text-neutral-500 sm:text-xs sm:tracking-[0.2em]">Socios</p>
              <p className="mt-2 truncate text-lg font-semibold text-neutral-900 sm:text-2xl">
                {estadisticas.socios.total.toLocaleString()}
              </p>
            </div>
            <div className="min-w-0 border-x border-neutral-200 px-2 sm:px-4">
              <p className="text-[10px] uppercase tracking-wide text-neutral-500 sm:text-xs sm:tracking-[0.2em]">Préstamos</p>
              <p className="mt-2 truncate text-lg font-semibold text-neutral-900 sm:text-2xl">
                {formatNumber(estadisticas.prestamos.monto_total_usd)}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wide text-neutral-500 sm:text-xs sm:tracking-[0.2em]">Hoy</p>
              <p className="mt-2 truncate text-lg font-semibold text-secondary-700 sm:text-2xl">
                {estadisticas.colectas.hoy}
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
                <div className="flex items-start justify-between">
                  <div className="flex-1">
                    <p className="text-sm font-medium text-neutral-600 mb-1">
                      {stat.title}
                    </p>
                    <p className="text-3xl font-bold text-neutral-900 mb-2 font-mono-numbers">
                      {stat.value}
                    </p>
                    <div className="flex items-center gap-1 text-sm">
                      {stat.trend === 'up' ? (
                        <ArrowUpRight className="w-4 h-4 text-secondary-600" />
                      ) : (
                        <ArrowDownRight className="w-4 h-4 text-error-600" />
                      )}
                      <span className={stat.trend === 'up' ? 'text-secondary-600' : 'text-error-600'}>
                        {stat.change}
                      </span>
                      <span className="text-neutral-500 ml-1">vs ayer</span>
                    </div>
                  </div>
                  <div className={`w-12 h-12 rounded-2xl border border-white/70 ${colorClasses[stat.color as keyof typeof colorClasses]} flex items-center justify-center shadow-sm group-hover:scale-110 transition-transform`}>
                    <Icon className="w-6 h-6" />
                  </div>
                </div>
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
