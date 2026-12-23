/**
 * Pago automático con tarjeta guardada: inscribirla, quitarla y el cobro de la
 * tarea programada (cuándo toca, reintentos, sin cobrar dos veces).
 * Ver src/modules/suscripcion/pagoAutomatico.ts.
 */
import crypto from 'crypto';
import request from 'supertest';
import app from '../src/index';
import * as db from '../src/shared/db';
import { calcularFirma } from '../src/modules/suscripcion/epayco';
import { MAX_INTENTOS, cobrarRenovaciones, cobrarSiToca, tocaIntento } from '../src/modules/suscripcion/pagoAutomatico';
import { MIGRACION_PLAN_ELEGIDO } from '../src/shared/db/migrate-plan-elegido';
import { conBypassRlsFueraDePeticion } from '../src/shared/middleware/rls';

describe('cuándo toca intentar', () => {
  const ahora = new Date('2027-01-10T12:00:00Z');
  const hace = (dias: number) => new Date(ahora.getTime() - dias * 86_400_000);
  it('el primero siempre; el segundo a los 2 días; el tercero 2 días después; no más', () => {
    expect(tocaIntento({ intentos: 0, ultimo_intento: null }, ahora)).toBe(true);
    expect(tocaIntento({ intentos: 1, ultimo_intento: hace(1) }, ahora)).toBe(false);
    expect(tocaIntento({ intentos: 1, ultimo_intento: hace(2) }, ahora)).toBe(true);
    expect(tocaIntento({ intentos: 2, ultimo_intento: hace(1) }, ahora)).toBe(false);
    expect(tocaIntento({ intentos: 2, ultimo_intento: hace(2) }, ahora)).toBe(true);
    expect(tocaIntento({ intentos: MAX_INTENTOS, ultimo_intento: hace(30) }, ahora)).toBe(false);
  });
});

const TENANT = 'a0000000-0000-0000-0000-000000000001';
const CLIENTE = 'cliente-automatico';
const P_KEY = 'llave-automatico';
const ENV = { P_CUST_ID_CLIENT: CLIENTE, P_KEY, PUBLIC_KEY: 'pub-auto', PRIVATE_KEY: 'priv-auto', EPAYCO_APIFY_URL: 'simulado' };
const TARJETA = {
  plan: 'estudio',
  token: 'tokSimulado123',
  docType: 'CC',
  docNumber: '1234567890',
  nombre: 'Ana',
  apellido: 'Pérez',
  email: 'ana@lavadero.co',
  celular: '3001234567',
  autorizo: true,
};
let admin: string;
let operario: string;
let original: Record<string, unknown>;
const auth = (t = admin) => ({ Authorization: `Bearer ${t}` });
const login = async (email: string) =>
  (await request(app).post('/api/auth/login').send({ email, password: 'admin123' })).body.accessToken as string;

const fecha = async (expr: string): Promise<string> =>
  (await db.queryAdmin<{ d: string }>(
    `SELECT to_char(((NOW() AT TIME ZONE timezone)::date + ${expr})::date, 'YYYY-MM-DD') AS d FROM tenants WHERE id = $1`,
    [TENANT],
  )).rows[0].d;
const ponerTenant = async (cambios: Record<string, unknown>) => {
  const cols = Object.keys(cambios);
  await db.queryAdmin(
    `UPDATE tenants SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`,
    [TENANT, ...Object.values(cambios)] as never[],
  );
};
const pagosAutomaticos = async () =>
  (await db.queryAdmin<{ referencia: string; monto: number; plan: string; estado: string; ref_payco: string | null; motivo: string | null }>(
    `SELECT referencia, monto, plan, estado, ref_payco, motivo FROM pagos_suscripcion
      WHERE tenant_id = $1 AND automatico ORDER BY created_at`,
    [TENANT],
  )).rows;
const tarjeta = async () =>
  (await db.queryAdmin<Record<string, unknown>>('SELECT * FROM tarjetas_suscripcion WHERE tenant_id = $1', [TENANT])).rows[0];
const inscribir = (cuerpo: Record<string, unknown> = TARJETA, t = admin) =>
  request(app).post('/api/suscripcion/pago-automatico').set(auth(t)).send(cuerpo);
