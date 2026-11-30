/**
 * Regla de la cooperativa (01/12): sólo se reversan o anulan movimientos del
 * día en curso, en todo el sistema. El servidor también lo valida; aquí sólo
 * se esconde el botón para no ofrecer algo que se va a rechazar.
 *
 * El día es el de Venezuela, igual que en el servidor.
 */
const diaVenezuela = (fecha: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit' }).format(fecha)

/** El movimiento es de hoy y todavía se puede reversar */
export const esReversableHoy = (fecha: string | Date | null | undefined): boolean =>
  !!fecha && diaVenezuela(new Date(fecha)) === diaVenezuela(new Date())

export const AVISO_SOLO_DEL_DIA = 'Sólo se reversan movimientos del día de hoy'
