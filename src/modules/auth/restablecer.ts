/**
 * Restablecer una contraseña olvidada.
 *
 * ## Los enlaces
 *
 * Un enlace lleva un token aleatorio de 32 bytes. En la base sólo queda su
 * hash SHA-256 (`restablecimientos_clave`), así que quien lea la base no puede
 * usarlo. Se usa **una vez**, vence (30 minutos el del correo, 24 horas el que
 * genera el superadministrador para mandarlo por WhatsApp), y uno nuevo anula
 * los anteriores del mismo usuario. Al usarlo se cierran todas las sesiones
 * abiertas de ese usuario: si alguien más tenía su contraseña, queda afuera.
 *
 * ## Quién lo pide
 *
 * - **El usuario**, desde «¿Olvidaste tu contraseña?» (`POST /api/auth/olvide`),
 *   si el correo está configurado. La respuesta es siempre la misma exista o no
 *   el correo: así no sirve para averiguar quién tiene cuenta. Captcha y topes
 *   por IP y por correo.
 * - **El superadministrador**, desde el detalle del lavadero: genera el enlace y
 *   se lo manda a la persona por WhatsApp. Es el camino mientras no haya correo.
 * - **Un operario** no necesita esto: el administrador de su lavadero le pone
 *   una contraseña nueva desde Usuarios.
 */
import crypto from 'crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import * as db from '../../shared/db';
import logger from '../../shared/utils/logger';
import { AppError } from '../../shared/middleware/errorHandler';
import { hashPassword } from '../../shared/utils/password';
import { problemaDeClave } from '../../shared/utils/claveSegura';
import { captchaValido } from '../../shared/http/captcha';
import { correoActivo, enviarCorreo, html } from '../../shared/http/correo';
import { urlPanel } from '../suscripcion/suscripcion';

export const VIGENCIA_CORREO_MIN = 30;
export const VIGENCIA_SUPERADMIN_H = 24;

const hash = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

/** Crea un enlace y anula los anteriores del usuario. Devuelve la URL (con el token: no se guarda en ningún lado). */
export async function crearEnlace(
  userId: string,
  origen: 'correo' | 'superadmin',
  creadoPor: string | null,
  ip: string | null,
): Promise<{ url: string; vence: string }> {
  const token = crypto.randomBytes(32).toString('base64url');
  const minutos = origen === 'correo' ? VIGENCIA_CORREO_MIN : VIGENCIA_SUPERADMIN_H * 60;
  await db.query(
    `UPDATE restablecimientos_clave SET usado_at = NOW() WHERE user_id = $1 AND usado_at IS NULL AND expires_at > NOW()`,
    [userId],
  );
  const { rows } = await db.query<{ vence: string }>(
    `INSERT INTO restablecimientos_clave (user_id, token_hash, origen, creado_por, ip, expires_at)
     VALUES ($1, $2, $3, $4, $5, NOW() + make_interval(mins => $6))
     RETURNING to_char(expires_at AT TIME ZONE 'America/Bogota', 'YYYY-MM-DD HH24:MI') AS vence`,
    [userId, hash(token), origen, creadoPor, ip?.slice(0, 64) ?? null, minutos],
  );
  return { url: `${urlPanel()}/restablecer?token=${token}`, vence: rows[0].vence };
}

// ─── «¿Olvidaste tu contraseña?» ────────────────────────────────────────────

export const esquemaOlvide = z.object({
  email: z.string().trim().toLowerCase().email('Email inválido').max(150),
  captcha: z.string().max(4096).optional(),
});

/** Lo que responde siempre, exista o no el correo. */
const RESPUESTA_OLVIDE = {
  message: 'Si ese correo tiene una cuenta en Qlarity, te enviamos un enlace para crear una contraseña nueva. Revisa también la carpeta de spam.',
};

