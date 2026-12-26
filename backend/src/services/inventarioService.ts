// ============================================
// COOPERATIVA EL TRIUNFO - SERVICIO
// Inventario (22/12)
// ============================================
//
// La existencia de un artículo no se guarda en ninguna columna: es siempre lo
// comprado menos lo entregado. Así no hay un contador que se pueda descuadrar
// si una compra se modifica o una nota se elimina.
//
// Toda operación que cambia cantidades toma el mismo candado: dos notas de
// entrega a la vez no pueden leer la misma existencia y vender la última
// unidad dos veces.

import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { BadRequestError } from '../middleware/errorHandler';

type Tx = Prisma.TransactionClient;
type ClienteBD = Tx | typeof prisma;

/** Las compras y entregas se hacen de a una mientras se validan existencias */
export const bloquearInventario = (tx: Tx) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('inventario'))`;

export const redondear2 = (n: number) => Math.round(n * 100) / 100;

/**
 * RIF venezolano normalizado: letra, 8 dígitos y el dígito verificador
 * (J-12345678-9). Acepta lo que se escriba con o sin guiones ni espacios.
 */
export const normalizarRif = (texto: string): string => {
  const limpio = texto.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = limpio.match(/^([VEJGPC])(\d{8})(\d)$/);
  if (!m) {
    throw new BadRequestError('RIF inválido: debe ser una letra (V, E, J, G, P o C), 8 números y el dígito verificador. Ej.: J-12345678-9');
  }
  return `${m[1]}-${m[2]}-${m[3]}`;
};

/** Existencia de cada artículo pedido (o de todos): comprado − entregado */
export const existencias = async (db: ClienteBD, articuloIds?: number[]): Promise<Map<number, number>> => {
  if (articuloIds && articuloIds.length === 0) return new Map();
  const filtro = articuloIds ? Prisma.sql`WHERE a.id = ANY(${articuloIds})` : Prisma.empty;
  const filas = await db.$queryRaw<Array<{ id: number; existencia: number }>>`
    SELECT a.id,
      (COALESCE((SELECT SUM(cd.cantidad) FROM inventario_compras_detalle cd WHERE cd.articulo_id = a.id), 0)
       - COALESCE((SELECT SUM(ed.cantidad) FROM inventario_entregas_detalle ed WHERE ed.articulo_id = a.id), 0))::int AS existencia
    FROM inventario_articulos a
    ${filtro}`;
  return new Map(filas.map((f) => [f.id, Number(f.existencia)]));
};

/**
 * Después de cambiar una compra o una nota: ningún artículo puede quedar con
 * existencia negativa (se entregaría lo que no se compró).
 */
export const exigirExistenciasNoNegativas = async (tx: Tx, articuloIds: number[]): Promise<void> => {
  const ids = [...new Set(articuloIds)];
  if (ids.length === 0) return;
  const mapa = await existencias(tx, ids);
  const negativos = ids.filter((id) => (mapa.get(id) ?? 0) < 0);
  if (negativos.length === 0) return;
  const articulos = await tx.inventarioArticulo.findMany({
    where: { id: { in: negativos } },
    select: { id: true, codigo: true, descripcion: true },
  });
  const detalle = articulos
    .map((a) => `${a.codigo} ${a.descripcion} (faltarían ${Math.abs(mapa.get(a.id) ?? 0)})`)
    .join('; ');
  throw new BadRequestError(`No hay existencia suficiente: ${detalle}`);
};

export interface FilaReporteInventario {
  articulo_id: number;
  codigo: string;
  descripcion: string;
  categoria: string;
  anterior: number;
  entradas: number;
  salidas: number;
  existencia: number;
  costo_usd: number;
  costo_bs: number;
  subtotal_usd: number;
  subtotal_bs: number;
}

/**
 * Reporte de inventario entre dos fechas.
 *   Ant.      = lo que había antes de `desde`
 *   Entradas  = lo comprado en el rango
 *   Salidas   = lo entregado en el rango
 *   Exist.    = Ant. + Entradas − Salidas (lo que hay al cierre de `hasta`)
 * El costo es el de la última compra del artículo hasta `hasta`.
 * Salen los artículos con existencia o con movimiento en el rango.
 */
export const reporteInventario = async (desde: Date, hasta: Date, categoriaId?: number) => {
  const filtroCategoria = categoriaId ? Prisma.sql`AND a.categoria_id = ${categoriaId}` : Prisma.empty;
  const filas = await prisma.$queryRaw<
    Array<{
      id: number;
      codigo: string;
      descripcion: string;
      categoria: string;
      anterior: number;
      entradas: number;
      salidas: number;
      costo_usd: Prisma.Decimal | null;
      costo_bs: Prisma.Decimal | null;
    }>
  >`
    WITH mov AS (
      SELECT cd.articulo_id, c.fecha, cd.cantidad AS entrada, 0 AS salida
      FROM inventario_compras_detalle cd
      JOIN inventario_compras c ON c.id = cd.compra_id
      WHERE c.fecha <= ${hasta}::date
      UNION ALL
      SELECT ed.articulo_id, e.fecha, 0 AS entrada, ed.cantidad AS salida
      FROM inventario_entregas_detalle ed
      JOIN inventario_entregas e ON e.id = ed.entrega_id
      WHERE e.fecha <= ${hasta}::date
    ),
    agg AS (
      SELECT articulo_id,
        SUM(CASE WHEN fecha < ${desde}::date THEN entrada - salida ELSE 0 END)::int AS anterior,
        SUM(CASE WHEN fecha >= ${desde}::date THEN entrada ELSE 0 END)::int AS entradas,
        SUM(CASE WHEN fecha >= ${desde}::date THEN salida ELSE 0 END)::int AS salidas
      FROM mov
      GROUP BY articulo_id
    ),
    costo AS (
      SELECT DISTINCT ON (cd.articulo_id) cd.articulo_id, cd.precio_usd, cd.precio_bs
      FROM inventario_compras_detalle cd
      JOIN inventario_compras c ON c.id = cd.compra_id
      WHERE c.fecha <= ${hasta}::date
      ORDER BY cd.articulo_id, c.fecha DESC, c.id DESC
    )
    SELECT a.id, a.codigo, a.descripcion, cat.descripcion AS categoria,
      agg.anterior, agg.entradas, agg.salidas,
      costo.precio_usd AS costo_usd, costo.precio_bs AS costo_bs
    FROM agg
    JOIN inventario_articulos a ON a.id = agg.articulo_id
    JOIN inventario_categorias cat ON cat.id = a.categoria_id
    LEFT JOIN costo ON costo.articulo_id = a.id
    WHERE TRUE ${filtroCategoria}
    ORDER BY a.codigo`;

  const lineas: FilaReporteInventario[] = filas
    .map((f) => {
      const anterior = Number(f.anterior);
      const entradas = Number(f.entradas);
      const salidas = Number(f.salidas);
      const existencia = anterior + entradas - salidas;
      const costoUsd = Number(f.costo_usd ?? 0);
      const costoBs = Number(f.costo_bs ?? 0);
      return {
        articulo_id: f.id,
        codigo: f.codigo,
        descripcion: f.descripcion,
        categoria: f.categoria,
        anterior,
        entradas,
        salidas,
        existencia,
        costo_usd: costoUsd,
        costo_bs: costoBs,
        subtotal_usd: redondear2(existencia * costoUsd),
        subtotal_bs: redondear2(existencia * costoBs),
      };
    })
    .filter((l) => l.existencia !== 0 || l.entradas > 0 || l.salidas > 0);

  return {
    lineas,
    total_usd: redondear2(lineas.reduce((s, l) => s + l.subtotal_usd, 0)),
    total_bs: redondear2(lineas.reduce((s, l) => s + l.subtotal_bs, 0)),
  };
};
