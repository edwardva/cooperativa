import { useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { useAuthStore } from './store/authStore'
import { ProtectedRoute } from './components/ProtectedRoute'
import { MainLayout } from './components/layout/MainLayout'
import LoginPage from './pages/LoginPage'
import { AreaDeTrabajo } from './components/layout/AreaDeTrabajo'

function App() {
  const initialize = useAuthStore((state) => state.initialize)

  // Inicializar autenticación desde localStorage al cargar
  useEffect(() => {
    initialize()
  }, [initialize])

  return (
    <BrowserRouter>
      <Routes>
        {/* Ruta raíz redirige a dashboard o login según autenticación */}
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        
        {/* Ruta de login */}
        <Route path="/login" element={<LoginPage />} />
        
        {/* La pantalla se llamaba Ubicaciones; se renombro a Ferias */}
        <Route path="/ubicaciones" element={<Navigate to="/ferias" replace />} />

        {/* Todo lo demás vive en pestañas de trabajo (01/12): cada función se
            abre en su pestaña y se puede pasar de una a otra sin perder lo
            escrito. La tabla de funciones está en AreaDeTrabajo. */}
        <Route
          path="/*"
          element={
            <ProtectedRoute>
              <MainLayout>
                <AreaDeTrabajo />
              </MainLayout>
            </ProtectedRoute>
          }
        />
      </Routes>
    </BrowserRouter>
  )
}

export default App
