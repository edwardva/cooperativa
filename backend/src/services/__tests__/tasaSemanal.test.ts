import { resolverTasaSemanal } from '../tasaCambioService';
import { prisma } from '../../lib/prisma';

jest.mock('../../lib/prisma', () => ({
  prisma: { parametroSistema: { findUnique: jest.fn() } },
}));

const parametros = (valores: Record<string, string>) =>
  (prisma.parametroSistema.findUnique as jest.Mock).mockImplementation(
    async ({ where }: { where: { clave: string } }) =>
      where.clave in valores ? { valor: valores[where.clave], updated_at: new Date('2026-12-14') } : null
  );

describe('resolverTasaSemanal', () => {
  it('usa la que escribió la cooperativa, aunque la del día sea otra', async () => {
    parametros({ TASA_SEMANAL_USD_BS: '935.10', TASA_CAMBIO_USD_BS: '939.56' });
    expect(await resolverTasaSemanal()).toMatchObject({ tasa: 935.1, configurada: true });
  });

  it.each<Record<string, string>>([{}, { TASA_SEMANAL_USD_BS: '0' }])('sin cargar, usa la del día y lo avisa', async (semanal) => {
    parametros({ ...semanal, TASA_CAMBIO_USD_BS: '939.56' });
    expect(await resolverTasaSemanal()).toEqual({ tasa: 939.56, configurada: false, actualizada_el: null });
  });

  it('si la base falla no cobra en silencio a otra tasa', async () => {
    (prisma.parametroSistema.findUnique as jest.Mock).mockRejectedValue(new Error('sin base'));
    await expect(resolverTasaSemanal()).rejects.toThrow('sin base');
  });
});
