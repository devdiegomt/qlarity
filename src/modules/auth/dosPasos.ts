/**
 * Verificación en dos pasos (TOTP, RFC 6238).
 *
 * Además de la contraseña, un código de 6 dígitos que cambia cada 30 segundos
 * y genera una app autenticadora (Google Authenticator, Microsoft
 * Authenticator, 1Password, Authy...) en el teléfono de la persona. Quien se
 * robe o adivine la contraseña no entra sin el teléfono.
 *
 * Cualquier usuario la puede activar desde «Mi cuenta». Para el
 * **superadministrador es obligatoria**: las rutas de /api/superadmin no
 * responden hasta que la active (`exigirDosPasosSuperadmin`). Es la cuenta que
 * ve todos los lavaderos.
 *
 * ## Cómo funciona
 *
 * - **Activar** (`/auth/2fa/iniciar` con la contraseña → QR; `/auth/2fa/activar`
 *   con el primer código). La semilla se guarda cifrada con ENCRYPTION_KEY. Al
 *   activarla se entregan 10 **códigos de respaldo** (se muestran una vez; en la
 *   base sólo queda su hash) y se cierran todas las sesiones: una abierta antes
 *   con la contraseña sola no queda viva.
 * - **Entrar**: si la cuenta la tiene activa, `/auth/login` no abre sesión;
 *   devuelve un *desafío* (firmado, 5 minutos) y la sesión se abre en
 *   `/auth/2fa/verificar` con el desafío y el código (o uno de respaldo).
 * - **Desactivar**: contraseña y código.
 *
 * ## Defensas
 *
 * - Un código **no sirve dos veces** aunque siga vigente (`totp_ultimo_paso`).
 * - Cada código de respaldo sirve **una vez**.
 * - **Cinco códigos equivocados bloquean 15 minutos** el segundo paso de esa
 *   cuenta, venga de donde venga, además del tope por IP.
 * - El desafío se firma con una llave **derivada** del JWT_SECRET, distinta de
 *   la de los access tokens: no sirve como sesión. Y deja de servir si la
 *   contraseña cambia.
 * - Restablecer la contraseña **no** desactiva la verificación en dos pasos.
 *
 * Si alguien pierde el teléfono **y** los códigos de respaldo, se desactiva a
 * mano en la base (docs/05-seguridad.md, «Verificación en dos pasos»).
 */
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import * as db from '../../shared/db';
import { AppError } from '../../shared/middleware/errorHandler';
import { config } from '../../config';
import { encrypt, decrypt } from '../../shared/utils/crypto';
import logger from '../../shared/utils/logger';

// ─── TOTP (RFC 6238 sobre HOTP, RFC 4226) ────────────────────────────────────

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const PERIODO_S = 30;
const DIGITOS = 6;
/** Pasos de tolerancia hacia cada lado: el reloj del teléfono puede ir corrido. */
const VENTANA = 1;

export function aBase32(buf: Buffer): string {
  let bits = 0;
  let valor = 0;
  let salida = '';
  for (const byte of buf) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      salida += ALFABETO[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) salida += ALFABETO[(valor << (5 - bits)) & 31];
  return salida;
}

export function deBase32(texto: string): Buffer {
  const limpio = texto.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let valor = 0;
  const bytes: number[] = [];
  for (const c of limpio) {
    const i = ALFABETO.indexOf(c);
    if (i < 0) throw new Error('base32 inválido');
    valor = (valor << 5) | i;
    bits += 5;
    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** HOTP: el código para el contador `paso`. */
export function codigoHotp(secreto: Buffer, paso: number, digitos = DIGITOS): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(paso));
  const h = crypto.createHmac('sha1', secreto).update(contador).digest();
  const o = h[h.length - 1] & 0x0f;
  const binario = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(binario % 10 ** digitos).padStart(digitos, '0');
}

export function pasoDe(ms: number = Date.now()): number {
  return Math.floor(ms / 1000 / PERIODO_S);
}

/**
 * ¿`codigo` es válido para la semilla en este momento? Devuelve el paso que
 * coincidió (para no aceptarlo de nuevo), o null.
 */
