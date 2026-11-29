/**
 * El diagnóstico de la brecha #7 no guarda la IP de nadie y está apagado si no
 * se pide. Ver src/shared/middleware/diagnosticoProxy.ts.
 */
import type { Request } from 'express';
import { describirCadena, enmascararIp } from '../src/shared/middleware/diagnosticoProxy';

describe('diagnóstico de proxy', () => {
  it('enmascara las direcciones', () => {
    expect(enmascararIp('181.52.10.4')).toBe('181.52.x.x');
    expect(enmascararIp('::ffff:10.0.3.7')).toBe('10.0.x.x');
    expect(enmascararIp('2800:e2:1a00:5::1')).toBe('2800:e2:…');
    expect(enmascararIp(undefined)).toBeNull();
  });

  it('describe la cadena sin ninguna dirección completa', () => {
    const req = {
      path: '/api/auth/login',
      headers: {
        'x-forwarded-for': '181.52.10.4, 76.76.21.9',
        'x-vercel-forwarded-for': '181.52.10.4',
        'x-vercel-id': 'bog1::abc',
        'x-forwarded-proto': 'https',
      },
      socket: { remoteAddress: '::ffff:10.0.3.7' },
      ip: '::ffff:10.0.3.7',
    } as unknown as Request;
    const d = describirCadena(req);
    expect(d).toMatchObject({ xffCantidad: 2, xff: ['181.52.x.x', '76.76.x.x'], pasoPorVercel: true, socket: '10.0.x.x' });
    expect(JSON.stringify(d)).not.toMatch(/181\.52\.10\.4|76\.76\.21\.9|10\.0\.3\.7/);
  });
});
