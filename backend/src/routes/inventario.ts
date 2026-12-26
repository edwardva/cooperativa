// ============================================
// COOPERATIVA EL TRIUNFO - RUTAS
// Inventario (22/12): categorías, artículos, proveedores, compras,
// notas de entrega y reportes
// ============================================

import { Router, type Request, type Response, type NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticate } from '../middleware/authenticate';
import { authorize } from '../middleware/authorize';
import { BadRequestError, ConflictError, NotFoundError } from '../middleware/errorHandler';
import { registrarAuditoria } from '../services/auditoriaService';
import { resolverTasa } from '../services/tasaCambioService';
import { idsSociosPorTexto } from '../services/busquedaSociosService';
import { fechaDia, hoyDia, textoDia } from '../utils/fechaDia';
import {
  bloquearInventario,
  exigirExistenciasNoNegativas,
  existencias,
  normalizarRif,
  redondear2,
  reporteInventario,
} from '../services/inventarioService';

const router = Router();
router.use(authenticate);

const MODULO = 'inventario';

// ------------------------------------------------------------------ Utilidades

const cuerpo = <T extends z.ZodTypeAny>(schema: T, req: Request): z.infer<T> => {
  const r = schema.safeParse(req.body);
  if (!r.success) {
    const e = r.error.errors[0];
    const campo = e?.path.filter((p) => typeof p === 'string').pop();
    throw new BadRequestError(e ? `${campo ? `${String(campo)}: ` : ''}${e.message}` : 'Datos inválidos');
  }
  return r.data;
};

const idDe = (req: Request, nombre = 'id'): number => {
  const id = Number(req.params[nombre]);
  if (!Number.isInteger(id) || id <= 0) throw new BadRequestError('Identificador inválido');
  return id;
};

/** Un índice único que choca (dos usuarios a la vez) se explica, no es un 500 */
const conflictoSiDuplicado = (error: unknown, mensaje: string): unknown =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' ? new ConflictError(mensaje) : error;

/** Texto en mayúsculas, sin espacios de sobra (como el resto de los formularios) */
const textoMayus = (min: number, max: number, mensaje: string) =>
  z
    .string({ required_error: mensaje, invalid_type_error: mensaje })
    .transform((t) => t.trim().replace(/\s+/g, ' ').toUpperCase())
    .pipe(z.string().min(min, mensaje).max(max, `Máximo ${max} caracteres`));

const textoOpcional = (max: number) =>
  z
    .string()
    .max(max, `Máximo ${max} caracteres`)
    .optional()
    .nullable()
    .transform((t) => (t ? t.trim().toUpperCase() || null : null));

/** Fecha AAAA-MM-DD que no puede ser futura */
const fechaNoFutura = (texto: string, campo: string): Date => {
  const f = fechaDia(texto, campo);
  if (f.getTime() > hoyDia().getTime()) throw new BadRequestError(`${campo}: no puede ser posterior a hoy`);
  return f;
};

/** Rango desde/hasta de los listados y reportes */
const rangoFechas = (req: Request, obligatorio: boolean): { desde?: Date; hasta?: Date } => {
  const d = typeof req.query.desde === 'string' && req.query.desde ? req.query.desde : undefined;
  const h = typeof req.query.hasta === 'string' && req.query.hasta ? req.query.hasta : undefined;
  if (obligatorio && (!d || !h)) throw new BadRequestError('Indique las fechas Desde y Hasta');
  const desde = d ? fechaDia(d, 'Desde') : undefined;
  const hasta = h ? fechaDia(h, 'Hasta') : undefined;
  if (desde && hasta && desde.getTime() > hasta.getTime()) {
    throw new BadRequestError('La fecha Desde no puede ser posterior a Hasta');
  }
  return { desde, hasta };
};

const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** La tasa del día, para proponerla en compras y notas */
router.get('/tasa', authorize(MODULO, 'read'), async (_req, res: Response, next: NextFunction) => {
  try {
    const { tasa, origen } = await resolverTasa();
    res.json({ success: true, data: { tasa, origen } });
  } catch (error) {
    next(error);
  }
});

// ------------------------------------------------------------------ Categorías

const categoriaSchema = z.object({
  codigo: z
    .string({ required_error: 'Escriba el Id de la categoría' })
    .transform((t) => t.trim().toUpperCase())
    .pipe(z.string().regex(/^[0-9A-Z]{1,10}$/, 'El Id lleva sólo letras y números, hasta 10')),
  descripcion: textoMayus(2, 100, 'Escriba la descripción de la categoría'),
});

