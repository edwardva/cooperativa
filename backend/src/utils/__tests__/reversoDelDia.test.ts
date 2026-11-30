import { esDeDiaAnterior, exigirReversoDelDia } from '../reversoDelDia';

// Venezuela es UTC-4 todo el año
describe('reversos sólo del día en curso', () => {
  const ahora = new Date('2026-12-01T15:00:00Z'); // 11:00 a. m. del 01/12 en Venezuela

  it('deja reversar lo de hoy', () => {
    expect(esDeDiaAnterior(new Date('2026-12-01T12:30:00Z'), ahora)).toBe(false);
    expect(() => exigirReversoDelDia(new Date('2026-12-01T04:00:00Z'), ahora)).not.toThrow(); // 00:00 del 01/12
  });

  it('rechaza lo de ayer, aunque sea de anoche', () => {
    expect(() => exigirReversoDelDia(new Date('2026-12-01T03:59:00Z'), ahora)).toThrow(/30\/11\/2026/); // 23:59 del 30/11
    expect(() => exigirReversoDelDia(new Date('2026-11-20T15:00:00Z'), ahora)).toThrow(/Sólo se pueden reversar movimientos del día de hoy/);
  });

  it('después de las 8 p. m. sigue siendo el mismo día (el servidor está en UTC)', () => {
    const noche = new Date('2026-12-02T01:30:00Z'); // 9:30 p. m. del 01/12 en Venezuela
    expect(esDeDiaAnterior(new Date('2026-12-01T22:00:00Z'), noche)).toBe(false); // 6:00 p. m. del 01/12
  });
});