export async function olvide(req: Request, res: Response): Promise<void> {
  const { email, captcha } = req.body as z.infer<typeof esquemaOlvide>;
  if (!(await captchaValido(captcha, req.ip, 'olvide'))) throw new AppError('Completa la verificación de seguridad', 400);
  if (!correoActivo()) {
    // Sin correo no hay cómo mandar el enlace: se dice, y el panel ofrece
    // escribirle a soporte. No revela si el correo existe.
    res.json({ correo: false, message: 'Para recuperar tu contraseña escríbenos y te ayudamos a crear una nueva.' });
    return;
  }

  const { rows } = await db.query<{ id: string; first_name: string }>(
    'SELECT id, first_name FROM users WHERE email = $1 AND is_active = true LIMIT 1',
    [email],
  );
  if (rows[0]) {
    // Uno cada 5 minutos por usuario: el tope por IP no frena a quien rota IPs
    // para llenarle el correo a alguien.
    const { rowCount: reciente } = await db.query(
      `SELECT 1 FROM restablecimientos_clave WHERE user_id = $1 AND origen = 'correo' AND created_at > NOW() - INTERVAL '5 minutes'`,
      [rows[0].id],
    );
    if (!reciente) {
      const { url } = await crearEnlace(rows[0].id, 'correo', null, req.ip ?? null);
      const nombre = rows[0].first_name;
      await enviarCorreo({
        para: email,
        asunto: 'Crea una contraseña nueva para Qlarity',
        texto:
          `Hola ${nombre}:\n\nPara crear una contraseña nueva entra a este enlace (vence en ${VIGENCIA_CORREO_MIN} minutos y sirve una sola vez):\n\n${url}\n\n` +
          'Si no lo pediste tú, ignora este correo: tu contraseña sigue igual.\n\nQlarity',
        html:
          `<p>Hola ${html(nombre)}:</p><p>Para crear una contraseña nueva entra a este enlace. Vence en ${VIGENCIA_CORREO_MIN} minutos y sirve una sola vez.</p>` +
          `<p><a href="${html(url)}">Crear contraseña nueva</a></p><p>Si no lo pediste tú, ignora este correo: tu contraseña sigue igual.</p><p>Qlarity</p>`,
      });
      logger.info({ userId: rows[0].id }, 'Enlace para restablecer la contraseña enviado por correo');
    }
  }
  res.json({ correo: true, ...RESPUESTA_OLVIDE });
}

// ─── Usar el enlace ─────────────────────────────────────────────────────────

export const esquemaRestablecer = z.object({
  token: z.string().trim().min(20).max(100).regex(/^[A-Za-z0-9_-]+$/),
  password: z.string().max(200),
});

const ENLACE_INVALIDO = 'Este enlace ya no sirve: venció o ya se usó. Pide uno nuevo.';

/** Si el enlace sirve, para mostrar a quién es antes de pedir la contraseña. */
export async function revisarEnlace(req: Request, res: Response): Promise<void> {
  const token = String(req.query.token ?? '');
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw new AppError(ENLACE_INVALIDO, 400);
  const { rows } = await db.query<{ email: string }>(
    `SELECT u.email FROM restablecimientos_clave r JOIN users u ON u.id = r.user_id
      WHERE r.token_hash = $1 AND r.usado_at IS NULL AND r.expires_at > NOW() AND u.is_active`,
    [hash(token)],
  );
  if (!rows[0]) throw new AppError(ENLACE_INVALIDO, 400);
  // El correo a medias: confirma que es la cuenta correcta sin mostrarlo entero.
  const [nombre, dominio] = rows[0].email.split('@');
  res.json({ email: `${nombre.slice(0, 2)}${'•'.repeat(Math.max(1, nombre.length - 2))}@${dominio}` });
}

export async function restablecer(req: Request, res: Response): Promise<void> {
  const { token, password } = req.body as z.infer<typeof esquemaRestablecer>;
  await db.query('BEGIN');
  try {
    const { rows } = await db.query<{ id: string; user_id: string; email: string; first_name: string; last_name: string | null }>(
      `SELECT r.id, r.user_id, u.email, u.first_name, u.last_name
         FROM restablecimientos_clave r JOIN users u ON u.id = r.user_id
        WHERE r.token_hash = $1 AND r.usado_at IS NULL AND r.expires_at > NOW() AND u.is_active
        FOR UPDATE OF r`,
      [hash(token)],
    );
    const r = rows[0];
    if (!r) throw new AppError(ENLACE_INVALIDO, 400);
    const problema = problemaDeClave(password, { email: r.email, nombres: [r.first_name, r.last_name] });
    if (problema) throw new AppError(problema, 400);

    await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [r.user_id, await hashPassword(password)]);
    await db.query('UPDATE restablecimientos_clave SET usado_at = NOW() WHERE user_id = $1 AND usado_at IS NULL', [r.user_id]);
    // Si alguien más tenía la contraseña, queda afuera.
    await db.query(
      `UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, NOW()), expires_at = LEAST(expires_at, NOW())
        WHERE user_id = $1 AND expires_at > NOW()`,
      [r.user_id],
    );
    await db.query('COMMIT');
    logger.info({ userId: r.user_id }, 'Contraseña restablecida con un enlace');
    res.json({ message: 'Listo: tu contraseña cambió. Entra con la nueva.' });
  } catch (err) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw err;
  }
}
