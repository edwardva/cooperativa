export const money = (v: number | null | undefined) =>
  Number(v ?? 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const hoyISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** AAAA-MM-DD tal cual, sin pasar por la zona horaria */
export const dia = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—')

/** Una marca de tiempo, en la hora de aquí */
export const diaYHora = (iso: string) =>
  new Date(iso).toLocaleString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** "Semana 10, 07/03/2027": sin abreviar, como lo pidió la cooperativa (20/12) */
export const semanaYFecha = (semana: number, fecha: string) => `Semana ${semana}, ${dia(fecha)}`
