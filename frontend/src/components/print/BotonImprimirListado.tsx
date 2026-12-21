/**
 * Botón «Imprimir» de un listado, con su vista previa y el encabezado de todos
 * los impresos. Recibe cómo armar la hoja: sólo se calcula al imprimir, y puede
 * ir a buscar las páginas que no están en pantalla.
 */

import { useState, type ComponentProps } from 'react'
import { Printer } from 'lucide-react'
import { Button } from '../ui/Button'
import { PrintableListado } from './PrintableListado'
import { getErrorMessage } from '../../services/api'

export type HojaListado = Omit<ComponentProps<typeof PrintableListado>, 'vistaPrevia' | 'onCerrarVistaPrevia'>

interface Props {
  preparar: () => HojaListado | Promise<HojaListado>
  disabled?: boolean
  texto?: string
}

export const BotonImprimirListado = ({ preparar, disabled, texto = 'Imprimir' }: Props) => {
  const [hoja, setHoja] = useState<HojaListado | null>(null)
  const [preparando, setPreparando] = useState(false)

  const abrir = async () => {
    setPreparando(true)
    try {
      setHoja(await preparar())
    } catch (err) {
      window.alert(getErrorMessage(err) || 'No fue posible preparar la impresión')
    } finally {
      setPreparando(false)
    }
  }

  return (
    <>
      <Button variant="outline" onClick={() => void abrir()} disabled={disabled || preparando} isLoading={preparando}>
        <Printer className="h-4 w-4" />
        {texto}
      </Button>
      {hoja && <PrintableListado {...hoja} vistaPrevia onCerrarVistaPrevia={() => setHoja(null)} />}
    </>
  )
}
