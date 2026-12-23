/**
 * Lo que se vende, se cumple: los límites del plan Estudio de verdad (bahías,
 * reactivar operarios y servicios, no pagar un plan que no alcanza), la
 * exportación de datos que prometen el sitio y las preguntas frecuentes, y el
 * precio fundador automático.
 */
import request from 'supertest';
import app from '../src/index';
import * as db from '../src/shared/db';
import { aCsv, celda } from '../src/modules/tenants/exportar';
import { olvidarPlanes } from '../src/shared/middleware/planLimits';

const BRILLANTE = 'a0000000-0000-0000-0000-000000000001';
let token: string;
let tenantId: string;
const correos: string[] = [];
const auth = (t = token) => ({ Authorization: `Bearer ${t}` });

async function registrar(nombre: string): Promise<{ token: string; tenantId: string }> {
  const correo = `vendido-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@ejemplo.co`;
  correos.push(correo);
  const r = await request(app).post('/api/onboarding/register').send({
    aceptaPolitica: true, businessName: nombre, phone: `30${Math.floor(10_000_000 + Math.random() * 89_999_999)}`, openingTime: '08:00', closingTime: '18:00',
    adminEmail: correo, adminPassword: 'Segura123', adminFirstName: 'Dueño',
  });
  expect(r.status).toBe(201);
  return { token: r.body.accessToken, tenantId: r.body.tenant.id };
}
const ajustar = (sql: string, params: unknown[] = []) =>
  db.queryAdmin(`UPDATE tenants SET ${sql} WHERE id = $1`, [tenantId, ...params] as never[]);

beforeAll(async () => {
  // Los cupos de fundador se cuentan en toda la base: arrancar de cero hace la
  // prueba determinista (es la base de pruebas).
  await db.queryAdmin(`DELETE FROM onboarding_log WHERE step = 'precio_fundador'`);
  ({ token, tenantId } = await registrar('Lavadero Lo Vendido'));
});
afterAll(async () => {
  for (const k of ['P_CUST_ID_CLIENT', 'P_KEY', 'PUBLIC_KEY', 'PRIVATE_KEY', 'EPAYCO_APIFY_URL']) delete process.env[k];
  const ids = (await db.queryAdmin<{ tenant_id: string }>(
    `SELECT tenant_id FROM users WHERE email = ANY($1::text[])`, [correos],
  )).rows.map((r) => r.tenant_id);
  await db.queryAdmin(
    `DELETE FROM appointment_status_log WHERE appointment_id IN (SELECT id FROM appointments WHERE tenant_id = ANY($1::uuid[]))`,
    [ids],
  );
  await db.queryAdmin(`DELETE FROM tenants WHERE id = ANY($1::uuid[])`, [ids]);
  await db.pool.end();
});

describe('precio fundador', () => {
  it('el lavadero recién registrado tiene 30 % el primer año, sin que nadie lo ponga', async () => {
    const { rows } = await db.queryAdmin<{ discount_pct: number; hasta: string; esperado: string }>(
      `SELECT discount_pct, to_char(discount_until, 'YYYY-MM-DD') AS hasta,
              to_char(((NOW() AT TIME ZONE timezone)::date + INTERVAL '1 year' - INTERVAL '1 day')::date, 'YYYY-MM-DD') AS esperado
         FROM tenants WHERE id = $1`,
      [tenantId],
    );
    expect(rows[0].discount_pct).toBe(30);
    expect(rows[0].hasta).toBe(rows[0].esperado);
    const uso = (await request(app).get('/api/tenants/me/usage').set(auth())).body;
    expect(uso.subscription.discountPct).toBe(30);
  });

  it('se acaban los cupos: el siguiente ya no lo tiene', async () => {
    const { rows } = await db.queryAdmin<{ n: number }>(`SELECT COUNT(*)::int AS n FROM onboarding_log WHERE step = 'precio_fundador'`);
    const faltan = 20 - rows[0].n;
    for (let i = 0; i < faltan; i++) {
      await db.queryAdmin(`INSERT INTO onboarding_log (tenant_id, step) VALUES ($1, 'precio_fundador')`, [tenantId]);
    }
    const otro = await registrar('Lavadero Sin Cupo');
    const t = await db.queryAdmin<{ discount_pct: number }>('SELECT discount_pct FROM tenants WHERE id = $1', [otro.tenantId]);
    expect(t.rows[0].discount_pct).toBe(0);
  });
});

