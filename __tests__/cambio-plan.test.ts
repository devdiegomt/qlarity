/**
 * Renovar, adelantar, subir y bajar de plan: las reglas de opciones.ts y el
 * recorrido completo con la base (pago, confirmación de ePayco, plan y fechas).
 */
import crypto from 'crypto';
import request from 'supertest';
import app from '../src/index';
import * as db from '../src/shared/db';
import { calcularFirma } from '../src/modules/suscripcion/epayco';
import { aplicarCambiosProgramados, opcionPara, sumarMes, type Situacion } from '../src/modules/suscripcion/opciones';
import { conBypassRlsFueraDePeticion } from '../src/shared/middleware/rls';

// ─── Las reglas, sin base ───────────────────────────────────────────────────

const PRECIOS = { estudio: 149000, estudio_pro: 249000 };
const situacion = (cambios: Partial<Situacion>): Situacion => ({
  hoy: '2027-01-10',
  status: 'active',
  plan: 'estudio',
  pagadoHasta: '2027-01-28',
  programado: null,
  precios: PRECIOS,
  ...cambios,
});

describe('las opciones de cada plan', () => {
  it('sin periodo vigente (prueba, vencida, a mano) cualquier plan se paga por un mes', () => {
    for (const s of [
      situacion({ status: 'trial', pagadoHasta: null }),
      situacion({ pagadoHasta: '2027-01-08' }), // en gracia
      situacion({ pagadoHasta: null }), // activado a mano
    ]) {
      expect(opcionPara(s, 'estudio')).toEqual({ plan: 'estudio', accion: 'pagar_mes', monto: 149000 });
      expect(opcionPara(s, 'estudio_pro')).toEqual({ plan: 'estudio_pro', accion: 'pagar_mes', monto: 249000 });
    }
  });

  it('el plan actual se renueva en los últimos 7 días; antes se adelanta, hasta 3 meses', () => {
    // Desde el 29 de enero: + 1 mes = 28 de febrero (como PostgreSQL), − 1 día = 27, igual que lo guarda aceptar().
    expect(opcionPara(situacion({ hoy: '2027-01-22' }), 'estudio')).toMatchObject({ accion: 'renovar', monto: 149000, hastaQuedaria: '2027-02-27' });
    expect(opcionPara(situacion({ hoy: '2027-01-21' }), 'estudio')).toMatchObject({ accion: 'adelantar', monto: 149000 });
    expect(opcionPara(situacion({ pagadoHasta: '2027-04-09' }), 'estudio')).toMatchObject({ accion: 'adelantar' });
    expect(opcionPara(situacion({ pagadoHasta: '2027-04-10' }), 'estudio')).toEqual({ plan: 'estudio', accion: 'tope', monto: null });
  });

  it('subir cobra la diferencia por los días que faltan; bajar se programa sin cobrar', () => {
    // Del 10 al 28 de enero: 19 días. (249.000 − 149.000) × 19 / 30 = 63.333.
    expect(opcionPara(situacion({}), 'estudio_pro')).toEqual({ plan: 'estudio_pro', accion: 'mejorar', monto: 63333, dias: 19 });
    // El último día: lo mínimo es un día, nunca menos de $1.000.
    expect(opcionPara(situacion({ hoy: '2027-01-28' }), 'estudio_pro')).toMatchObject({ accion: 'mejorar', monto: 3333, dias: 1 });
    expect(opcionPara(situacion({ plan: 'estudio_pro' }), 'estudio')).toEqual({ plan: 'estudio', accion: 'programar', monto: null, desde: '2027-01-29' });
  });

  it('con un cambio programado: el plan nuevo es el que se renueva y el actual puede quedarse', () => {
    const s = situacion({ plan: 'estudio_pro', programado: { plan: 'estudio', desde: '2027-01-29' } });
    expect(opcionPara(s, 'estudio_pro')).toEqual({ plan: 'estudio_pro', accion: 'mantener', monto: null });
    expect(opcionPara(s, 'estudio')).toEqual({ plan: 'estudio', accion: 'programado', monto: null, desde: '2027-01-29' });
    expect(opcionPara({ ...s, hoy: '2027-01-25' }, 'estudio')).toMatchObject({ accion: 'renovar', monto: 149000 });
  });

  it('un mes después, como PostgreSQL', () => {
    expect(sumarMes('2027-01-31')).toBe('2027-02-28');
    expect(sumarMes('2028-01-31')).toBe('2028-02-29');
    expect(sumarMes('2027-11-15', 3)).toBe('2028-02-15');
  });
});

