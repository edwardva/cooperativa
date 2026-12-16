// ============================================
// COOPERATIVA EL TRIUNFO - UTILIDAD
// Archivo de pagos para la funeraria (Colecta TXT)
// ============================================

import { aOrdinal, deOrdinal } from './calendarioSemanal';

const redondear = (valor: number): number => Math.round(valor * 100) / 100;

/**
 * Parte un renglón de funeraria por año, para el archivo de la funeraria: un
 * pago de 10 semanas desde la 49 va como 3 semanas hasta la 52 y 7 hasta la 07
 * del año siguiente. El monto se reparte por semanas y la última línea se queda
 * con el redondeo, para que la suma sea exactamente lo cobrado.
 */
export function tramosPorAno(d: {
  monto_bs: { toString(): string } | number;
  cobertura_ano_antes: number | null;
  cobertura_semana_antes: number | null;
  cobertura_ano_despues: number | null;
  cobertura_semana_despues: number | null;
}): { ano: number | null; semana: number | null; monto_bs: number }[] {
  const total = Number(d.monto_bs);
  const unaLinea = [{ ano: d.cobertura_ano_despues, semana: d.cobertura_semana_despues, monto_bs: redondear(total) }];
  if (
    d.cobertura_ano_antes === null ||
    d.cobertura_semana_antes === null ||
    d.cobertura_ano_despues === null ||
    d.cobertura_semana_despues === null
  ) {
    return unaLinea;
  }

  const desde = aOrdinal({ ano: d.cobertura_ano_antes, semana: d.cobertura_semana_antes });
  const hasta = aOrdinal({ ano: d.cobertura_ano_despues, semana: d.cobertura_semana_despues });
  const semanas = hasta - desde;
  if (semanas <= 0) return unaLinea;

  // Semanas cubiertas en cada año, en orden, con la última de cada uno
  const porAno: { ano: number; semana: number; cantidad: number }[] = [];
  for (let o = desde + 1; o <= hasta; o++) {
    const p = deOrdinal(o);
    const ultimo = porAno[porAno.length - 1];
    if (ultimo && ultimo.ano === p.ano) {
      ultimo.semana = p.semana;
      ultimo.cantidad++;
    } else {
      porAno.push({ ano: p.ano, semana: p.semana, cantidad: 1 });
    }
  }
  if (porAno.length === 1) return unaLinea;

  let repartido = 0;
  return porAno.map((t, i) => {
    const monto = i === porAno.length - 1 ? redondear(total - repartido) : redondear((total * t.cantidad) / semanas);
    repartido = redondear(repartido + monto);
    return { ano: t.ano, semana: t.semana, monto_bs: monto };
  });
}
