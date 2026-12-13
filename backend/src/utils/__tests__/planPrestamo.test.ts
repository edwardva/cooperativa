// Préstamos: tabla de cuotas, inicial, interés diario y avisos de atraso.

import {
  condicionesDelMonto,
  interesAcumulado,
  interesDelPeriodo,
  interesMensualYDiario,
  planDeCuotas,
  situacionDeAtraso,
  TABLA_PRESTAMOS,
  tramoDelMonto,
} from '../planPrestamo';

const dia = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

describe('tabla de préstamos', () => {
  it('los bordes de cada tramo caen donde dice la tabla', () => {
    expect(tramoDelMonto(25)?.cuotas).toBe(1);
    expect(tramoDelMonto(26)?.cuotas).toBe(2);
    // Tabla nueva (04/12): 51-75 en 3 cuotas con 10 %, 76-120 en 5 con 20 %
    expect(tramoDelMonto(51)).toMatchObject({ cuotas: 3, inicial_porcentaje: 10 });
    expect(tramoDelMonto(75)).toMatchObject({ cuotas: 3, inicial_porcentaje: 10 });
    expect(tramoDelMonto(76)).toMatchObject({ cuotas: 5, inicial_porcentaje: 20 });
    expect(tramoDelMonto(120)?.cuotas).toBe(5);
    expect(tramoDelMonto(121)?.cuotas).toBe(6);
    expect(tramoDelMonto(1000)?.cuotas).toBe(24);
    expect(tramoDelMonto(1001)?.cuotas).toBe(30);
  });

  it('un monto con centavos entre dos tramos cae en el siguiente', () => {
    expect(tramoDelMonto(25.5)?.cuotas).toBe(2);
    expect(tramoDelMonto(75.5)?.cuotas).toBe(5);
    expect(tramoDelMonto(1000.01)?.cuotas).toBe(30);
    expect(tramoDelMonto(4.99)).toBeNull();
  });

  it('fuera de la tabla no hay préstamo', () => {
    expect(tramoDelMonto(4)).toBeNull();
    expect(tramoDelMonto(2001)).toBeNull();
    expect(() => condicionesDelMonto(2500)).toThrow(/fuera de la tabla/);
  });

  it('gastos médicos no tiene tope: por encima de la tabla usa el último tramo', () => {
    // Confirmado 03/12: se presta lo que el socio necesite
    const c = condicionesDelMonto(5000, { sinMaximo: true });
    expect([c.cuotas, c.inicial_usd, c.financiado_usd, c.cuota_capital_usd]).toEqual([30, 2500, 2500, 83.33]);
    expect(condicionesDelMonto(300, { sinMaximo: true }).cuotas).toBe(8);
    expect(() => condicionesDelMonto(4, { sinMaximo: true })).toThrow(/mínimo es \$5/);
  });

  it('el préstamo en divisas no lleva inicial: las cuotas reparten el monto entero', () => {
    const c = condicionesDelMonto(1000, { sinInicial: true });
    expect([c.inicial_usd, c.financiado_usd, c.cuotas, c.cuota_capital_usd, c.tramo.inicial_porcentaje]).toEqual([
      0, 1000, 24, 41.67, 0,
    ]);
    // La tabla compartida no se toca
    expect(TABLA_PRESTAMOS.find((t) => t.hasta === 1000)?.inicial_porcentaje).toBe(50);
  });

  it('la inicial cubierta con ahorro no se descuenta: el crédito es por el monto completo', () => {
    // 1.000 con 500 de inicial: de su bolsillo debe 500; con su ahorro debe 1.000
    expect(condicionesDelMonto(1000, { inicialEnEfectivoUsd: 500 }).financiado_usd).toBe(500);
    expect(condicionesDelMonto(1000, { inicialEnEfectivoUsd: 0 }).financiado_usd).toBe(1000);
    // Mezclando: 200 de su bolsillo y 300 con ahorro
    const mixto = condicionesDelMonto(1000, { inicialEnEfectivoUsd: 200 });
    expect([mixto.inicial_usd, mixto.financiado_usd, mixto.cuota_capital_usd]).toEqual([500, 800, 33.33]);
    // De su bolsillo puede poner más que la inicial (04/12)
    expect(condicionesDelMonto(1000, { inicialEnEfectivoUsd: 900 }).financiado_usd).toBe(100);
  });

  it('si paga de su bolsillo más que la inicial, el préstamo es por lo que queda (04/12)', () => {
    // 150 con 20% de inicial (30): paga 50 y el préstamo queda en 100
    const c = condicionesDelMonto(150, { inicialEnEfectivoUsd: 50 });
    expect([c.inicial_usd, c.financiado_usd]).toEqual([30, 100]);
    // Las cuotas son las de $100 en la tabla (5), no las de $150 (6)
    expect(c.cuotas).toBe(5);
    expect(c.cuota_capital_usd).toBe(20);
    // Con la inicial justa, las cuotas son las del monto pedido
    expect(condicionesDelMonto(150, { inicialEnEfectivoUsd: 30 }).cuotas).toBe(6);
    // Pagarlo todo no es un préstamo
    expect(() => condicionesDelMonto(150, { inicialEnEfectivoUsd: 150 })).toThrow(/no se requiere préstamo/);
  });

  it('las cuotas reparten el saldo que queda después de la inicial', () => {
    // Confirmado: 1.000 son 500 de inicial y 500 en 24 cuotas
    const mil = condicionesDelMonto(1000);
    expect([mil.inicial_usd, mil.financiado_usd, mil.cuotas, mil.cuota_capital_usd]).toEqual([500, 500, 24, 20.83]);
    const ciento = condicionesDelMonto(120);
    expect([ciento.inicial_usd, ciento.financiado_usd, ciento.cuotas, ciento.cuota_capital_usd]).toEqual([24, 96, 5, 19.2]);
  });

  it('en todos los tramos inicial más saldo es el monto', () => {
    for (const tramo of TABLA_PRESTAMOS) {
      const c = condicionesDelMonto(tramo.hasta);
      expect(Math.round((c.inicial_usd + c.financiado_usd) * 100) / 100).toBe(tramo.hasta);
    }
  });
});

