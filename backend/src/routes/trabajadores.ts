// ============================================
// COOPERATIVA EL TRIUNFO - ROUTES
// Socios trabajadores
// ============================================

import { Router } from 'express';
import {
  listarTrabajadores,
  obtenerTrabajador,
  crearTrabajador,
  actualizarTrabajador,
  trasladarTrabajador,
  retirarTrabajador,
  listarMontosTriunfo,
  actualizarMontosTrabajadorTriunfo,
} from '../controllers/trabajadoresController';
import { authenticate } from '../middleware/authenticate';
import { authorize } from '../middleware/authorize';

const router = Router();

router.use(authenticate);

// Antes de '/:id': "triunfo" no es un id
/** Ahorro, aval de retiro y deuda de los socios trabajadores de El Triunfo (29/12) */
router.get('/triunfo/montos', authorize('trabajadores', 'read'), listarMontosTriunfo);
/** Lo que informa contabilidad: saldos de sus cuentas y aval de retiro */
router.put('/triunfo/:socioId/montos', authorize('trabajadores', 'update'), actualizarMontosTrabajadorTriunfo);

/** GET /api/trabajadores?tipo=&feria_id=&estado=&busqueda=&ingreso_desde=&ingreso_hasta= */
router.get('/', authorize('trabajadores', 'read'), listarTrabajadores);

router.get('/:id', authorize('trabajadores', 'read'), obtenerTrabajador);

/** POST /api/trabajadores — reutiliza la persona si la identificación ya existe */
router.post('/', authorize('trabajadores', 'create'), crearTrabajador);

router.put('/:id', authorize('trabajadores', 'update'), actualizarTrabajador);

/** POST /api/trabajadores/:id/traslado-feria — cierra la feria actual y abre la nueva */
router.post('/:id/traslado-feria', authorize('trabajadores', 'update'), trasladarTrabajador);

/** POST /api/trabajadores/:id/retiro — cierra la feria y retira el expediente */
router.post('/:id/retiro', authorize('trabajadores', 'update'), retirarTrabajador);

export default router;
