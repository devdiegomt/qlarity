/**
 * Envío de correos con Resend (resend.com), por su API HTTP.
 *
 * Apagado hasta tener `RESEND_API_KEY` y `CORREO_REMITENTE` (por ejemplo
 * «Qlarity <no-responder@tudominio.com>»). Resend sólo envía a cualquier
 * destinatario desde un dominio verificado, y el dominio se compra en 2027.
 * Mientras tanto, lo que dependa del correo tiene otro camino (restablecer la
 * contraseña: el enlace lo genera el superadministrador).
 */
import logger from '../utils/logger';

export const correoActivo = (): boolean => Boolean(process.env.RESEND_API_KEY?.trim() && process.env.CORREO_REMITENTE?.trim());

export async function enviarCorreo(c: { para: string; asunto: string; texto: string; html: string }): Promise<boolean> {
  if (!correoActivo()) return false;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}` },
      body: JSON.stringify({ from: process.env.CORREO_REMITENTE!.trim(), to: [c.para], subject: c.asunto, text: c.texto, html: c.html }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) {
      logger.error({ status: r.status, detalle: (await r.text().catch(() => '')).slice(0, 200) }, 'Resend no envió el correo');
      return false;
    }
    return true;
  } catch (err) {
    logger.error({ err }, 'No se pudo hablar con Resend');
    return false;
  }
}

/** Escapa texto para meterlo en el HTML del correo. */
export const html = (t: string): string =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
