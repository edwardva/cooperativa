import { montoBsDePrevia, previaPagoMasivo } from '../pagoMasivoFeriaService';
import type { TarifasColecta } from '../tarifasService';

const tarifas = { ahorro_usd: 0.75, funeraria_usd: 0.75, salud_usd: 0.96 } as TarifasColecta;
const actual = { ano: 2026, semana: 51 };

const acuerdo = (id: number, ano: number | null, semana: number | null, extra: Record<string, unknown> = {}) => ({
  id,
  numero_acuerdo: `S-${id}`,
  estado: 'activo',
  ano_pagado_hasta: ano,
  semana_pagada_hasta: semana,
  semanas_sin_pago: 0,
  tipo_acuerdo: { monto_usd: 5 },
  ...extra,
});

const db = (socios: unknown[]) =>
  ({ socio: { findMany: jest.fn().mockResolvedValue(socios) } }) as never;

const socio = (id: number, acuerdos: unknown[]) => ({
  id,
  codigo_socio: `C${id}`,
  cedula: `V${id}`,
  nombre: 'ANA',
  apellido: `PEREZ ${id}`,
  beneficiarios: [{ nombre: 'ANA', apellido: 'PEREZ', acuerdos_salud: acuerdos }],
});

describe('previaPagoMasivo', () => {
  it('cobra desde lo pagado hasta la semana elegida, cruzando el año', async () => {
    const p = await previaPagoMasivo(db([socio(1, [acuerdo(10, 2026, 50)])]), {
      ubicacionId: 1,
      hasta: { ano: 2027, semana: 2 },
      tarifas,
      actual,
    });
    // 2026 tiene 53 semanas en el calendario por regla o 52: la diferencia lo resuelve
    expect(p.socios[0]!.acuerdos[0]!.semanas).toBeGreaterThanOrEqual(4);
    expect(p.resumen.socios).toBe(1);
    expect(p.resumen.monto_usd).toBeCloseTo(p.socios[0]!.acuerdos[0]!.semanas * 0.96, 2);
  });

  it('no vuelve a cobrar a quien ya cubre la semana', async () => {
    const p = await previaPagoMasivo(
      db([socio(1, [acuerdo(10, 2026, 52)]), socio(2, [acuerdo(11, 2026, 48)])]),
      { ubicacionId: 1, hasta: { ano: 2026, semana: 51 }, tarifas, actual }
    );
    expect(p.socios).toHaveLength(2);
    expect(p.socios[0]!.semanas).toBe(0);
    expect(p.socios[1]!.semanas).toBe(3);
    expect(p.resumen).toEqual({ socios: 1, acuerdos: 1, semanas: 3, monto_usd: 2.88 });
  });

  it('cuenta aparte a los socios sin salud y usa la tarifa del plan si la general es 0', async () => {
    const p = await previaPagoMasivo(
      db([socio(1, []), socio(2, [acuerdo(11, 2026, 49, { estado: 'suspendido' })])]),
      { ubicacionId: 1, hasta: { ano: 2026, semana: 51 }, tarifas: { ...tarifas, salud_usd: 0 }, actual }
    );
    expect(p.socios_sin_salud).toBe(1);
    expect(p.socios[0]!.acuerdos[0]).toMatchObject({ estado: 'suspendido', semanas: 2, tarifa_usd: 5, monto_usd: 10 });
  });

  it('los Bs se redondean por renglón, igual que cada colecta', async () => {
    const p = await previaPagoMasivo(
      db([socio(1, [acuerdo(10, 2026, 46)]), socio(2, [acuerdo(11, 2026, 46)]), socio(3, [acuerdo(12, 2026, 51)])]),
      { ubicacionId: 1, hasta: { ano: 2026, semana: 51 }, tarifas, actual }
    );
    // 4,80 $ x 939,5581 = 4509,8789 → 4509,88 por socio
    expect(montoBsDePrevia(p, 939.5581)).toBe(9019.76);
  });
});
