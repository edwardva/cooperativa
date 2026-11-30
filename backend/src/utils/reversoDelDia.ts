// ============================================
// COOPERATIVA EL TRIUNFO - UTILIDAD
// Reversos: sólo del día en curso
// ============================================
//
// Regla de la cooperativa (01/12): en todo el sistema (colecta, préstamos,
// fondo, multas, salud por feria) sólo se reversan o anulan los movimientos
// del día en curso. Los de días anteriores NO se reversan, ni siquiera la
// caja 99: antes ella podía, con la acción `reversar_anterior`; esa excepción
// se quitó.
//
// El día es el de Venezuela: el servidor corre en UTC y, con la hora del
// servidor, después de las 8 p. m. ya contaba como el día siguiente.

import { ForbiddenError } from '../middleware/errorHandler';

const ZONA = 'America/Caracas';

/** 'AAAA-MM-DD' del día en Venezuela */
const diaVenezuela = (fecha: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(fecha);

/** El movimiento es de un día calendario (de Venezuela) anterior a hoy */
export const esDeDiaAnterior = (fecha: Date, hoy: Date = new Date()): boolean => diaVenezuela(fecha) < diaVenezuela(hoy);

/** Rechaza el reverso si el movimiento no es de hoy */
export const exigirReversoDelDia = (fecha: Date, hoy: Date = new Date()): void => {
  if (!esDeDiaAnterior(fecha, hoy)) return;
  const [a, m, d] = diaVenezuela(fecha).split('-');
  throw new ForbiddenError(
    `El movimiento es del ${d}/${m}/${a}. Sólo se pueden reversar movimientos del día de hoy.`
  );
};
