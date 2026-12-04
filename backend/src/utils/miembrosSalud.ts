/**
 * Tope de beneficiarios de un acuerdo de salud (pedido del 02/12): igual que
 * en Funeraria, máximo 8 beneficiarios por acuerdo (9 personas con el titular).
 *
 * Ocupa cupo quien tiene su renglón en el acuerdo sin retirar y está vivo y
 * activo. La fila del titular no cuenta. Quien falleció o fue retirado libera
 * su cupo.
 */
import type { Prisma } from '@prisma/client';

type Cliente = Prisma.TransactionClient;

export const MAX_BENEFICIARIOS_SALUD = 8;

/** Renglones de un acuerdo de salud que ocupan cupo ahora mismo */
export const whereOcupaCupoSalud = (numeroAcuerdo: string): Prisma.AcuerdoSaludWhereInput => ({
  numero_acuerdo: numeroAcuerdo,
  estado: { not: 'retirado' },
  beneficiario: { estado: 'activo' },
  // La fila del titular: sin parentesco propio y su ficha dice "titular"
  NOT: { parentesco: null, beneficiario: { parentesco: { equals: 'titular', mode: 'insensitive' } } },
});

export const contarActivosEnAcuerdoSalud = (cliente: Cliente, numeroAcuerdo: string) =>
  cliente.acuerdoSalud.count({ where: whereOcupaCupoSalud(numeroAcuerdo) });

export const mensajeLimiteSalud = (numeroAcuerdo: string, activos: number, nuevos = 1) =>
  `El acuerdo de salud ${numeroAcuerdo} admite máximo ${MAX_BENEFICIARIOS_SALUD} beneficiarios ` +
  `(${MAX_BENEFICIARIOS_SALUD + 1} personas incluyendo al titular): tiene ${activos} y quedan ` +
  `${Math.max(0, MAX_BENEFICIARIOS_SALUD - activos)} cupo(s)` +
  (nuevos > 1 ? ` para los ${nuevos} que se quieren agregar.` : '.') +
  ' Retire a alguno o abra otro acuerdo de salud.';