router.get('/categorias', authorize(MODULO, 'read'), async (_req, res: Response, next: NextFunction) => {
  try {
    const categorias = await prisma.inventarioCategoria.findMany({
      orderBy: { codigo: 'asc' },
      include: { _count: { select: { articulos: true } } },
    });
    res.json({ success: true, data: categorias });
  } catch (error) {
    next(error);
  }
});

const MENSAJE_CATEGORIA_REPETIDA = 'Ya existe una categoría con ese Id o esa descripción';

router.post('/categorias', authorize(MODULO, 'create'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const d = cuerpo(categoriaSchema, req);
    const otra = await prisma.inventarioCategoria.findFirst({
      where: { OR: [{ codigo: d.codigo }, { descripcion: { equals: d.descripcion, mode: 'insensitive' } }] },
    });
    if (otra) throw new BadRequestError(`${MENSAJE_CATEGORIA_REPETIDA}: ${otra.codigo} ${otra.descripcion}`);
    const c = await prisma.$transaction(async (tx) => {
      const creada = await tx.inventarioCategoria.create({ data: d });
      await registrarAuditoria(tx, { req, accion: 'CREAR', modulo: 'inventario_categorias', registro_id: creada.id, despues: creada });
      return creada;
    });
    res.status(201).json({ success: true, data: c });
  } catch (error) {
    next(conflictoSiDuplicado(error, MENSAJE_CATEGORIA_REPETIDA));
  }
});

router.put('/categorias/:id', authorize(MODULO, 'update'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = idDe(req);
    const d = cuerpo(categoriaSchema, req);
    const previo = await prisma.inventarioCategoria.findUnique({ where: { id } });
    if (!previo) throw new NotFoundError('Categoría no encontrada');
    const otra = await prisma.inventarioCategoria.findFirst({
      where: {
        id: { not: id },
        OR: [{ codigo: d.codigo }, { descripcion: { equals: d.descripcion, mode: 'insensitive' } }],
      },
    });
    if (otra) throw new BadRequestError(`${MENSAJE_CATEGORIA_REPETIDA}: ${otra.codigo} ${otra.descripcion}`);
    const c = await prisma.$transaction(async (tx) => {
      const actualizada = await tx.inventarioCategoria.update({ where: { id }, data: d });
      await registrarAuditoria(tx, { req, accion: 'ACTUALIZAR', modulo: 'inventario_categorias', registro_id: id, antes: previo, despues: actualizada });
      return actualizada;
    });
    res.json({ success: true, data: c });
  } catch (error) {
    next(conflictoSiDuplicado(error, MENSAJE_CATEGORIA_REPETIDA));
  }
});

router.delete('/categorias/:id', authorize(MODULO, 'delete'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = idDe(req);
    const previo = await prisma.inventarioCategoria.findUnique({
      where: { id },
      include: { _count: { select: { articulos: true } } },
    });
    if (!previo) throw new NotFoundError('Categoría no encontrada');
    if (previo._count.articulos > 0) {
      throw new BadRequestError(
        `La categoría ${previo.descripcion} tiene ${previo._count.articulos} artículo(s): cámbielos de categoría antes de eliminarla`
      );
    }
    await prisma.$transaction(async (tx) => {
      await tx.inventarioCategoria.delete({ where: { id } });
      await registrarAuditoria(tx, { req, accion: 'ELIMINAR', modulo: 'inventario_categorias', registro_id: id, antes: previo });
    });
    res.json({ success: true, data: { id } });
  } catch (error) {
    next(error);
  }
});

// ------------------------------------------------------------------- Artículos

const articuloSchema = z.object({
  codigo: z
    .string({ required_error: 'Escriba el código del artículo' })
    .transform((t) => t.trim().toUpperCase())
    .pipe(z.string().regex(/^[0-9A-Z][0-9A-Z\-_./]{0,29}$/, 'El código lleva letras, números, guion o punto, hasta 30')),
  descripcion: textoMayus(2, 150, 'Escriba la descripción del artículo'),
  precio_venta_usd: z
    .number({ required_error: 'Indique el precio de venta', invalid_type_error: 'El precio de venta debe ser un número' })
    .min(0, 'El precio de venta no puede ser negativo')
    .max(9_999_999_999, 'Precio de venta fuera de rango'),
  categoria_id: z.number({ required_error: 'Elija la categoría', invalid_type_error: 'Elija la categoría' }).int().positive('Elija la categoría'),
  activo: z.boolean().optional(),
});

const MENSAJE_ARTICULO_REPETIDO = 'Ya existe un artículo con ese código';

