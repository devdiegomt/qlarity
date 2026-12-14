/**
 * Olvidé mi contraseña: el enlace de un solo uso (por correo o generado por el
 * superadministrador), la política de contraseñas nuevas y el captcha del
 * registro. Ver modules/auth/restablecer.ts y shared/utils/claveSegura.ts.
 */
import request from 'supertest';
import app from '../src/index';
import * as db from '../src/shared/db';
import { hashPassword } from '../src/shared/utils/password';
import { problemaDeClave } from '../src/shared/utils/claveSegura';
import { config } from '../src/config';

const TENANT = 'a0000000-0000-0000-0000-000000000001';
const SA_EMAIL = 'sa-restablecer@ci.local';
const SA_CLAVE = 'clave-superadmin-restablecer';
const EMAIL = 'olvidadiza@elbrillante.co';
const CLAVE = 'la-clave-de-antes-77';
let sa: string;
let userId: string;

const login = (email: string, password: string) => request(app).post('/api/auth/login').send({ email, password });

beforeAll(async () => {
  await db.queryAdmin('DELETE FROM users WHERE email = ANY($1)', [[SA_EMAIL, EMAIL]]);
  await db.queryAdmin(
    `INSERT INTO users (tenant_id, email, password_hash, first_name, role) VALUES (NULL, $1, $2, 'SA', 'super_admin')`,
    [SA_EMAIL, await hashPassword(SA_CLAVE)],
  );
  const { rows } = await db.queryAdmin<{ id: string }>(
    `INSERT INTO users (tenant_id, email, password_hash, first_name, last_name, role) VALUES ($1, $2, $3, 'Olga', 'Vidal', 'admin') RETURNING id`,
    [TENANT, EMAIL, await hashPassword(CLAVE)],
  );
  userId = rows[0].id;
  sa = (await login(SA_EMAIL, SA_CLAVE)).body.accessToken;
});
afterEach(() => {
  jest.restoreAllMocks();
  delete process.env.RESEND_API_KEY;
  delete process.env.CORREO_REMITENTE;
});
afterAll(async () => {
  await db.queryAdmin('DELETE FROM refresh_tokens WHERE user_id IN (SELECT id FROM users WHERE email = ANY($1))', [[SA_EMAIL, EMAIL]]);
  await db.queryAdmin('DELETE FROM users WHERE email = ANY($1)', [[SA_EMAIL, EMAIL]]);
  await db.pool.end();
});

describe('qué contraseña se acepta', () => {
  it('las comunes, las obvias y la propia del correo no; una cualquiera de 8+ sí', () => {
    for (const mala of ['12345678', 'Password', 'colombia123', 'qlarity123', 'aaaaaaaa', 'abcdefgh', '98765432', 'corto']) {
      expect(problemaDeClave(mala)).not.toBeNull();
    }
    expect(problemaDeClave('olga2024', { email: 'olga@x.co' })).toMatch(/correo o tu nombre/);
    expect(problemaDeClave('lavado de motos los domingos')).toBeNull();
    expect(problemaDeClave('Tr3s-perros-azules')).toBeNull();
  });

  it('crear un usuario con una contraseña común no deja', async () => {
    const admin = (await login('admin@elbrillante.co', 'admin123')).body.accessToken;
    const r = await request(app)
      .post('/api/users')
      .set({ Authorization: `Bearer ${admin}` })
      .send({ email: 'nuevo-comun@elbrillante.co', password: '12345678', firstName: 'Nuevo', role: 'operator' });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/más usadas/);
  });
});

describe('olvidé mi contraseña', () => {
  it('sin correo configurado lo dice y no crea enlaces', async () => {
    expect((await request(app).get('/api/auth/publico')).body).toMatchObject({ correo: false });
    const r = await request(app).post('/api/auth/olvide').send({ email: EMAIL });
    expect(r.status).toBe(200);
    expect(r.body.correo).toBe(false);
    const { rows } = await db.queryAdmin('SELECT 1 FROM restablecimientos_clave WHERE user_id = $1', [userId]);
    expect(rows).toHaveLength(0);
  });

  it('con correo: manda el enlace sólo si la cuenta existe, responde igual exista o no, y no repite en 5 minutos', async () => {
    process.env.RESEND_API_KEY = 're_prueba';
    process.env.CORREO_REMITENTE = 'Qlarity <no-responder@ejemplo.co>';
    const enviados: Array<{ to: string[]; text: string }> = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (_url, init) => {
      enviados.push(JSON.parse(String(init?.body)));
      return new Response('{}', { status: 200 });
    });

    const existe = await request(app).post('/api/auth/olvide').send({ email: EMAIL.toUpperCase() });
    const noExiste = await request(app).post('/api/auth/olvide').send({ email: 'nadie@ejemplo.co' });
    expect(existe.status).toBe(200);
    expect(existe.body).toEqual(noExiste.body);
    expect(enviados).toHaveLength(1);
    expect(enviados[0].to).toEqual([EMAIL]);
    expect(enviados[0].text).toMatch(/\/restablecer\?token=[A-Za-z0-9_-]{40,}/);

    await request(app).post('/api/auth/olvide').send({ email: EMAIL });
    expect(enviados).toHaveLength(1);
    // En la base sólo el hash, nunca el token.
    const token = /token=([A-Za-z0-9_-]+)/.exec(enviados[0].text)![1];
    const { rows } = await db.queryAdmin<{ token_hash: string }>('SELECT token_hash FROM restablecimientos_clave WHERE user_id = $1', [userId]);
    expect(rows.some((r) => r.token_hash === token)).toBe(false);
  });
});

