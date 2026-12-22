import 'dotenv/config';
import './config';
import express, { type Express, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { crearLimiteGlobal, crearLimitePublico } from './shared/middleware/limiteGlobal';

import authRoutes        from './modules/auth/auth.routes';
import tenantRoutes      from './modules/tenants/tenant.routes';
import customerRoutes    from './modules/customers/customers.routes';
import vehicleRoutes     from './modules/vehicles/vehicles.routes';
import serviceRoutes     from './modules/services/services.routes';
import appointmentRoutes from './modules/appointments/appointments.routes';
import paymentRoutes     from './modules/payments/payments.routes';
import userRoutes        from './modules/users/users.routes';
import historyRoutes     from './modules/history/history.routes';
import reportRoutes      from './modules/reports/reports.routes';
import onboardingRoutes  from './modules/onboarding/onboarding.routes';
import superadminRoutes  from './modules/superadmin/superadmin.routes';
import billingRoutes     from './modules/billing/billing.routes';
import waBridgeRoutes    from './modules/whatsapp/wa-bridge.routes';
import auditRoutes       from './modules/audit/audit.routes';
import publicoRoutes from './modules/publico/publico.routes';
import resenasRoutes from './modules/resenas/resenas.routes';
import paquetesRoutes from './modules/fidelizacion/paquetes.routes';
import { suscripcionRoutes, confirmacionEpaycoRoutes } from './modules/suscripcion/suscripcion.routes';
import { initBooking }   from './modules/whatsapp/wa-bridge.booking';
import { almacenLocal, almacenPublicoLocal } from './shared/storage/fotos';
import Redis             from 'ioredis';

import logger, { httpLogger } from './shared/utils/logger';
import { auditarAcciones } from './shared/middleware/auditoria';
import { errorHandler } from './shared/middleware/errorHandler';
import { initCronJobs } from './shared/db/cron';
import { verificarRls } from './shared/db/rls';
import { diagnosticoProxy } from './shared/middleware/diagnosticoProxy';
import { confiarEnProxy } from './shared/http/ipCliente';
import reporteCsp from './shared/http/reporteCsp';

const app: Express = express();
// La IP real del visitante detrás de Cloudflare y Render (brecha #7): ver
// shared/http/ipCliente.ts. Antes req.ip era la del balanceador para todos.
app.set('trust proxy', confiarEnProxy);
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

// ---------------------------------------------------------------------------
// Middleware Global
// ---------------------------------------------------------------------------
app.use(helmet());
app.use(
  cors({
    origin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
    credentials: true,
    // El nombre del archivo de las exportaciones: sin esto, desde otro origen
    // el navegador no deja leerlo y la descarga sale como «qlarity.csv».
    exposedHeaders: ['Content-Disposition', 'RateLimit-Reset'],
  }),
);
app.use(express.json({ limit: '1mb' }));
// Express 5 deja `req.body` en `undefined` si la petición no trae cuerpo (el 4
// ponía `{}`). Varios controladores sin validación hacen `const { x } = req.body`
// en rutas que se llaman sin cuerpo (activar/desactivar, generar un enlace):
// con `undefined` eso es un TypeError y un 500. Se mantiene lo de antes.
app.use((req, _res, next) => {
  if (req.body === undefined) req.body = {};
  next();
});
// Temporal, apagado salvo DIAGNOSTICO_PROXY=1: ver diagnosticoProxy.ts (brecha #7).
app.use(diagnosticoProxy);
app.use(httpLogger());

// Rate limiting global: por usuario si hay sesión, por IP si no. Por qué no
// sólo por IP: ver shared/middleware/limiteGlobal.ts.
//
// NO cubre /api/wa-bridge: ese trafico llega todo desde n8n, que es una sola
// direccion, asi que una cuota por IP la comparten todos los clientes del
// lavadero y unos 20 mensajes la agotan. Esas rutas van autenticadas con
// N8N_API_KEY y llevan su propio limitador por cliente de WhatsApp
// (wa-bridge.routes.ts).
const limiter = crearLimiteGlobal({
  windowMs: process.env.RATE_LIMIT_WINDOW_MS
    ? parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10)
    : 15 * 60 * 1_000,
  max: process.env.RATE_LIMIT_MAX ? parseInt(process.env.RATE_LIMIT_MAX, 10) : 100,
  // Con sesión: 40 por minuto de promedio. Ver crearLimiteGlobal.
  maxUsuario: process.env.RATE_LIMIT_USUARIO_MAX ? parseInt(process.env.RATE_LIMIT_USUARIO_MAX, 10) : 600,
});
// Las páginas públicas van en un balde propio, por lavadero: ver
// crearLimitePublico. Si compartieran el global, martillar una página de
// reservas dejaría a todos sin poder iniciar sesión.
const limitePublico = crearLimitePublico({
  windowMs: 15 * 60 * 1_000,
  max: process.env.PUBLIC_RATE_LIMIT_MAX ? parseInt(process.env.PUBLIC_RATE_LIMIT_MAX, 10) : 300,
});
app.use('/api/publico', limitePublico);
app.use('/api/', (req, res, next) =>
  req.path.startsWith('/wa-bridge') || req.path.startsWith('/publico') ? next() : limiter(req, res, next),
);

// ---------------------------------------------------------------------------
// Health Check
// ---------------------------------------------------------------------------
// Lo que bloquea la CSP del panel: ver shared/http/reporteCsp.ts.
app.use('/api/csp-reporte', reporteCsp);

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    env: process.env.NODE_ENV,
  });
});