router.get('/articulos', authorize(MODULO, 'read'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = texto(req.query.q);
    const categoriaId = Number(req.query.categoria_id) || undefined;
    const incluirInactivos = req.query.inactivos === '1';
    const articulos = await prisma.inventarioArticulo.findMany({
      where: {
        ...(incluirInactivos ? {} : { activo: true }),
        ...(categoriaId ? { categoria_id: categoriaId } : {}),
        ...(q
          ? {
              OR: [
                { codigo: { contains: q, mode: 'insensitive' } },
                { descripcion: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      // Primero el último artículo registrado
      orderBy: { id: 'desc' },
      include: { categoria: { select: { id: true, codigo: true, descripcion: true } } },
    });
    const stock = await existencias(prisma, articulos.map((a) => a.id));
    res.json({ success: true, data: articulos.map((a) => ({ ...a, existencia: stock.get(a.id) ?? 0 })) });
  } catch (error) {
    next(error);
  }
});

const exigirCategoria = async (categoriaId: number) => {
  const c = await prisma.inventarioCategoria.findUnique({ where: { id: categoriaId } });
  if (!c) throw new BadRequestError('La categoría elegida no existe');
};

router.post('/articulos', authorize(MODULO, 'create'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const d = cuerpo(articuloSchema, req);
    await exigirCategoria(d.categoria_id);
    const otro = await prisma.inventarioArticulo.findUnique({ where: { codigo: d.codigo } });
    if (otro) throw new BadRequestError(`${MENSAJE_ARTICULO_REPETIDO}: ${otro.descripcion}`);
    const a = await prisma.$transaction(async (tx) => {
      const creado = await tx.inventarioArticulo.create({
        data: { ...d, precio_venta_usd: redondear2(d.precio_venta_usd), activo: d.activo ?? true },
      });
      await registrarAuditoria(tx, { req, accion: 'CREAR', modulo: 'inventario_articulos', registro_id: creado.id, despues: creado });
      return creado;
    });
    res.status(201).json({ success: true, data: a });
  } catch (error) {
    next(conflictoSiDuplicado(error, MENSAJE_ARTICULO_REPETIDO));
  }
});

router.put('/articulos/:id', authorize(MODULO, 'update'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = idDe(req);
    const d = cuerpo(articuloSchema, req);
    const previo = await prisma.inventarioArticulo.findUnique({ where: { id } });
    if (!previo) throw new NotFoundError('Artículo no encontrado');
    await exigirCategoria(d.categoria_id);
    const otro = await prisma.inventarioArticulo.findFirst({ where: { codigo: d.codigo, id: { not: id } } });
    if (otro) throw new BadRequestError(`${MENSAJE_ARTICULO_REPETIDO}: ${otro.descripcion}`);
    const a = await prisma.$transaction(async (tx) => {
      const actualizado = await tx.inventarioArticulo.update({
        where: { id },
        data: { ...d, precio_venta_usd: redondear2(d.precio_venta_usd), activo: d.activo ?? previo.activo },
      });
      await registrarAuditoria(tx, { req, accion: 'ACTUALIZAR', modulo: 'inventario_articulos', registro_id: id, antes: previo, despues: actualizado });
      return actualizado;
    });
    res.json({ success: true, data: a });
  } catch (error) {
    next(conflictoSiDuplicado(error, MENSAJE_ARTICULO_REPETIDO));
  }
});

/**
 * Sin compras ni entregas se borra. Con movimientos se desactiva: su
 * historial tiene que seguir saliendo en compras, notas y reportes.
 */
router.delete('/articulos/:id', authorize(MODULO, 'delete'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = idDe(req);
    const previo = await prisma.inventarioArticulo.findUnique({
      where: { id },
      include: { _count: { select: { compras_detalle: true, entregas_detalle: true } } },
    });
    if (!previo) throw new NotFoundError('Artículo no encontrado');
    const conMovimientos = previo._count.compras_detalle + previo._count.entregas_detalle > 0;
    if (conMovimientos) {
      const stock = (await existencias(prisma, [id])).get(id) ?? 0;
      if (stock > 0) {
        throw new BadRequestError(
          `El artículo ${previo.codigo} todavía tiene ${stock} unidad(es) en existencia: no se puede eliminar`
        );
      }
    }
    const { _count, ...antes } = previo;
    await prisma.$transaction(async (tx) => {
      if (conMovimientos) await tx.inventarioArticulo.update({ where: { id }, data: { activo: false } });
      else await tx.inventarioArticulo.delete({ where: { id } });
      await registrarAuditoria(tx, {
        req,
        accion: conMovimientos ? 'DESACTIVAR' : 'ELIMINAR',
        modulo: 'inventario_articulos',
        registro_id: id,
        antes,
      });
    });
    res.json({ success: true, data: { id, desactivado: conMovimientos } });
  } catch (error) {
    next(error);
  }
});

// ----------------------------------------------------------------- Proveedores

const proveedorSchema = z.object({
  rif: z.string({ required_error: 'Escriba el RIF' }).min(1, 'Escriba el RIF').max(20),
  razon_social: textoMayus(2, 150, 'Escriba la razón social'),
  direccion: textoOpcional(500),
  telefono: z
    .string()
    .max(100, 'Máximo 100 caracteres')
    .regex(/^[0-9+()\-\s/]*$/, 'El teléfono lleva sólo números, espacios, guiones o una barra entre dos números')
    .optional()
    .nullable()
    .transform((t) => (t ? t.trim() || null : null)),
});

const MENSAJE_RIF_REPETIDO = 'Ya existe un proveedor con ese RIF';

router.get('/proveedores', authorize(MODULO, 'read'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = texto(req.query.q);
    // El RIF se guarda con guiones (J-12345678-9): se busca también sin ellos
    const digitos = q.replace(/\D/g, '');
    const proveedores = await prisma.inventarioProveedor.findMany({
      where: q
        ? {
            OR: [
              { razon_social: { contains: q, mode: 'insensitive' } },
              { rif: { contains: q, mode: 'insensitive' } },
              ...(digitos.length >= 4 ? [{ rif: { contains: digitos.slice(0, 8) } }] : []),
            ],
          }
        : {},
      // Primero el último proveedor registrado
      orderBy: { id: 'desc' },
      include: { _count: { select: { compras: true } } },
    });
    res.json({ success: true, data: proveedores });
  } catch (error) {
    next(error);
  }
});