// ─── Con la base ────────────────────────────────────────────────────────────

const TENANT = 'a0000000-0000-0000-0000-000000000001';
const CLIENTE = 'cliente-cambio-plan';
const P_KEY = 'llave-cambio-plan';
const ENV = { P_CUST_ID_CLIENT: CLIENTE, P_KEY, PUBLIC_KEY: 'pub', PRIVATE_KEY: 'priv', EPAYCO_APIFY_URL: 'simulado' };
let admin: string;
let original: Record<string, unknown>;
const auth = () => ({ Authorization: `Bearer ${admin}` });

const fecha = async (expr: string): Promise<string> =>
  (await db.queryAdmin<{ d: string }>(
    `SELECT to_char(((NOW() AT TIME ZONE timezone)::date + ${expr})::date, 'YYYY-MM-DD') AS d FROM tenants WHERE id = $1`,
    [TENANT],
  )).rows[0].d;
const tenant = async () =>
  (await db.queryAdmin<{ plan: string; pagado_hasta: string; plan_programado: string | null; plan_programado_desde: string | null }>(
    `SELECT plan, to_char(pagado_hasta, 'YYYY-MM-DD') AS pagado_hasta, plan_programado,
            to_char(plan_programado_desde, 'YYYY-MM-DD') AS plan_programado_desde FROM tenants WHERE id = $1`,
    [TENANT],
  )).rows[0];
const ponerTenant = async (cambios: Record<string, unknown>) => {
  const cols = Object.keys(cambios);
  await db.queryAdmin(
    `UPDATE tenants SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`,
    [TENANT, ...Object.values(cambios)] as never[],
  );
};
const checkout = (plan: string) => request(app).post('/api/suscripcion/checkout').set(auth()).send({ plan });
const opcionesDe = async () =>
  ((await request(app).get('/api/suscripcion/opciones').set(auth())).body.opciones as Array<{ plan: string; accion: string; monto: number | null }>);

function confirmar(referencia: string, monto: number, estado = '1') {
  const d: Record<string, string> = {
    x_cust_id_cliente: CLIENTE,
    x_ref_payco: String(Math.floor(Math.random() * 1e9)),
    x_transaction_id: crypto.randomBytes(8).toString('hex'),
    x_amount: String(monto),
    x_currency_code: 'COP',
    x_id_invoice: referencia,
    x_cod_response: estado,
    x_test_request: 'TRUE',
  };
  d.x_signature = calcularFirma(d as never, CLIENTE, P_KEY);
  return request(app).post('/api/epayco/confirmacion').type('form').send(d);
}

beforeAll(async () => {
  admin = (await request(app).post('/api/auth/login').send({ email: 'admin@elbrillante.co', password: 'admin123' })).body.accessToken;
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
  await ponerTenant({
    subscription_status: 'active', plan: 'estudio', trial_ends_at: null, discount_pct: 0, discount_until: null,
    pagado_hasta: await fecha('20'), plan_programado: null, plan_programado_desde: null,
  });
});
afterAll(async () => {
  for (const k of Object.keys(ENV)) delete process.env[k];
  await db.queryAdmin('DELETE FROM pagos_suscripcion WHERE tenant_id = $1', [TENANT]);
  await ponerTenant(original);
  await db.pool.end();
});

describe('subir de plan', () => {
  it('cobra la diferencia, cambia el plan ya y no mueve el vencimiento', async () => {
    const hasta = (await tenant()).pagado_hasta;
    const pro = (await opcionesDe()).find((o) => o.plan === 'estudio_pro')!;
    expect(pro.accion).toBe('mejorar');
    // Hoy y 20 días más: 21 días de diferencia.
    expect(pro.monto).toBe(Math.round((100000 * 21) / 30));

    const r = await checkout('estudio_pro');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ monto: pro.monto, tipo: 'mejora' });
    expect((await confirmar(r.body.referencia, r.body.monto)).body.estado).toBe('aceptado');
    expect(await tenant()).toMatchObject({ plan: 'estudio_pro', pagado_hasta: hasta });

    const pago = (await db.queryAdmin(
      `SELECT tipo, plan_anterior, to_char(cubre_desde, 'YYYY-MM-DD') AS d, to_char(cubre_hasta, 'YYYY-MM-DD') AS h
         FROM pagos_suscripcion WHERE referencia = $1`,
      [r.body.referencia],
    )).rows[0];
    expect(pago).toEqual({ tipo: 'mejora', plan_anterior: 'estudio', d: await fecha('0'), h: hasta });
  });

  it('una reversión de la mejora devuelve el plan anterior', async () => {
    const r = await checkout('estudio_pro');
    await confirmar(r.body.referencia, r.body.monto);
    await confirmar(r.body.referencia, r.body.monto, '6');
    expect((await tenant()).plan).toBe('estudio');
  });
});

