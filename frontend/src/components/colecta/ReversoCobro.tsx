/**
 * Reverso de un cobro de HOY (19/12). Los botones de reversar en el listado se
 * quitaron porque se pulsaban por error: aquí hay que escribir el expediente
 * del socio, elegir el cobro y explicar el motivo. El expediente no se rellena
 * solo aunque haya un socio en pantalla: preguntarlo es la protección.
 */
import { useEffect, useState } from 'react'
import { AlertTriangle, Loader2, Search, Undo2 } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import * as colectaService from '../../services/colectaService'
import type { CobrosParaReversar } from '../../services/colectaService'
import { getErrorMessage } from '../../services/api'
import { conceptosDeCobro } from './presentacion'

const money = (n: number) => n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' })

const control =
  'w-full rounded-lg border border-neutral-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100'

export const ReversoCobro = ({
  open,
  onClose,
  onReversado,
}: {
  open: boolean
  onClose: () => void
  onReversado: () => void
}) => {
  const [expediente, setExpediente] = useState('')
  const [datos, setDatos] = useState<CobrosParaReversar | null>(null)
  const [elegido, setElegido] = useState<number | null>(null)
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [error, setError] = useState('')
  const [hecho, setHecho] = useState('')

  const olvidar = () => {
    setDatos(null)
    setElegido(null)
    setMotivo('')
    setError('')
    setHecho('')
  }

  useEffect(() => {
    if (open) return
    setExpediente('')
    olvidar()
  }, [open])

  const buscar = async () => {
    if (!expediente.trim() || ocupado) return
    olvidar()
    setOcupado(true)
    try {
      setDatos((await colectaService.cobrosParaReversar(expediente.trim())).data)
    } catch (err) {
      setError(getErrorMessage(err) || 'No fue posible buscar al socio')
    } finally {
      setOcupado(false)
    }
  }

  const cobro = datos?.cobros.find((c) => c.id === elegido) ?? null

  const reversar = async () => {
    if (!cobro || ocupado) return
    if (motivo.trim().length < 5) {
      setError('Explique el motivo del reverso (mínimo 5 caracteres)')
      return
    }
    setOcupado(true)
    setError('')
    try {
      await colectaService.reversarColecta(cobro.id, motivo.trim())
      const texto = `Cobro #${cobro.id} de ${datos!.socio.apellido}, ${datos!.socio.nombre} reversado`
      olvidar()
      setExpediente('')
      setHecho(texto)
      onReversado()
    } catch (err) {
      setError(getErrorMessage(err) || 'No fue posible reversar el cobro')
    } finally {
      setOcupado(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Reversar un cobro"
      description="Sólo se reversan cobros de hoy. Escriba el expediente del socio."
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={ocupado}>
            Cerrar
          </Button>
          {cobro && (
            <Button variant="danger" onClick={() => void reversar()} disabled={ocupado}>
              {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
              Reversar cobro #{cobro.id}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-end gap-2">
          <label className="flex-1 text-sm font-medium text-neutral-700">
            <span className="mb-1 block">Expediente del socio</span>
            <input
              autoFocus
              value={expediente}
              onChange={(e) => {
                setExpediente(e.target.value)
                // Lo que se ve es siempre del expediente escrito
                olvidar()
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault()
                void buscar()
              }}
              className={control}
            />
          </label>
          <Button onClick={() => void buscar()} disabled={ocupado || !expediente.trim()}>
            {ocupado && !datos ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            Buscar
          </Button>
        </div>

        {hecho && (
          <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{hecho}</p>
        )}

        {datos && (
          <>
            <p className="text-lg font-bold text-neutral-900">
              {datos.socio.apellido}, {datos.socio.nombre}
              <span className="ml-2 text-sm font-medium text-neutral-500">
                Exp. {datos.socio.codigo_socio} · C.I. {datos.socio.cedula}
              </span>
            </p>
            {datos.cobros.length === 0 && (
              <p className="rounded-lg bg-neutral-50 px-3 py-4 text-center text-sm text-neutral-600">
                Este socio no tiene cobros de hoy en su caja.
              </p>
            )}
            {datos.en_otra_caja > 0 && (
              <p className="text-sm text-amber-800">
                Tiene {datos.en_otra_caja} cobro(s) de hoy hechos por otro cajero; los reversa quien cobró o la supervisora.
              </p>
            )}
            <div className="space-y-2">
              {datos.cobros.map((c) => (
                <label
                  key={c.id}
                  className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 ${
                    c.cierre_id !== null
                      ? 'border-neutral-200 bg-neutral-50 text-neutral-500'
                      : elegido === c.id
                        ? 'cursor-pointer border-rose-400 bg-rose-50'
                        : 'cursor-pointer border-neutral-200 hover:bg-neutral-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="cobro-a-reversar"
                    className="mt-1"
                    checked={elegido === c.id}
                    disabled={c.cierre_id !== null || ocupado}
                    onChange={() => {
                      setElegido(c.id)
                      setError('')
                    }}
                  />
                  <span className="flex-1 text-sm">
                    <span className="font-semibold">
                      {hora(c.fecha_colecta)} · Cobro #{c.id}
                    </span>
                    <span className="block text-xs">
                      {conceptosDeCobro(c.detalles).map((d) => `${d.nombre} ${money(d.bs)}`).join(' · ')}
                    </span>
                    {c.cierre_id !== null && (
                      <span className="block text-xs">Ya está en el cierre de caja #{c.cierre_id}: no se puede reversar</span>
                    )}
                  </span>
                  <span className="text-right text-sm font-semibold tabular-nums">
                    Bs {money(Number(c.monto_total_bs))}
                    <span className="block text-xs font-medium text-emerald-600">${money(Number(c.monto_total_usd))}</span>
                  </span>
                </label>
              ))}
            </div>
          </>
        )}

        {cobro && (
          <>
            <label className="block text-sm font-medium text-neutral-700">
              <span className="mb-1 block">Motivo del reverso *</span>
              <textarea
                value={motivo}
                maxLength={500}
                onChange={(e) => setMotivo(e.target.value)}
                rows={2}
                className={control}
                placeholder="Monto equivocado, socio equivocado, cobro duplicado..."
              />
            </label>
            <p className="flex items-start gap-2 text-sm text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              Se deshace el cobro completo. No se borra: queda en el historial del socio marcado como reversado.
            </p>
          </>
        )}

        {error && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
      </div>
    </Modal>
  )
}