router.post('/proveedores', authorize(MODULO, 'create'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const d = cuerpo(proveedorSchema, req);
    const rif = normalizarRif(d.rif);
    const otro = await prisma.inventarioProveedor.findUnique({ where: { rif } });
    if (otro) throw new BadRequestError(`${MENSAJE_RIF_REPETIDO}: ${otro.razon_social}`);
    const p = await prisma.$transaction(async (tx) => {
      const creado = await tx.inventarioProveedor.create({ data: { ...d, rif } });
      await registrarAuditoria(tx, { req, accion: 'CREAR', modulo: 'inventario_proveedores', registro_id: creado.id, despues: creado });
      return creado;
    });
    res.status(201).json({ success: true, data: p });
  } catch (error) {
    next(conflictoSiDuplicado(error, MENSAJE_RIF_REPETIDO));
  }
});

router.put('/proveedores/:id', authorize(MODULO, 'update'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = idDe(req);
    const d = cuerpo(proveedorSchema, req);
    const rif = normalizarRif(d.rif);
    const previo = await prisma.inventarioProveedor.findUnique({ where: { id } });
    if (!previo) throw new NotFoundError('Proveedor no encontrado');
    const otro = await prisma.inventarioProveedor.findFirst({ where: { rif, id: { not: id } } });
    if (otro) throw new BadRequestError(`${MENSAJE_RIF_REPETIDO}: ${otro.razon_social}`);
    const p = await prisma.$transaction(async (tx) => {
      const actualizado = await tx.inventarioProveedor.update({ where: { id }, data: { ...d, rif } });
      await registrarAuditoria(tx, { req, accion: 'ACTUALIZAR', modulo: 'inventario_proveedores', registro_id: id, antes: previo, despues: actualizado });
      return actualizado;
    });
    res.json({ success: true, data: p });
  } catch (error) {
    next(conflictoSiDuplicado(error, MENSAJE_RIF_REPETIDO));
  }
});

router.delete('/proveedores/:id', authorize(MODULO, 'delete'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = idDe(req);
    const previo = await prisma.inventarioProveedor.findUnique({
      where: { id },
      include: { _count: { select: { compras: true } } },
    });
    if (!previo) throw new NotFoundError('Proveedor no encontrado');
    if (previo._count.compras > 0) {
      throw new BadRequestError(
        `El proveedor ${previo.razon_social} tiene ${previo._count.compras} compra(s) registrada(s): no se puede eliminar`
      );
    }
    const { _count, ...antes } = previo;
    await prisma.$transaction(async (tx) => {
      await tx.inventarioProveedor.delete({ where: { id } });
      await registrarAuditoria(tx, { req, accion: 'ELIMINAR', modulo: 'inventario_proveedores', registro_id: id, antes });
    });
    res.json({ success: true, data: { id } });
  } catch (error) {
    next(error);
  }
});

// --------------------------------------------------------------------- Compras

const itemCompraSchema = z.object({
  articulo_id: z.number().int().positive('Elija el artículo'),
  cantidad: z
    .number({ invalid_type_error: 'La cantidad debe ser un número' })
    .int('La cantidad va en unidades enteras')
    .positive('La cantidad debe ser mayor que cero')
    .max(1_000_000, 'Cantidad fuera de rango'),
  precio_usd: z.number({ invalid_type_error: 'El precio en divisas debe ser un número' }).min(0, 'El precio no puede ser negativo').max(9_999_999_999),
  precio_bs: z.number({ invalid_type_error: 'El precio en bolívares debe ser un número' }).min(0, 'El precio no puede ser negativo').max(999_999_999_999).optional().nullable(),
});

