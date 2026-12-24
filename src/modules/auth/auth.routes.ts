import { Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import type { Request } from 'express';
import { config } from '../../config';
import * as authController from './auth.controller';
import { authenticate } from '../../shared/middleware/auth';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { validate, schemas } from '../../shared/middleware/validate';
import { conBypassRls } from '../../shared/middleware/rls';
import { exigirIntencionDelPanel } from './cookies';
import { esquemaOlvide, esquemaRestablecer, olvide, restablecer, revisarEnlace } from './restablecer';
import { llaveCaptcha } from '../../shared/http/captcha';
import { correoActivo } from '../../shared/http/correo';
import * as dosPasos from './dosPasos';

const router = Router();

// La autenticación no puede tener contexto de tenant: el login busca al usuario
// por email justamente para averiguar de qué lavadero es. No se puede filtrar por
// tenant para averiguar el tenant. Es una de las tres puertas de atrás de RLS, y
// está enumerada en shared/middleware/rls.ts.
router.use(conBypassRls('autenticación: el tenant se conoce después de validar'));

// El limite y la ventana salen de config para poder ajustarlos sin tocar
// codigo. STRICT_RATE_LIMIT_MAX existia desde antes y no se usaba en ningun
// lado: era configuracion muerta que sugeria una proteccion inexistente.
const loginLimiter = rateLimit({
  windowMs: config.RATE_LIMIT_WINDOW_MS,
  max: config.STRICT_RATE_LIMIT_MAX,
  skipSuccessfulRequests: true,
  keyGenerator: (req: Request): string => {
    const email = (req.body?.email as string | undefined ?? '').toLowerCase().trim();
    // La IP por bloque IPv6 (ver limiteGlobal.ts): rotar direcciones del mismo
    // bloque no da intentos nuevos.
    const ip = req.ip ? ipKeyGenerator(req.ip) : 'unknown';
    return email ? `${email}|${ip}` : ip;
  },
  message: 'Demasiados intentos de inicio de sesión. Espera 15 minutos.',
});

router.post('/login', loginLimiter, validate(schemas.login), asyncHandler(authController.login));
// `exigirIntencionDelPanel` es la defensa contra CSRF de los dos únicos
// endpoints que se autentican con cookie. Las rutas que cambian datos usan
// `Authorization`, que el navegador nunca adjunta solo, así que no la necesitan.
// Ver modules/auth/cookies.ts.
//
// Ya no valida el cuerpo: el token viene de la cookie. Exigirlo en el cuerpo
// rechazaría justamente el flujo nuevo.
router.post('/refresh', exigirIntencionDelPanel, asyncHandler(authController.refresh));
router.post('/logout', exigirIntencionDelPanel, authenticate, asyncHandler(authController.logout));
router.get('/me', authenticate, asyncHandler(authController.me));

// Olvidé mi contraseña / restablecerla con un enlace (ver restablecer.ts).
// Tope propio por IP, más el de 5 minutos por usuario que pone olvide().
const limiteRestablecer = rateLimit({
  windowMs: 15 * 60 * 1_000,
  max: config.STRICT_RATE_LIMIT_MAX * 2, // el doble del login: el usuario puede equivocarse al escribir la nueva
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos. Espera 15 minutos.' },
});
// Lo que necesitan las páginas públicas del panel (registro, olvidé mi
// contraseña): la llave del captcha, si hay, y si se pueden mandar correos.
router.get('/publico', (_req, res) => {
  res.json({ captchaSiteKey: llaveCaptcha(), correo: correoActivo() });
});
router.post('/olvide', limiteRestablecer, validate(esquemaOlvide), asyncHandler(olvide));
router.get('/restablecer', limiteRestablecer, asyncHandler(revisarEnlace));
router.post('/restablecer', limiteRestablecer, validate(esquemaRestablecer), asyncHandler(restablecer));

// Verificación en dos pasos (ver dosPasos.ts). El segundo paso del login tiene
// tope por IP; además dosPasos bloquea la cuenta 15 minutos al quinto código
// equivocado, venga de donde venga.
const limiteDosPasos = rateLimit({
  windowMs: config.RATE_LIMIT_WINDOW_MS,
  max: config.STRICT_RATE_LIMIT_MAX * 2,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiados intentos. Espera 15 minutos.' },
});
router.post(
  '/2fa/verificar',
  limiteDosPasos,
  validate(dosPasos.esquemaVerificar),
  asyncHandler(dosPasos.verificar(authController.emitirSesionPorId)),
);
router.get('/2fa', authenticate, asyncHandler(dosPasos.estado));
router.post('/2fa/iniciar', authenticate, limiteDosPasos, validate(dosPasos.esquemaIniciar), asyncHandler(dosPasos.iniciar));
router.post(
  '/2fa/activar',
  authenticate,
  limiteDosPasos,
  validate(dosPasos.esquemaActivar),
  asyncHandler(dosPasos.activar(authController.anularSesionesYCookie)),
);
router.post('/2fa/desactivar', authenticate, limiteDosPasos, validate(dosPasos.esquemaDesactivar), asyncHandler(dosPasos.desactivar));

// Cambiar la contraseña propia. Va acá y no en `users` porque las rutas de
// `users` exigen tenant, y el superadministrador no tiene — era la única cuenta
// del sistema que no podía rotar su credencial. Ver el controlador.
router.patch(
  '/password',
  authenticate,
  validate(schemas.cambiarPropiaPassword),
  asyncHandler(authController.cambiarPropiaPassword),
);

export default router;