const cobrar = () => conBypassRlsFueraDePeticion(() => cobrarSiToca(TENANT));

function confirmar(referencia: string, monto: number) {
  const d: Record<string, string> = {
    x_cust_id_cliente: CLIENTE,
    x_ref_payco: String(Math.floor(Math.random() * 1e9)),
    x_transaction_id: crypto.randomBytes(8).toString('hex'),
    x_amount: String(monto),
    x_currency_code: 'COP',
    x_id_invoice: referencia,
    x_response: 'Aceptada',
    x_test_request: 'TRUE',
  };
  d.x_signature = calcularFirma(d as never, CLIENTE, P_KEY);
  return request(app).post('/api/epayco/confirmacion').type('form').send(d);
}

beforeAll(async () => {
  admin = await login('admin@elbrillante.co');
  operario = await login('maria@elbrillante.co');
  original = (await db.queryAdmin(
    `SELECT plan, subscription_status, trial_ends_at, discount_pct, discount_until, pagado_hasta, plan_programado, plan_programado_desde
       FROM tenants WHERE id = $1`,
    [TENANT],
  )).rows[0];
});
beforeEach(async () => {
  Object.assign(process.env, ENV);
  delete process.env.EPAYCO_PRUEBAS;
  delete process.env.EPAYCO_VERIFICACION_TENANT;
  await db.queryAdmin('DELETE FROM pagos_suscripcion WHERE tenant_id = $1', [TENANT]);
  await db.queryAdmin('DELETE FROM tarjetas_suscripcion WHERE tenant_id = $1', [TENANT]);
  await ponerTenant({
    subscription_status: 'active', plan: 'estudio', trial_ends_at: null, discount_pct: 0, discount_until: null,
    pagado_hasta: await fecha('10'), plan_programado: null, plan_programado_desde: null,
  });
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  for (const k of Object.keys(ENV)) delete process.env[k];
  await db.queryAdmin('DELETE FROM pagos_suscripcion WHERE tenant_id = $1', [TENANT]);
  await db.queryAdmin('DELETE FROM tarjetas_suscripcion WHERE tenant_id = $1', [TENANT]);
  await ponerTenant(original);
  await db.pool.end();
});