const compraSchema = z.object({
  numero_factura: z
    .string({ required_error: 'Escriba el número de factura' })
    .transform((t) => t.trim().toUpperCase())
    .pipe(z.string().regex(/^[0-9A-Z][0-9A-Z\-/]{0,29}$/, 'El número de factura lleva letras, números o guion, hasta 30')),
  fecha: z.string({ required_error: 'Indique la fecha' }),
  proveedor_id: z.number({ required_error: 'Elija el proveedor', invalid_type_error: 'Elija el proveedor' }).int().positive('Elija el proveedor'),
  tipo_compra: z.enum(['fiscal', 'no_fiscal'], { errorMap: () => ({ message: 'Tipo de compra: 00 Fiscal o 01 No fiscal' }) }),
  tasa_cambio: z.number({ invalid_type_error: 'La tasa debe ser un número' }).positive('La tasa debe ser mayor que cero').max(100_000_000),
  observacion: textoOpcional(2000),
  items: z.array(itemCompraSchema).min(1, 'Agregue al menos un producto a la compra').max(300, 'Máximo 300 productos por compra'),
});

const incluirCompra = {
  proveedor: true,
  usuario: { select: { nombre_completo: true } },
  detalle: {
    orderBy: { id: 'asc' as const },
    include: { articulo: { select: { id: true, codigo: true, descripcion: true } } },
  },
} satisfies Prisma.InventarioCompraInclude;

type CompraCompleta = Prisma.InventarioCompraGetPayload<{ include: typeof incluirCompra }>;

const totalesCompra = (c: CompraCompleta) => ({
  ...c,
  total_usd: redondear2(c.detalle.reduce((s, l) => s + l.cantidad * Number(l.precio_usd), 0)),
  total_bs: redondear2(c.detalle.reduce((s, l) => s + l.cantidad * Number(l.precio_bs), 0)),
});

/** Artículos válidos y sin repetir; los nuevos en la compra tienen que estar activos */
const validarItems = async (
  tx: Prisma.TransactionClient,
  items: Array<{ articulo_id: number }>,
  yaEstaban: Set<number> = new Set()
) => {
  const ids = items.map((i) => i.articulo_id);
  if (new Set(ids).size !== ids.length) {
    throw new BadRequestError('Un mismo artículo está dos veces: sume las cantidades en una sola línea');
  }
  const articulos = await tx.inventarioArticulo.findMany({ where: { id: { in: ids } } });
  const porId = new Map(articulos.map((a) => [a.id, a]));
  for (const id of ids) {
    const a = porId.get(id);
    if (!a) throw new BadRequestError('Uno de los artículos ya no existe');
    if (!a.activo && !yaEstaban.has(id)) throw new BadRequestError(`El artículo ${a.codigo} está desactivado`);
  }
  return porId;
};

const lineasCompra = (items: z.infer<typeof itemCompraSchema>[], tasa: number) =>
  items.map((i) => ({
    articulo_id: i.articulo_id,
    cantidad: i.cantidad,
    precio_usd: redondear2(i.precio_usd),
    // Sin el monto en bolívares se calcula con la tasa de la compra
    precio_bs: redondear2(i.precio_bs ?? i.precio_usd * tasa),
  }));

