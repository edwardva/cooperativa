// ============================================
// COOPERATIVA EL TRIUNFO - CONTROLADOR
// Cierres de caja hechos y reverso por expediente (19/12)
// ============================================

import type { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { BadRequestError, NotFoundError } from '../middleware/errorHandler';
import { tienePermiso } from '../middleware/authorize';
import { registrarAuditoria } from '../services/auditoriaService';
import {
  cierresDeFecha,
  inicioDelCierre,
  movimientosDeCaja,
  tasaDelCierre,
  ultimosCierres,
} from '../services/cierreCajaService';
import { desgloseDeColectas, totalizarFisico } from '../services/conciliacionCajaService';
import { fechaDia } from '../utils/fechaDia';
import { responderError } from '../utils/responderError';

export const MODULO_AUDITORIA_CIERRE = 'cierre_caja';

/** Supervisora y administración ven y corrigen todas las cajas; el cajero, la suya (23/10) */
const veTodasLasCajas = (req: Request): Promise<boolean> => tienePermiso(req.user!.rolId, 'colecta', 'update');

/** El cierre, si quien pregunta puede verlo. Uno ajeno se trata como inexistente. */
export async function cierreAccesible(req: Request, id: number) {
  if (!Number.isInteger(id) || id <= 0) throw new BadRequestError('Cierre inválido');
  const cierre = await prisma.cierreCaja.findUnique({ where: { id } });
  if (!cierre || (cierre.usuario_id !== req.user!.userId && !(await veTodasLasCajas(req)))) {
    throw new NotFoundError('Cierre de caja no encontrado');
  }
  return cierre;
}

/**
 * GET /api/colecta/cierres?fecha=AAAA-MM-DD
 * Cierres de una fecha o, sin fecha, los últimos.
 */
export const listarCierresCaja = async (req: Request, res: Response): Promise<void> => {
  try {
    const usuarioId = (await veTodasLasCajas(req)) ? null : req.user!.userId;
    const fecha = req.query.fecha ? String(req.query.fecha) : '';
    if (fecha) fechaDia(fecha, 'Fecha');
    const { cierres, sin_cerrar } = fecha
      ? await cierresDeFecha(prisma, fecha, usuarioId)
      : { cierres: await ultimosCierres(prisma, usuarioId), sin_cerrar: [] };

    res.json({
      success: true,
      data: {
        cierres: cierres.map((c) => ({
          id: c.id,
          fecha_cierre: c.fecha_cierre,
          cajero: c.usuario.nombre_completo || c.usuario.username,
          caja: c.caja?.nombre ?? null,
          cantidad_transacciones: c.cantidad_transacciones,
          total_usd: Number(c.total_general_usd),
          total_bs: Number(c.total_general_bs),
          total_fisico_bs: c.total_fisico_bs === null ? null : Number(c.total_fisico_bs),
          diferencia_bs: c.diferencia_bs === null ? null : Number(c.diferencia_bs),
        })),
        sin_cerrar,
      },
    });
  } catch (error) {
    responderError(res, error, 'Error al buscar los cierres de caja');
  }
};

/**
 * GET /api/colecta/cierres/:id
 * El cierre completo, con la misma forma que la conciliación de la caja abierta:
 * lo cobrado, cobro por cobro, lo contado en físico y qué se le corrigió después.
 */
export const obtenerCierreCaja = async (req: Request, res: Response): Promise<void> => {
  try {
    const cierre = await cierreAccesible(req, Number(req.params.id));
    const desde = await inicioDelCierre(prisma, cierre);
    const [movimientos, tasa, ingresos, usuario, caja, cambios, puedeCobrar] = await Promise.all([
      movimientosDeCaja(prisma, cierre.usuario_id, desde, cierre.fecha_cierre),
      tasaDelCierre(prisma, cierre),
      prisma.ingresoConciliacion.findMany({ where: { cierre_id: cierre.id }, orderBy: { id: 'asc' } }),
      prisma.usuario.findUnique({ where: { id: cierre.usuario_id }, select: { username: true, nombre_completo: true } }),
      cierre.caja_id ? prisma.caja.findUnique({ where: { id: cierre.caja_id }, select: { nombre: true } }) : null,
      prisma.auditLog.findMany({
        where: { modulo: MODULO_AUDITORIA_CIERRE, registro_id: cierre.id },
        orderBy: { id: 'desc' },
        include: { usuario: { select: { username: true, nombre_completo: true } } },
      }),
      tienePermiso(req.user!.rolId, 'colecta', 'create'),
    ]);
    const sistema = await desgloseDeColectas(
      prisma,
      movimientos.filter((m) => !m.reversada).map((m) => m.id)
    );
    const fisico = totalizarFisico(ingresos, tasa);
    // Los totales son los que quedaron guardados al cerrar
    const totalBs = Number(cierre.total_general_bs);

    res.json({
      success: true,
      data: {
        desde,
        hasta: cierre.fecha_cierre,
        cajero: usuario?.nombre_completo || usuario?.username || '',
        tasa,
        cantidad_transacciones: cierre.cantidad_transacciones,
        sistema,
        total_sistema_usd: Number(cierre.total_general_usd),
        total_sistema_bs: totalBs,
        movimientos,
        ingresos: ingresos.map((i) => ({ ...i, monto: Number(i.monto) })),
        fisico_por_medio: fisico.por_medio,
        total_fisico_bs: fisico.total_bs,
        diferencia_bs: Math.round((fisico.total_bs - totalBs) * 100) / 100,
        cierre: {
          id: cierre.id,
          fecha_cierre: cierre.fecha_cierre,
          caja: caja?.nombre ?? null,
          observaciones: cierre.observaciones,
          editable: puedeCobrar,
          cambios: cambios.map((c) => ({
            id: c.id,
            fecha: c.created_at,
            usuario: c.usuario?.nombre_completo || c.usuario?.username || '',
            detalle: String((c.datos_despues as { detalle?: string } | null)?.detalle ?? ''),
          })),
        },
      },
    });
  } catch (error) {
    responderError(res, error, 'Error al abrir el cierre de caja');
  }
};

const observacionesSchema = z.object({ observaciones: z.string().trim().max(1000).nullable() });

/** PUT /api/colecta/cierres/:id — sólo las observaciones; lo contado va por sus renglones */
export const actualizarCierreCaja = async (req: Request, res: Response): Promise<void> => {
  try {
    const cierre = await cierreAccesible(req, Number(req.params.id));
    const v = observacionesSchema.safeParse(req.body);
    if (!v.success) throw new BadRequestError(v.error.errors[0]?.message ?? 'Datos inválidos');
    const observaciones = v.data.observaciones || null;
    if (observaciones !== cierre.observaciones) {
      await prisma.$transaction(async (tx) => {
        await tx.cierreCaja.update({ where: { id: cierre.id }, data: { observaciones } });
        await registrarAuditoria(tx, {
          req,
          accion: 'UPDATE',
          modulo: MODULO_AUDITORIA_CIERRE,
          registro_id: cierre.id,
          antes: { observaciones: cierre.observaciones },
          despues: { detalle: `Observaciones: ${observaciones ?? '(vacías)'}`, observaciones },
        });
      });
    }
    res.json({ success: true, data: { id: cierre.id, observaciones } });
  } catch (error) {
    responderError(res, error, 'Error al guardar las observaciones');
  }
};

/**
 * GET /api/colecta/reverso?expediente=
 *
 * Los cobros de HOY de un socio, para reversar uno. Se pide el expediente
 * exacto a propósito: con listados, los cajeros pulsaban el reverso de otra
 * persona (19/12). Nunca trae cobros de otros días.
 */
export const cobrosParaReversar = async (req: Request, res: Response): Promise<void> => {
  try {
    const expediente = String(req.query.expediente ?? '').trim();
    if (!expediente.replace(/^0+/, '')) throw new BadRequestError('Escriba el número de expediente del socio');

    // Los ceros a la izquierda no importan; si hubiera dos, manda el idéntico
    const [fila] = await prisma.$queryRaw<{ id: number }[]>`
      SELECT id FROM socios
       WHERE ltrim(upper(codigo_socio), '0') = ltrim(upper(${expediente}), '0')
       ORDER BY (upper(codigo_socio) = upper(${expediente})) DESC, id
       LIMIT 1`;
    if (!fila) throw new NotFoundError(`No hay ningún socio con el expediente ${expediente}`);

    const desde = new Date();
    desde.setHours(0, 0, 0, 0);
    const [socio, todos, todasLasCajas] = await Promise.all([
      prisma.socio.findUniqueOrThrow({
        where: { id: fila.id },
        select: { id: true, codigo_socio: true, cedula: true, nombre: true, apellido: true },
      }),
      prisma.colecta.findMany({
        where: { socio_id: fila.id, reversada: false, fecha_colecta: { gte: desde } },
        orderBy: { fecha_colecta: 'desc' },
        include: { detalles: true, usuario: { select: { username: true, nombre_completo: true } } },
      }),
      veTodasLasCajas(req),
    ]);

    const visibles = todos.filter((c) => todasLasCajas || c.usuario_id === req.user!.userId);
    const cobros = await Promise.all(
      visibles.map(async (c) => {
        const cierre = await prisma.cierreCaja.findFirst({
          where: { usuario_id: c.usuario_id, fecha_cierre: { gte: c.fecha_colecta } },
          orderBy: { fecha_cierre: 'asc' },
          select: { id: true },
        });
        return { ...c, cierre_id: cierre?.id ?? null };
      })
    );

    res.json({ success: true, data: { socio, cobros, en_otra_caja: todos.length - visibles.length } });
  } catch (error) {
    responderError(res, error, 'Error al buscar los cobros del socio');
  }
};

/** Quien corrige un cierre hecho debe decir de dónde salió el dinero */
export const exigirJustificacion = (justificacion: string | null | undefined): void => {
  if (!justificacion) throw new BadRequestError('Escriba la justificación: de dónde es ese dinero');
};