// ---------------------------------------------------------------------------
// Auditoría de acciones
// ---------------------------------------------------------------------------
// Va una vez y arriba, antes de las rutas, para que cubra también las que se
// agreguen después. Registrar acción por acción en cada controller es lo que se
// olvida: en este proyecto `validateId` existía desde el principio y estaba
// puesto en una de veinte rutas. Ver shared/middleware/auditoria.ts.
app.use(auditarAcciones);

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
app.use('/api/auth',         authRoutes);
app.use('/api/tenants',      tenantRoutes);
app.use('/api/customers',    customerRoutes);
app.use('/api/vehicles',     vehicleRoutes);
app.use('/api/services',     serviceRoutes);
app.use('/api/appointments', appointmentRoutes);
app.use('/api/payments',     paymentRoutes);
app.use('/api/users',        userRoutes);
app.use('/api/history',      historyRoutes);
app.use('/api/reports',      reportRoutes);
app.use('/api/billing',      billingRoutes);
app.use('/api/onboarding',   onboardingRoutes);
app.use('/api/superadmin',   superadminRoutes);
app.use('/api/audit',        auditRoutes);
app.use('/api/calificaciones', resenasRoutes);
app.use('/api/paquetes',     paquetesRoutes);
app.use('/api/suscripcion',  suscripcionRoutes);
app.use('/api/epayco',       confirmacionEpaycoRoutes);
// Sin sesión: el aviso de privacidad y la página de reservas de cada lavadero.
app.use('/api/publico',      publicoRoutes);

// Fotos guardadas en disco (sólo desarrollo y pruebas; en producción están en
// Supabase Storage y el enlace firmado apunta allá). La firma y el vencimiento
// van en el enlace: un <img> no manda la cabecera Authorization.
app.get(/^\/api\/archivos\/(.+)$/, (req: Request, res: Response) => {
  const local = almacenLocal();
  if (!local) {
    res.status(404).json({ error: 'No encontrado' });
    return;
  }
  const ruta = (req.params as Record<string, string>)[0];
  void local
    .leerFirmado(ruta, Number(req.query.vence), String(req.query.firma ?? ''))
    .then((bytes) => {
      if (!bytes) {
        res.status(404).json({ error: 'Enlace vencido o inválido' });
        return;
      }
      const ext = ruta.split('.').pop();
      res.setHeader('Content-Type', ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=600');
      // helmet pone same-origin y en desarrollo el panel corre en otro puerto.
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.send(bytes);
    });
});

// Imágenes de la página pública cuando no hay Supabase (desarrollo y pruebas).
// En producción salen directo del CDN de Supabase y esta ruta da 404.
app.get(/^\/api\/publicos\/(.+)$/, (req: Request, res: Response) => {
  const local = almacenPublicoLocal();
  const ruta = (req.params as Record<string, string>)[0];
  if (!local) {
    res.status(404).json({ error: 'No encontrado' });
    return;
  }
  void local.leer(ruta).then((bytes) => {
    if (!bytes) {
      res.status(404).json({ error: 'No encontrado' });
      return;
    }
    const ext = ruta.split('.').pop() ?? '';
    const tipos: Record<string, string> = { png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm' };
    res.setHeader('Content-Type', tipos[ext] ?? 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(bytes);
  });
});

// WhatsApp AI Bridge (consumido por n8n)
app.use('/api/wa-bridge', waBridgeRoutes);

// ---------------------------------------------------------------------------
// Error Handler (siempre al final)
// ---------------------------------------------------------------------------
app.use(errorHandler);

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
// En tests (NODE_ENV=test) NO levantamos el servidor — supertest usa `app`
// directamente y abrir un puerto crearía conflictos al correr en paralelo.
if (process.env.NODE_ENV !== 'test') {
  // Última red, no un sustituto de manejar los errores donde ocurren.
  //
  // En Node 20 una promesa rechazada que nadie maneja termina el proceso. Para
  // un script eso está bien; para un servidor convierte "una tarea de fondo no
  // pudo hablar con la base" en "la API entera se cae", que es exactamente lo
  // que pasó en producción: un cron sin `catch` y un ciclo de reinicios cada 5
  // minutos.
  //
  // Cada caso concreto se maneja donde corresponde —`asyncHandler` en las rutas,
  // `correrTarea` en los crons—. Esto es para el que se escape: se anota con el
  // stack completo y el servidor sigue atendiendo. Si aparece en el log, es un
  // bug a arreglar, no ruido a ignorar.
  process.on('unhandledRejection', (razon) => {
    logger.error({ err: razon }, 'Promesa rechazada sin manejar');
  });

  app.listen(PORT, () => {
    logger.info(`🚿 Carwash API corriendo en puerto ${PORT}`);
    logger.info(`   Ambiente: ${process.env.NODE_ENV ?? 'development'}`);
    logger.info(`   Health:   http://localhost:${PORT}/api/health`);
    logger.info(`   WA Bridge: http://localhost:${PORT}/api/wa-bridge`);
  });

  // Lo primero que conviene saber: si el aislamiento entre lavaderos lo está
  // exigiendo el motor o sólo la disciplina de cada consulta.
  void verificarRls();

  initCronJobs();

  // Redis guarda el avance de las conversaciones de agendamiento por WhatsApp.
  // Va dentro de este guard para no dejar una conexión abierta durante los
  // tests. Si falta, el resto de la API sigue igual y solo agendar da 503.
  if (process.env.REDIS_URL) {
    const redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 2 });
    redis.on('error', (err: Error) =>
      logger.error({ err: err.message }, 'Redis: error de conexión'),
    );
    redis.on('connect', () => logger.info('Redis conectado'));
    initBooking(redis);
  } else {
    logger.warn('REDIS_URL no configurado: el agendamiento por WhatsApp queda deshabilitado');
  }
}

export default app;