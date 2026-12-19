/**
 * La página pública del lavadero (modules/pagina/pagina.ts): el dueño la
 * personaliza (textos, color, logo, portada, fotos) y cualquiera la ve en
 * /api/publico/lavaderos/:slug/pagina, sin datos privados.
 */
import request from 'supertest';
import app from '../src/index';
import * as db from '../src/shared/db';
import { estadoAhora, MAX_FOTOS_PAGINA, SLUGS_RESERVADOS } from '../src/modules/pagina/pagina';

const correos: string[] = [];
let token = '';
let tenantId = '';
let slug = '';

async function registrar(nombre: string) {
  const correo = `pagina-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@ejemplo.co`;
  correos.push(correo);
  const r = await request(app).post('/api/onboarding/register').send({
    aceptaPolitica: true, businessName: nombre, phone: `30${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
    openingTime: '08:00', closingTime: '18:00', adminEmail: correo, adminPassword: 'Segura123', adminFirstName: 'Dueño',
  });
  expect(r.status).toBe(201);
  return { token: r.body.accessToken as string, tenantId: r.body.tenant.id as string, slug: r.body.tenant.slug as string };
}

const auth = () => ({ Authorization: `Bearer ${token}` });
/** Un PNG mínimo válido (1×1). */
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63f8ffff3f0005fe02fea7d6a0d80000000049454e44ae426082',
  'hex',
);
const subir = (tipo: string, cuerpo: Buffer = PNG) =>
  request(app).post(`/api/tenants/me/pagina/imagen?tipo=${tipo}`).set(auth()).set('Content-Type', 'image/png').send(cuerpo);

beforeAll(async () => {
  ({ token, tenantId, slug } = await registrar(`Lavadero Página ${Date.now()}`));
});

afterAll(async () => {
  const ids = (await db.queryAdmin<{ tenant_id: string }>('SELECT tenant_id FROM users WHERE email = ANY($1::text[])', [correos]))
    .rows.map((r) => r.tenant_id);
  await db.queryAdmin('DELETE FROM tenants WHERE id = ANY($1::uuid[])', [ids]);
  await db.pool.end();
});

describe('¿abierto ahora?', () => {
  const cfg = { timezone: 'America/Bogota', opening_time: '08:00:00', closing_time: '18:00:00', closed_weekdays: [0] };
  // 2026-12-14 es lunes. 15:00 UTC = 10:00 en Bogotá.
  it('dentro del horario: abierto, y a qué hora cierra', () => {
    expect(estadoAhora(cfg, new Date('2026-12-14T15:00:00Z'))).toEqual({ abierto: true, cierra: '18:00', abre: null });
  });
  it('antes de abrir: abre hoy', () => {
    expect(estadoAhora(cfg, new Date('2026-12-14T11:00:00Z'))).toMatchObject({ abierto: false, abre: { enDias: 0, hora: '08:00' } });
  });
  it('el sábado en la noche: el domingo cierra, abre el lunes', () => {
    // Sábado 19 a las 20:00 en Bogotá = domingo 20 01:00 UTC.
    expect(estadoAhora(cfg, new Date('2026-12-20T01:00:00Z'))).toMatchObject({ abierto: false, abre: { enDias: 2, hora: '08:00' } });
  });
});

describe('editor de la página', () => {
  it('guarda textos y color; el Instagram se acepta como @usuario o URL', async () => {
    const r = await request(app).patch('/api/tenants/me/pagina').set(auth()).send({
      color: '#1A73E8', eslogan: 'Tu carro como nuevo', sobre: 'Lavamos con cariño desde 2015.',
      instagram: 'https://www.instagram.com/lavadero.prueba/',
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ color: '#1A73E8', eslogan: 'Tu carro como nuevo', instagram: 'lavadero.prueba', slug });

    expect((await request(app).patch('/api/tenants/me/pagina').set(auth()).send({ color: 'rojo' })).status).toBe(400);
    expect((await request(app).patch('/api/tenants/me/pagina').set(auth()).send({ instagram: 'no vale' })).status).toBe(400);
    // Vaciar un texto lo borra.
    const vacio = await request(app).patch('/api/tenants/me/pagina').set(auth()).send({ eslogan: '' });
    expect(vacio.body.eslogan).toBeNull();
  });

  it('logo: se sube, se ve, y al reemplazarlo la imagen anterior se borra', async () => {
    const r1 = await subir('logo');
    expect(r1.status).toBe(201);
    expect((await request(app).get(r1.body.url)).status).toBe(200);

    const r2 = await subir('logo');
    expect((await request(app).get(r2.body.url)).status).toBe(200);
    expect((await request(app).get(r1.body.url)).status).toBe(404);

    const borrar = await request(app).delete('/api/tenants/me/pagina/imagen?tipo=logo').set(auth());
    expect(borrar.status).toBe(204);
    expect((await request(app).get(r2.body.url)).status).toBe(404);
  });

  it('rechaza lo que no es imagen', async () => {
    const r = await subir('portada', Buffer.from('<script>alert(1)</script>'));
    expect(r.status).toBe(400);
  });

  it(`fotos de trabajos: hasta ${MAX_FOTOS_PAGINA}`, async () => {
    const rutas: string[] = [];
    for (let i = 0; i < MAX_FOTOS_PAGINA; i++) {
      const r = await subir('foto');
      expect(r.status).toBe(201);
      rutas.push(r.body.ruta);
    }
    expect((await subir('foto')).status).toBe(409);

    const b = await request(app).delete(`/api/tenants/me/pagina/imagen?tipo=foto&ruta=${encodeURIComponent(rutas[0])}`).set(auth());
    expect(b.status).toBe(204);
    const ver = await request(app).get('/api/tenants/me/pagina').set(auth());
    expect(ver.body.fotos).toHaveLength(MAX_FOTOS_PAGINA - 1);
  });

  it('no se puede borrar una foto de otro lavadero', async () => {
    const otra = `${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}/${'1'.repeat(8)}-1111-1111-1111-${'1'.repeat(12)}.png`;
    const r = await request(app).delete(`/api/tenants/me/pagina/imagen?tipo=foto&ruta=${encodeURIComponent(otra)}`).set(auth());
    expect(r.status).toBe(404);
  });
});

describe('la página pública', () => {
  it('muestra lo del lavadero, sin sesión', async () => {
    await db.queryAdmin(
      `INSERT INTO services (tenant_id, name, price_sedan, price_suv, estimated_minutes)
       VALUES ($1, 'Lavado general', 3000000, 4000000, 40), ($1, 'Sin precio', 0, 0, 30)`,
      [tenantId],
    );
    const r = await request(app).get(`/api/publico/lavaderos/${slug}/pagina`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      slug, color: '#1A73E8', instagram: 'lavadero.prueba', sobre: 'Lavamos con cariño desde 2015.',
      horario: { apertura: '08:00', cierre: '18:00' }, recibeReservas: true,
    });
    expect(r.body.fotos.length).toBe(MAX_FOTOS_PAGINA - 1);
    expect(typeof r.body.ahora.abierto).toBe('boolean');
    // Con su precio «desde»; uno sin precio no se muestra.
    expect(r.body.servicios).toEqual([
      expect.objectContaining({ nombre: 'Lavado general', desde: 3000000, minutos: 40, adicional: false }),
    ]);
  });

  it('la calificación sólo con 3 respuestas o más, y nunca los comentarios', async () => {
    const r = await request(app).get(`/api/publico/lavaderos/${slug}/pagina`);
    expect(r.body.calificacion).toBeNull();
    expect(JSON.stringify(r.body)).not.toMatch(/comment|comentario/i);
  });

  it('un lavadero que no existe: 404', async () => {
    expect((await request(app).get('/api/publico/lavaderos/no-existe-este/pagina')).status).toBe(404);
  });
});

describe('dirección corta', () => {
  it('un lavadero no puede llamarse como una sección del panel', async () => {
    expect(SLUGS_RESERVADOS.has('login')).toBe(true);
    const r = await registrar('Login');
    expect(r.slug).toMatch(/^login-[0-9a-f]{6}$/);
  });
});
