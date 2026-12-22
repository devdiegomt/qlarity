/**
 * El estilo «Lujo» de la página del lavadero (modules/pagina/pagina.ts):
 * estilo, año de fundación y preguntas frecuentes; video de portada, foto por
 * servicio y pares antes/después; cifras reales y opiniones que el cliente
 * autorizó publicar.
 */
import request from 'supertest';
import app from '../src/index';
import * as db from '../src/shared/db';
import { MAX_PARES, MIN_ATENDIDOS_PUBLICOS } from '../src/modules/pagina/pagina';

const correos: string[] = [];
let token = '';
let tenantId = '';
let slug = '';
let servicioId = '';

async function registrar(nombre: string) {
  const correo = `lujo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@ejemplo.co`;
  correos.push(correo);
  const r = await request(app).post('/api/onboarding/register').send({
    aceptaPolitica: true, businessName: nombre, phone: `30${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
    openingTime: '08:00', closingTime: '18:00', adminEmail: correo, adminPassword: 'Segura123', adminFirstName: 'Dueño',
  });
  expect(r.status).toBe(201);
  return { token: r.body.accessToken as string, tenantId: r.body.tenant.id as string, slug: r.body.tenant.slug as string };
}

const auth = () => ({ Authorization: `Bearer ${token}` });
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63f8ffff3f0005fe02fea7d6a0d80000000049454e44ae426082',
  'hex',
);
/** El principio de un MP4: lo que se comprueba es la firma `ftyp`. */
const MP4 = Buffer.concat([Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex'), Buffer.alloc(64)]);
const subir = (q: string, cuerpo: Buffer = PNG, tipo = 'image/png') =>
  request(app).post(`/api/tenants/me/pagina/imagen?${q}`).set(auth()).set('Content-Type', tipo).send(cuerpo);
const publica = () => request(app).get(`/api/publico/lavaderos/${slug}/pagina`);

beforeAll(async () => {
  ({ token, tenantId, slug } = await registrar(`Lavadero Lujo ${Date.now()}`));
  const { rows } = await db.queryAdmin<{ id: string }>(
    `INSERT INTO services (tenant_id, name, price_sedan, estimated_minutes) VALUES ($1, 'Porcelanizado', 25000000, 240) RETURNING id`,
    [tenantId],
  );
  servicioId = rows[0].id;
});

afterAll(async () => {
  const ids = (await db.queryAdmin<{ tenant_id: string }>('SELECT tenant_id FROM users WHERE email = ANY($1::text[])', [correos]))
    .rows.map((r) => r.tenant_id);
  await db.queryAdmin('DELETE FROM appointment_status_log WHERE appointment_id IN (SELECT id FROM appointments WHERE tenant_id = ANY($1::uuid[]))', [ids]);
  await db.queryAdmin('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [ids]);
  await db.pool.end();
});

describe('estilo, año y preguntas frecuentes', () => {
  it('se guardan, y se validan', async () => {
    const r = await request(app).patch('/api/tenants/me/pagina').set(auth()).send({
      estilo: 'lujo', fundado: 2018,
      faq: [{ pregunta: '¿Atienden sin cita?', respuesta: 'Sí, por orden de llegada.' }],
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ estilo: 'lujo', fundado: 2018, faq: [{ pregunta: '¿Atienden sin cita?' }] });

    const mal = (body: object) => request(app).patch('/api/tenants/me/pagina').set(auth()).send(body);
    expect((await mal({ estilo: 'dorado' })).status).toBe(400);
    expect((await mal({ fundado: new Date().getFullYear() + 1 })).status).toBe(400);
    expect((await mal({ faq: Array.from({ length: 7 }, () => ({ pregunta: '¿Pregunta?', respuesta: 'Sí.' })) })).status).toBe(400);
  });
});

describe('video, fotos por servicio y antes/después', () => {
  it('video de portada: sólo MP4 o WebM de verdad', async () => {
    expect((await subir('tipo=video', PNG, 'video/mp4')).status).toBe(400);
    const r = await subir('tipo=video', MP4, 'video/mp4');
    expect(r.status).toBe(201);
    expect(r.body.ruta).toMatch(/\.mp4$/);
    expect((await request(app).get(r.body.url)).headers['content-type']).toMatch(/video\/mp4/);
  });

  it('un MOV de iPhone se rechaza explicando qué hacer', async () => {
    const mov = Buffer.concat([Buffer.from('0000001466747970717420200000000071742020', 'hex'), Buffer.alloc(64)]);
    const r = await subir('tipo=video', mov, 'video/mp4');
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/MOV/);
  });

  it('un video de más de 15 MB se rechaza con un mensaje claro', async () => {
    const grande = Buffer.concat([MP4, Buffer.alloc(15_100_000)]);
    const r = await subir('tipo=video', grande, 'video/mp4');
    expect(r.status).toBe(413);
    expect(r.body.error).toMatch(/15 MB/);
  });

  it('foto de un servicio: se reemplaza, y no se puede tocar un servicio ajeno', async () => {
    const r1 = await subir(`tipo=servicio&servicio=${servicioId}`);
    expect(r1.status).toBe(201);
    const r2 = await subir(`tipo=servicio&servicio=${servicioId}`);
    expect((await request(app).get(r1.body.url)).status).toBe(404);
    expect((await request(app).get(r2.body.url)).status).toBe(200);

    const ajeno = (await db.queryAdmin<{ id: string }>(
      `SELECT id FROM services WHERE tenant_id = 'a0000000-0000-0000-0000-000000000001' LIMIT 1`,
    )).rows[0].id;
    expect((await subir(`tipo=servicio&servicio=${ajeno}`)).status).toBe(404);

    const ver = await request(app).get('/api/tenants/me/pagina').set(auth());
    expect(ver.body.servicios.find((s: { id: string }) => s.id === servicioId).foto).toBe(r2.body.url);
  });

  it(`antes/después: hasta ${MAX_PARES} pares, y la página sólo muestra los completos`, async () => {
    const antes = await subir('tipo=antes');
    expect(antes.status).toBe(201);
    expect((await publica()).body.antesDespues).toEqual([]);

    const despues = await subir(`tipo=despues&par=${encodeURIComponent(antes.body.ruta)}`);
    expect(despues.status).toBe(201);
    expect((await publica()).body.antesDespues).toEqual([{ antes: antes.body.url, despues: despues.body.url }]);

    for (let i = 1; i < MAX_PARES; i++) expect((await subir('tipo=antes')).status).toBe(201);
    expect((await subir('tipo=antes')).status).toBe(409);
    expect((await subir('tipo=despues&par=no-existe')).status).toBe(404);

    // Borrar el par borra las dos fotos.
    const b = await request(app).delete(`/api/tenants/me/pagina/imagen?tipo=antes&ruta=${encodeURIComponent(antes.body.ruta)}`).set(auth());
    expect(b.status).toBe(204);
    expect((await request(app).get(antes.body.url)).status).toBe(404);
    expect((await request(app).get(despues.body.url)).status).toBe(404);
  });
});

describe('cifras y opiniones', () => {
  let clienteId = '';
  let vehiculoId = '';

  async function turnoEntregado(): Promise<string> {
    const { rows } = await db.queryAdmin<{ id: string }>(
      `INSERT INTO appointments (tenant_id, customer_id, vehicle_id, service_id, scheduled_date, status, price)
       VALUES ($1, $2, $3, $4, CURRENT_DATE, 'delivered', 25000000) RETURNING id`,
      [tenantId, clienteId, vehiculoId, servicioId],
    );
    return rows[0].id;
  }

  beforeAll(async () => {
    clienteId = (await db.queryAdmin<{ id: string }>(
      `INSERT INTO customers (tenant_id, first_name, last_name, phone) VALUES ($1, 'Ana', 'García', '+573001112233') RETURNING id`,
      [tenantId],
    )).rows[0].id;
    vehiculoId = (await db.queryAdmin<{ id: string }>(
      `INSERT INTO vehicles (tenant_id, customer_id, plate, brand, model) VALUES ($1, $2, 'LUJ123', 'Mazda', 'CX-5') RETURNING id`,
      [tenantId, clienteId],
    )).rows[0].id;
  });

  it(`los carros atendidos sólo se muestran desde ${MIN_ATENDIDOS_PUBLICOS}`, async () => {
    expect((await publica()).body.cifras).toEqual({ atendidos: null });
    for (let i = 0; i < MIN_ATENDIDOS_PUBLICOS; i++) await turnoEntregado();
    expect((await publica()).body.cifras).toEqual({ atendidos: MIN_ATENDIDOS_PUBLICOS });
  });

  it('una opinión sale sólo si el cliente lo autorizó, con su nombre de pila e inicial', async () => {
    const encuesta = async (publicar: boolean, estrellas = 5) => {
      const t = `tok${Math.random().toString(36).slice(2)}${'x'.repeat(16)}`.slice(0, 22);
      await db.queryAdmin('INSERT INTO appointment_reviews (tenant_id, appointment_id, token) VALUES ($1, $2, $3)', [tenantId, await turnoEntregado(), t]);
      return request(app).post(`/api/publico/calificaciones/${t}`).send({ estrellas, comentario: `Quedó impecable, como nuevo (${publicar})`, publicar });
    };
    expect((await encuesta(false)).status).toBe(201);
    expect((await publica()).body.opiniones).toEqual([]);

    expect((await encuesta(true)).status).toBe(201);
    expect((await encuesta(true, 2)).status).toBe(201); // mala: no se publica aunque autorice
    const { opiniones } = (await publica()).body;
    expect(opiniones).toEqual([{ nombre: 'Ana G.', carro: 'Mazda CX-5', estrellas: 5, comentario: 'Quedó impecable, como nuevo (true)' }]);
  });

  it('si el cliente pide borrar sus datos, su opinión deja de salir', async () => {
    const r = await request(app).post(`/api/customers/${clienteId}/anonimizar`).set(auth());
    expect([200, 204]).toContain(r.status);
    expect((await publica()).body.opiniones).toEqual([]);
  });
});
