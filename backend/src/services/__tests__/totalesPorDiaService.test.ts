import { totalesPorDia, type MovimientoDelReporte } from '../totalesPorDiaService';

const mov = (fecha: string, servicio: string, bs: number, extra: Partial<MovimientoDelReporte> = {}): MovimientoDelReporte => ({
  fecha: new Date(fecha), servicio, tipo: 'cobro', colecta_id: 1, codigo_socio: '100', monto_bs: bs, monto_usd: bs / 100, ...extra,
});

describe('totalesPorDia', () => {
  it('suma cada servicio en su día y una colecta de tres servicios es una operación', () => {
    const [d, ...resto] = totalesPorDia([
      mov('2026-12-20T14:00:00Z', 'funeraria', 100),
      mov('2026-12-20T14:00:00Z', 'salud', 200),
      mov('2026-12-20T14:00:00Z', 'ahorro', 300),
      mov('2026-12-20T15:00:00Z', 'prestamo', 50, { tipo: 'abono', colecta_id: null, codigo_socio: '200' }),
    ]);
    expect(resto).toHaveLength(0);
    expect(d).toMatchObject({
      fecha: '2026-12-20', operaciones: 2, personas: 2,
      funeraria: { bs: 100 }, salud: { bs: 200 }, ahorro: { bs: 300 }, prestamo: { bs: 50 },
      recibido: { bs: 650, usd: 6.5 }, neto: { bs: 650 }, retiros: { bs: 0 },
    });
  });

  it('un cobro de las 9 de la noche queda en su día y los días salen en orden', () => {
    const dias = totalesPorDia([mov('2026-12-21T15:00:00Z', 'salud', 1), mov('2026-12-21T01:00:00Z', 'salud', 2)]);
    expect(dias.map((d) => [d.fecha, d.salud.bs])).toEqual([['2026-12-20', 2], ['2026-12-21', 1]]);
  });

  it('un retiro no baja lo recibido: sale aparte y resta en lo que queda', () => {
    const [d] = totalesPorDia([
      mov('2026-12-20T14:00:00Z', 'ahorro', 300),
      mov('2026-12-20T15:00:00Z', 'ahorro', -120, { tipo: 'retiro', colecta_id: null }),
    ]);
    expect(d).toMatchObject({ ahorro: { bs: 300 }, recibido: { bs: 300 }, retiros: { bs: -120 }, neto: { bs: 180 } });
  });

  it('no arrastra céntimos al sumar', () => {
    const [d] = totalesPorDia([mov('2026-12-20T14:00:00Z', 'salud', 0.1), mov('2026-12-20T14:00:00Z', 'salud', 0.2)]);
    expect(d!.salud.bs).toBe(0.3);
  });
});