export function pasoValido(secreto: Buffer, codigo: string, ms: number = Date.now()): number | null {
  if (!/^\d{6}$/.test(codigo)) return null;
  const actual = pasoDe(ms);
  const esperado = Buffer.from(codigo);
  for (let d = -VENTANA; d <= VENTANA; d++) {
    const candidato = Buffer.from(codigoHotp(secreto, actual + d));
    if (crypto.timingSafeEqual(candidato, esperado)) return actual + d;
  }
  return null;
}

export function uriOtpauth(secretoB32: string, email: string): string {
  const etiqueta = encodeURIComponent(`Qlarity:${email}`);
  return `otpauth://totp/${etiqueta}?secret=${secretoB32}&issuer=Qlarity&algorithm=SHA1&digits=${DIGITOS}&period=${PERIODO_S}`;
}

// ─── Códigos de respaldo ─────────────────────────────────────────────────────

export const CANTIDAD_RESPALDO = 10;

/** 10 caracteres base32 (50 bits), en dos grupos: `abcde-fghij`. */
function codigoRespaldo(): string {
  const s = aBase32(crypto.randomBytes(7)).slice(0, 10).toLowerCase();
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

const normalizarRespaldo = (c: string) => c.toLowerCase().replace(/[^a-z2-7]/g, '');
const hashRespaldo = (c: string) => crypto.createHash('sha256').update(normalizarRespaldo(c)).digest('hex');

// ─── Estado en la base ───────────────────────────────────────────────────────

interface FilaDosPasos {
  id: string;
  email: string;
  role: string;
  password_hash: string;
  totp_secreto: string | null;
  totp_activo: boolean;
  totp_respaldo: string[] | null;
  totp_bloqueado_hasta: Date | null;
}

async function leer(userId: string): Promise<FilaDosPasos> {
  const { rows } = await db.query<FilaDosPasos>(
    `SELECT id, email, role, password_hash, totp_secreto, totp_activo, totp_respaldo, totp_bloqueado_hasta
       FROM users WHERE id = $1 AND is_active = true`,
    [userId],
  );
  if (!rows[0]) throw new AppError('Usuario no encontrado', 404);
  return rows[0];
}

export const MAX_FALLOS = 5;
export const BLOQUEO_MIN = 15;
const BLOQUEADO = `Demasiados códigos equivocados. Espera ${BLOQUEO_MIN} minutos y vuelve a intentar.`;

/**
 * Comprueba un código de la app (o, si `respaldo`, uno de respaldo) y lo
 * consume. Cuenta los fallos y bloquea al quinto. Devuelve si sirvió.
 */
async function comprobarCodigo(fila: FilaDosPasos, codigoCrudo: string, respaldo: boolean): Promise<boolean> {
  if (fila.totp_bloqueado_hasta && fila.totp_bloqueado_hasta > new Date()) {
    throw new AppError(BLOQUEADO, 429);
  }
  const codigo = codigoCrudo.trim();
  let sirvio = false;

  if (/^\d{6}$/.test(codigo.replace(/\s/g, '')) && fila.totp_secreto) {
    const secreto = deBase32(decrypt(fila.totp_secreto)!);
    const paso = pasoValido(secreto, codigo.replace(/\s/g, ''));
    if (paso !== null) {
      // Atómico: dos peticiones con el mismo código no pasan las dos.
      const { rowCount } = await db.query(
        `UPDATE users SET totp_ultimo_paso = $2
          WHERE id = $1 AND (totp_ultimo_paso IS NULL OR totp_ultimo_paso < $2)`,
        [fila.id, paso],
      );
      sirvio = (rowCount ?? 0) > 0;
    }
  } else if (respaldo && normalizarRespaldo(codigo).length === 10) {
    const h = hashRespaldo(codigo);
    const { rowCount } = await db.query(
      `UPDATE users SET totp_respaldo = array_remove(totp_respaldo, $2)
        WHERE id = $1 AND $2 = ANY(totp_respaldo)`,
      [fila.id, h],
    );
    sirvio = (rowCount ?? 0) > 0;
    if (sirvio) logger.info({ userId: fila.id }, 'Se usó un código de respaldo');
  }

  if (sirvio) {
    await db.query('UPDATE users SET totp_fallos = 0, totp_bloqueado_hasta = NULL WHERE id = $1', [fila.id]);
    return true;
  }

  const { rows } = await db.query<{ totp_fallos: number }>(
    `UPDATE users SET totp_fallos = totp_fallos + 1 WHERE id = $1 RETURNING totp_fallos`,
    [fila.id],
  );
  if ((rows[0]?.totp_fallos ?? 0) >= MAX_FALLOS) {
    await db.query(
      `UPDATE users SET totp_fallos = 0, totp_bloqueado_hasta = NOW() + ($2 || ' minutes')::interval WHERE id = $1`,
      [fila.id, String(BLOQUEO_MIN)],
    );
    logger.warn({ userId: fila.id }, 'Segundo paso bloqueado por códigos equivocados');
    throw new AppError(BLOQUEADO, 429);
  }
  return false;
}

async function exigirPassword(fila: FilaDosPasos, password: string): Promise<void> {
  if (!(await bcrypt.compare(password, fila.password_hash))) {
    throw new AppError('La contraseña es incorrecta', 400);
  }
}

export const dosPasosObligatoria = (role: string): boolean =>
  role === 'super_admin' && config.SUPERADMIN_2FA === 'obligatoria';

// ─── Desafío del login ───────────────────────────────────────────────────────

/**
 * Llave propia del desafío, derivada del JWT_SECRET. Con la misma llave de los
 * access tokens, un desafío pasaría por `authenticate` (trae `sub`): sería una
 * sesión sin segundo paso.
 */
const llaveDesafio = () =>
  crypto.createHmac('sha256', config.JWT_SECRET).update('qlarity:desafio-2fa').digest();

/** Huella de la contraseña: si cambia, el desafío deja de servir. */
const huella = (passwordHash: string) =>
  crypto.createHash('sha256').update(passwordHash).digest('hex').slice(0, 16);

export const VIGENCIA_DESAFIO = '5m';

export function crearDesafio(userId: string, passwordHash: string): string {
  return jwt.sign({ sub: userId, h: huella(passwordHash) }, llaveDesafio(), {
    expiresIn: VIGENCIA_DESAFIO,
    audience: 'qlarity-2fa',
  });
}

function leerDesafio(desafio: string): { sub: string; h: string } {
  try {
    return jwt.verify(desafio, llaveDesafio(), { audience: 'qlarity-2fa' }) as { sub: string; h: string };
  } catch {
    throw new AppError('El inicio de sesión venció. Escribe otra vez tu correo y contraseña.', 401);
  }
}

// ─── Rutas ───────────────────────────────────────────────────────────────────

export const esquemaVerificar = z.object({
  desafio: z.string().min(20).max(2000),
  codigo: z.string().trim().min(6).max(20),
});

/**
 * `POST /auth/2fa/verificar` — segundo paso del login. Abre la sesión con la
 * misma función que el login (`emitir`), que recibe el usuario ya comprobado.
 */
export function verificar(
  emitir: (req: Request, res: Response, userId: string) => Promise<void>,
) {
  return async (req: Request, res: Response): Promise<void> => {
    const { desafio, codigo } = req.body as z.infer<typeof esquemaVerificar>;
    const { sub, h } = leerDesafio(desafio);

    const fila = await leer(sub).catch(() => {
      throw new AppError('El inicio de sesión venció. Escribe otra vez tu correo y contraseña.', 401);
    });
    if (!fila.totp_activo || huella(fila.password_hash) !== h) {
      throw new AppError('El inicio de sesión venció. Escribe otra vez tu correo y contraseña.', 401);
    }
    if (!(await comprobarCodigo(fila, codigo, true))) {
      throw new AppError('El código no es correcto o ya se usó. Espera el siguiente.', 401);
    }
    await emitir(req, res, fila.id);
  };
}

/** `GET /auth/2fa` — cómo está la verificación en dos pasos de la cuenta. */
export async function estado(req: Request, res: Response): Promise<void> {
  const fila = await leer(req.user!.id);
  res.json({
    activa: fila.totp_activo,
    codigosRespaldo: fila.totp_activo ? fila.totp_respaldo?.length ?? 0 : 0,
    obligatoria: dosPasosObligatoria(fila.role),
  });
}

export const esquemaIniciar = z.object({ password: z.string().min(1).max(200) });

/**
 * `POST /auth/2fa/iniciar` — semilla nueva y su QR. Pide la contraseña: con un
 * access token robado no se puede atar la cuenta a otro teléfono.
 */
export async function iniciar(req: Request, res: Response): Promise<void> {
  const fila = await leer(req.user!.id);
  await exigirPassword(fila, (req.body as z.infer<typeof esquemaIniciar>).password);
  if (fila.totp_activo) throw new AppError('La verificación en dos pasos ya está activa.', 409);

  const secreto = aBase32(crypto.randomBytes(20));
  await db.query(
    'UPDATE users SET totp_secreto = $2, totp_ultimo_paso = NULL, totp_fallos = 0 WHERE id = $1',
    [fila.id, encrypt(secreto)],
  );
  res.json({ secreto, uri: uriOtpauth(secreto, fila.email) });
}

export const esquemaActivar = z.object({ codigo: z.string().trim().min(6).max(10) });

/**
 * `POST /auth/2fa/activar` — el primer código confirma que el teléfono quedó
 * bien configurado. Devuelve los códigos de respaldo (única vez) y cierra todas
 * las sesiones.
 */
export function activar(anularSesiones: (userId: string, res: Response) => Promise<void>) {
  return async (req: Request, res: Response): Promise<void> => {
    const fila = await leer(req.user!.id);
    if (fila.totp_activo) throw new AppError('La verificación en dos pasos ya está activa.', 409);
    if (!fila.totp_secreto) throw new AppError('Primero escanea el código QR.', 400);

    const { codigo } = req.body as z.infer<typeof esquemaActivar>;
    if (!(await comprobarCodigo(fila, codigo, false))) {
      throw new AppError('El código no es correcto. Revisa que la hora del teléfono esté en automático.', 400);
    }

    const codigos = Array.from({ length: CANTIDAD_RESPALDO }, codigoRespaldo);
    await db.query(
      `UPDATE users SET totp_activo = true, totp_activado_at = NOW(), totp_respaldo = $2 WHERE id = $1`,
      [fila.id, codigos.map(hashRespaldo)],
    );
    await anularSesiones(fila.id, res);
    logger.info({ userId: fila.id }, 'Verificación en dos pasos activada');
    res.json({ codigos });
  };
}

export const esquemaDesactivar = z.object({
  password: z.string().min(1).max(200),
  codigo: z.string().trim().min(6).max(20),
});

/** `POST /auth/2fa/desactivar` — con la contraseña y un código. */
export async function desactivar(req: Request, res: Response): Promise<void> {
  const fila = await leer(req.user!.id);
  if (!fila.totp_activo) throw new AppError('La verificación en dos pasos no está activa.', 409);
  const { password, codigo } = req.body as z.infer<typeof esquemaDesactivar>;
  await exigirPassword(fila, password);
  if (!(await comprobarCodigo(fila, codigo, true))) {
    throw new AppError('El código no es correcto o ya se usó.', 400);
  }
  await db.query(
    `UPDATE users SET totp_activo = false, totp_secreto = NULL, totp_respaldo = NULL,
                      totp_ultimo_paso = NULL, totp_activado_at = NULL, totp_fallos = 0
      WHERE id = $1`,
    [fila.id],
  );
  logger.warn({ userId: fila.id }, 'Verificación en dos pasos desactivada');
  res.json({
    message: dosPasosObligatoria(fila.role)
      ? 'Verificación en dos pasos desactivada. El panel de administración no abre hasta que la actives de nuevo.'
      : 'Verificación en dos pasos desactivada.',
  });
}

// ─── Obligatoria para el superadministrador ──────────────────────────────────

export const CODIGO_2FA_REQUERIDA = '2FA_REQUERIDA';

/**
 * Va después de `authenticate` en /api/superadmin. Se consulta la base en cada
 * petición (no el token): si la desactiva, deja de pasar en el acto.
 */
export async function exigirDosPasosSuperadmin(req: Request, _res: Response, next: NextFunction): Promise<void> {
  if (req.user?.role !== 'super_admin' || config.SUPERADMIN_2FA !== 'obligatoria') return next();
  const { rows } = await db.query<{ totp_activo: boolean }>(
    'SELECT totp_activo FROM users WHERE id = $1',
    [req.user.id],
  );
  if (!rows[0]?.totp_activo) {
    throw new AppError(
      'Activa la verificación en dos pasos en «Mi cuenta» para usar el panel de administración.',
      403,
      { codigo: CODIGO_2FA_REQUERIDA },
    );
  }
  next();
}