router.get('/compras', authorize(MODULO, 'read'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = texto(req.query.q);
    const { desde, hasta } = rangoFechas(req, false);
    const compras = await prisma.inventarioCompra.findMany({
      where: {
        ...(desde || hasta ? { fecha: { ...(desde ? { gte: desde } : {}), ...(hasta ? { lte: hasta } : {}) } } : {}),
        ...(q
          ? {
              OR: [
                { numero_factura: { contains: q, mode: 'insensitive' } },
                { proveedor: { rif: { contains: q, mode: 'insensitive' } } },
                { proveedor: { razon_social: { contains: q, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      // Primero la última compra registrada
      orderBy: { id: 'desc' },
      take: 1000,
      include: incluirCompra,
    });
    res.json({ success: true, data: compras.map(totalesCompra) });
  } catch (error) {
    next(error);
  }
});

router.get('/compras/:id', authorize(MODULO, 'read'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const compra = await prisma.inventarioCompra.findUnique({ where: { id: idDe(req) }, include: incluirCompra });
    if (!compra) throw new NotFoundError('Compra no encontrada');
    res.json({ success: true, data: totalesCompra(compra) });
  } catch (error) {
    next(error);
  }
});

const MENSAJE_FACTURA_REPETIDA = 'Ese número de factura ya está registrado para este proveedor';

const exigirProveedorYFactura = async (proveedorId: number, numeroFactura: string, salvoId?: number) => {
  const proveedor = await prisma.inventarioProveedor.findUnique({ where: { id: proveedorId } });
  if (!proveedor) throw new BadRequestError('El proveedor elegido no existe');
  const otra = await prisma.inventarioCompra.findFirst({
    where: { proveedor_id: proveedorId, numero_factura: numeroFactura, ...(salvoId ? { id: { not: salvoId } } : {}) },
  });
  if (otra) throw new BadRequestError(`${MENSAJE_FACTURA_REPETIDA} (${proveedor.razon_social})`);
};

router.post('/compras', authorize(MODULO, 'create'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const d = cuerpo(compraSchema, req);
    const fecha = fechaNoFutura(d.fecha, 'Fecha');
    await exigirProveedorYFactura(d.proveedor_id, d.numero_factura);
    const compra = await prisma.$transaction(async (tx) => {
      await bloquearInventario(tx);
      await validarItems(tx, d.items);
      const creada = await tx.inventarioCompra.create({
        data: {
          numero_factura: d.numero_factura,
          fecha,
          proveedor_id: d.proveedor_id,
          tipo_compra: d.tipo_compra,
          tasa_cambio: d.tasa_cambio,
          observacion: d.observacion,
          usuario_id: req.user!.userId,
          detalle: { create: lineasCompra(d.items, d.tasa_cambio) },
        },
        include: incluirCompra,
      });
      await registrarAuditoria(tx, { req, accion: 'CREAR', modulo: 'inventario_compras', registro_id: creada.id, despues: creada });
      return creada;
    });
    res.status(201).json({ success: true, data: totalesCompra(compra) });
  } catch (error) {
    next(conflictoSiDuplicado(error, MENSAJE_FACTURA_REPETIDA));
  }
});

/**
 * Modificar reemplaza el detalle completo. Si con el cambio algún artículo
 * quedara con menos de lo que ya se entregó, no se guarda.
 */
router.put('/compras/:id', authorize(MODULO, 'update'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = idDe(req);
    const d = cuerpo(compraSchema, req);
    const fecha = fechaNoFutura(d.fecha, 'Fecha');
    const previa = await prisma.inventarioCompra.findUnique({ where: { id }, include: incluirCompra });
    if (!previa) throw new NotFoundError('Compra no encontrada');
    await exigirProveedorYFactura(d.proveedor_id, d.numero_factura, id);
    const compra = await prisma.$transaction(async (tx) => {
      await bloquearInventario(tx);
      await validarItems(tx, d.items, new Set(previa.detalle.map((l) => l.articulo_id)));
      await tx.inventarioCompraDetalle.deleteMany({ where: { compra_id: id } });
      const actualizada = await tx.inventarioCompra.update({
        where: { id },
        data: {
          numero_factura: d.numero_factura,
          fecha,
          proveedor_id: d.proveedor_id,
          tipo_compra: d.tipo_compra,
          tasa_cambio: d.tasa_cambio,
          observacion: d.observacion,
          detalle: { create: lineasCompra(d.items, d.tasa_cambio) },
        },
        include: incluirCompra,
      });
      await exigirExistenciasNoNegativas(tx, [...previa.detalle.map((l) => l.articulo_id), ...d.items.map((i) => i.articulo_id)]);
      await registrarAuditoria(tx, { req, accion: 'ACTUALIZAR', modulo: 'inventario_compras', registro_id: id, antes: previa, despues: actualizada });
      return actualizada;
    });
    res.json({ success: true, data: totalesCompra(compra) });
  } catch (error) {
    next(conflictoSiDuplicado(error, MENSAJE_FACTURA_REPETIDA));
  }
});

router.delete('/compras/:id', authorize(MODULO, 'delete'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = idDe(req);
    const previa = await prisma.inventarioCompra.findUnique({ where: { id }, include: incluirCompra });
    if (!previa) throw new NotFoundError('Compra no encontrada');
    await prisma.$transaction(async (tx) => {
      await bloquearInventario(tx);
      await tx.inventarioCompra.delete({ where: { id } });
      // Si lo comprado ya se entregó, borrar la factura dejaría existencia negativa
      await exigirExistenciasNoNegativas(tx, previa.detalle.map((l) => l.articulo_id));
      await registrarAuditoria(tx, { req, accion: 'ELIMINAR', modulo: 'inventario_compras', registro_id: id, antes: previa });
    });
    res.json({ success: true, data: { id } });
  } catch (error) {
    next(error);
  }
});

// -------------------------------------------------------------------- Entregas

const entregaSchema = z.object({
  socio_id: z.number({ required_error: 'Busque y elija el socio', invalid_type_error: 'Busque y elija el socio' }).int().positive('Busque y elija el socio'),
  fecha: z.string({ required_error: 'Indique la fecha' }),
  tipo: z.enum(['prestamo', 'venta'], { errorMap: () => ({ message: 'Tipo: 00 Préstamo o 01 Venta' }) }),
  descripcion: textoOpcional(2000),
  observacion: textoOpcional(2000),
  items: z
    .array(
      z.object({
        articulo_id: z.number().int().positive('Elija el artículo'),
        cantidad: z
          .number({ invalid_type_error: 'La cantidad debe ser un número' })
          .int('La cantidad va en unidades enteras')
          .positive('La cantidad debe ser mayor que cero')
          .max(1_000_000, 'Cantidad fuera de rango'),
      })
    )
    .min(1, 'Agregue al menos un artículo a la nota')
    .max(100, 'Máximo 100 artículos por nota'),
});

const incluirEntrega = {
  socio: { select: { id: true, codigo_socio: true, cedula: true, nombre: true, apellido: true, telefono: true, direccion: true, estado: true } },
  usuario: { select: { nombre_completo: true } },
  detalle: {
    orderBy: { id: 'asc' as const },
    include: { articulo: { select: { id: true, codigo: true, descripcion: true } } },
  },
} satisfies Prisma.InventarioEntregaInclude;

type EntregaCompleta = Prisma.InventarioEntregaGetPayload<{ include: typeof incluirEntrega }>;

const totalesEntrega = (e: EntregaCompleta) => {
  const totalUsd = redondear2(e.detalle.reduce((s, l) => s + l.cantidad * Number(l.precio_venta_usd), 0));
  return { ...e, total_usd: totalUsd, total_bs: redondear2(totalUsd * Number(e.tasa_cambio)) };
};

const exigirSocioParaEntrega = async (socioId: number) => {
  const socio = await prisma.socio.findUnique({ where: { id: socioId }, select: { codigo_socio: true, estado: true } });
  if (!socio) throw new BadRequestError('El socio elegido no existe');
  if (socio.estado === 'retirado' || socio.estado === 'invalido') {
    throw new BadRequestError(`El socio ${socio.codigo_socio} está ${socio.estado}: no se le puede hacer una nota de entrega`);
  }
};

router.get('/entregas', authorize(MODULO, 'read'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const q = texto(req.query.q);
    const { desde, hasta } = rangoFechas(req, false);
    let filtroTexto: Prisma.InventarioEntregaWhereInput = {};
    if (q) {
      const numero = /^\d+$/.test(q) ? Number(q) : NaN;
      const socios = await idsSociosPorTexto(prisma, q, { campos: ['codigo_socio', 'cedula', 'nombre', 'apellido'], limite: 500 });
      filtroTexto = {
        OR: [
          ...(Number.isSafeInteger(numero) && numero <= 2_147_483_647 ? [{ id: numero }] : []),
          { socio_id: { in: socios } },
          { descripcion: { contains: q, mode: 'insensitive' } },
        ],
      };
    }
    const entregas = await prisma.inventarioEntrega.findMany({
      where: {
        ...(desde || hasta ? { fecha: { ...(desde ? { gte: desde } : {}), ...(hasta ? { lte: hasta } : {}) } } : {}),
        ...filtroTexto,
      },
      // Primero la última nota registrada
      orderBy: { id: 'desc' },
      take: 1000,
      include: incluirEntrega,
    });
    res.json({ success: true, data: entregas.map(totalesEntrega) });
  } catch (error) {
    next(error);
  }
});

router.get('/entregas/:id', authorize(MODULO, 'read'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const entrega = await prisma.inventarioEntrega.findUnique({ where: { id: idDe(req) }, include: incluirEntrega });
    if (!entrega) throw new NotFoundError('Nota de entrega no encontrada');
    res.json({ success: true, data: totalesEntrega(entrega) });
  } catch (error) {
    next(error);
  }
});

