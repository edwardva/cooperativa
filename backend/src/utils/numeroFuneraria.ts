/**
 * Número de los acuerdos de funeraria (27/12).
 *
 * Al crearlo se propone "expediente-N", donde N es la cantidad de acuerdos que
 * ya tiene el socio: 110867-0, 110867-1... Cuando se agrega el código sociales,
 * ese código ES el número del acuerdo y reemplaza al propuesto. Si el acuerdo
 * fue traspasado, el número es el código con "-T": 15392-T.
 */
import type { Prisma } from '@prisma/client';

/** "expediente-N" libre a partir de `desde` */
export function primerNumeroLibre(codigoSocio: string, usados: ReadonlySet<string>, desde = 0): string {
  let n = desde;
  while (usados.has(`${codigoSocio}-${n}`)) n++;
  return `${codigoSocio}-${n}`;
}

async function numerosUsados(cliente: Prisma.TransactionClient, codigoSocio: string): Promise<Set<string>> {
  const existentes = await cliente.acuerdoFuneraria.findMany({
    where: { numero_acuerdo: { startsWith: `${codigoSocio}-` } },
    select: { numero_acuerdo: true },
  });
  return new Set(existentes.map((a) => a.numero_acuerdo!));
}

/**
 * Número propuesto para un acuerdo nuevo. Cuenta también los acuerdos que ya
 * tienen código sociales: su "expediente-N" quedó libre pero no se repite.
 */
export async function sugerirNumeroFuneraria(cliente: Prisma.TransactionClient, codigoSocio: string): Promise<string> {
  const cantidad = await cliente.acuerdoFuneraria.count({
    where: { beneficiario: { socio: { codigo_socio: codigoSocio } } },
  });
  return primerNumeroLibre(codigoSocio, await numerosUsados(cliente, codigoSocio), cantidad);
}

const SUFIJO_TRASPASO = /-T\d*$/i;

/** Código sin el "-T" de un traspaso, para no repetirlo (15392-T-T) */
export const codigoSinTraspaso = (codigo: string): string => codigo.replace(SUFIJO_TRASPASO, '');

/** Número de un acuerdo con código sociales */
export function numeroDeCodigo(codigo: string, traspasado: boolean): string {
  return traspasado && !SUFIJO_TRASPASO.test(codigo) ? `${codigo}-T` : codigo;
}

/**
 * El acuerdo cambió de titular y el traspaso sigue vigente. Los traspasos
 * anteriores al 02/12 no quedaron en la tabla: se reconocen por el "-T".
 */
export async function esTraspasado(
  cliente: Prisma.TransactionClient,
  acuerdo: { id: number; numero_acuerdo: string | null }
): Promise<boolean> {
  if (acuerdo.numero_acuerdo && SUFIJO_TRASPASO.test(acuerdo.numero_acuerdo)) return true;
  const traspasos = await cliente.traspasoAcuerdo.count({
    where: { modulo: 'funeraria', acuerdo_funeraria_id: acuerdo.id, revertido_at: null },
  });
  return traspasos > 0;
}

/** El número que tiene el acuerdo viene de su código sociales (también traspasado: código-T, -T2...) */
export function numeroVieneDelCodigo(numero: string | null, codigo: string | null): boolean {
  if (!numero || !codigo) return false;
  const n = numero.toUpperCase();
  const c = codigo.toUpperCase();
  return n === c || (n.startsWith(`${c}-T`) && /^\d*$/.test(n.slice(c.length + 2)));
}

/**
 * Número que le toca al acuerdo al guardar su código sociales. Con código, el
 * código (con "-T" si fue traspasado); al quitarlo, vuelve a un "expediente-N" libre.
 */
export async function numeroSegunCodigo(
  cliente: Prisma.TransactionClient,
  acuerdo: { id: number; numero_acuerdo: string | null; codigo_social: string | null },
  codigoNuevo: string | null,
  codigoSocio: string
): Promise<string | null> {
  if (codigoNuevo) return numeroDeCodigo(codigoNuevo, await esTraspasado(cliente, acuerdo));
  if (acuerdo.numero_acuerdo && !numeroVieneDelCodigo(acuerdo.numero_acuerdo, acuerdo.codigo_social)) {
    return acuerdo.numero_acuerdo;
  }
  return primerNumeroLibre(codigoSocio, await numerosUsados(cliente, codigoSocio));
}
