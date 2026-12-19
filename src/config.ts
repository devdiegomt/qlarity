/**
 * Validación y tipado de variables de entorno.
 *
 * Se importa como PRIMER módulo en src/index.ts.
 * Si alguna variable obligatoria falta o tiene formato incorrecto,
 * el proceso termina con exit(1) y mensajes claros ANTES de que
 * Express o la DB intenten arrancar.
 *
 * Uso:
 *   import { config } from '../config';   // desde un módulo
 *   import { config } from './config';    // desde index.ts
 *
 * NUNCA usar process.env directamente después de la migración a TS.
 * Todo acceso a env vars debe pasar por este objeto tipado.
 */

import { z } from 'zod';

// ─────────────────────────────────────────────────────────────────────────────
// Helpers de validación
// ─────────────────────────────────────────────────────────────────────────────

const postgresUrl = z
  .string()
  .refine(
    (v) => v.startsWith('postgresql://') || v.startsWith('postgres://'),
    'Debe empezar con postgresql:// o postgres://',
  );

const redisUrl = z
  .string()
  .refine((v) => v.startsWith('redis://') || v.startsWith('rediss://'), 'Debe empezar con redis:// o rediss://');

const hexKey = (bytes: number) =>
  z
    .string()
    .regex(
      new RegExp(`^[0-9a-fA-F]{${bytes * 2}}$`),
      `Debe ser exactamente ${bytes * 2} caracteres hex (${bytes} bytes). ` +
        `Generar con: node -e "console.log(require('crypto').randomBytes(${bytes}).toString('hex'))"`,
    );

const notPlaceholder = (hint: string) =>
  z.string().refine(
    (v) =>
      !v.includes('cambia-esto') &&
      !v.includes('change-this') &&
      !v.includes('genera-un') &&
      !v.includes('tu-token') &&
      !v.includes('xxx'),
    hint,
  );

// ─────────────────────────────────────────────────────────────────────────────
// Schema
// ─────────────────────────────────────────────────────────────────────────────

