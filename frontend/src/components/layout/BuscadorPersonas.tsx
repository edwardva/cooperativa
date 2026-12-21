// El buscador de la cabecera: por nombre, cédula o expediente. Al elegir a la
// persona abre su ficha, donde están su ahorro, préstamos, funeraria y salud.

import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Loader2, Search } from 'lucide-react'
import { usePermissions } from '@/store/authStore'
import { getErrorMessage } from '@/services/api'
import { listarPersonas } from '@/services/personasService'
import type { PersonaListada } from '@/services/personasService'

const MAXIMO = 8

export const BuscadorPersonas = () => {
  const { hasPermission } = usePermissions()
  const navigate = useNavigate()
  const [texto, setTexto] = useState('')
  const [abierto, setAbierto] = useState(false)
  const [buscando, setBuscando] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hallados, setHallados] = useState<{ q: string; filas: PersonaListada[]; total: number } | null>(null)

  const q = texto.trim()
  const buscable = q.length >= 2

  useEffect(() => {
    if (!buscable) {
      setHallados(null)
      setBuscando(false)
      return
    }
    let vigente = true
    setBuscando(true)
    const espera = setTimeout(async () => {
      try {
        const r = await listarPersonas({ busqueda: q, limit: MAXIMO })
        if (!vigente) return
        setHallados({ q, filas: r.data, total: r.meta?.total ?? r.data.length })
        setError(null)
      } catch (e) {
        if (vigente) setError(getErrorMessage(e) || 'No se pudo buscar')
      } finally {
        if (vigente) setBuscando(false)
      }
    }, 300)
    return () => {
      vigente = false
      clearTimeout(espera)
    }
  }, [q, buscable])

  // El hueco se conserva para que el resto de la cabecera no se corra
  if (!hasPermission('personas', 'read')) return <div className="flex-1" />

  const abrir = (id: number) => {
    navigate(`/ficha/${id}`)
    setTexto('')
    setAbierto(false)
  }

  return (
    <form
      role="search"
      className="relative min-w-0 max-w-2xl flex-1"
      onSubmit={(e) => {
        e.preventDefault()
        // Enter abre sólo si hay una única persona y es la de lo escrito
        if (hallados?.q === q && hallados.filas.length === 1) abrir(hallados.filas[0]!.id)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setAbierto(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setAbierto(false)
      }}
    >
      <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-neutral-400" />
      <input
        type="search"
        value={texto}
        onFocus={() => setAbierto(true)}
        onChange={(e) => {
          setTexto(e.target.value)
          setAbierto(true)
        }}
        placeholder="Buscar persona por nombre, cédula o expediente..."
        aria-label="Buscar persona"
        className="w-full rounded-lg border border-neutral-200 bg-neutral-50 py-2 pl-10 pr-4 text-sm transition-all focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary-500"
      />
      {abierto && buscable && (
        <div className="absolute inset-x-0 top-full z-50 mt-1 max-h-96 overflow-y-auto rounded-xl border border-neutral-200 bg-white py-1 text-sm shadow-lg">
          {error && !buscando ? (
            <p className="px-4 py-3 text-red-700">{error}</p>
          ) : buscando || !hallados ? (
            <p className="flex items-center gap-2 px-4 py-3 text-neutral-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Buscando...
            </p>
          ) : hallados.filas.length === 0 ? (
            <p className="px-4 py-3 text-neutral-500">No se encontró a nadie con «{hallados.q}»</p>
          ) : (
            <>
              {hallados.filas.map((p) => (
                <button key={p.id} type="button" onClick={() => abrir(p.id)} className="block w-full px-4 py-2 text-left hover:bg-neutral-50">
                  <span className="font-medium text-neutral-900">
                    {p.nombres} {p.apellidos}
                  </span>
                  <span className="block text-xs text-neutral-500">
                    {p.tipo_identificacion}-{p.numero_identificacion}
                    {p.socios?.length ? ` · Expediente ${p.socios.map((s) => s.codigo_socio).join(', ')}` : ''}
                    {p._count.trabajadores > 0 ? ' · Trabajador' : ''}
                  </span>
                </button>
              ))}
              {hallados.total > hallados.filas.length && (
                <p className="border-t border-neutral-100 px-4 py-2 text-xs text-neutral-500">
                  Se muestran {hallados.filas.length} de {hallados.total.toLocaleString('es-VE')}: escriba más para acotar
                </p>
              )}
            </>
          )}
        </div>
      )}
    </form>
  )
}