describe('el enlace del superadministrador', () => {
  const generar = (token = sa) =>
    request(app).post(`/api/superadmin/users/${userId}/enlace-restablecer`).set({ Authorization: `Bearer ${token}` });

  it('sólo el superadministrador lo genera', async () => {
    const admin = (await login('admin@elbrillante.co', 'admin123')).body.accessToken;
    expect((await generar(admin)).status).toBe(403);
  });

  it('cambia la contraseña una sola vez, cierra las sesiones y la vieja deja de servir', async () => {
    const sesion = await login(EMAIL, CLAVE);
    expect(sesion.status).toBe(200);

    const g = await generar();
    expect(g.status).toBe(200);
    expect(g.body.email).toBe(EMAIL);
    const token = new URL(g.body.url).searchParams.get('token')!;

    // A quién es, a medias.
    const revisar = await request(app).get('/api/auth/restablecer').query({ token });
    expect(revisar.body.email).toMatch(/^ol•+@elbrillante\.co$/);

    // Una común o con su nombre, no.
    expect((await request(app).post('/api/auth/restablecer').send({ token, password: '12345678' })).status).toBe(400);
    expect((await request(app).post('/api/auth/restablecer').send({ token, password: 'olga2026' })).status).toBe(400);

    const nueva = 'mi-clave-nueva-de-verdad';
    const r = await request(app).post('/api/auth/restablecer').send({ token, password: nueva });
    expect(r.status).toBe(200);

    expect((await login(EMAIL, CLAVE)).status).toBe(401);
    expect((await login(EMAIL, nueva)).status).toBe(200);
    // Las sesiones de antes quedaron cerradas.
    const { rows } = await db.queryAdmin(
      `SELECT 1 FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL AND created_at < NOW() - INTERVAL '1 second'`,
      [userId],
    );
    expect(rows).toHaveLength(0);

    // Una sola vez.
    expect((await request(app).post('/api/auth/restablecer').send({ token, password: 'otra-clave-cualquiera' })).status).toBe(400);
  });

  it('uno nuevo anula el anterior; uno vencido no sirve', async () => {
    const primero = new URL((await generar()).body.url).searchParams.get('token')!;
    const segundo = new URL((await generar()).body.url).searchParams.get('token')!;
    expect((await request(app).get('/api/auth/restablecer').query({ token: primero })).status).toBe(400);
    await db.queryAdmin(`UPDATE restablecimientos_clave SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_id = $1`, [userId]);
    expect((await request(app).post('/api/auth/restablecer').send({ token: segundo, password: 'otra-clave-cualquiera' })).status).toBe(400);
  });
});

describe('el registro', () => {
  const datos = (extra: Record<string, unknown> = {}) => ({
    businessName: 'Lavadero Captcha', phone: '3001110000', city: 'Bogotá', aceptaPolitica: true,
    adminEmail: `captcha-${Date.now()}@ejemplo.co`, adminPassword: 'una-clave-larga-segura', adminFirstName: 'Ana',
    ...extra,
  });

  it('no acepta una contraseña común', async () => {
    const r = await request(app).post('/api/onboarding/register').send(datos({ adminPassword: 'colombia123' }));
    expect(r.status).toBe(400);
  });

  it('con captcha configurado, sin resolverlo no crea el lavadero', async () => {
    const antes = { s: config.TURNSTILE_SECRET };
    (config as { TURNSTILE_SECRET?: string }).TURNSTILE_SECRET = 'secreto-prueba';
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ success: false }), { status: 200 }));
    try {
      const r = await request(app).post('/api/onboarding/register').send(datos({ captcha: 'malo' }));
      expect(r.status).toBe(400);
      expect(r.body.error).toMatch(/verificación de seguridad/);
    } finally {
      (config as { TURNSTILE_SECRET?: string }).TURNSTILE_SECRET = antes.s;
    }
  });
});
