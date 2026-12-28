import { numeroSegunCodigo, numeroVieneDelCodigo, primerNumeroLibre, sugerirNumeroFuneraria } from '../numeroFuneraria';

const cliente = (numeros: string[], cantidad = 0, traspasos = 0) =>
  ({
    acuerdoFuneraria: {
      findMany: async () => numeros.map((numero_acuerdo) => ({ numero_acuerdo })),
      count: async () => cantidad,
    },
    traspasoAcuerdo: { count: async () => traspasos },
  }) as never;

describe('número de acuerdo de funeraria', () => {
  it('propone el primer expediente-N libre', () => {
    expect(primerNumeroLibre('110867', new Set())).toBe('110867-0');
    expect(primerNumeroLibre('110867', new Set(['110867-0']))).toBe('110867-1');
  });

  it('el correlativo cuenta los acuerdos que ya tienen código sociales', async () => {
    expect(await sugerirNumeroFuneraria(cliente([], 1), '110867')).toBe('110867-1');
    expect(await sugerirNumeroFuneraria(cliente(['110867-1'], 1), '110867')).toBe('110867-2');
  });

  it('el código sociales reemplaza al número propuesto', async () => {
    const acuerdo = { id: 1, numero_acuerdo: '110867-0', codigo_social: null };
    expect(await numeroSegunCodigo(cliente([]), acuerdo, 'SO-1', '110867')).toBe('SO-1');
  });

  it('al quitar el código vuelve a expediente-N; si el número no venía del código, no cambia', async () => {
    const conCodigo = { id: 1, numero_acuerdo: 'SO-1', codigo_social: 'SO-1' };
    expect(await numeroSegunCodigo(cliente(['110867-0']), conCodigo, null, '110867')).toBe('110867-1');
    const sinCodigo = { id: 1, numero_acuerdo: '110867-5', codigo_social: null };
    expect(await numeroSegunCodigo(cliente([]), sinCodigo, null, '110867')).toBe('110867-5');
  });

  it('en un acuerdo traspasado el número es el código con -T, una sola vez', async () => {
    const conT = { id: 1, numero_acuerdo: '104586-T', codigo_social: null };
    expect(await numeroSegunCodigo(cliente([]), conT, '15392', '1')).toBe('15392-T');
    expect(await numeroSegunCodigo(cliente([]), conT, '15392-T', '1')).toBe('15392-T');
    const sinT = { id: 1, numero_acuerdo: '104586-0', codigo_social: null };
    expect(await numeroSegunCodigo(cliente([], 0, 1), sinT, '15392', '1')).toBe('15392-T');
  });

  it('reconoce el código en un acuerdo traspasado', () => {
    expect(numeroVieneDelCodigo('SO-1-T', 'SO-1')).toBe(true);
    expect(numeroVieneDelCodigo('SO-1-T2', 'SO-1')).toBe(true);
    expect(numeroVieneDelCodigo('SO-12', 'SO-1')).toBe(false);
  });
});
