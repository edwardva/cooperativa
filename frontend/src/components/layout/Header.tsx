import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { KeyRound, LogOut, ChevronDown, Moon, Sun, Menu, Loader2 } from 'lucide-react'
import { useAuthStore } from '@/store/authStore'
import { BuscadorPersonas } from './BuscadorPersonas'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { cambiarMiClave } from '@/services/usuariosService'
import { getErrorMessage } from '@/services/api'
import { useTema } from '@/hooks/useTema'
import { clsx } from 'clsx'

interface HeaderProps {
  onOpenMobileMenu: () => void
}

export const Header = ({ onOpenMobileMenu }: HeaderProps) => {
  const { user, logout } = useAuthStore()
  const navigate = useNavigate()
  const [showUserMenu, setShowUserMenu] = useState(false)
  // Cambiar la clave propia: cualquier usuario, sabiendo la actual
  const [modalClave, setModalClave] = useState(false)
  const [claveActual, setClaveActual] = useState('')
  const [claveNueva, setClaveNueva] = useState('')
  const [guardandoClave, setGuardandoClave] = useState(false)
  const [errorClave, setErrorClave] = useState<string | null>(null)
  const [avisoClave, setAvisoClave] = useState<string | null>(null)

  const guardarClave = async () => {
    setGuardandoClave(true)
    setErrorClave(null)
    try {
      await cambiarMiClave(claveActual, claveNueva)
      setAvisoClave('Su clave quedó cambiada')
      setClaveActual('')
      setClaveNueva('')
      setModalClave(false)
    } catch (e) {
      setErrorClave(getErrorMessage(e))
    } finally {
      setGuardandoClave(false)
    }
  }
  const { tema, alternarTema } = useTema()

  const handleLogout = async () => {
    await logout()
    navigate('/login')
  }

  return (
    <header className="h-16 bg-white/80 backdrop-blur-sm border-b border-neutral-200 sticky top-0 z-30">
      <div className="h-full px-3 flex items-center justify-between gap-2 sm:px-6 sm:gap-4">
        {/* Mobile menu button */}
        <button
          onClick={onOpenMobileMenu}
          className="flex-shrink-0 p-2 text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100 rounded-lg transition-colors lg:hidden"
          aria-label="Abrir menú"
        >
          <Menu className="w-5 h-5" />
        </button>

        <BuscadorPersonas />

        {/* Right Section */}
        <div className="flex flex-shrink-0 items-center gap-1 sm:gap-4">
          {/* Tema diurno / nocturno */}
          <button
            onClick={alternarTema}
            className="hidden p-2 text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100 rounded-lg transition-colors sm:block"
            aria-label={tema === 'nocturno' ? 'Cambiar a tema diurno' : 'Cambiar a tema nocturno'}
            title={tema === 'nocturno' ? 'Tema diurno' : 'Tema nocturno'}
          >
            {tema === 'nocturno' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>

          {/* User Menu */}
          <div className="relative">
            <button
              onClick={() => setShowUserMenu(!showUserMenu)}
              className="flex items-center gap-2 px-1.5 py-2 hover:bg-neutral-100 rounded-lg transition-colors sm:gap-3 sm:px-3"
            >
              <div className="w-8 h-8 flex-shrink-0 rounded-full bg-gradient-to-br from-primary-500 to-primary-700 flex items-center justify-center text-on-accent font-semibold text-sm">
                {user?.nombre?.charAt(0).toUpperCase() || 'U'}
              </div>
              <div className="text-left hidden md:block">
                <div className="text-sm font-medium text-neutral-900">
                  {user?.nombre || 'Usuario'}
                </div>
                <div className="text-xs text-neutral-500">
                  {user?.rol?.nombre || 'Sin rol'}
                </div>
              </div>
              <ChevronDown 
                className={clsx(
                  'w-4 h-4 text-neutral-400 transition-transform duration-200',
                  showUserMenu && 'rotate-180'
                )} 
              />
            </button>

            {/* Dropdown Menu */}
            {showUserMenu && (
              <>
                <div 
                  className="fixed inset-0 z-40" 
                  onClick={() => setShowUserMenu(false)}
                />
                <div className="absolute right-0 mt-2 w-56 bg-white rounded-xl shadow-lg border border-neutral-200 py-2 z-50 animate-fade-in">
                  <div className="px-4 py-3 border-b border-neutral-100">
                    <p className="text-sm font-medium text-neutral-900">
                      {user?.nombre}
                    </p>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      {user?.email}
                    </p>
                  </div>
                  
                  <button
                    onClick={() => {
                      setModalClave(true)
                      setShowUserMenu(false)
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2 text-sm text-neutral-700 hover:bg-neutral-50 transition-colors"
                  >
                    <KeyRound className="w-4 h-4" />
                    Cambiar mi clave
                  </button>
                  
                  <hr className="my-2 border-neutral-100" />
                  
                  <button
                    onClick={handleLogout}
                    className="w-full flex items-center gap-3 px-4 py-2 text-sm text-error-600 hover:bg-error-50 transition-colors"
                  >
                    <LogOut className="w-4 h-4" />
                    Cerrar Sesión
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {avisoClave && (
        <div className="border-t border-emerald-100 bg-emerald-50 px-6 py-2 text-sm text-emerald-700">
          {avisoClave}
        </div>
      )}

      <Modal
        open={modalClave}
        onClose={() => setModalClave(false)}
        title="Cambiar mi clave"
        description="Hay que saber la clave actual. Si la olvidó, pídale a la caja 99 que se la restablezca."
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setModalClave(false)} disabled={guardandoClave}>
              Cancelar
            </Button>
            <Button
              onClick={() => void guardarClave()}
              disabled={guardandoClave || claveActual.length === 0 || claveNueva.length < 8}
            >
              {guardandoClave ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Guardar'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {errorClave && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{errorClave}</p>
          )}
          <Input
            label="Clave actual"
            type="password"
            autoFocus
            value={claveActual}
            onChange={(e) => setClaveActual(e.target.value)}
          />
          <Input
            label="Clave nueva"
            type="password"
            value={claveNueva}
            onChange={(e) => setClaveNueva(e.target.value)}
            helperText="Al menos 8 caracteres"
          />
        </div>
      </Modal>
    </header>
  )
}