describe('límites del plan Estudio', () => {
  beforeEach(async () => {
    await ajustar(`plan = 'estudio', subscription_status = 'active', trial_ends_at = NULL, bays_count = 3`);
  });

  it('no deja subir las bahías por encima del plan; bajarlas sí', async () => {
    const subir = (n: number) => request(app).patch('/api/tenants/me').set(auth()).send({ bays_count: n });
    expect((await subir(4)).status).toBe(200);
    const r = await subir(5);
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/máximo 4 bahías/);
    // Quien ya tenía más (de antes, o de la prueba) no queda bloqueado: puede bajarlas.
    await ajustar('bays_count = 6');
    expect((await subir(6)).status).toBe(200);
    expect((await subir(7)).status).toBe(403);
    expect((await subir(5)).status).toBe(200);
    const uso = (await request(app).get('/api/tenants/me/usage').set(auth())).body;
    expect(uso.usage.bays).toMatchObject({ current: 5, limit: 4 });
  });

  it('reactivar un operario cuenta para el límite, igual que crearlo', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await request(app).post('/api/users').set(auth()).send({
        email: `op${i}-${Date.now()}@ejemplo.co`, password: 'Segura123', firstName: `Op${i}`, role: 'operator',
      });
      if (i < 4) {
        expect(r.status).toBe(201);
        ids.push(r.body.id);
      } else {
        expect(r.status).toBe(403); // el quinto no
      }
    }
    // Desactivar uno libera el cupo; crear otro lo vuelve a ocupar…
    expect((await request(app).patch(`/api/users/${ids[0]}/toggle`).set(auth())).body.is_active).toBe(false);
    const quinto = await request(app).post('/api/users').set(auth()).send({
      email: `op-extra-${Date.now()}@ejemplo.co`, password: 'Segura123', firstName: 'Extra', role: 'operator',
    });
    expect(quinto.status).toBe(201);
    // …y reactivar el primero ya no cabe. Antes pasaba y quedaban 5.
    expect((await request(app).patch(`/api/users/${ids[0]}/toggle`).set(auth())).status).toBe(403);
    // Desactivar siempre se puede.
    expect((await request(app).patch(`/api/users/${ids[1]}/toggle`).set(auth())).status).toBe(200);
  });

  it('reactivar un servicio cuenta para el límite de servicios', async () => {
    await db.queryAdmin(`UPDATE plans SET max_services = 2 WHERE id = 'estudio'`);
    try {
      olvidarPlanes();
      const activos = (await db.queryAdmin<{ id: string }>(`SELECT id FROM services WHERE tenant_id = $1 AND is_active`, [tenantId])).rows;
      // Deja exactamente 2 activos y 1 inactivo.
      await db.queryAdmin(`UPDATE services SET is_active = false WHERE tenant_id = $1`, [tenantId]);
      const s = activos.length >= 3 ? activos : [
        ...activos,
        ...(await Promise.all(
          Array.from({ length: 3 - activos.length }, (_, i) =>
            db.queryAdmin<{ id: string }>(
              `INSERT INTO services (tenant_id, name, price_sedan, estimated_minutes, is_active) VALUES ($1, $2, 1000000, 30, false) RETURNING id`,
              [tenantId, `Servicio ${i}`],
            ).then((r) => r.rows[0]),
          ),
        )),
      ];
      await db.queryAdmin(`UPDATE services SET is_active = true WHERE id = ANY($1::uuid[])`, [[s[0].id, s[1].id]]);
      expect((await request(app).patch(`/api/services/${s[2].id}/toggle`).set(auth())).status).toBe(403);
      expect((await request(app).patch(`/api/services/${s[0].id}/toggle`).set(auth())).status).toBe(200);
      expect((await request(app).patch(`/api/services/${s[2].id}/toggle`).set(auth())).status).toBe(200);
    } finally {
      await db.queryAdmin(`UPDATE plans SET max_services = 30 WHERE id = 'estudio'`);
      olvidarPlanes();
    }
  });

  it('pasar a operario a un administrador cuenta para el límite de operarios', async () => {
    await db.queryAdmin(`DELETE FROM users WHERE tenant_id = $1 AND role = 'operator'`, [tenantId]);
    const crear = async (n: string, role: string) => {
      const r = await request(app).post('/api/users').set(auth()).send({
        email: `rol-${n}-${Date.now()}@ejemplo.co`, password: 'Segura123', firstName: n, role,
      });
      expect(r.status).toBe(201);
      return r.body.id as string;
    };
    const rol = (id: string, role: string) => request(app).patch(`/api/users/${id}`).set(auth()).send({ role });
    const a = await crear('A', 'admin');
    const b = await crear('B', 'admin');
    for (const n of ['1', '2', '3']) await crear(n, 'operator');

    expect((await rol(a, 'operator')).status).toBe(200); // el cuarto cabe
    const quinto = await rol(b, 'operator');
    expect(quinto.status).toBe(403);
    expect(quinto.body.error).toMatch(/máximo 4 operadores/);
    // Lo que no suma un operario sigue pasando: editar a uno que ya lo es, o volverlo administrador.
    expect((await request(app).patch(`/api/users/${a}`).set(auth()).send({ role: 'operator', firstName: 'Ana' })).status).toBe(200);
    expect((await rol(a, 'admin')).status).toBe(200);
    expect((await rol(b, 'operator')).status).toBe(200);
  });

  it('los servicios iniciales del registro cuentan para el límite: o caben todos o no se crea ninguno', async () => {
    await db.queryAdmin(`DELETE FROM services WHERE tenant_id = $1`, [tenantId]);
    const mandar = (n: number) =>
      request(app).post('/api/onboarding/services').set(auth())
        .send({ services: Array.from({ length: n }, (_, i) => ({ name: `Inicial ${i}`, priceSedan: 1_000_000 })) });
    const cuantos = async () =>
      (await db.queryAdmin<{ n: number }>(`SELECT COUNT(*)::int AS n FROM services WHERE tenant_id = $1 AND is_active`, [tenantId])).rows[0].n;

    const todos = await mandar(35);
    expect(todos.status).toBe(403);
    expect(todos.body.error).toMatch(/máximo 30 servicios/);
    expect(await cuantos()).toBe(0);
    expect((await mandar(28)).status).toBe(201);
    // Los tres predeterminados tampoco se lo saltan.
    expect((await mandar(0)).status).toBe(403);
    expect((await mandar(2)).status).toBe(201);
    expect((await mandar(1)).status).toBe(403);
    expect(await cuantos()).toBe(30);
    // Las pruebas que siguen necesitan cupo, y un servicio.
    await db.queryAdmin(`DELETE FROM services WHERE tenant_id = $1 AND name NOT IN ('Inicial 0')`, [tenantId]);
  });

  it('no deja pagar un plan más chico de lo que se usa: avisa qué ajustar', async () => {
    Object.assign(process.env, { P_CUST_ID_CLIENT: 'c', P_KEY: 'k', PUBLIC_KEY: 'p', PRIVATE_KEY: 'v', EPAYCO_APIFY_URL: 'simulado' });
    await ajustar(`plan = 'estudio_pro', bays_count = 6`);
    const r = await request(app).post('/api/suscripcion/checkout').set(auth()).send({ plan: 'estudio' });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/6 bahías \(permite 4\)/);
    await ajustar('bays_count = 4');
    expect((await request(app).post('/api/suscripcion/checkout').set(auth()).send({ plan: 'estudio' })).status).toBe(201);
    await db.queryAdmin('DELETE FROM pagos_suscripcion WHERE tenant_id = $1', [tenantId]);
  });
});

