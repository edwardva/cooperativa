/**
 * CONSULTA DE SALUD Y FUNERARIA
 *
 * Para las oficinas de salud y de funeraria (rol consultor, pedido del 17/12):
 * buscar al socio y ver el titular, sus beneficiarios y hasta qué semana tienen
 * pagado. Aquí no se registra ni se cambia nada.
 */

import { useRef, useState } from 'react'
import { ArrowLeft, HeartPulse, Loader2, Search, Shield } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Badge, type BadgeProps } from '../components/ui/Badge'
import { fechaCorta } from '../components/colecta/presentacion'
import * as consulta from '../services/consultaServiciosService'
import type { AcuerdoConsulta, PagadoHasta, ServiciosSocio, TitularConsulta } from '../services/consultaServiciosService'
import { BotonImprimirListado, type HojaListado } from '../components/print/BotonImprimirListado'
import { getErrorMessage } from '../services/api'

const COLOR_ESTADO: Record<string, BadgeProps['variant']> = {
  activo: 'success',
  suspendido: 'error',
  retirado: 'neutral',
  fallecido: 'neutral',
}

const Estado = ({ valor }: { valor: string }) => (
  <Badge variant={COLOR_ESTADO[valor] ?? 'warning'} className="capitalize">
    {valor}
  </Badge>
)

const situacion = (p: PagadoHasta): { texto: string; color: string } => {
  if (p.semanas_pendientes > 0)
    return { texto: `Debe ${p.semanas_pendientes} semana${p.semanas_pendientes === 1 ? '' : 's'}`, color: 'text-red-700' }
  if (p.semanas_adelantadas > 0)
    return {
      texto: `Al día, ${p.semanas_adelantadas} adelantada${p.semanas_adelantadas === 1 ? '' : 's'}`,
      color: 'text-emerald-700',
    }
  return { texto: 'Al día', color: 'text-emerald-700' }
}