describe('inscribir la tarjeta', () => {
  it('guarda el token cifrado y los datos del titular cifrados; el panel ve franquicia y últimos 4', async () => {
    const r = await inscribir();
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ activo: true, franquicia: 'visa', ultimos4: '4242', titular: 'Ana Pérez', intentos: 0 });
    const t = await tarjeta();
    expect(t.token_cifrado).not.toContain(TARJETA.token);
    expect(String(t.datos_cifrados)).not.toContain(TARJETA.docNumber);
    expect(t.autorizado_at).toBeTruthy();
    // Nada de esto sale al panel.
    expect(JSON.stringify(r.body)).not.toContain(TARJETA.token);
    expect(JSON.stringify(r.body)).not.toContain('cliente-simulado');
  });

  it('sin la autorización explícita no se guarda; un operario no puede', async () => {
    expect((await inscribir({ ...TARJETA, autorizo: false })).status).toBe(400);
    expect((await inscribir(TARJETA, operario)).status).toBe(403);
    expect(await tarjeta()).toBeUndefined();
  });

  it('habla con ePayco como dice su API: cliente con el token y consulta de la tarjeta', async () => {
    delete process.env.EPAYCO_APIFY_URL;
    const llamadas: Array<{ url: string; cuerpo: Record<string, unknown> }> = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      const u = String(url);
      llamadas.push({ url: u, cuerpo: init?.body ? JSON.parse(String(init.body)) : {} });
      if (u.endsWith('/login')) return new Response(JSON.stringify({ token: 't' }), { status: 200 });
      if (u.endsWith('/token/customer')) {
        return new Response(JSON.stringify({ success: true, data: { data: { customerId: 'CUS123' } } }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ success: true, data: { data: { cards: [{ token: '***', franchise: 'mastercard', mask: '555829******7968', default: true }] } } }),
        { status: 200 },
      );
    });
    const r = await inscribir();
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ franquicia: 'mastercard', ultimos4: '7968' });
    const cliente = llamadas.find((l) => l.url.endsWith('/token/customer'))!;
    expect(cliente.cuerpo).toMatchObject({
      docType: 'CC', docNumber: '1234567890', name: 'Ana', lastName: 'Perez', email: 'ana@lavadero.co',
      cellPhone: '3001234567', requireCardToken: true, cardTokenId: 'tokSimulado123',
    });
    expect(llamadas.find((l) => l.url.endsWith('/subscriptions/customer'))!.cuerpo).toEqual({ customerId: 'CUS123' });
  });

  it('si ePayco no la guarda: 502 y no queda nada', async () => {
    delete process.env.EPAYCO_APIFY_URL;
    jest.spyOn(global, 'fetch').mockImplementation(async (url) =>
      String(url).endsWith('/login')
        ? new Response(JSON.stringify({ token: 't' }), { status: 200 })
        : new Response(JSON.stringify({ success: false, textResponse: 'token inválido' }), { status: 400 }),
    );
    expect((await inscribir()).status).toBe(502);
    expect(await tarjeta()).toBeUndefined();
  });

  it('quitarla la borra de Qlarity y de ePayco', async () => {
    await inscribir();
    delete process.env.EPAYCO_APIFY_URL;
    await db.queryAdmin(`UPDATE tarjetas_suscripcion SET franquicia = 'visa', mascara = '457562******0326' WHERE tenant_id = $1`, [TENANT]);
    const llamadas: Array<{ url: string; cuerpo: string }> = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      llamadas.push({ url: String(url), cuerpo: String(init?.body ?? '') });
      return new Response(JSON.stringify(String(url).endsWith('/login') ? { token: 't' } : { success: true }), { status: 200 });
    });
    expect((await request(app).delete('/api/suscripcion/pago-automatico').set(auth())).status).toBe(204);
    expect(await tarjeta()).toBeUndefined();
    const quitar = llamadas.find((l) => l.url.endsWith('/subscription/token/card/delete'))!;
    expect(JSON.parse(quitar.cuerpo)).toEqual({ franchise: 'visa', mask: '457562******0326', customerId: 'cliente-simulado-tokSimulado123' });
  });
});