const envSchema = z.object({
  // ── Server ────────────────────────────────────────────────────────────────
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

  // ── Database ──────────────────────────────────────────────────────────────
  DATABASE_URL: postgresUrl,
  REDIS_URL: redisUrl.optional(),

  // ── JWT ───────────────────────────────────────────────────────────────────
  JWT_SECRET: z
    .string()
    .min(32, 'Debe tener al menos 32 caracteres')
    .and(
      notPlaceholder(
        'JWT_SECRET tiene el valor placeholder. ' +
          "Genera uno con: node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"",
      ),
    ),
  JWT_ACCESS_EXPIRES: z.string().default('15m'),
  JWT_REFRESH_EXPIRES: z.string().default('7d'),

  // ── Encryption ────────────────────────────────────────────────────────────
  // ⚠️ Esta key es OBLIGATORIA para billing. Sin ella la app no puede
  //    cifrar/descifrar billing_api_key de los tenants.
  ENCRYPTION_KEY: hexKey(32),

  // ── CORS ─────────────────────────────────────────────────────────────────
  CORS_ORIGIN: z.string().default('http://localhost:5173'),

  // ── Rate limiting ─────────────────────────────────────────────────────────
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900_000), // 15 min
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),
  STRICT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),

  // ── Super admin ──────────────────────────────────────────────────────────
  SUPER_ADMIN_EMAIL: z.string().email('SUPER_ADMIN_EMAIL inválido'),
  SUPER_ADMIN_PASSWORD: z.string().min(8, 'SUPER_ADMIN_PASSWORD debe tener mínimo 8 caracteres'),

  // ── WhatsApp / n8n (opcionales) ──────────────────────────────────────────
  TENANT_PHONE: z.string().optional(),
  N8N_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  N8N_AUTH_TOKEN: z.string().default(''),
  RECONNECT_INTERVAL_MS: z.coerce.number().int().positive().default(5_000),

  N8N_WEBHOOK_URL_PUBLIC: z.string().optional(),
  N8N_HOST: z.string().default('localhost'),
  N8N_PROTOCOL: z.enum(['http', 'https']).default('http'),

  // ── Sentry (opcional) ────────────────────────────────────────────────────
  SENTRY_DSN: z.string().url().optional(),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.1),
  SENTRY_RELEASE: z.string().optional(),

  // ── Retención de datos personales (Ley 1581) ─────────────────────────────
  // Los plazos son una decisión del responsable del tratamiento, no una
  // constante técnica. Por eso son configurables, y `0` desactiva la tarea.
  // Ver src/shared/db/retencion.ts y docs/05-seguridad.md §5.
  DATA_RETENTION_MESSAGES_MONTHS: z.coerce.number().int().min(0).default(12),
  DATA_RETENTION_CUSTOMERS_MONTHS: z.coerce.number().int().min(0).default(0),

  // La bitacora de acciones se guarda mas tiempo que las conversaciones: su
  // valor esta en poder mirar atras cuando alguien por fin nota algo raro, y
  // eso rara vez pasa la misma semana. No contiene datos de clientes (solo
  // nombres de campos), pero si que hizo cada empleado, que es dato personal
  // del empleado — de ahi que tenga plazo y no sea para siempre.
  DATA_RETENTION_AUDIT_MONTHS: z.coerce.number().int().min(0).default(24),

  // Fotos de recepción: días que se guardan. Las de un turno con reclamo
  // abierto no se borran. 0 desactiva la purga.
  DATA_RETENTION_PHOTOS_DAYS: z.coerce.number().int().min(0).default(90),

  // ── Fotos (Supabase Storage) ─────────────────────────────────────────────
  // Sin las dos primeras, en producción las fotos quedan desactivadas (el disco
  // de Render se borra en cada despliegue); en desarrollo y pruebas se guardan
  // en FOTOS_DIR. Ver shared/storage/fotos.ts.
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  FOTOS_BUCKET: z.string().default('fotos-recepcion'),
  FOTOS_DIR: z.string().optional(),
  // Imágenes de la página pública del lavadero (logo, portada, trabajos): otro
  // bucket, público. Se crea solo si no existe. Ver shared/storage/fotos.ts.
  PAGINA_BUCKET: z.string().default('pagina-publica'),

  // ── Captcha de la página de reservas (Cloudflare Turnstile, gratis) ──────
  // Opcional: sin las dos, la página funciona sin captcha (como antes). Con
  // ellas, cada reserva web tiene que traer un token válido.
  TURNSTILE_SITE_KEY: z.string().optional(),
  TURNSTILE_SECRET: z.string().optional(),

  // ── Precio fundador ──────────────────────────────────────────────────────
  // Lo que promete la página de Qlarity: los primeros lavaderos pagan menos el
  // primer año. Se aplica solo al registrarse mientras queden cupos. 0 lo apaga.
  FUNDADORES_CUPOS: z.coerce.number().int().min(0).default(20),
  FUNDADORES_DESCUENTO: z.coerce.number().int().min(1).max(90).default(30),

  // ── Sesión en cookie ─────────────────────────────────────────────────────
  // El refresh token va en una cookie httpOnly, no en localStorage, para que un
  // XSS no se lleve siete días de sesión renovable. Ver modules/auth/cookies.ts.
  //
  // `lax` alcanza cuando el panel y la API comparten dominio registrable
  // (app.lavadero.com y api.lavadero.com). Si están en dominios distintos hace
  // falta `none`, y entonces lo único que queda contra CSRF es la cabecera de
  // intención — que se exige siempre, justamente por esto.
  AUTH_COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),

  // Si el login además devuelve el refresh token en el cuerpo. Por defecto NO:
  // devolverlo invita a guardarlo donde no debe estar, que es la brecha entera.
  // Poner `true` sólo para no dejar sin sesión a un frontend viejo mientras se
  // despliega el nuevo, y volver a `false` después.
  AUTH_REFRESH_IN_BODY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  // ── Verificación en dos pasos del superadministrador ─────────────────────
  // `obligatoria`: las rutas de /api/superadmin no responden hasta que la
  // cuenta active la verificación en dos pasos (ver modules/auth/dosPasos.ts).
  // `opcional` existe sólo para las pruebas automáticas, que entran como
  // superadministrador sin teléfono; en producción no se acepta.
  SUPERADMIN_2FA: z.enum(['obligatoria', 'opcional']).default('obligatoria'),

  // ── Misc ─────────────────────────────────────────────────────────────────
  TIMEZONE: z.string().default('America/Bogota'),
});

// ─────────────────────────────────────────────────────────────────────────────
// Parse y salida en caso de error
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Una variable vacía cuenta como no definida.
 *
 * En docker-compose, `VAR: ${VAR:-}` no deja la variable sin definir: la
 * define como string vacío. Zod entonces ve un valor presente, `.optional()`
 * no aplica y el formato se valida contra '' — SENTRY_DSN='' fallaba como
 * "Invalid url" y tumbaba el arranque del backend por una variable que
 * justamente es opcional. Lo mismo haría cualquier default con `''`.
 */
const envSinVacios = Object.fromEntries(
  Object.entries(process.env).filter(([, v]) => v !== ''),
);

const result = envSchema.safeParse(envSinVacios);

if (!result.success) {
  // eslint-disable-next-line no-console
  console.error('\n❌  Variables de entorno inválidas o faltantes:\n');
  for (const issue of result.error.issues) {
    const path = issue.path.join('.');
    // eslint-disable-next-line no-console
    console.error(`   ${path}: ${issue.message}`);
  }
  // eslint-disable-next-line no-console
  console.error('\n💡  Revisa tu .env comparándolo con .env.example\n');
  process.exit(1);
}

if (result.data.NODE_ENV === 'production' && result.data.SUPERADMIN_2FA !== 'obligatoria') {
  // eslint-disable-next-line no-console
  console.error('\n❌  SUPERADMIN_2FA=opcional no se permite en producción: quítala.\n');
  process.exit(1);
}

export const config = result.data;

/** Tipo inferido de la configuración validada. */
export type Config = typeof config;

/** Helpers de acceso frecuente */
export const isProd = config.NODE_ENV === 'production';
export const isDev  = config.NODE_ENV === 'development';
export const isTest = config.NODE_ENV === 'test';