describe('exportar los datos', () => {
  const bajar = (tipo: string, t = token) => request(app).get(`/api/tenants/me/exportar/${tipo}`).set(auth(t)).buffer(true).parse((res, cb) => {
    let datos = '';
    res.setEncoding('utf8');
    res.on('data', (c: string) => (datos += c));
    res.on('end', () => cb(null, datos));
  });

  it('baja un CSV para Excel con los clientes del lavadero, y sólo los suyos', async () => {
    const q = await request(app).post('/api/appointments/quick').set(auth()).send({
      autorizaDatos: true, customerPhone: '+573157770001', customerFirstName: 'Exportada', plate: 'EXP001', vehicleType: 'sedan',
      serviceId: (await db.queryAdmin<{ id: string }>(`SELECT id FROM services WHERE tenant_id = $1 AND is_active AND NOT es_adicional LIMIT 1`, [tenantId])).rows[0].id,
    });
    expect([201, 403]).toContain(q.status); // el plan puede tener topes; lo que importa es el CSV
    const r = await bajar('clientes');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.headers['content-disposition']).toMatch(/attachment; filename="qlarity-.*-clientes-\d{4}-\d{2}-\d{2}\.csv"/);
    const csv = r.body as string;
    expect(csv.charCodeAt(0)).toBe(0xfeff); // BOM: las tildes salen bien en Excel
    expect(csv.split('\r\n')[0]).toContain('Nombre;Apellido;Teléfono');
    if (q.status === 201) expect(csv).toContain('Exportada');
    // Nada de El Brillante, el lavadero de la demo.
    const ajenos = await db.queryAdmin<{ first_name: string }>(`SELECT first_name FROM customers WHERE tenant_id = $1 LIMIT 3`, [BRILLANTE]);
    for (const c of ajenos.rows) expect(csv).not.toContain(`\r\n${c.first_name};`);
  });

  it('todos los tipos responden; uno inventado no', async () => {
    for (const tipo of ['clientes', 'vehiculos', 'turnos', 'pagos', 'servicios']) {
      expect((await bajar(tipo)).status).toBe(200);
    }
    expect((await bajar('contrasenas')).status).toBe(400);
  });

  it('sólo el administrador; y funciona con la cuenta vencida, que es cuando más se necesita', async () => {
    const op = await request(app).post('/api/users').set(auth()).send({
      email: `op-exp-${Date.now()}@ejemplo.co`, password: 'Segura123', firstName: 'Op', role: 'operator',
    });
    await ajustar(`plan = 'estudio_pro'`);
    const login = await request(app).post('/api/auth/login').send({ email: op.body.email, password: 'Segura123' });
    expect((await bajar('clientes', login.body.accessToken)).status).toBe(403);
    await ajustar(`subscription_status = 'trial', trial_ends_at = NOW() - INTERVAL '1 day'`);
    expect((await bajar('clientes')).status).toBe(200);
    await ajustar(`subscription_status = 'active', trial_ends_at = NULL`);
  });

  it('una celda que parece fórmula no se ejecuta en Excel', () => {
    expect(celda('=HYPERLINK("http://malo")')).toBe(`"'=HYPERLINK(""http://malo"")"`);
    expect(celda('+57 300')).toBe(`'+57 300`);
    expect(celda('Pérez; hijo')).toBe('"Pérez; hijo"');
    expect(celda(null)).toBe('');
    expect(aCsv([{ a: 1, b: 'x' }], ['a', 'b'])).toBe('﻿a;b\r\n1;x\r\n');
  });
});
