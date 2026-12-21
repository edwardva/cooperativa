/**
 * ============================================
 * CONTROLLER: TIPOS DE PRÉSTAMO
 * ============================================
 * Gestión de tipos de préstamo con tasas, plazos y requisitos
 */

import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma';
import { z } from 'zod';
import { registrarAuditoria } from '../services/auditoriaService';
import { responderInvalido } from '../utils/responderError';

// ============================================
// SCHEMAS DE VALIDACIÓN
// ============================================

// El interés se cobra por la tasa MENSUAL (la columna anual quedó del diseño
// anterior). Sólo cambia los préstamos que se otorguen desde ahora: cada
// préstamo guarda la suya. La mora, en cambio, se lee del tipo al cobrar.
const anualDe = (mensual: number) => Math.round(mensual * 12 * 100) / 100;

const tasaMensual = z.number({ invalid_type_error: 'Escriba el interés mensual' }).min(0).max(50);
const tasaMora = z.number({ invalid_type_error: 'Escriba la mora mensual' }).min(0).max(50);

const crearTipoPrestamoSchema = z.object({
  codigo: z.string().trim().min(1, 'Escriba el código').max(10, 'Hasta 10 caracteres'),
  nombre: z.string().trim().min(1, 'Escriba el nombre').max(100),
  descripcion: z.string().trim().optional().nullable(),
  tasa_interes_mensual: tasaMensual,
  tasa_mora_mensual: tasaMora.default(2),
  sin_inicial: z.boolean().default(false),
  permite_fiadores: z.boolean().default(true),
  respaldo_divisas: z.boolean().default(false),
  requiere_fiadores: z.boolean().default(false),
  estado: z.boolean().default(true),
});

const actualizarTipoPrestamoSchema = z.object({
  nombre: z.string().trim().min(1, 'Escriba el nombre').max(100).optional(),
  descripcion: z.string().trim().optional().nullable(),
  tasa_interes_mensual: tasaMensual.optional(),
  tasa_mora_mensual: tasaMora.optional(),
  estado: z.boolean().optional(),
});

// ============================================
// CONTROLADORES
// ============================================

/**
 * GET /api/tipos-prestamo
 * Obtener todos los tipos de préstamo
 */
export const obtenerTiposPrestamo = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const tiposPrestamo = await prisma.tipoPrestamo.findMany({
      orderBy: { nombre: 'asc' },
      include: {
        _count: {
          select: { prestamos: true },
        },
      },
    });

    res.status(200).json({
      success: true,
      data: tiposPrestamo,
      meta: {
        total: tiposPrestamo.length,
      },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/tipos-prestamo/activos
 * Obtener solo tipos de préstamo activos
 */
export const obtenerTiposPrestamoActivos = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const tiposPrestamo = await prisma.tipoPrestamo.findMany({
      where: { estado: true },
      orderBy: { nombre: 'asc' },
    });

    res.status(200).json({
      success: true,
      data: tiposPrestamo,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/tipos-prestamo/:id
 * Obtener un tipo de préstamo por ID
 */
export const obtenerTipoPrestamoPorId = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { id } = req.params;

    if (!id) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ID',
          message: 'ID inválido',
        },
      });
      return;
    }

    const tipoPrestamo = await prisma.tipoPrestamo.findUnique({
      where: { id: parseInt(id, 10) },
      include: {
        _count: {
          select: { prestamos: true },
        },
      },
    });

    if (!tipoPrestamo) {
      res.status(404).json({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Tipo de préstamo no encontrado',
        },
      });
      return;
    }

    res.status(200).json({
      success: true,
      data: tipoPrestamo,
    });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/tipos-prestamo
 * Crear un nuevo tipo de préstamo
 */