router.post('/entregas', authorize(MODULO, 'create'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const d = cuerpo(entregaSchema, req);
    const fecha = fechaNoFutura(d.fecha, 'Fecha');
    await exigirSocioParaEntrega(d.socio_id);
    const { tasa } = await resolverTasa();
    const entrega = await prisma.$transaction(async (tx) => {
      await bloquearInventario(tx);
      const articulos = await validarItems(tx, d.items);
      const creada = await tx.inventarioEntrega.create({
        data: {
          fecha,
          socio_id: d.socio_id,
          tipo: d.tipo,
          descripcion: d.descripcion,
          observacion: d.observacion,
          tasa_cambio: tasa,
          usuario_id: req.user!.userId,
          // El precio lo pone el servidor: el de venta del artículo hoy
          detalle: {
            create: d.items.map((i) => ({
              articulo_id: i.articulo_id,
              cantidad: i.cantidad,
              precio_venta_usd: articulos.get(i.articulo_id)!.precio_venta_usd,
            })),
          },
        },
        include: incluirEntrega,
      });
      await exigirExistenciasNoNegativas(tx, d.items.map((i) => i.articulo_id));
      await registrarAuditoria(tx, { req, accion: 'CREAR', modulo: 'inventario_entregas', registro_id: creada.id, despues: creada });
      return creada;
    });
    res.status(201).json({ success: true, data: totalesEntrega(entrega) });
  } catch (error) {
    next(error);
  }
});

