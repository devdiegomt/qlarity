/**
 * Reportes de la Content-Security-Policy del panel (frontend/vercel.json).
 *
 * Cuando el navegador bloquea algo —un script que intenta mandar datos a un
 * dominio no autorizado, o un recurso legítimo que olvidamos permitir— avisa
 * acá. Se anota en el log con lo justo para saber qué pasó: la directiva, el
 * **origen** bloqueado y la página, sin query string (podría traer datos).
 *
 * Por qué existe: el 29 de noviembre de 2026 los scripts de pago de ePayco
 * (checkout.epayco.co) amanecieron con un bloque que leía todos los campos de
 * la página y los mandaba a otro dominio. La CSP lo bloquea; este endpoint
 * hace que, si vuelve a pasar, se vea en el log en vez de enterarse por suerte.
 */
import express, { Router, type Request, type Response } from 'express';
import logger from '../utils/logger';

/** Origen de una URL («https://x.com/a?b» → «https://x.com»); palabras como «inline» quedan igual. */
export function soloOrigen(valor: unknown): string | null {
  if (typeof valor !== 'string' || !valor) return null;
  try {
    const u = new URL(valor);
    return u.origin === 'null' ? u.protocol : u.origin;
  } catch {
    return valor.slice(0, 40);
  }
}

/** La página sin query string ni fragmento. */
export function sinConsulta(valor: unknown): string | null {
  if (typeof valor !== 'string' || !valor) return null;
  try {
    const u = new URL(valor);
    return `${u.origin}${u.pathname}`.slice(0, 200);
  } catch {
    return null;
  }
}

type Reporte = Record<string, unknown>;

/** Acepta el formato clásico (`csp-report`) y el de la Reporting API (lista con `body`). */
export function normalizar(cuerpo: unknown): Reporte[] {
  if (Array.isArray(cuerpo)) {
    return cuerpo.map((r) => (r && typeof r === 'object' ? ((r as Reporte).body as Reporte) : null)).filter(Boolean) as Reporte[];
  }
  if (cuerpo && typeof cuerpo === 'object' && 'csp-report' in cuerpo) return [(cuerpo as Reporte)['csp-report'] as Reporte];
  return [];
}

const router = Router();

router.post(
  '/',
  express.json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '16kb' }),
  (req: Request, res: Response) => {
    for (const r of normalizar(req.body).slice(0, 10)) {
      logger.warn(
        {
          csp: {
            directiva: String(r['effective-directive'] ?? r.effectiveDirective ?? r['violated-directive'] ?? '').slice(0, 60),
            bloqueado: soloOrigen(r['blocked-uri'] ?? r.blockedURL),
            pagina: sinConsulta(r['document-uri'] ?? r.documentURL),
          },
        },
        'La CSP del panel bloqueó algo',
      );
    }
    res.status(204).end();
  },
);

export default router;
