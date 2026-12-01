import { useState } from 'react'
import type { ReactNode } from 'react'
import { Sidebar } from './Sidebar'
import { Header } from './Header'
import { BarraPestanas } from './AreaDeTrabajo'

interface MainLayoutProps {
  children: ReactNode
}

export const MainLayout = ({ children }: MainLayoutProps) => {
  const [isCollapsed, setIsCollapsed] = useState(false)
  const [isMobileOpen, setIsMobileOpen] = useState(false)

  // La columna del contenido ocupa la pantalla justa: el desplazamiento vive
  // dentro de cada pestaña (AreaDeTrabajo), no en la página entera
  return (
    <div className="layout-principal h-screen overflow-hidden bg-[radial-gradient(circle_at_top_right,_rgba(255,184,28,0.10),_transparent_26%),linear-gradient(180deg,_rgb(var(--c-fondo-1))_0%,_rgb(var(--c-fondo-2))_42%,_rgb(var(--c-fondo-3))_100%)]">
      <Sidebar
        isCollapsed={isCollapsed}
        setIsCollapsed={setIsCollapsed}
        isMobileOpen={isMobileOpen}
        onMobileClose={() => setIsMobileOpen(false)}
      />

      <div
        className={`layout-columna flex h-screen flex-col transition-all duration-300 ${isCollapsed ? 'lg:ml-16' : 'lg:ml-64'}`}
      >
        <Header onOpenMobileMenu={() => setIsMobileOpen(true)} />
        <BarraPestanas />
        {children}
      </div>
    </div>
  )
}
