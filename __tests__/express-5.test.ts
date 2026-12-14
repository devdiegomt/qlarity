/**
 * Lo que express 5 cambió sin dar error de tipos:
 *
 * 1. `req.query` es un getter sin setter: el middleware que lo reemplaza por
 *    la versión validada lanzaba un TypeError, y los listados con filtros
 *    respondían 500.
 * 2. `req.body` queda `undefined` si la petición no trae cuerpo (el 4 ponía
 *    `{}`): un `const { x } = req.body` en una ruta sin validación reventaba.
 */
import request from 'supertest';
import app from '../src/index';
import * as db from '../src/shared/db';
import { hashPassword } from '../src/shared/utils/password';

const SA = `sa-express5-${Date.now()}@ci.local`;
let admin: Record<string, string>;
let sa: Record<string, string>;

beforeAll(async () => {
  const a = await request(app).post('/api/auth/login').send({ email: 'admin@elbrillante.co', password: 'admin123' });
  admin = { Authorization: `Bearer ${a.body.accessToken}` };
  await db.queryAdmin(
    `INSERT INTO users (tenant_id, email, password_hash, first_name, role) VALUES (NULL, $1, $2, 'Super', 'super_admin')`,
    [SA, await hashPassword('clave-del-superadmin-de-prueba')],
  );
  const s = await request(app).post('/api/auth/login').send({ email: SA, password: 'clave-del-superadmin-de-prueba' });
  sa = { Authorization: `Bearer ${s.body.accessToken}` };
});

afterAll(async () => {
  await db.queryAdmin('DELETE FROM users WHERE email = $1', [SA]);
  await db.pool.end();
});

describe('express 5', () => {
  it('un listado con la query validada responde, y con los valores ya convertidos', async () => {
    const r = await request(app).get('/api/customers?page=1&limit=2').set(admin);
    expect(r.status).toBe(200);
    expect(r.body.pagination).toMatchObject({ page: 1, limit: 2 });
    expect(r.body.data.length).toBeLessThanOrEqual(2);

    const mal = await request(app).get('/api/customers?page=abc').set(admin);
    expect(mal.status).toBe(400);
  });

  it('una petición sin cuerpo a una ruta que lee el cuerpo da 400, no 500', async () => {
    const r = await request(app)
      .patch('/api/superadmin/tenants/a0000000-0000-0000-0000-000000000001/plan')
      .set(sa);
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('El plan es requerido');
  });
});
