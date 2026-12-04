// Los nombres de una cédula son los del CNE (observación del 04/12)

jest.mock('../cneService', () => ({
  consultarCne: jest.fn(async (_nac: string, cedula: string) =>
    cedula === '12345678'
      ? { nacionalidad: 'V', cedula, nombres: 'MARIA JOSE', apellidos: 'PEREZ DIAZ' }
      : null
  ),
}));

import { nombresNoCoincidenConCne } from '../nombresCedulaService';

describe('nombres contra el CNE', () => {
  it('acepta los nombres del CNE, con o sin segundo nombre y acentos', async () => {
    expect(await nombresNoCoincidenConCne('12345678', 'MARIA JOSE', 'PEREZ DIAZ')).toBeNull();
    expect(await nombresNoCoincidenConCne('12345678', 'María', 'Pérez')).toBeNull();
  });

  it('rechaza otros nombres para esa cédula', async () => {
    const motivo = await nombresNoCoincidenConCne('12345678', 'PEDRO', 'GOMEZ');
    expect(motivo).toMatch(/MARIA JOSE PEREZ DIAZ según el CNE/);
  });

  it('si el CNE no tiene la cédula no bloquea', async () => {
    expect(await nombresNoCoincidenConCne('87654321', 'PEDRO', 'GOMEZ')).toBeNull();
  });
});
