/**
 * ============================================
 * ROUTES: FUNERARIA
 * ============================================
 * Rutas para gestión de acuerdos de funeraria
 */

import { Router } from 'express';
import {
  listarTiposAcuerdo,
  listarAcuerdos,
  obtenerEstadisticas,
  obtenerAcuerdosPorSocio,
  listarSuspendidosParaImpresion,
  obtenerAcuerdo,
  crearAcuerdo,
  actualizarAcuerdo,
  actualizarCodigoSocialAcuerdo,
  eliminarAcuerdo,
  cambiarEstado,
  retirarBeneficiarioAcuerdo,
  revertirFallecidoConNuevoAcuerdo,
  verificarSuspensionesAutomaticas,
} from '../controllers/funerariaController';
import {
  vistaPreviaTraspasoFuneraria,
  confirmarTraspasoFuneraria,
  listarTraspasosHoyFuneraria,
  revertirTraspasoFuneraria,
} from '../controllers/funerariaTraspasoController';
import { authenticate } from '../middleware/authenticate';
import { authorize } from '../middleware/authorize';

const router = Router();

// Todas las rutas requieren autenticación
router.use(authenticate);

// ============================================
// RUTAS DE ACUERDOS DE FUNERARIA
// ============================================

/**
 * GET /api/funeraria/tipos-acuerdo
 * Listar tipos de acuerdo activos (catálogo)
 */
router.get('/tipos-acuerdo', authorize('funeraria', 'read'), listarTiposAcuerdo);

/**
 * GET /api/funeraria/estadisticas
 * Obtener estadísticas generales
 */
router.get('/estadisticas', authorize('funeraria', 'read'), obtenerEstadisticas);

/**
 * GET /api/funeraria/acuerdos
 * Listar todos los acuerdos con filtros
 */
router.get('/acuerdos', authorize('funeraria', 'read'), listarAcuerdos);

/**
 * GET /api/funeraria/acuerdos/socio/:socioId
 * Obtener acuerdos de un socio específico
 */
router.get('/acuerdos/socio/:socioId', authorize('funeraria', 'read'), obtenerAcuerdosPorSocio);

/**
 * GET /api/funeraria/acuerdos/suspendidos/listado
 * Listado completo (sin paginar) de acuerdos suspendidos, para imprimir
 */
router.get(
  '/acuerdos/suspendidos/listado',
  authorize('funeraria', 'read'),
  listarSuspendidosParaImpresion
);

/**
 * GET /api/funeraria/acuerdos/listado?estado=activo|suspendido|retirado|todos
 * Listado completo (sin paginar) para el botón "Imprimir listado"
 */
router.get('/acuerdos/listado', authorize('funeraria', 'read'), listarSuspendidosParaImpresion);

/**
 * GET /api/funeraria/acuerdos/:id
 * Obtener detalle de un acuerdo
 */
router.get('/acuerdos/:id', authorize('funeraria', 'read'), obtenerAcuerdo);

/**
 * POST /api/funeraria/acuerdos
 * Crear nuevo acuerdo de funeraria
 */
router.post('/acuerdos', authorize('funeraria', 'create'), crearAcuerdo);

/**
 * PUT /api/funeraria/acuerdos/:id
 * Actualizar datos de un acuerdo (tipo, número de acuerdo/contrato, fecha de inicio)
 */
router.put('/acuerdos/:id', authorize('funeraria', 'update'), actualizarAcuerdo);

/**
 * PATCH /api/funeraria/acuerdos/:id/codigo-social
 * Agregar o corregir el código sociales del acuerdo (solo desde Funeraria)
 */
router.patch('/acuerdos/:id/codigo-social', authorize('funeraria', 'update'), actualizarCodigoSocialAcuerdo);

/**
 * DELETE /api/funeraria/acuerdos/:id
 * Eliminar un acuerdo sin movimientos registrados
 */
router.delete('/acuerdos/:id', authorize('funeraria', 'delete'), eliminarAcuerdo);

/**
 * PATCH /api/funeraria/acuerdos/:id/estado
 * Cambiar estado de un acuerdo (suspender/reactivar/retirar)
 */
router.patch('/acuerdos/:id/estado', authorize('funeraria', 'update'), cambiarEstado);

/**
 * PATCH /api/funeraria/acuerdos/:id/beneficiarios/:beneficiarioId/retirar
 * Retirar a un beneficiario de este acuerdo de funeraria (no lo toca en Salud)
 */
router.patch('/acuerdos/:id/beneficiarios/:beneficiarioId/retirar', authorize('funeraria', 'update'), retirarBeneficiarioAcuerdo);

/**
 * POST /api/funeraria/beneficiarios/:beneficiarioId/revertir-con-nuevo-acuerdo
 * Revertir un fallecido cuyo acuerdo está lleno: abre otro acuerdo del titular para él
 */
router.post(
  '/beneficiarios/:beneficiarioId/revertir-con-nuevo-acuerdo',
  authorize('funeraria', 'create'),
  revertirFallecidoConNuevoAcuerdo
);

/**
 * POST /api/funeraria/verificar-suspensiones
 * Job para verificar y suspender automáticamente acuerdos con 6+ semanas
 * Uso: Ejecutar nocturnamente via cron/scheduler
 */
router.post(
  '/verificar-suspensiones',
  authorize('funeraria', 'update'),
  verificarSuspensionesAutomaticas
);

/**
 * GET  /api/funeraria/acuerdos/:id/traspaso?expediente=XXX  (vista previa)
 * POST /api/funeraria/acuerdos/:id/traspaso                  (confirmar)
 * Traspasa el acuerdo a otro socio registrado (fallecimiento, migración...)
 */
router.get('/acuerdos/:id/traspaso', authorize('funeraria', 'read'), vistaPreviaTraspasoFuneraria);
router.post('/acuerdos/:id/traspaso', authorize('funeraria', 'update'), confirmarTraspasoFuneraria);

/**
 * GET  /api/funeraria/traspasos/hoy             (traspasos de hoy sin revertir)
 * POST /api/funeraria/traspasos/:id/revertir    (deshacer; solo el mismo día)
 */
router.get('/traspasos/hoy', authorize('funeraria', 'read'), listarTraspasosHoyFuneraria);
router.post('/traspasos/:id/revertir', authorize('funeraria', 'update'), revertirTraspasoFuneraria);

export default router;
