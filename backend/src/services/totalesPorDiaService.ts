// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Lo recibido cada día, por servicio
// ============================================
//
// Pedido del 20/12: buscar unas fechas y ver, día por día, cuánto entró por
// funeraria, salud, ahorro y préstamos, para cotejarlo con lo recibido.

import { redondear } from './cobroSemanalService';

export interface MovimientoDelReporte {
  fecha: Date;
  servicio: string;
  tipo: 'cobro' | 'deposito' | 'retiro' | 'abono';
  colecta_id: number | null;
  codigo_socio: string;
  monto_bs: number;
  monto_usd: number;
}

interface Monto {
  bs: number;
  usd: number;
}

export interface TotalesDia {
  /** AAAA-MM-DD, el día de Venezuela */
  fecha: string;
  funeraria: Monto;
  salud: Monto;
  ahorro: Monto;
  prestamo: Monto;
  /** Lo que entró por los cuatro servicios */
  recibido: Monto;
  /** Retiros de ahorro: salen de la caja. En negativo */
  retiros: Monto;
  /** Recibido menos retiros */
  neto: Monto;
  /** Una colecta con tres servicios es una operación */
  operaciones: number;
  personas: number;
}

const DIA = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit' });

const cero = (): Monto => ({ bs: 0, usd: 0 });
const sumar = (a: Monto, m: { monto_bs: number; monto_usd: number }) => {
  a.bs = redondear(a.bs + m.monto_bs);
  a.usd = redondear(a.usd + m.monto_usd);
};

/** Un renglón por día con movimientos, del primero al último */
export const totalesPorDia = (filas: MovimientoDelReporte[]): TotalesDia[] => {
  const dias = new Map<string, { t: TotalesDia; personas: Set<string>; colectas: Set<number>; sueltos: number }>();
  for (const f of filas) {
    const fecha = DIA.format(f.fecha);
    let d = dias.get(fecha);
    if (!d) {
      d = {
        t: {
          fecha,
          funeraria: cero(), salud: cero(), ahorro: cero(), prestamo: cero(),
          recibido: cero(), retiros: cero(), neto: cero(),
          operaciones: 0, personas: 0,
        },
        personas: new Set(), colectas: new Set(), sueltos: 0,
      };
      dias.set(fecha, d);
    }
    if (f.tipo === 'retiro') {
      sumar(d.t.retiros, f);
    } else {
      if (f.servicio === 'funeraria' || f.servicio === 'salud' || f.servicio === 'ahorro' || f.servicio === 'prestamo') {
        sumar(d.t[f.servicio], f);
      }
      sumar(d.t.recibido, f);
    }
    sumar(d.t.neto, f);
    d.personas.add(f.codigo_socio);
    if (f.colecta_id === null) d.sueltos++;
    else d.colectas.add(f.colecta_id);
  }
  return [...dias.values()]
    .map((d) => ({ ...d.t, personas: d.personas.size, operaciones: d.colectas.size + d.sueltos }))
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
};
