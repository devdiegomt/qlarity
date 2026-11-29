/**
 * El superadmin ve las mensualidades: lo cobrado este mes, quién está por
 * vencer, en gracia o vencido, los últimos pagos y el historial de cada
 * lavadero. Ver resumenMensualidad (suscripcion.ts) y superadmin.controller.
 */
import request from 'supertest';
import app from '../src/index';
import * as db from '../src/shared/db';
import { resumenMensualidad } from '../src/shared/middleware/suscripcion';
import { hashPassword } from '../src/shared/utils/password';

const TENANT = 'a0000000-0000-0000-0000-000000000001';
const REF = 'QLSUPERADMIN01';
// Un superadmin propio: el de la configuración lo crea y borra superadmin.test.ts,
// y corriendo en paralelo se pisarían.
const SA_EMAIL = 'sa-mensualidad@ci.local';
const SA_PASSWORD = 'clave-superadmin-pruebas';
let token: string;
let original: Record<string, unknown>;
const auth = () => ({ Authorization: `Bearer ${token}` });

const hoyMas = async (dias: number) =>
  (await db.queryAdmin<{ d: string }>(
    `SELECT to_char((NOW() AT TIME ZONE timezone)::date + $2::int, 'YYYY-MM-DD') AS d FROM tenants WHERE id = $1`,
    [TENANT, dias],
  )).rows[0].d;

beforeAll(async () => {
  await db.queryAdmin('DELETE FROM users WHERE email = $1', [SA_EMAIL]);
  await db.queryAdmin(
    `INSERT INTO users (tenant_id, email, password_hash, first_name, role) VALUES (NULL, $1, $2, 'SA', 'super_admin')`,
    [SA_EMAIL, await hashPassword(SA_PASSWORD)],
  );
  const login = await request(app).post('/api/auth/login').send({ email: SA_EMAIL, password: SA_PASSWORD });
  token = login.body.accessToken;
  original = (await db.queryAdmin(
    'SELECT subscription_status, pagado_hasta, trial_ends_at FROM tenants WHERE id = $1', [TENANT],
  )).rows[0];
  await db.queryAdmin('DELETE FROM pagos_suscripcion WHERE referencia = $1', [REF]);
});
afterAll(async () => {
  await db.queryAdmin('DELETE FROM refresh_tokens WHERE user_id IN (SELECT id FROM users WHERE email = $1)', [SA_EMAIL]);
  await db.queryAdmin('DELETE FROM users WHERE email = $1', [SA_EMAIL]);
  await db.queryAdmin('DELETE FROM pagos_suscripcion WHERE referencia = $1', [REF]);
  await db.queryAdmin(
    'UPDATE tenants SET subscription_status = $2, pagado_hasta = $3, trial_ends_at = $4 WHERE id = $1',
    [TENANT, original.subscription_status, original.pagado_hasta, original.trial_ends_at] as never[],
  );
  await db.pool.end();
});

describe('resumen de la mensualidad', () => {
  const ahora = new Date('2026-03-11T15:00:00Z'); // 10 a. m. en Bogotá, 11 de marzo
  const activa = (pagado_hasta: string | null) =>
    resumenMensualidad({ subscription_status: 'active', trial_ends_at: null, pagado_hasta, timezone: 'America/Bogota' }, ahora);

  it('al día, por vencer, en gracia, vencida y manual', () => {
    expect(activa('2026-04-10')).toEqual({ estado: 'al_dia', dias: 30, pagadoHasta: '2026-04-10' });
    expect(activa('2026-03-14').estado).toBe('por_vencer'); // 3 días
    expect(activa('2026-03-11')).toMatchObject({ estado: 'por_vencer', dias: 0 });
    expect(activa('2026-03-08')).toMatchObject({ estado: 'en_gracia', dias: -3 });
    expect(activa('2026-03-05')).toMatchObject({ estado: 'vencida', dias: -6 });
    expect(activa(null).estado).toBe('manual');
  });

  it('prueba, prueba vencida y suspendida', () => {
    const prueba = (fin: string) => resumenMensualidad({ subscription_status: 'trial', trial_ends_at: fin }, ahora);
    expect(prueba('2026-03-15T12:00:00Z')).toMatchObject({ estado: 'prueba', dias: 4 });
    expect(prueba('2026-03-10T12:00:00Z').estado).toBe('prueba_vencida');
    expect(resumenMensualidad({ subscription_status: 'suspended', trial_ends_at: null }, ahora).estado).toBe('suspendida');
  });
});

describe('lo que ve el superadmin', () => {
  beforeAll(async () => {
    await db.queryAdmin(
      `UPDATE tenants SET subscription_status = 'active', trial_ends_at = NULL, pagado_hasta = $2 WHERE id = $1`,
      [TENANT, await hoyMas(-2)],
    );
    await db.queryAdmin(
      `INSERT INTO pagos_suscripcion (tenant_id, referencia, plan, monto, estado, prueba, metodo, cubre_desde, cubre_hasta)
       VALUES ($1, $2, 'estudio', 149000, 'aceptado', false, 'PSE', $3, $4)`,
      [TENANT, REF, await hoyMas(-32), await hoyMas(-2)],
    );
  });

  it('el tablero suma lo cobrado este mes y cuenta los que están en gracia', async () => {
    const r = await request(app).get('/api/superadmin/dashboard').set(auth());
    expect(r.status).toBe(200);
    const m = r.body.mensualidades;
    expect(m.cobradoMes).toBeGreaterThanOrEqual(149000);
    expect(m.pagosMes).toBeGreaterThanOrEqual(1);
    expect(m.enGracia).toBeGreaterThanOrEqual(1);
    expect(m.ultimosPagos[0]).toMatchObject({ lavadero: 'Lavadero El Brillante', plan: 'Estudio', monto: 149000, estado: 'aceptado', prueba: false });
  });

  it('un pago de prueba no cuenta como cobrado', async () => {
    const antes = (await request(app).get('/api/superadmin/dashboard').set(auth())).body.mensualidades.cobradoMes;
    await db.queryAdmin(`UPDATE pagos_suscripcion SET prueba = true WHERE referencia = $1`, [REF]);
    const despues = (await request(app).get('/api/superadmin/dashboard').set(auth())).body.mensualidades.cobradoMes;
    expect(despues).toBe(antes - 149000);
    await db.queryAdmin(`UPDATE pagos_suscripcion SET prueba = false WHERE referencia = $1`, [REF]);
  });

  it('la lista dice el estado de cada lavadero y el detalle trae sus pagos', async () => {
    const lista = await request(app).get('/api/superadmin/tenants').query({ search: 'Brillante' }).set(auth());
    const t = (lista.body.data as Array<{ id: string; mensualidad: { estado: string; dias: number } }>).find((x) => x.id === TENANT)!;
    expect(t.mensualidad).toMatchObject({ estado: 'en_gracia', dias: -2 });

    const det = await request(app).get(`/api/superadmin/tenants/${TENANT}`).set(auth());
    expect(det.body.mensualidad.estado).toBe('en_gracia');
    expect(det.body.pagos.map((p: { referencia: string }) => p.referencia)).toContain(REF);
  });

  it('sólo el superadmin', async () => {
    const admin = await request(app).post('/api/auth/login').send({ email: 'admin@elbrillante.co', password: 'admin123' });
    const r = await request(app).get('/api/superadmin/dashboard').set({ Authorization: `Bearer ${admin.body.accessToken}` });
    expect(r.status).toBe(403);
  });
});