describe('el cobro automático', () => {
  beforeEach(async () => {
    await inscribir();
  });

  it('antes del último día pagado no cobra; el panel avisa cuándo y cuánto', async () => {
    expect(await cobrar()).toBe('nada');
    const estado = (await request(app).get('/api/suscripcion/pago-automatico').set(auth())).body;
    expect(estado.proximoCobro).toMatchObject({ fecha: await fecha('10'), monto: 149000, plan: 'estudio' });
  });

  it('el último día cobra la renovación; con la confirmación de ePayco se suma el mes', async () => {
    await ponerTenant({ pagado_hasta: await fecha('0') });
    expect(await cobrar()).toBe('cobrado');
    const [pago] = await pagosAutomaticos();
    expect(pago).toMatchObject({ monto: 149000, plan: 'estudio', estado: 'pendiente', ref_payco: `sim-${pago.referencia}` });

    // Mismo día otra vez: no cobra de nuevo.
    expect(await cobrar()).toBe('nada');
    expect(await pagosAutomaticos()).toHaveLength(1);

    expect((await confirmar(pago.referencia, pago.monto)).body.estado).toBe('aceptado');
    const { rows } = await db.queryAdmin<{ hasta: string }>(
      `SELECT to_char(pagado_hasta, 'YYYY-MM-DD') AS hasta FROM tenants WHERE id = $1`,
      [TENANT],
    );
    const { rows: esperado } = await db.queryAdmin<{ d: string }>(
      `SELECT to_char(($1::date + INTERVAL '1 day' + INTERVAL '1 month' - INTERVAL '1 day')::date, 'YYYY-MM-DD') AS d`,
      [await fecha('0')],
    );
    expect(rows[0].hasta).toBe(esperado[0].d);
    expect(await tarjeta()).toMatchObject({ intentos: 0, ultimo_error: null });
  });

  it('rechazado: anota el motivo y reintenta a los 2 días, hasta 3 intentos', async () => {
    await ponerTenant({ pagado_hasta: await fecha('0') });
    delete process.env.EPAYCO_APIFY_URL;
    const cuerpos: Array<Record<string, unknown>> = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).endsWith('/login')) return new Response(JSON.stringify({ token: 't' }), { status: 200 });
      cuerpos.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({ success: true, data: { transaction: { data: { ref_payco: 991, cod_respuesta: 2, respuesta: 'Fondos insuficientes' } } } }),
        { status: 200 },
      );
    });

    expect(await cobrar()).toBe('cobrado');
    expect(cuerpos[0]).toMatchObject({
      value: '149000', cardTokenId: 'tokSimulado123', customerId: 'cliente-simulado-tokSimulado123',
      docNumber: '1234567890', dues: '1', methodConfirmation: 'POST',
    });
    expect(String(cuerpos[0].urlConfirmation)).toMatch(/\/api\/epayco\/confirmacion$/);
    expect(cuerpos[0].cardCvc).toBeUndefined();
    expect((await pagosAutomaticos())[0]).toMatchObject({ estado: 'rechazado', motivo: 'Fondos insuficientes' });
    expect(await tarjeta()).toMatchObject({ intentos: 1, ultimo_error: 'Fondos insuficientes' });

    // Al día siguiente no; a los 2 días sí.
    expect(await cobrar()).toBe('nada');
    await db.queryAdmin(`UPDATE tarjetas_suscripcion SET ultimo_intento = NOW() - INTERVAL '2 days' WHERE tenant_id = $1`, [TENANT]);
    expect(await cobrar()).toBe('cobrado');
    await db.queryAdmin(`UPDATE tarjetas_suscripcion SET ultimo_intento = NOW() - INTERVAL '2 days' WHERE tenant_id = $1`, [TENANT]);
    expect(await cobrar()).toBe('cobrado');
    expect(await tarjeta()).toMatchObject({ intentos: 3 });

    // Tres intentos: se detiene y lo dice.
    await db.queryAdmin(`UPDATE tarjetas_suscripcion SET ultimo_intento = NOW() - INTERVAL '5 days' WHERE tenant_id = $1`, [TENANT]);
    expect(await conBypassRlsFueraDePeticion(() => cobrarRenovaciones())).toBe(0);
    const estado = (await request(app).get('/api/suscripcion/pago-automatico').set(auth())).body;
    expect(estado).toMatchObject({ detenido: true, ultimoError: 'Fondos insuficientes' });
  });

  it('un cobro pendiente en ePayco no deja intentar otro', async () => {
    await ponerTenant({ pagado_hasta: await fecha('0') });
    await cobrar();
    await db.queryAdmin(`UPDATE tarjetas_suscripcion SET ultimo_intento = NOW() - INTERVAL '3 days' WHERE tenant_id = $1`, [TENANT]);
    expect(await cobrar()).toBe('nada');
    expect(await pagosAutomaticos()).toHaveLength(1);
  });

  it('en la prueba cobra el día que termina; con un cambio programado cobra el plan nuevo', async () => {
    await ponerTenant({ subscription_status: 'trial', plan: 'estudio_pro', pagado_hasta: null, trial_ends_at: new Date(Date.now() - 3_600_000) });
    expect(await cobrar()).toBe('cobrado');
    expect((await pagosAutomaticos())[0]).toMatchObject({ plan: 'estudio', monto: 149000 });

    await db.queryAdmin('DELETE FROM pagos_suscripcion WHERE tenant_id = $1', [TENANT]);
    await db.queryAdmin(`UPDATE tarjetas_suscripcion SET intentos = 0, ultimo_intento = NULL WHERE tenant_id = $1`, [TENANT]);
    await ponerTenant({
      subscription_status: 'active', trial_ends_at: null, plan: 'estudio_pro', pagado_hasta: await fecha('0'),
      plan_programado: 'estudio', plan_programado_desde: await fecha('1'),
    });
    expect(await cobrar()).toBe('cobrado');
    expect((await pagosAutomaticos())[0]).toMatchObject({ plan: 'estudio', monto: 149000 });
  });

  it('el pago de verificación también aplica al cobro automático', async () => {
    process.env.EPAYCO_VERIFICACION_TENANT = TENANT;
    await ponerTenant({ pagado_hasta: await fecha('0') });
    await cobrar();
    expect((await pagosAutomaticos())[0].monto).toBe(1000);
  });

  it('vencido hace más de la gracia ya no cobra solo', async () => {
    await ponerTenant({ pagado_hasta: await fecha('-6') });
    expect(await cobrar()).toBe('nada');
  });
});

