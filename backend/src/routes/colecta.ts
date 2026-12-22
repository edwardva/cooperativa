// ============================================
// COOPERATIVA EL TRIUNFO - ROUTES
// Colecta (cobro unificado) y cierre de caja
// ============================================

import { Router } from 'express';
import {
  buscarSocioParaColecta,
  calcularPaquete,
  registrarColecta,
  obtenerColecta,
  listarColectas,
  previoCierreCaja,
  cerrarCaja,
  obtenerConciliacion,
  crearIngresoConciliacion,
  actualizarIngresoConciliacion,
  eliminarIngresoConciliacion,
  reversarColecta,
  reportePorServicio,
  reporteCaja,
  exportarFuneraria,
  asientoContable,
} from '../controllers/colectaController';
import {
  actualizarCierreCaja,
  cobrosParaReversar,
  listarCierresCaja,
  obtenerCierreCaja,
} from '../controllers/cierreCajaController';
import { obtenerLibretaAhorro } from '../controllers/libretaController';
import { historialRapido } from '../controllers/historialColectaController';
import {
  actualizarReferenciaPagoMasivo,
  feriasPendientesMasivo,
  listarPagosMasivosFeria,
  obtenerPagoMasivoFeria,
  previoPagoMasivoFeria,
  registrarPagoMasivoFeria,
  reversarPagoMasivoFeria,
  cobrarPagoMasivoFeria,
} from '../controllers/pagoMasivoFeriaController';
import { authenticate } from '../middleware/authenticate';
import { authorize } from '../middleware/authorize';

const router = Router();

router.use(authenticate);

// Las rutas literales van antes de /:id para que no se lean como un id

/**
 * GET /api/colecta/buscar?termino=
 * Búsqueda unificada: devuelve el socio con todo lo cobrable
 */
router.get('/buscar', authorize('colecta', 'read'), buscarSocioParaColecta);

/**
 * GET /api/colecta/calcular?socio_id=&semanas=&ahorro_adicional_bs=
 * Importe del paquete semanal, para el desglose en vivo de la pantalla
 */
router.get('/calcular', authorize('colecta', 'read'), calcularPaquete);

/**
 * GET /api/colecta/cierre/previo
 * Vista previa del cierre de caja del cajero autenticado
 */
router.get('/cierre/previo', authorize('colecta', 'read'), previoCierreCaja);

/**
 * POST /api/colecta/cierre
 */
router.post('/cierre', authorize('colecta', 'create'), cerrarCaja);

/**
 * Conciliación de caja (15/12): lo cobrado por tipo contra lo contado en físico
 */
router.get('/conciliacion', authorize('colecta', 'read'), obtenerConciliacion);
router.post('/conciliacion/ingresos', authorize('colecta', 'create'), crearIngresoConciliacion);
router.put('/conciliacion/ingresos/:id', authorize('colecta', 'create'), actualizarIngresoConciliacion);
router.delete('/conciliacion/ingresos/:id', authorize('colecta', 'create'), eliminarIngresoConciliacion);

/**
 * GET /api/colecta/cierres
 */
/** Pago masivo de salud de una feria (Gen. Pago Ferias del sistema viejo) */
router.get('/masivo-feria/previo', authorize('colecta', 'read'), previoPagoMasivoFeria);
router.get('/masivo-feria', authorize('colecta', 'read'), listarPagosMasivosFeria);
router.get('/masivo-feria/pendientes', authorize('colecta', 'read'), feriasPendientesMasivo);
router.get('/masivo-feria/:id', authorize('colecta', 'read'), obtenerPagoMasivoFeria);
router.post('/masivo-feria', authorize('colecta', 'create'), registrarPagoMasivoFeria);
/** La referencia se carga después; el reverso, el mismo día y con motivo */
router.put('/masivo-feria/:id', authorize('colecta', 'create'), actualizarReferenciaPagoMasivo);
// Salud pagó lo que quedó por cobrar (21/12)
router.post('/masivo-feria/:id/cobrar', authorize('colecta', 'create'), cobrarPagoMasivoFeria);
router.post('/masivo-feria/:id/reversar', authorize('colecta', 'delete'), reversarPagoMasivoFeria);

router.get('/cierres', authorize('colecta', 'read'), listarCierresCaja);

/** GET un cierre hecho, completo · PUT sus observaciones */
router.get('/cierres/:id', authorize('colecta', 'read'), obtenerCierreCaja);
router.put('/cierres/:id', authorize('colecta', 'create'), actualizarCierreCaja);

/**
 * GET /api/colecta/reverso?expediente=
 * Cobros de hoy de ese socio, para reversar uno
 */
router.get('/reverso', authorize('colecta', 'delete'), cobrosParaReversar);

/**
 * GET /api/colecta/reportes/por-servicio?desde=&hasta=&servicio=&solo_mias=
 * Reemplaza los cuatro reportes por servicio del sistema viejo
 */
router.get('/reportes/por-servicio', authorize('colecta', 'read'), reportePorServicio);

/**
 * GET /api/colecta/reportes/caja?desde=&hasta=&mes=&ubicacion_id=&usuario_id=&canal=
 * Cuadre por oficina, colector y canal, mas el consolidado general
 */
router.get('/reportes/caja', authorize('colecta', 'read'), reporteCaja);

/**
 * GET /api/colecta/reportes/funeraria?desde=&hasta=&mes=&formato=json
 * Archivo de pagos de funeraria para la entidad externa (req. 10)
 */
router.get('/reportes/funeraria', authorize('colecta', 'read'), exportarFuneraria);

/**
 * GET /api/colecta/reportes/asiento-contable?desde=&hasta=
 */
router.get('/reportes/asiento-contable', authorize('colecta', 'read'), asientoContable);

/**
 * GET /api/colecta?fecha=&solo_mias=
 */
router.get('/', authorize('colecta', 'read'), listarColectas);

/**
 * POST /api/colecta
 * Registra el cobro completo en una transacción
 */
router.post('/', authorize('colecta', 'create'), registrarColecta);

/**
 * GET /api/colecta/libreta/:cuentaId
 * Libreta de ahorro para imprimir: encabezado del socio y todos los renglones.
 * Va antes de /:id para que "libreta" no se tome como un id.
 */
router.get('/libreta/:cuentaId', authorize('colecta', 'read'), obtenerLibretaAhorro);

/**
 * GET /api/colecta/historial/:servicio/:id
 * Últimos movimientos de un préstamo, cuenta de ahorro o acuerdo (09/11)
 */
router.get('/historial/:servicio/:id', authorize('colecta', 'read'), historialRapido);

/**
 * GET /api/colecta/:id
 */
router.get('/:id', authorize('colecta', 'read'), obtenerColecta);

/**
 * POST /api/colecta/:id/reversar
 * Deshace un cobro dejando rastro. Requiere permiso de borrado.
 */
router.post('/:id/reversar', authorize('colecta', 'delete'), reversarColecta);

export default router;
