// Corte por año de los pagos en el archivo de la funeraria. Los casos salen
// del archivo real del sistema actual del 09/12/2026.

import { tramosPorAno } from '../archivoFuneraria';

const renglon = (monto: number, antes: [number, number], despues: [number, number]) => ({
  monto_bs: monto,
  cobertura_ano_antes: antes[0],
  cobertura_semana_antes: antes[1],
  cobertura_ano_despues: despues[0],
  cobertura_semana_despues: despues[1],
});

describe('tramosPorAno', () => {
  it('un pago dentro del mismo año es una sola línea', () => {
    expect(tramosPorAno(renglon(1404.52, [2026, 50], [2026, 52]))).toEqual([
      { ano: 2026, semana: 52, monto_bs: 1404.52 },
    ]);
  });

  it('un pago que cruza de año sale en dos líneas con el monto de sus semanas', () => {
    // CARIELES TORRES: 3 semanas hasta la 52 y 7 del año siguiente, a 702,26
    expect(tramosPorAno(renglon(7022.6, [2026, 49], [2027, 7]))).toEqual([
      { ano: 2026, semana: 52, monto_bs: 2106.78 },
      { ano: 2027, semana: 7, monto_bs: 4915.82 },
    ]);
  });

  it('la suma de las líneas es exactamente lo cobrado', () => {
    const tramos = tramosPorAno(renglon(100, [2026, 51], [2027, 1]));
    expect(tramos.map((t) => t.semana)).toEqual([52, 1]);
    expect(tramos.reduce((a, t) => a + t.monto_bs, 0)).toBeCloseTo(100, 2);
  });

  it('sin cobertura anterior guardada queda en una línea', () => {
    expect(tramosPorAno({ ...renglon(702.26, [2026, 1], [2026, 2]), cobertura_ano_antes: null })).toEqual([
      { ano: 2026, semana: 2, monto_bs: 702.26 },
    ]);
  });
});
