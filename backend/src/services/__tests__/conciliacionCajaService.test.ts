// Totales de lo contado en físico en la conciliación de caja (15/12).

import { monedaDelMedio, totalizarFisico } from '../conciliacionCajaService';

describe('monedaDelMedio', () => {
  it('el efectivo en divisas va en dólares y los demás medios en bolívares', () => {
    expect(monedaDelMedio('efectivo_usd')).toBe('USD');
    expect(monedaDelMedio('pago_movil', 'USD')).toBe('BS');
  });

  it('"otro" lleva la moneda que se indique', () => {
    expect(monedaDelMedio('otro', 'USD')).toBe('USD');
    expect(monedaDelMedio('otro')).toBe('BS');
  });
});

describe('totalizarFisico', () => {
  it('suma por medio y pasa las divisas a bolívares con la tasa del día', () => {
    const r = totalizarFisico(
      [
        { medio: 'efectivo_bs', moneda: 'BS', monto: 1000 },
        { medio: 'efectivo_bs', moneda: 'BS', monto: 500.5 },
        { medio: 'efectivo_usd', moneda: 'USD', monto: 10 },
        { medio: 'pago_movil', moneda: 'BS', monto: 2000 },
      ],
      939.56
    );
    expect(r.total_bs).toBe(12896.1);
    expect(r.por_medio).toEqual([
      { medio: 'efectivo_bs', nombre: 'Efectivo bolívares', moneda: 'BS', monto: 1500.5, bs: 1500.5 },
      { medio: 'efectivo_usd', nombre: 'Efectivo divisas', moneda: 'USD', monto: 10, bs: 9395.6 },
      { medio: 'pago_movil', nombre: 'Pago móvil', moneda: 'BS', monto: 2000, bs: 2000 },
    ]);
  });

  it('sin renglones, todo en cero', () => {
    expect(totalizarFisico([], 939.56)).toEqual({ por_medio: [], total_bs: 0 });
  });
});
