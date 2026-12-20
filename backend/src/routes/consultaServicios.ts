// ============================================
// COOPERATIVA EL TRIUNFO - RUTAS
// Consulta de salud y funeraria (sólo lectura)
// ============================================
//
// Permiso propio, `consulta_servicios`: quien sólo consulta no necesita `salud`
// ni `funeraria`, que abren los módulos completos.

import { Router, type Request, type Response } from 'express';
import { prisma } from '../lib/prisma';
import { authenticate } from '../middleware/authenticate';
import { authorize } from '../middleware/authorize';
import { BadRequestError } from '../middleware/errorHandler';
import { buscarTitulares, serviciosDelSocio } from '../services/consultaServiciosService';
import { responderError } from '../utils/responderError';

const router = Router();

router.use(authenticate, authorize('consulta_servicios', 'read'));

/** GET /api/consulta-servicios/buscar?termino= */
router.get('/buscar', async (req: Request, res: Response) => {
  try {
    res.json({ success: true, data: await buscarTitulares(prisma, String(req.query.termino ?? '')) });
  } catch (error) {
    responderError(res, error, 'Error al buscar el socio');
  }
});

/** GET /api/consulta-servicios/socio/:id */
router.get('/socio/:id', async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new BadRequestError('Socio inválido');
    res.json({ success: true, data: await serviciosDelSocio(prisma, id) });
  } catch (error) {
    responderError(res, error, 'Error al consultar los servicios del socio');
  }
});

export default router;