export const crearTipoPrestamo = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const validacion = crearTipoPrestamoSchema.safeParse(req.body);

    if (!validacion.success) {
      responderInvalido(res, validacion.error);
      return;
    }

    const tipoPrestamo = await prisma.tipoPrestamo.create({
      data: { ...validacion.data, tasa_interes_anual: anualDe(validacion.data.tasa_interes_mensual) },
    });
    await registrarAuditoria(prisma, { req, accion: 'crear', modulo: 'tipos_prestamo', registro_id: tipoPrestamo.id, despues: tipoPrestamo });

    res.status(201).json({
      success: true,
      data: tipoPrestamo,
      message: 'Tipo de préstamo creado exitosamente',
    });
  } catch (error: any) {
    if (error.code === 'P2002') {
      res.status(409).json({
        success: false,
        error: {
          code: 'DUPLICATE_KEY',
          message: 'Ya existe un tipo de préstamo con ese código',
        },
      });
      return;
    }
    next(error);
  }
};

/**
 * PUT /api/tipos-prestamo/:id
 * Actualizar un tipo de préstamo existente
 */
export const actualizarTipoPrestamo = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { id } = req.params;

    if (!id) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ID',
          message: 'ID inválido',
        },
      });
      return;
    }

    const validacion = actualizarTipoPrestamoSchema.safeParse(req.body);

    if (!validacion.success) {
      responderInvalido(res, validacion.error);
      return;
    }

    const tipoPrestamoExistente = await prisma.tipoPrestamo.findUnique({
      where: { id: parseInt(id, 10) },
    });

    if (!tipoPrestamoExistente) {
      res.status(404).json({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Tipo de préstamo no encontrado',
        },
      });
      return;
    }

    const tipoPrestamo = await prisma.tipoPrestamo.update({
      where: { id: parseInt(id, 10) },
      data: {
        ...validacion.data,
        ...(validacion.data.tasa_interes_mensual !== undefined
          ? { tasa_interes_anual: anualDe(validacion.data.tasa_interes_mensual) }
          : {}),
      },
    });
    await registrarAuditoria(prisma, {
      req,
      accion: 'actualizar',
      modulo: 'tipos_prestamo',
      registro_id: tipoPrestamo.id,
      antes: tipoPrestamoExistente,
      despues: tipoPrestamo,
    });

    res.status(200).json({
      success: true,
      data: tipoPrestamo,
      message: 'Tipo de préstamo actualizado exitosamente',
    });
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/tipos-prestamo/:id
 * Desactivar un tipo de préstamo (soft delete)
 */
export const eliminarTipoPrestamo = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { id } = req.params;

    if (!id) {
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_ID',
          message: 'ID inválido',
        },
      });
      return;
    }

    const tipoPrestamoExistente = await prisma.tipoPrestamo.findUnique({
      where: { id: parseInt(id, 10) },
      include: {
        _count: {
          select: { prestamos: true },
        },
      },
    });

    if (!tipoPrestamoExistente) {
      res.status(404).json({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Tipo de préstamo no encontrado',
        },
      });
      return;
    }

    // Verificar que no tenga préstamos asociados
    if (tipoPrestamoExistente._count.prestamos > 0) {
      res.status(400).json({
        success: false,
        error: {
          code: 'HAS_DEPENDENCIES',
          message: `No se puede eliminar el tipo de préstamo porque tiene ${tipoPrestamoExistente._count.prestamos} préstamos asociados`,
        },
      });
      return;
    }

    // Soft delete - cambiar estado a false
    await prisma.tipoPrestamo.update({
      where: { id: parseInt(id, 10) },
      data: { estado: false },
    });
    await registrarAuditoria(prisma, {
      req,
      accion: 'desactivar',
      modulo: 'tipos_prestamo',
      registro_id: tipoPrestamoExistente.id,
      antes: { estado: tipoPrestamoExistente.estado },
      despues: { estado: false },
    });

    res.status(200).json({
      success: true,
      message: 'Tipo de préstamo desactivado exitosamente',
    });
  } catch (error) {
    next(error);
  }
};
