// ============================================
// COOPERATIVA EL TRIUNFO - HOOK
// Nombres del CNE al escribir una cédula
// ============================================
//
// Pedido de la cooperativa (15/12): donde se agregue un socio o un beneficiario
// nuevo, al escribir la cédula se llenan solos los nombres del CNE, como ya
// pasaba en el alta del socio. Los nombres van siempre como en el CNE (regla
// del 04/12), así que lo que trae el CNE reemplaza lo escrito.
//
// Se consulta solo cuando la cédula es válida y el operador dejó de escribir.
// Una cédula de menor ("12345678-1", "MENOR") no es válida y no se consulta.
// Si el servicio no está configurado o falla, el formulario sigue a mano.

import { useEffect, useRef, useState } from 'react'
import { consultarCne, type DatosCne } from '../services/sociosService'
import { validarCedula } from '../utils/cedula'

const ESPERA_MS = 600

export interface AvisoCne {
  encontrado: boolean
  texto: string
}

export function useNombresCne(
  cedula: string,
  opciones: {
    /** Falso para no consultar: modal cerrado, persona ya registrada, etc. */
    activo: boolean
    /** Recibe los datos del CNE para ponerlos en el formulario */
    alEncontrar: (datos: DatosCne) => void
  }
): { consultando: boolean; aviso: AvisoCne | null } {
  const [consultando, setConsultando] = useState(false)
  const [aviso, setAviso] = useState<AvisoCne | null>(null)
  // La última cédula consultada: no se repite la consulta por un re-render
  const consultada = useRef('')
  const alEncontrar = useRef(opciones.alEncontrar)
  alEncontrar.current = opciones.alEncontrar

  useEffect(() => {
    if (!opciones.activo) {
      consultada.current = ''
      setAviso(null)
      return
    }
    const revision = validarCedula(cedula)
    // Sólo cédulas de 7 u 8 dígitos: con menos el operador sigue escribiendo
    if (!revision.valida || revision.cedula.length < 7) {
      if (revision.cedula !== consultada.current) setAviso(null)
      return
    }
    if (revision.cedula === consultada.current) return

    let cancelado = false
    let respondio = false
    const temporizador = setTimeout(() => {
      consultada.current = revision.cedula
      setConsultando(true)
      setAviso(null)
      consultarCne(revision.cedula)
        .then((r) => {
          respondio = true
          if (cancelado || !r.data.disponible) return
          const datos = r.data.datos
          if (!datos) {
            setAviso({ encontrado: false, texto: 'La cédula no aparece en el CNE: escriba los datos a mano.' })
            return
          }
          alEncontrar.current(datos)
          setAviso({
            encontrado: true,
            texto: `Datos del CNE: ${datos.nombres} ${datos.apellidos}${datos.estado ? ` · ${datos.estado}` : ''}`,
          })
        })
        .catch(() => {
          // Sin aviso: se sigue a mano
        })
        .finally(() => setConsultando(false))
    }, ESPERA_MS)

    return () => {
      cancelado = true
      clearTimeout(temporizador)
      // Cortada antes de responder: si vuelve a escribir esa cédula, se consulta
      if (!respondio) consultada.current = ''
    }
  }, [cedula, opciones.activo])

  return { consultando, aviso }
}

/** El aviso debajo del campo cédula, igual en todos los formularios */
export const claseAvisoCne = (aviso: AvisoCne): string =>
  aviso.encontrado
    ? 'rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800'
    : 'rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800'