describe('interés del mes y del día', () => {
  it('el ejemplo de la cooperativa: $200 al 1% son $2 al mes y $0,0667 por día', () => {
    expect(interesMensualYDiario(200, 1)).toEqual({ mensual_usd: 2, diario_usd: 0.0667 });
    // Siempre entre 30, y 30 días de interés son el mes
    expect(interesDelPeriodo(200, 1, 30)).toBe(2);
    expect(interesMensualYDiario(0, 1)).toEqual({ mensual_usd: 0, diario_usd: 0 });
  });
});

describe('plan de cuotas', () => {
  it('una cuota cada 21 días desde la entrega', () => {
    const plan = planDeCuotas(120, 5, 1.5, dia('2026-09-01'));
    expect(plan.map((c) => iso(c.fecha_vencimiento))).toEqual([
      '2026-09-22', '2026-10-13', '2026-11-03', '2026-11-24', '2026-12-15',
    ]);
  });

  it('el capital cierra exacto: la última cuota absorbe el redondeo', () => {
    const plan = planDeCuotas(220, 6, 1.5, dia('2026-09-01'));
    const capital = plan.reduce((s, c) => s + c.monto_capital_usd, 0);
    expect(Math.round(capital * 100) / 100).toBe(220);
    expect(plan[5]!.saldo_restante_usd).toBe(0);
  });

  it('el interés estimado baja con el saldo', () => {
    const plan = planDeCuotas(120, 5, 1.5, dia('2026-09-01'));
    expect(plan[0]!.monto_interes_estimado_usd).toBeGreaterThan(plan[4]!.monto_interes_estimado_usd);
  });
});

describe('interés diario sobre el saldo', () => {
  it('un mes completo es la tasa mensual', () => {
    expect(interesDelPeriodo(1000, 1.5, 30)).toBe(15);
    expect(interesDelPeriodo(1000, 1, 30)).toBe(10);
  });

  it('21 días es la parte proporcional', () => {
    expect(interesDelPeriodo(1000, 1.5, 21)).toBe(10.5);
  });

  it('sin días o sin saldo no hay interés', () => {
    expect(interesDelPeriodo(1000, 1.5, 0)).toBe(0);
    expect(interesDelPeriodo(0, 1.5, 30)).toBe(0);
    expect(interesAcumulado(1000, 1.5, dia('2026-09-30'), dia('2026-09-01'))).toBe(0);
  });

  it('entre dos fechas cuenta los días corridos', () => {
    expect(interesAcumulado(600, 1, dia('2026-09-01'), dia('2026-10-01'))).toBe(6);
  });
});

describe('atraso: aviso a los 21 días y moroso a los 30', () => {
  const hoy = dia('2026-09-30');
  const cuota = (vence: string, pagada = false) => ({ fecha_vencimiento: dia(vence), pagada });

  it('sin cuotas vencidas está al día', () => {
    expect(situacionDeAtraso([cuota('2026-10-15'), cuota('2026-09-01', true)], hoy).situacion).toBe('al_dia');
  });

  it('20 días de atraso todavía no genera aviso; 21 sí', () => {
    expect(situacionDeAtraso([cuota('2026-09-10')], hoy).situacion).toBe('al_dia');
    expect(situacionDeAtraso([cuota('2026-09-09')], hoy).situacion).toBe('con_aviso');
  });

  it('a los 30 días queda moroso y cuenta las cuotas vencidas', () => {
    const r = situacionDeAtraso([cuota('2026-08-31'), cuota('2026-09-21')], hoy);
    expect([r.situacion, r.dias_atraso, r.cuotas_vencidas]).toEqual(['moroso', 30, 2]);
  });
});