/**
 * Modificar reemplaza los artículos de la nota. Los que ya estaban conservan
 * el precio con que se entregaron; los nuevos toman el precio de venta de hoy.
 */
router.put('/entregas/:id', authorize(MODULO, 'update'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = idDe(req);
    const d = cuerpo(entregaSchema, req);
    const fecha = fechaNoFutura(d.fecha, 'Fecha');
    const previa = await prisma.inventarioEntrega.findUnique({ where: { id }, include: incluirEntrega });
    if (!previa) throw new NotFoundError('Nota de entrega no encontrada');
    if (d.socio_id !== previa.socio_id) await exigirSocioParaEntrega(d.socio_id);
    const preciosPrevios = new Map(previa.detalle.map((l) => [l.articulo_id, l.precio_venta_usd]));
    const entrega = await prisma.$transaction(async (tx) => {
      await bloquearInventario(tx);
      const articulos = await validarItems(tx, d.items, new Set(preciosPrevios.keys()));
      await tx.inventarioEntregaDetalle.deleteMany({ where: { entrega_id: id } });
      const actualizada = await tx.inventarioEntrega.update({
        where: { id },
        data: {
          fecha,
          socio_id: d.socio_id,
          tipo: d.tipo,
          descripcion: d.descripcion,
          observacion: d.observacion,
          detalle: {
            create: d.items.map((i) => ({
              articulo_id: i.articulo_id,
              cantidad: i.cantidad,
              precio_venta_usd: preciosPrevios.get(i.articulo_id) ?? articulos.get(i.articulo_id)!.precio_venta_usd,
            })),
          },
        },
        include: incluirEntrega,
      });
      await exigirExistenciasNoNegativas(tx, d.items.map((i) => i.articulo_id));
      await registrarAuditoria(tx, { req, accion: 'ACTUALIZAR', modulo: 'inventario_entregas', registro_id: id, antes: previa, despues: actualizada });
      return actualizada;
    });
    res.json({ success: true, data: totalesEntrega(entrega) });
  } catch (error) {
    next(error);
  }
});

/** Eliminar la nota devuelve sus artículos a la existencia */
router.delete('/entregas/:id', authorize(MODULO, 'delete'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = idDe(req);
    const previa = await prisma.inventarioEntrega.findUnique({ where: { id }, include: incluirEntrega });
    if (!previa) throw new NotFoundError('Nota de entrega no encontrada');
    await prisma.$transaction(async (tx) => {
      await bloquearInventario(tx);
      await tx.inventarioEntrega.delete({ where: { id } });
      await registrarAuditoria(tx, { req, accion: 'ELIMINAR', modulo: 'inventario_entregas', registro_id: id, antes: previa });
    });
    res.json({ success: true, data: { id } });
  } catch (error) {
    next(error);
  }
});

// -------------------------------------------------------------------- Reportes

router.get('/reportes/inventario', authorize(MODULO, 'read'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { desde, hasta } = rangoFechas(req, true);
    const categoriaId = Number(req.query.categoria_id) || undefined;
    const reporte = await reporteInventario(desde!, hasta!, categoriaId);
    res.json({ success: true, data: { ...reporte, desde: textoDia(desde!), hasta: textoDia(hasta!) } });
  } catch (error) {
    next(error);
  }
});

router.get('/reportes/precios', authorize(MODULO, 'read'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const categoriaId = Number(req.query.categoria_id) || undefined;
    const articulos = await prisma.inventarioArticulo.findMany({
      where: { activo: true, ...(categoriaId ? { categoria_id: categoriaId } : {}) },
      orderBy: { codigo: 'asc' },
      select: { id: true, codigo: true, descripcion: true, precio_venta_usd: true, categoria: { select: { descripcion: true } } },
    });
    const { tasa } = await resolverTasa();
    res.json({ success: true, data: { articulos, tasa } });
  } catch (error) {
    next(error);
  }
});

export default router;
