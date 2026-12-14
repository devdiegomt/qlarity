/**
 * Cloudflare Turnstile: el captcha de las páginas públicas (reservas,
 * registro, «olvidé mi contraseña»). Sin `TURNSTILE_SECRET` no hay captcha y
 * todo funciona igual que antes.
 */
import { config } from '../../config';
import logger from '../utils/logger';

export const captchaActivo = (): boolean => Boolean(config.TURNSTILE_SECRET);

/** La llave pública para el panel, sólo si el captcha está activo. */
export const llaveCaptcha = (): string | null => (config.TURNSTILE_SECRET ? config.TURNSTILE_SITE_KEY ?? null : null);

/**
 * Verifica el token de Turnstile. Si Cloudflare no responde, no se bloquea a
 * nadie por eso: se anota y se deja pasar, porque los topes por IP siguen.
 */
export async function captchaValido(token: string | undefined, ip: string | undefined, para: string): Promise<boolean> {
  if (!captchaActivo()) return true;
  if (!token) return false;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: config.TURNSTILE_SECRET!, response: token, ...(ip ? { remoteip: ip } : {}) }),
      signal: AbortSignal.timeout(8_000),
    });
    const r = (await res.json()) as { success?: boolean };
    return r.success === true;
  } catch (err) {
    logger.error({ err, para }, 'Turnstile no respondió: se deja pasar');
    return true;
  }
}
