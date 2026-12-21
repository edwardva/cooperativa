import { unirTrabajadores } from '../listadoTrabajadoresService';

const f = (id: number, persona_id: number, nombre: string, estado = 'activo') => ({ id, persona_id, nombre, estado });
const t = (id: number, persona_id: number | null, nombre: string, estado = 'activo', cedula = `${id}`) => ({
  id, persona_id, nombre, estado, cedula,
});
const claves = (l: ReturnType<typeof unirTrabajadores>) => l.map((x) => `${x.origen}${x.id}`);

describe('unirTrabajadores', () => {
  it('mezcla los dos por apellido, sin importar acentos', () => {
    expect(claves(unirTrabajadores([f(1, 1, 'Pérez Ana'), f(2, 2, 'ALVAREZ LUIS')], [t(9, 3, 'Mora Eva'), t(8, 4, 'Álvarez Rosa')]))).toEqual([
      'feria2', 'triunfo8', 'triunfo9', 'feria1',
    ]);
  });
  it('quien es las dos cosas sale una sola vez, con su expediente de feria', () => {
    expect(claves(unirTrabajadores([f(1, 1, 'A')], [t(9, 1, 'A')]))).toEqual(['feria1']);
  });
  it('el expediente de feria retirado no tapa al que sigue en El Triunfo', () => {
    expect(claves(unirTrabajadores([f(1, 1, 'A', 'retirado')], [t(9, 1, 'A')]))).toEqual(['feria1', 'triunfo9']);
  });
  it('dos expedientes de socio marcados son una persona: queda el activo', () => {
    expect(claves(unirTrabajadores([], [t(8, 1, 'A', 'retirado'), t(9, 1, 'A')]))).toEqual(['triunfo9']);
    expect(claves(unirTrabajadores([], [t(8, null, 'A', 'activo', '55'), t(9, null, 'A', 'retirado', '55')]))).toEqual(['triunfo8']);
  });
});
