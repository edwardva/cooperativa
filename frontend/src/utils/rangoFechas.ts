/**
 * Rangos de fechas de las búsquedas, en días de Venezuela (AAAA-MM-DD).
 * `toISOString()` daba el día siguiente después de las 8 de la noche.
 */
const DIA = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Caracas',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

export const hoyVenezuela = (ahora: Date = new Date()): string => DIA.format(ahora)

/** Suma días a un AAAA-MM-DD; en UTC para que no influya el reloj del equipo */
export const sumarDias = (dia: string, dias: number): string => {
  const d = new Date(`${dia}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

export interface RangoFechas {
  desde: string
  hasta: string
}

/** Los rangos que más se piden, con un toque. La semana va de lunes a domingo. */
export const atajosDeFecha = (hoy: string = hoyVenezuela()): { texto: string; rango: RangoFechas }[] => {
  const ayer = sumarDias(hoy, -1)
  const diaSemana = (new Date(`${hoy}T00:00:00Z`).getUTCDay() + 6) % 7
  const inicioMes = `${hoy.slice(0, 8)}01`
  const finMesPasado = sumarDias(inicioMes, -1)
  return [
    { texto: 'Hoy', rango: { desde: hoy, hasta: hoy } },
    { texto: 'Ayer', rango: { desde: ayer, hasta: ayer } },
    { texto: 'Esta semana', rango: { desde: sumarDias(hoy, -diaSemana), hasta: hoy } },
    { texto: 'Este mes', rango: { desde: inicioMes, hasta: hoy } },
    { texto: 'Mes pasado', rango: { desde: `${finMesPasado.slice(0, 8)}01`, hasta: finMesPasado } },
  ]
}

const legible = (dia: string) => dia.split('-').reverse().join('/')

/** "20/12/2026", "01/12/2026 al 20/12/2026", "desde el …" o "Todas" */
export const textoRango = ({ desde, hasta }: RangoFechas): string => {
  if (desde && hasta) return desde === hasta ? legible(desde) : `${legible(desde)} al ${legible(hasta)}`
  if (desde) return `desde el ${legible(desde)}`
  if (hasta) return `hasta el ${legible(hasta)}`
  return 'Todas'
}