describe('sólo se cobra el plan que el cliente eligió', () => {
  const enPrueba = (dias: number) =>
    ponerTenant({ subscription_status: 'trial', plan: 'estudio_pro', pagado_hasta: null, trial_ends_at: new Date(Date.now() + dias * 86_400_000) });
  const estado = async () => (await request(app).get('/api/suscripcion/pago-automatico').set(auth())).body;
  const elegir = (cuerpo: Record<string, unknown>, t = admin) =>
    request(app).post('/api/suscripcion/pago-automatico/plan').set(auth(t)).send(cuerpo);
  /** Como quedan las tarjetas guardadas antes de que existiera la elección. */
  const sinElegir = () => db.queryAdmin('UPDATE tarjetas_suscripcion SET plan_elegido = NULL WHERE tenant_id = $1', [TENANT]);

  it('sin plan no se guarda la tarjeta, ni con uno que no se ofrece', async () => {
    await enPrueba(5);
    const { plan: _, ...sinPlan } = TARJETA;
    expect((await inscribir(sinPlan)).status).toBe(400);
    expect((await inscribir({ ...TARJETA, plan: 'free' })).status).toBe(409);
    expect(await tarjeta()).toBeUndefined();
  });

  it('en la prueba ofrece los dos planes y anuncia el cobro del elegido, no el de la prueba', async () => {
    await enPrueba(5);
    expect((await estado()).planes).toEqual([
      { id: 'estudio', nombre: 'Estudio', monto: 149000 },
      { id: 'estudio_pro', nombre: 'Estudio Pro', monto: 249000 },
    ]);
    const r = await inscribir();
    expect(r.body).toMatchObject({ planElegido: 'estudio', proximoCobro: { plan: 'estudio', monto: 149000 } });
    // Y se puede cambiar de idea sin volver a escribir la tarjeta.
    expect((await elegir({ plan: 'estudio_pro', autorizo: true })).body.proximoCobro).toMatchObject({ plan: 'estudio_pro', monto: 249000 });
  });

  it('la tarjeta guardada sin elegir plan no se cobra al terminar la prueba, y el panel lo dice', async () => {
    await enPrueba(5);
    await inscribir();
    await sinElegir();
    await enPrueba(-0.04);
    expect(await cobrar()).toBe('nada');
    expect(await conBypassRlsFueraDePeticion(() => cobrarRenovaciones())).toBe(0);
    expect(await pagosAutomaticos()).toHaveLength(0);
    expect(await estado()).toMatchObject({ activo: true, planElegido: null, proximoCobro: null, intentos: 0 });

    // Con la prueba ya vencida (sólo lectura) puede elegir, y ahí sí se cobra ése.
    expect((await elegir({ plan: 'estudio' })).status).toBe(400);
    expect((await elegir({ plan: 'estudio', autorizo: true }, operario)).status).toBe(403);
    expect((await elegir({ plan: 'estudio', autorizo: true })).status).toBe(200);
    expect(await cobrar()).toBe('cobrado');
    const [pago] = await pagosAutomaticos();
    expect(pago).toMatchObject({ plan: 'estudio', monto: 149000 });
    expect((await confirmar(pago.referencia, pago.monto)).body.estado).toBe('aceptado');
    const { rows } = await db.queryAdmin('SELECT plan, subscription_status FROM tenants WHERE id = $1', [TENANT]);
    expect(rows[0]).toMatchObject({ plan: 'estudio', subscription_status: 'active' });
  });

  it('un cobro automático de antes no cuenta como elección: el mes siguiente no se cobra', async () => {
    await inscribir();
    await sinElegir();
    await ponerTenant({ plan: 'estudio_pro', pagado_hasta: await fecha('0') });
    await db.queryAdmin(
      `INSERT INTO pagos_suscripcion (tenant_id, referencia, plan, tipo, monto, prueba, automatico)
       VALUES ($1, 'QLVIEJO123', 'estudio_pro', 'mensualidad', 249000, true, true)`,
      [TENANT],
    );
    expect((await confirmar('QLVIEJO123', 249000)).body.estado).toBe('aceptado');
    expect(await tarjeta()).toMatchObject({ plan_elegido: null });
    await ponerTenant({ pagado_hasta: await fecha('0') });
    expect(await cobrar()).toBe('nada');
  });

  it('pagar un plan a mano, programar un cambio y cancelarlo también es elegir', async () => {
    await inscribir();
    await sinElegir();
    await ponerTenant({ pagado_hasta: null, plan: 'estudio_pro' });
    const pago = await request(app).post('/api/suscripcion/checkout').set(auth()).send({ plan: 'estudio_pro' });
    expect(pago.status).toBe(201);
    await confirmar(pago.body.referencia, pago.body.monto);
    expect((await estado()).proximoCobro).toMatchObject({ plan: 'estudio_pro', monto: 249000 });

    expect((await request(app).post('/api/suscripcion/programar').set(auth()).send({ plan: 'estudio' })).status).toBe(200);
    expect((await estado()).proximoCobro).toMatchObject({ plan: 'estudio', monto: 149000 });
    expect((await request(app).delete('/api/suscripcion/programado').set(auth())).status).toBe(204);
    expect((await estado()).proximoCobro).toMatchObject({ plan: 'estudio_pro', monto: 249000 });
  });

  it('con mensualidad sólo se escoge el plan que se renueva; si el plan cambia por fuera, no se cobra', async () => {
    expect((await inscribir({ ...TARJETA, plan: 'estudio_pro' })).status).toBe(409);
    expect((await inscribir()).status).toBe(201);
    await ponerTenant({ plan: 'estudio_pro', pagado_hasta: await fecha('0') });
    expect(await estado()).toMatchObject({ planElegido: null, proximoCobro: null });
    expect(await cobrar()).toBe('nada');
  });

  it('no deja escoger un plan en el que el lavadero no cabe', async () => {
    await enPrueba(5);
    const { rows } = await db.queryAdmin<{ bays_count: number }>('SELECT bays_count FROM tenants WHERE id = $1', [TENANT]);
    await ponerTenant({ bays_count: 9 });
    const r = await inscribir();
    await ponerTenant({ bays_count: rows[0].bays_count });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/9 bahías \(permite 4\)/);
    expect(await tarjeta()).toBeUndefined();
  });

  it('la migración anota el plan de quien lo eligió y deja vacío el de quien no', async () => {
    await inscribir();
    const migrar = async () => {
      const c = await db.pool.connect();
      try {
        await c.query('BEGIN');
        await c.query('ALTER TABLE tarjetas_suscripcion DROP COLUMN plan_elegido');
        await c.query(MIGRACION_PLAN_ELEGIDO);
        await c.query(MIGRACION_PLAN_ELEGIDO);
        await c.query(`SELECT set_config('app.bypass_rls', 'on', true)`);
        return (await c.query('SELECT plan_elegido FROM tarjetas_suscripcion WHERE tenant_id = $1', [TENANT])).rows[0].plan_elegido;
      } finally {
        await c.query('ROLLBACK');
        c.release();
      }
    };
    const pagar = (automatico: boolean) =>
      db.queryAdmin(
        `INSERT INTO pagos_suscripcion (tenant_id, referencia, plan, tipo, monto, estado, prueba, automatico)
         VALUES ($1, $2, 'estudio', 'mensualidad', 149000, 'aceptado', true, $3)`,
        [TENANT, automatico ? 'QLAUTO12345' : 'QLMANO12345', automatico],
      );
    // Cambiar tablas es del rol dueño: con carwash_app esta prueba no aplica.
    const { rows } = await db.queryAdmin<{ puede: boolean }>(
      `SELECT pg_has_role(current_user, tableowner, 'USAGE') AS puede FROM pg_tables WHERE tablename = 'tarjetas_suscripcion'`,
    );
    if (!rows[0].puede) return;
    await pagar(true);
    expect(await migrar()).toBeNull();
    await pagar(false);
    expect(await migrar()).toBe('estudio');
  });
});
