import { serviciosDelSocio } from '../consultaServiciosService';

jest.mock('../../lib/prisma', () => ({
  prisma: { parametroSistema: { findMany: jest.fn().mockResolvedValue([]) } },
}));

const HOY = { ano: 2026, semana: 51 };

const ficha = (nombre: string, parentesco = 'Hijo', estado = 'activo') => ({
  cedula: `V${nombre}`, nombre, apellido: 'PEREZ', parentesco, estado,
});

const fila = (id: number, semana: number, beneficiario: unknown, extra: Record<string, unknown> = {}) => ({
  id, numero_acuerdo: '100-0', parentesco: null, estado: 'activo', ano_pagado_hasta: 2026, semana_pagada_hasta: semana,
  fecha_ultimo_pago: null, semanas_sin_pago: 0, fecha_inicio: new Date('2020-01-01'), beneficiario, ...extra,
});

const db = (salud: unknown[], funeraria: unknown[] = []) =>
  ({
    socio: { findUnique: jest.fn().mockResolvedValue({ id: 1, codigo_socio: '100' }) },
    acuerdoSalud: {
      findMany: jest.fn().mockResolvedValueOnce([{ id: 1, numero_acuerdo: '100-0' }]).mockResolvedValueOnce(salud),
    },
    acuerdoFuneraria: { findMany: jest.fn().mockResolvedValue(funeraria) },
  }) as never;

describe('serviciosDelSocio', () => {
  it('salud: un acuerdo por grupo, con la semana de la persona vigente más atrasada', async () => {
    const r = await serviciosDelSocio(
      db([
        fila(1, 49, ficha('HIJA')),
        fila(2, 10, ficha('EX'), { estado: 'retirado' }),
        fila(3, 52, ficha('ANA', 'titular')),
        fila(4, 52, ficha('LUIS', 'titular'), { parentesco: 'Hermano' }),
      ]),
      1,
      HOY
    );
    expect(r.salud).toHaveLength(1);
    const [a] = r.salud;
    // La retirada (S10) no cuenta; la hija (S49) sí
    expect(a!.pagado_hasta).toMatchObject({ texto: 'S49/2026', fecha: '2026-12-06', semanas_pendientes: 2 });
    expect(a!.personas.map((p) => [p.nombre, p.es_titular, p.estado])).toEqual([
      ['PEREZ ANA', true, 'activo'],
      ['PEREZ HIJA', false, 'activo'],
      ['PEREZ LUIS', false, 'activo'],
      ['PEREZ EX', false, 'retirado'],
    ]);
  });

  it('funeraria: quien salió y volvió aparece una vez, y el fallecido como tal', async () => {
    const r = await serviciosDelSocio(
      db([], [
        {
          ...fila(9, 52, ficha('ANA', 'titular')),
          beneficiario_id: 1,
          miembros: [
            { beneficiario_id: 2, fecha_retiro: new Date('2026-01-01'), beneficiario: ficha('HIJA') },
            { beneficiario_id: 2, fecha_retiro: null, beneficiario: ficha('HIJA') },
            { beneficiario_id: 3, fecha_retiro: null, beneficiario: ficha('PEDRO', 'Padre', 'fallecido') },
          ],
        },
      ]),
      1,
      HOY
    );
    const [a] = r.funeraria;
    expect(a!.pagado_hasta).toMatchObject({ texto: 'S52/2026', semanas_pendientes: 0, semanas_adelantadas: 1 });
    expect(a!.personas.map((p) => [p.nombre, p.estado])).toEqual([
      ['PEREZ ANA', 'activo'],
      ['PEREZ HIJA', 'activo'],
      ['PEREZ PEDRO', 'fallecido'],
    ]);
  });
});
