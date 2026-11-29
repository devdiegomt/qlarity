/**
 * Una prueba gratis por número de celular, y el superadmin ve las cuentas que
 * comparten teléfono, NIT o correo. Ver onboarding.controller y
 * superadmin.controller (SQL_DUPLICADOS).
 */
import request from 'supertest';
import app from '../src/index';
import * as db from '../src/shared/db';
import { hashPassword } from '../src/shared/utils/password';

const TEL = `31${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
const correos: string[] = [];
const SA_EMAIL = 'sa-repetida@ci.local';
let sa: string;

async function registrar(phone: string, extra: Record<string, unknown> = {}) {
  const correo = `repetida-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@ejemplo.co`;
  correos.push(correo);
  const r = await request(app).post('/api/onboarding/register').send({
    aceptaPolitica: true, businessName: 'Lavadero Repetido', phone, openingTime: '08:00', closingTime: '18:00',
    adminEmail: correo, adminPassword: 'Segura123', adminFirstName: 'Dueño', ...extra,
  });
  expect(r.status).toBe(201);
  return r.body as { accessToken: string; tenant: { id: string }; pruebaUsada: boolean };
}

beforeAll(async () => {
  await db.queryAdmin('DELETE FROM users WHERE email = $1', [SA_EMAIL]);
  await db.queryAdmin(
    `INSERT INTO users (tenant_id, email, password_hash, first_name, role) VALUES (NULL, $1, $2, 'SA', 'super_admin')`,
    [SA_EMAIL, await hashPassword('clave-superadmin-pruebas')],
  );
  sa = (await request(app).post('/api/auth/login').send({ email: SA_EMAIL, password: 'clave-superadmin-pruebas' })).body.accessToken;
});
afterAll(async () => {
  const ids = (await db.queryAdmin<{ tenant_id: string }>(
    'SELECT tenant_id FROM users WHERE email = ANY($1::text[])', [correos],
  )).rows.map((r) => r.tenant_id);
  await db.queryAdmin('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [ids]);
  await db.queryAdmin('DELETE FROM refresh_tokens WHERE user_id IN (SELECT id FROM users WHERE email = $1)', [SA_EMAIL]);
  await db.queryAdmin('DELETE FROM users WHERE email = $1', [SA_EMAIL]);
  await db.pool.end();
});

describe('una prueba gratis por número de celular', () => {
  let primera: Awaited<ReturnType<typeof registrar>>;
  let segunda: Awaited<ReturnType<typeof registrar>>;

  beforeAll(async () => {
    primera = await registrar(TEL);
    segunda = await registrar(TEL);
  });

  it('la primera cuenta tiene sus 14 días', async () => {
    expect(primera.pruebaUsada).toBe(false);
    const uso = (await request(app).get('/api/tenants/me/usage').set({ Authorization: `Bearer ${primera.accessToken}` })).body;
    expect(uso.subscription).toMatchObject({ status: 'trial', readOnly: false, trialDaysLeft: 14 });
  });

  it('otra cuenta con el mismo número nace sin prueba y sin precio fundador', async () => {
    expect(segunda.pruebaUsada).toBe(true);
    const auth = { Authorization: `Bearer ${segunda.accessToken}` };
    const uso = (await request(app).get('/api/tenants/me/usage').set(auth)).body;
    expect(uso.subscription.readOnly).toBe(true);
    expect(uso.subscription.discountPct).toBe(0);
    // Pero puede terminar de configurarse…
    expect((await request(app).post('/api/onboarding/services').set(auth).send({ services: [] })).status).toBe(201);
    expect((await request(app).post('/api/onboarding/complete').set(auth)).status).toBeLessThan(300);
    // …y no registrar turnos hasta pagar.
    const turno = await request(app).post('/api/appointments/quick').set(auth).send({});
    expect(turno.status).toBe(402);
  });

  it('el superadmin las ve marcadas, y en el detalle con quién comparten', async () => {
    const auth = { Authorization: `Bearer ${sa}` };
    const lista = (await request(app).get('/api/superadmin/tenants').query({ search: 'Lavadero Repetido', limit: 50 }).set(auth)).body.data as
      Array<{ id: string; duplicados: string[] }>;
    for (const id of [primera.tenant.id, segunda.tenant.id]) {
      expect(lista.find((t) => t.id === id)?.duplicados).toContain('teléfono');
    }
    const det = (await request(app).get(`/api/superadmin/tenants/${segunda.tenant.id}`).set(auth)).body;
    expect(det.parecidas).toEqual([expect.objectContaining({ id: primera.tenant.id, motivos: expect.arrayContaining(['teléfono']) })]);
  });

  it('el NIT cuenta aunque uno traiga dígito de verificación y el otro no', async () => {
    const a = await registrar(`32${Math.floor(10_000_000 + Math.random() * 89_999_999)}`, { nit: '901234567-8' });
    await registrar(`32${Math.floor(10_000_000 + Math.random() * 89_999_999)}`, { nit: '901234567' });
    const det = (await request(app).get(`/api/superadmin/tenants/${a.tenant.id}`).set({ Authorization: `Bearer ${sa}` })).body;
    expect(det.parecidas[0].motivos).toContain('NIT');
    expect(a.pruebaUsada).toBe(false); // la regla de la prueba es por teléfono
  });
});
