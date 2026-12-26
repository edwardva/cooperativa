// Hora de Venezuela para todo el proceso: va antes que cualquier otro import
import './zonaHoraria';
// Mensajes de validación en español, antes de cargar cualquier esquema
import './zodEspanol';
import express, { Application, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import { config } from './config';
import { errorHandler } from './middleware/errorHandler';
import { logger } from './utils/logger';

// Routers
import authRouter from './routes/auth';
import dashboardRouter from './routes/dashboard';
import parametrosRouter from './routes/parametros';
import ubicacionesRouter from './routes/ubicaciones';
import personasRouter from './routes/personas';
import trabajadoresRouter from './routes/trabajadores';
import saludFeriaRouter from './routes/saludFeria';
import auditoriaRouter from './routes/auditoria';
import tiposCuentaRouter from './routes/tiposCuenta';
import tiposPrestamoRouter from './routes/tiposPrestamo';
import reportesRouter from './routes/reportes';
import semanasColectaRouter from './routes/semanasColecta';
import impresionRouter from './routes/impresion';
import sociosRouter from './routes/socios';
import morosidadRouter from './routes/morosidad';
import usuariosRouter from './routes/usuarios';
import asambleasRouter from './routes/asambleas';
import multasRouter from './routes/multas';
import fondoRouter from './routes/fondo';
import inventarioRouter from './routes/inventario';
import colectaRouter from './routes/colecta';
import prestamosRouter from './routes/prestamos';
import cajeroDigitalRouter from './routes/cajeroDigital';
import { iniciarSincronizacionAutomatica } from './services/tasaCambioService';
import ahorroRouter from './routes/ahorro';
import funerariaRouter from './routes/funeraria';
import consultaServiciosRouter from './routes/consultaServicios';
import saludRouter from './routes/salud';
import { iniciarJobSemanalSalud } from './jobs/saludSuspension';
import { sembrarParametrosColecta } from './services/tarifasService';
import { sembrarParametroFondo } from './services/fondoService';
import { mantenerCalendario } from './services/semanasColectaService';
import { iniciarJobCalendarioColecta } from './jobs/calendarioColecta';

const app: Application = express();

// ============================================
// PROXY
// ============================================
//
// En produccion nginx hace de proxy y pasa la IP real en `X-Forwarded-For`.
// Sin esto Express ve siempre 127.0.0.1, y el rate limit cuenta a TODOS los
// cajeros como una sola IP: los 100 req/15min quedan compartidos por toda la
// oficina y un dia movido los bloquea a todos a la vez.
//
// El valor es 1 (un unico proxy delante), no `true`: confiar en toda la cadena
// permitiria a cualquiera falsear su IP mandando su propio X-Forwarded-For.
app.set('trust proxy', 1);

// ============================================
// MIDDLEWARE DE SEGURIDAD
// ============================================
app.use(helmet());
app.use(
  cors({
    origin: config.corsOrigin,
    credentials: true,
    // El nombre de los Excel y PDF viaja en Content-Disposition. Cuando el
    // front llama a la API desde otro origen, el navegador lo oculta si no se
    // expone, y la descarga pierde el nombre con la fecha.
    exposedHeaders: ['Content-Disposition'],
  })
);

// Rate limiting
//
// El techo general es alto a proposito: una sola pantalla dispara varias
// llamadas —el tablero hace siete— y en la cooperativa todos salen a internet
// por la misma IP, asi que el limite se reparte entre todos los que estan
// trabajando a la vez. Con un techo bajo, una manana normal de colecta
// terminaba devolviendo 429 a gente que no habia hecho nada raro.
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: 2000,
  message: 'Demasiadas peticiones desde esta IP, intente de nuevo más tarde',
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api/', limiter);

// Login aparte y estricto: es el unico sitio donde probar a ciegas sirve de
// algo, y quien escribe mal su clave no lo hace veinte veces en cinco minutos.
const limiterLogin = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutos
  max: 20,
  message: 'Demasiados intentos de acceso, espere unos minutos',
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api/auth/login', limiterLogin);

// ============================================
// MIDDLEWARE DE PARSEO
// ============================================
// Por defecto Express acepta 100 KB: la foto del socio va en base64 dentro del
// JSON y una foto normal pasaba ese límite (413, la foto no se subía; 12/12).
// El navegador ya la reduce (frontend/src/utils/imagen.ts); esto da margen.
// nginx también tiene su límite (client_max_body_size, 1 MB por defecto).
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));
app.use(cookieParser());

