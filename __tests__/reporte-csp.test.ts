/**
 * Reportes de la CSP del panel: se reciben en los dos formatos que mandan los
 * navegadores y se anotan sin query strings. Ver shared/http/reporteCsp.ts.
 */
import request from 'supertest';
import app from '../src/index';
import * as db from '../src/shared/db';
import { normalizar, sinConsulta, soloOrigen } from '../src/shared/http/reporteCsp';

afterAll(async () => {
  await db.pool.end();
});

describe('reporte de la CSP', () => {
  it('formato clásico (application/csp-report): 204', async () => {
    const r = await request(app)
      .post('/api/csp-reporte')
      .set('Content-Type', 'application/csp-report')
      .send(
        JSON.stringify({
          'csp-report': {
            'document-uri': 'https://qlarityapp.vercel.app/settings?tab=plan',
            'effective-directive': 'connect-src',
            'blocked-uri': 'https://dashboard.davipay.com/index.php',
          },
        }),
      );
    expect(r.status).toBe(204);
  });

  it('formato de la Reporting API (application/reports+json): 204', async () => {
    const r = await request(app)
      .post('/api/csp-reporte')
      .set('Content-Type', 'application/reports+json')
      .send(JSON.stringify([{ type: 'csp-violation', body: { documentURL: 'https://a.b/c', effectiveDirective: 'img-src', blockedURL: 'https://x.y/z.png' } }]));
    expect(r.status).toBe(204);
  });

  it('no guarda datos de la URL: sólo el origen bloqueado y la página sin consulta', () => {
    expect(soloOrigen('https://dashboard.davipay.com/index.php?card=4111')).toBe('https://dashboard.davipay.com');
    expect(soloOrigen('inline')).toBe('inline');
    expect(sinConsulta('https://qlarityapp.vercel.app/settings?token=abc#x')).toBe('https://qlarityapp.vercel.app/settings');
    expect(normalizar({ nada: 1 })).toEqual([]);
    expect(normalizar([{ body: { a: 1 } }, null])).toEqual([{ a: 1 }]);
  });
});
