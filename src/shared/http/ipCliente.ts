/**
 * Brecha #7: la IP real del visitante detrás de Render.
 *
 * Así llegan las peticiones a producción (diagnóstico de noviembre de 2026,
 * diagnosticoProxy.ts), con X-Forwarded-For de izquierda a derecha:
 *
 *   directo a Render:  cliente → Cloudflare → red interna de Render → app
 *   desde el panel:    cliente → Vercel → Cloudflare → red interna → app
 *
 * Cada proxy agrega a la derecha la dirección de quien le habló. Lo que el
 * visitante escriba en la cabecera queda **a la izquierda** de su dirección
 * real. Así que se confía en la infraestructura conocida —la conexión directa
 * (en Render sólo llega su propio proxy), las redes privadas de Render y los
 * rangos publicados de Cloudflare— y el cliente es la primera dirección, desde
 * la derecha, que no es de ella. Inventar entradas no sirve: quedan antes.
 *
 * Lo que no resuelve: desde el panel la petición pasa por Vercel, y la primera
 * dirección no confiable es la de Vercel, no la del usuario. No se confía en
 * Vercel porque sus direcciones de salida no son fijas ni públicas, y su
 * cabecera (`x-vercel-forwarded-for`) la puede inventar quien llame directo a
 * Render. Ver docs/05-seguridad.md, brecha #7.
 */
import proxyaddr from 'proxy-addr';

/** https://www.cloudflare.com/ips/ (estables desde hace años). */
export const RANGOS_CLOUDFLARE = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
  '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
  '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
  '2a06:98c0::/29', '2c0f:f248::/32',
];

const infraestructura = proxyaddr.compile(['loopback', 'linklocal', 'uniquelocal', ...RANGOS_CLOUDFLARE]);

/**
 * Para `app.set('trust proxy', …)`. `indice` 0 es la conexión misma: en Render
 * nadie llega a la app sin pasar por su proxy, así que siempre se confía.
 */
export function confiarEnProxy(direccion: string, indice: number): boolean {
  return indice === 0 || infraestructura(direccion, indice);
}