const TarjetaAcuerdo = ({ acuerdo }: { acuerdo: AcuerdoConsulta }) => {
  const retirado = acuerdo.estado === 'retirado'
  const s = situacion(acuerdo.pagado_hasta)
  const conSemana = acuerdo.personas.some((p) => p.pagado_hasta)
  return (
    <Card padding="none" className={`overflow-hidden ${retirado ? 'opacity-70' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 bg-neutral-50 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="font-semibold text-neutral-900">Acuerdo {acuerdo.numero_acuerdo ?? 'sin número'}</span>
          <Estado valor={acuerdo.estado} />
        </div>
        <div className="text-right">
          <p className="text-sm text-neutral-600">
            Pagado hasta{' '}
            <strong className="text-lg tabular-nums text-neutral-900">{acuerdo.pagado_hasta.texto}</strong>
            {acuerdo.pagado_hasta.fecha && ` (${fechaCorta(acuerdo.pagado_hasta.fecha, true)})`}
          </p>
          <p className="text-xs text-neutral-500">
            {!retirado && <span className={`font-semibold ${s.color}`}>{s.texto}</span>}
            {acuerdo.fecha_ultimo_pago &&
              `${retirado ? '' : ' · '}Último pago ${fechaCorta(acuerdo.fecha_ultimo_pago, true)}`}
          </p>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-neutral-500">
              <th className="px-4 py-2 font-medium">Nombre</th>
              <th className="px-4 py-2 font-medium">Cédula</th>
              <th className="px-4 py-2 font-medium">Parentesco</th>
              <th className="px-4 py-2 font-medium">Estado</th>
              {conSemana && <th className="px-4 py-2 font-medium">Pagado hasta</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {acuerdo.personas.map((p, i) => (
              <tr key={`${p.cedula}-${i}`} className={p.estado === 'retirado' ? 'text-neutral-400' : 'text-neutral-800'}>
                <td className={`px-4 py-2 ${p.es_titular ? 'font-semibold' : ''}`}>{p.nombre}</td>
                <td className="px-4 py-2 tabular-nums">{p.cedula}</td>
                <td className="px-4 py-2 capitalize">{p.es_titular ? 'Titular' : p.parentesco.toLowerCase()}</td>
                <td className="px-4 py-2">
                  <Estado valor={p.estado} />
                </td>
                {conSemana && <td className="px-4 py-2 tabular-nums">{p.pagado_hasta?.texto ?? '—'}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

/** Titular, beneficiarios y semanas pagadas, como se ven en pantalla */
const hojaServicios = (d: ServiciosSocio): HojaListado => {
  const filas = (servicio: string, acuerdos: AcuerdoConsulta[]) =>
    acuerdos.flatMap((a) =>
      a.personas.map((p) => [
        servicio,
        a.numero_acuerdo ?? 'Sin número',
        p.nombre,
        p.cedula,
        p.es_titular ? 'Titular' : p.parentesco.toLowerCase(),
        p.estado,
        p.pagado_hasta?.texto ?? a.pagado_hasta.texto,
      ])
    )
  return {
    titulo: 'Consulta de salud y funeraria',
    subtitulo: `${d.socio.apellido}, ${d.socio.nombre}`.toUpperCase(),
    tituloFiltros: 'Datos del socio',
    filtros: [
      { label: 'Expediente', value: d.socio.codigo_socio },
      { label: 'Cédula', value: d.socio.cedula },
      { label: 'Estado', value: d.socio.estado },
      { label: 'Semana en curso', value: String(d.semana_actual) },
    ],
    columnas: ['Servicio', 'Acuerdo', 'Nombre', 'Cédula', 'Parentesco', 'Estado', 'Pagado hasta'],
    columnasMayusculas: ['Nombre'],
    filas: [...filas('Salud', d.salud), ...filas('Funeraria', d.funeraria)],
  }
}

const Seccion = ({
  titulo,
  icono,
  acuerdos,
}: {
  titulo: string
  icono: React.ReactNode
  acuerdos: AcuerdoConsulta[]
}) => (
  <section className="space-y-3">
    <h2 className="flex items-center gap-2 text-lg font-semibold text-neutral-900">
      {icono}
      {titulo}
    </h2>
    {acuerdos.length === 0 ? (
      <p className="rounded-lg border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-500">
        Este socio no es titular de ningún acuerdo de {titulo.toLowerCase()}.
      </p>
    ) : (
      acuerdos.map((a, i) => <TarjetaAcuerdo key={`${a.numero_acuerdo}-${i}`} acuerdo={a} />)
    )}
  </section>
)

export default function ConsultaServiciosPage() {
  const [termino, setTermino] = useState('')
  const [cargando, setCargando] = useState(false)
  const [error, setError] = useState('')
  const [candidatos, setCandidatos] = useState<TitularConsulta[]>([])
  const [truncado, setTruncado] = useState(false)
  const [datos, setDatos] = useState<ServiciosSocio | null>(null)
  // Una respuesta lenta de la búsqueda anterior no debe pisar a la nueva
  const pedido = useRef(0)

  const ejecutar = async (tarea: (vigente: () => boolean) => Promise<void>) => {
    const n = ++pedido.current
    const vigente = () => n === pedido.current
    setCargando(true)
    setError('')
    setDatos(null)
    try {
      await tarea(vigente)
    } catch (err) {
      if (vigente()) setError(getErrorMessage(err) || 'No fue posible consultar')
    } finally {
      if (vigente()) setCargando(false)
    }
  }

  const abrir = (id: number) =>
    ejecutar(async (vigente) => {
      const r = await consulta.obtenerServicios(id)
      if (vigente()) setDatos(r.data)
    })

  const buscar = () => {
    if (!termino.trim()) return
    setCandidatos([])
    void ejecutar(async (vigente) => {
      const { data } = await consulta.buscarTitulares(termino.trim())
      if (!vigente()) return
      if (data.socios.length === 0) {
        setError(`No se encontró ningún socio con "${termino.trim()}"`)
      } else if (data.socios.length === 1) {
        const r = await consulta.obtenerServicios(data.socios[0]!.id)
        if (vigente()) setDatos(r.data)
      } else {
        setCandidatos(data.socios)
        setTruncado(data.truncado)
      }
    })
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold text-neutral-900">Consulta de salud y funeraria</h1>
        <p className="mt-1 text-sm text-neutral-600">Titular, beneficiarios y semanas pagadas de cada acuerdo.</p>
      </div>

      <Card className="p-4">
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            buscar()
          }}
        >
          <input
            autoFocus
            value={termino}
            onChange={(e) => setTermino(e.target.value)}
            placeholder="Buscar por expediente, cédula del titular o de un beneficiario, N° de acuerdo o nombre del titular"
            aria-label="Buscar socio"
            className="min-w-[16rem] flex-1 rounded-xl border border-neutral-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
          />
          <Button type="submit" disabled={cargando || !termino.trim()}>
            {cargando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            Buscar
          </Button>
        </form>
      </Card>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
      )}

      {!datos && candidatos.length > 0 && (
        <Card padding="none" className="overflow-hidden">
          <p className="border-b border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-neutral-600">
            {truncado ? 'Se muestran los primeros 20: precise la búsqueda.' : `${candidatos.length} coincidencias.`}{' '}
            Elija el expediente.
          </p>
          <ul className="divide-y divide-neutral-100">
            {candidatos.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => void abrir(s.id)}
                  className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left text-sm hover:bg-primary-50"
                >
                  <span className="font-medium text-neutral-900">
                    {s.apellido}, {s.nombre}
                  </span>
                  <span className="flex items-center gap-3 tabular-nums text-neutral-600">
                    Exp. {s.codigo_socio} · C.I. {s.cedula}
                    <Estado valor={s.estado} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {datos && (
        <>
          <Card className="p-4">
            {candidatos.length > 0 && (
              <button
                type="button"
                onClick={() => setDatos(null)}
                className="mb-2 flex items-center gap-1 text-sm text-primary-700 hover:underline"
              >
                <ArrowLeft className="h-4 w-4" />
                Volver a los resultados
              </button>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-2xl font-bold text-neutral-900">
                  {datos.socio.apellido}, {datos.socio.nombre}
                </p>
                <p className="mt-1 text-sm text-neutral-600">
                  Expediente {datos.socio.codigo_socio} · C.I. {datos.socio.cedula}
                </p>
              </div>
              <div className="flex items-center gap-3 text-sm text-neutral-600">
                Semana en curso: <strong className="text-neutral-900">{datos.semana_actual}</strong>
                <Estado valor={datos.socio.estado} />
                <BotonImprimirListado
                  disabled={datos.salud.length + datos.funeraria.length === 0}
                  preparar={() => hojaServicios(datos)}
                />
              </div>
            </div>
          </Card>
          <Seccion
            titulo="Salud"
            icono={<HeartPulse className="h-5 w-5 text-rose-600" />}
            acuerdos={datos.salud}
          />
          <Seccion
            titulo="Funeraria"
            icono={<Shield className="h-5 w-5 text-indigo-600" />}
            acuerdos={datos.funeraria}
          />
        </>
      )}
    </div>
  )
}
