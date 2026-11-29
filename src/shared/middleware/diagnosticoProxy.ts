/**
 * Diagnóstico temporal de la brecha #7: cómo llegan las peticiones a
 * producción, para saber cuántos saltos de proxy confiar (`trust proxy`).
 *
 * Con un número mal puesto, cualquiera elige su IP escribiendo
 * `X-Forwarded-For`: el límite del login dejaría de frenar a quien prueba
 * contraseñas. Por eso no se adivina: se mira.
 *
 * Apagado por defecto. Con `DIAGNOSTICO_PROXY=1` en Render registra las
 * primeras 30 peticiones: la **forma** de la cadena (cuántas direcciones trae
 * cada cabecera, si pasó por Vercel) y las direcciones **enmascaradas**
 * (`181.52.x.x`): alcanza para ver qué posición es el cliente y cuál el proxy,
 * sin guardar la IP de nadie. Después se quita la variable.
 */
import type { Request, Response, NextFunction } from 'express';
import logger from '../utils/logger';

const MAXIMO = 30;
let registradas = 0;

/** «181.52.10.4» → «181.52.x.x»; IPv6 → sus dos primeros grupos. */
export function enmascararIp(ip: string | undefined | null): string | null {
  if (!ip) return null;
  const limpia = ip.trim().replace(/^::ffff:/, '');
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(limpia);
  if (v4) return `${v4[1]}.${v4[2]}.x.x`;
  if (limpia.includes(':')) return `${limpia.split(':').slice(0, 2).join(':')}:…`;
  return '?';
}

const lista = (v: string | string[] | undefined): string[] =>
  (Array.isArray(v) ? v.join(',') : (v ?? ''))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export function describirCadena(req: Request): Record<string, unknown> {
  const xff = lista(req.headers['x-forwarded-for']);
  return {
    ruta: req.path,
    xffCantidad: xff.length,
    xff: xff.map(enmascararIp),
    xRealIp: enmascararIp(lista(req.headers['x-real-ip'])[0]),
    xVercelForwardedFor: lista(req.headers['x-vercel-forwarded-for']).map(enmascararIp),
    pasoPorVercel: Boolean(req.headers['x-vercel-id']),
    xForwardedHost: req.headers['x-forwarded-host'] ?? null,
    xForwardedProto: req.headers['x-forwarded-proto'] ?? null,
    socket: enmascararIp(req.socket.remoteAddress),
    reqIp: enmascararIp(req.ip),
  };
}

export function diagnosticoProxy(req: Request, _res: Response, next: NextFunction): void {
  if (process.env.DIAGNOSTICO_PROXY === '1' && registradas < MAXIMO) {
    registradas++;
    logger.info({ diagnosticoProxy: describirCadena(req), n: registradas }, 'Diagnóstico de proxy (brecha #7)');
  }
  next();
}