describe('renovar y adelantar', () => {
  it('lejos del vencimiento se adelanta un mes, que se suma al final', async () => {
    const hasta = (await tenant()).pagado_hasta;
    expect((await opcionesDe()).find((o) => o.plan === 'estudio')!.accion).toBe('adelantar');
    const r = await checkout('estudio');
    expect(r.body.tipo).toBe('mensualidad');
    await confirmar(r.body.referencia, r.body.monto);
    const { rows } = await db.queryAdmin<{ d: string }>(
      `SELECT to_char(($1::date + INTERVAL '1 day' + INTERVAL '1 month' - INTERVAL '1 day')::date, 'YYYY-MM-DD') AS d`,
      [hasta],
    );
    expect(await tenant()).toMatchObject({ plan: 'estudio', pagado_hasta: rows[0].d });
  });

  it('con 3 meses pagados por delante no deja adelantar más', async () => {
    await ponerTenant({ pagado_hasta: await fecha("INTERVAL '3 months'") });
    expect((await opcionesDe()).find((o) => o.plan === 'estudio')!.accion).toBe('tope');
    const r = await checkout('estudio');
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/Ya tienes pagados los próximos meses/);
  });
});

describe('bajar de plan', () => {
  beforeEach(() => ponerTenant({ plan: 'estudio_pro' }));

  it('no se paga: se programa para el día siguiente al último pagado, y se puede cancelar', async () => {
    const siguiente = await fecha('21');
    expect((await checkout('estudio')).status).toBe(409);

    const r = await request(app).post('/api/suscripcion/programar').set(auth()).send({ plan: 'estudio' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ plan: 'estudio', desde: siguiente });
    expect(await tenant()).toMatchObject({ plan: 'estudio_pro', plan_programado: 'estudio', plan_programado_desde: siguiente });

    const ops = await opcionesDe();
    expect(ops.find((o) => o.plan === 'estudio_pro')!.accion).toBe('mantener');
    expect(ops.find((o) => o.plan === 'estudio')!.accion).toBe('programado');

    expect((await request(app).delete('/api/suscripcion/programado').set(auth())).status).toBe(204);
    expect(await tenant()).toMatchObject({ plan: 'estudio_pro', plan_programado: null });
  });

  it('subir no se programa', async () => {
    await ponerTenant({ plan: 'estudio' });
    expect((await request(app).post('/api/suscripcion/programar').set(auth()).send({ plan: 'estudio_pro' })).status).toBe(409);
  });

  it('el día del cambio, el plan pasa solo', async () => {
    await ponerTenant({ plan_programado: 'estudio', plan_programado_desde: await fecha('0') });
    await conBypassRlsFueraDePeticion(() => aplicarCambiosProgramados());
    expect(await tenant()).toMatchObject({ plan: 'estudio', plan_programado: null, plan_programado_desde: null });
  });

  it('al renovar con un cambio programado se cobra el plan nuevo, que rige cuando termina lo pagado', async () => {
    await ponerTenant({ pagado_hasta: await fecha('3') });
    await request(app).post('/api/suscripcion/programar').set(auth()).send({ plan: 'estudio' });
    const renovar = (await opcionesDe()).find((o) => o.plan === 'estudio')!;
    expect(renovar).toMatchObject({ accion: 'renovar', monto: 149000 });

    const r = await checkout('estudio');
    expect(r.status).toBe(201);
    await confirmar(r.body.referencia, r.body.monto);
    // Sigue con Pro hasta el vencimiento; Estudio desde el día siguiente.
    expect(await tenant()).toMatchObject({ plan: 'estudio_pro', plan_programado: 'estudio', plan_programado_desde: await fecha('4') });
  });
});

describe('quien no está al día', () => {
  it('paga el mes del plan que elija y el plan cambia ya', async () => {
    await ponerTenant({ pagado_hasta: await fecha('-2') });
    expect((await opcionesDe()).every((o) => o.accion === 'pagar_mes')).toBe(true);
    const r = await checkout('estudio_pro');
    expect(r.body).toMatchObject({ monto: 249000, tipo: 'mensualidad' });
    await confirmar(r.body.referencia, r.body.monto);
    expect((await tenant()).plan).toBe('estudio_pro');
  });
});
