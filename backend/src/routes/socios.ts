import { Router } from 'express';
import {
  obtenerSocios,
  obtenerSocioPorId,
  buscarSocioPorCedula,
  buscarSocioPorExpediente,
  crearSocio,
  actualizarSocio,
  actualizarCodigoSocial,
  marcarTrabajadorTriunfo,
  retirarSocio,
  reactivarSocioRetirado,
  obtenerBeneficiarios,
  agregarBeneficiario,
  actualizarBeneficiario,
  eliminarBeneficiario,
  obtenerEstadisticasSocios,
  obtenerAvalRetiro,
} from '../controllers/sociosController';
import { consultarCedulaCne } from '../controllers/cneController';
import { authenticate } from '../middleware/authenticate';
import { authorize, authorizeAny } from '../middleware/authorize';

const router = Router();

// Todas las rutas requieren autenticación
router.use(authenticate);

// ============================================
// RUTAS - SOCIOS
// ============================================

/**
 * GET /api/socios
 * Obtener todos los socios con paginación y búsqueda
 * Query params: page, limit, search, estado, ubicacion_id
 * Permisos: socios:read
 */
router.get(
  '/',
  authorize('socios', 'read'),
  obtenerSocios
);

/**
 * GET /api/socios/estadisticas
 * Obtener estadísticas generales de socios
 * Permisos: socios:read
 */
router.get(
  '/estadisticas',
  authorize('socios', 'read'),
  obtenerEstadisticasSocios
);

/**
 * GET /api/socios/cne/:cedula
 * Nombres y apellidos del CNE para la inscripción (vía cedula.com.ve)
 * Permisos: crear o editar socios, funeraria, salud, fondo, trabajadores o personas
 */
// También al editar: con otra cédula se traen sus nombres (04/12). Y donde se
// agregue una persona nueva (15/12): beneficiarios de funeraria y salud,
// familiares del fondo y trabajadores, que tienen sus propios permisos.
router.get(
  '/cne/:cedula',
  authorizeAny(
    ['socios', 'funeraria', 'salud', 'fondo', 'trabajadores', 'personas'].flatMap((module) => [
      { module, action: 'create' },
      { module, action: 'update' },
    ])
  ),
  consultarCedulaCne
);

/**
 * GET /api/socios/buscar/:cedula
 * Buscar socio rápido por cédula (para Colecta)
 * Permisos: socios:read
 */
router.get(
  '/buscar/:cedula',
  authorize('socios', 'read'),
  buscarSocioPorCedula
);

/**
 * GET /api/socios/expediente/:codigo
 * Buscar socio por número de expediente exacto (lo usan los traspasos de Funeraria y Salud)
 * Permisos: socios:read
 */
router.get(
  '/expediente/:codigo',
  authorize('socios', 'read'),
  buscarSocioPorExpediente
);

/**
 * GET /api/socios/:id/aval-retiro
 * Aval de retiro del trabajador: acumulado, bloqueado y disponible (04/12)
 */
router.get('/:id/aval-retiro', authorize('socios', 'read'), obtenerAvalRetiro);

/**
 * GET /api/socios/:id
 * Obtener un socio por ID con sus relaciones
 * Permisos: socios:read
 */
router.get(
  '/:id',
  authorize('socios', 'read'),
  obtenerSocioPorId
);

/**
 * POST /api/socios
 * Crear un nuevo socio
 * Permisos: socios:create
 */
router.post(
  '/',
  authorize('socios', 'create'),
  crearSocio
);

/**
 * PUT /api/socios/:id
 * Actualizar un socio
 * Permisos: socios:update
 */
router.put(
  '/:id',
  authorize('socios', 'update'),
  actualizarSocio
);

/**
 * PATCH /api/socios/:id/codigo-social
 * Actualizar únicamente el código de programas sociales
 * Permisos: socios:update
 */
router.patch(
  '/:id/codigo-social',
  authorize('socios', 'update'),
  actualizarCodigoSocial
);

/**
 * PATCH /api/socios/:id/trabajador-triunfo
 * Marcar al socio como trabajador de El Triunfo (sólo marca, no desmarca).
 * Permisos: socios:marcar_trabajador (cajero y admin). Quitar la marca va por
 * PUT /:id con socios:update, porque además desactiva a sus familiares del Fondo.
 */
router.patch(
  '/:id/trabajador-triunfo',
  authorize('socios', 'marcar_trabajador'),
  marcarTrabajadorTriunfo
);

/**
 * POST /api/socios/:id/retiro
 * Registrar retiro de un socio con fecha y motivo
 */
router.post(
  '/:id/retiro',
  authorize('socios', 'update'),
  retirarSocio
);

/**
 * POST /api/socios/:id/reactivar-retirado
 * Devolver a activo a un socio retirado, con motivo. Sólo el administrador.
 */
router.post(
  '/:id/reactivar-retirado',
  authorize('socios', 'reactivar_retirado'),
  reactivarSocioRetirado
);

// ============================================
// RUTAS - BENEFICIARIOS
// ============================================

/**
 * GET /api/socios/:socioId/beneficiarios
 * Obtener beneficiarios de un socio
 * Permisos: socios:read
 */
router.get(
  '/:socioId/beneficiarios',
  authorize('socios', 'read'),
  obtenerBeneficiarios
);

/**
 * POST /api/socios/:socioId/beneficiarios
 * Agregar beneficiario a un socio (máximo 9)
 * Permisos: socios:create
 */
router.post(
  '/:socioId/beneficiarios',
  authorize('socios', 'create'),
  agregarBeneficiario
);

/**
 * PUT /api/socios/:socioId/beneficiarios/:beneficiarioId
 * Actualizar beneficiario
 * Permisos: socios:update
 */
router.put(
  '/:socioId/beneficiarios/:beneficiarioId',
  authorize('socios', 'update'),
  actualizarBeneficiario
);

/**
 * DELETE /api/socios/:socioId/beneficiarios/:beneficiarioId
 * Eliminar beneficiario (soft delete)
 * Permisos: socios:delete
 */
router.delete(
  '/:socioId/beneficiarios/:beneficiarioId',
  authorize('socios', 'delete'),
  eliminarBeneficiario
);

export default router;