// ============================================
// LOGGER DE REQUESTS
// ============================================
app.use((req: Request, _res: Response, next) => {
  logger.info(`${req.method} ${req.path}`, {
    ip: req.ip,
    userAgent: req.get('user-agent'),
  });
  next();
});

// ============================================
// HEALTH CHECK
// ============================================
app.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    environment: config.nodeEnv,
  });
});

// ============================================
// API ROUTES
// ============================================
app.get('/api', (_req: Request, res: Response) => {
  res.json({
    message: 'API Cooperativa el Triunfo',
    version: '1.0.0',
    endpoints: {
      auth: '/api/auth',
      dashboard: '/api/dashboard',
      parametros: '/api/parametros',
      ubicaciones: '/api/ubicaciones',
      tipos_cuenta: '/api/tipos-cuenta',
      tipos_prestamo: '/api/tipos-prestamo',
      semanas_colecta: '/api/semanas-colecta',
      reportes: '/api/reportes',
      impresion: '/api/impresion',
      socios: '/api/socios',
      ahorro: '/api/ahorro',
      funeraria: '/api/funeraria',
      salud: '/api/salud',
      prestamos: '/api/prestamos',
      colecta: '/api/colecta',
    },
  });
});

// Rutas de API
app.use('/api/dashboard', dashboardRouter);
app.use('/api/auth', authRouter);
app.use('/api/parametros', parametrosRouter);
app.use('/api/ubicaciones', ubicacionesRouter);
app.use('/api/personas', personasRouter);
app.use('/api/trabajadores', trabajadoresRouter);
app.use('/api/salud-feria', saludFeriaRouter);
app.use('/api/auditoria', auditoriaRouter);
app.use('/api/tipos-cuenta', tiposCuentaRouter);
app.use('/api/tipos-prestamo', tiposPrestamoRouter);
app.use('/api/semanas-colecta', semanasColectaRouter);
app.use('/api/reportes', reportesRouter);
app.use('/api/impresion', impresionRouter);
app.use('/api/socios', sociosRouter);
app.use('/api/morosidad', morosidadRouter);
app.use('/api/usuarios', usuariosRouter);
app.use('/api/ahorro', ahorroRouter);
app.use('/api/funeraria', funerariaRouter);
app.use('/api/salud', saludRouter);
app.use('/api/consulta-servicios', consultaServiciosRouter);
app.use('/api/asambleas', asambleasRouter);
app.use('/api/multas', multasRouter);
app.use('/api/fondo', fondoRouter);
app.use('/api/inventario', inventarioRouter);
app.use('/api/colecta', colectaRouter);
app.use('/api/prestamos', prestamosRouter);
// El cajero digital: lo del socio va sin autenticar y lo de la caja con su
// permiso, cada grupo resuelve el suyo dentro del router
app.use('/api/cajero-digital', cajeroDigitalRouter);

// ============================================
// 404 HANDLER
// ============================================
app.use((_req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: {
      code: 'NOT_FOUND',
      message: 'Ruta no encontrada',
    },
  });
});

// ============================================
// ERROR HANDLER
// ============================================
app.use(errorHandler);

// ============================================
// START SERVER
// ============================================
const PORT = config.port;

app.listen(PORT, () => {
  logger.info(`🚀 Servidor iniciado en puerto ${PORT}`);
  logger.info(`📝 Ambiente: ${config.nodeEnv}`);
  logger.info(`🌐 CORS habilitado para: ${config.corsOrigin}`);

  iniciarJobSemanalSalud();
  // Tasa BCV al día sin intervención. Se puede desactivar con
  // SINCRONIZAR_TASA=false si se prefiere cargarla a mano.
  if (process.env.SINCRONIZAR_TASA !== 'false') {
    iniciarSincronizacionAutomatica(Number(process.env.TASA_INTERVALO_HORAS ?? 6));
  }

  // El calendario de colecta se mantiene solo: las semanas del año siguiente
  // se crean con meses de antelación, así que en diciembre ya están y nadie
  // tiene que llamar al proveedor para poder seguir cobrando.
  void sembrarParametrosColecta();
  void sembrarParametroFondo();
  void mantenerCalendario();
  iniciarJobCalendarioColecta();
});

// Manejo de errores no capturados
process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', error);
  process.exit(1);
});

export default app;
