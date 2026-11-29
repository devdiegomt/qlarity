/**
 * Foto de perfil del vehículo: subir, reemplazar (y borrar la anterior),
 * quitar, que no se vea desde otro lavadero, y que se borre al eliminar el
 * vehículo o suprimir al cliente. Ver src/modules/vehicles/foto.ts.
 */
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

process.env.FOTOS_DIR = mkdtempSync(path.join(tmpdir(), 'foto-vehiculo-'));

import request from 'supertest';
import app from '../src/index';
import * as db from '../src/shared/db';
import { usarAlmacen } from '../src/shared/storage/fotos';
import { anonimizarCliente } from '../src/shared/db/retencion';
import { conBypassRlsFueraDePeticion } from '../src/shared/middleware/rls';

const TEL = '+573158880202';
const PLACA = 'FTV001';
let admin: string;
let operario: string;
let vehiculoId: string;
let customerId: string;
let tenantId: string;

const jpeg = (n = 2_000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 7)]);
const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(500, 1)]);
const auth = (t = admin) => ({ Authorization: `Bearer ${t}` });
const subir = (cuerpo: Buffer, tipo = 'image/jpeg', t = admin, id = vehiculoId) =>
  request(app).put(`/api/vehicles/${id}/foto`).set(auth(t)).set('Content-Type', tipo).send(cuerpo);
const ver = (t = admin, id = vehiculoId) => request(app).get(`/api/vehicles/${id}/foto`).set(auth(t));
const login = async (email: string) =>
  (await request(app).post('/api/auth/login').send({ email, password: 'admin123' })).body.accessToken as string;
const archivoDe = (url: string) => path.join(process.env.FOTOS_DIR!, url.split('/api/archivos/')[1].split('?')[0]);

async function limpiar(): Promise<void> {
  await db.queryAdmin(`DELETE FROM appointment_status_log WHERE appointment_id IN (SELECT a.id FROM appointments a JOIN vehicles v ON v.id = a.vehicle_id WHERE v.plate = $1)`, [PLACA]);
  await db.queryAdmin(`DELETE FROM appointments WHERE vehicle_id IN (SELECT id FROM vehicles WHERE plate = $1)`, [PLACA]);
  await db.queryAdmin(`DELETE FROM vehicles WHERE plate = $1`, [PLACA]);
  await db.queryAdmin(`DELETE FROM customers WHERE phone = $1`, [TEL]);
}

async function nuevoVehiculo(): Promise<void> {
  await limpiar();
  const svc = (await request(app).get('/api/services').set(auth())).body[0];
  const turno = await request(app).post('/api/appointments/quick').set(auth()).send({
    autorizaDatos: true, customerPhone: TEL, customerFirstName: 'Foto', plate: PLACA, vehicleType: 'sedan', serviceId: svc.id,
  });
  expect(turno.status).toBe(201);
  vehiculoId = turno.body.vehicle_id;
  customerId = turno.body.customer_id;
  tenantId = turno.body.tenant_id;
}

beforeAll(async () => {
  usarAlmacen(undefined);
  admin = await login('admin@elbrillante.co');
  operario = await login('maria@elbrillante.co');
});
beforeEach(nuevoVehiculo);
afterAll(async () => {
  await limpiar();
  await db.pool.end();
});

it('sin foto responde null; el operario la toma en la recepción y se ve', async () => {
  expect((await ver()).body).toEqual({ url: null });
  const r = await subir(jpeg(), 'image/jpeg', operario);
  expect(r.status).toBe(201);
  expect(existsSync(archivoDe(r.body.url))).toBe(true);
  expect((await ver()).body.url).toContain(`/${vehiculoId}/`);
});

it('reemplazarla borra la anterior; quitarla borra el archivo', async () => {
  const primera = (await subir(jpeg())).body.url as string;
  const segunda = (await subir(png(), 'image/png')).body.url as string;
  expect(existsSync(archivoDe(primera))).toBe(false);
  expect(existsSync(archivoDe(segunda))).toBe(true);
  expect((await request(app).delete(`/api/vehicles/${vehiculoId}/foto`).set(auth())).status).toBe(204);
  expect(existsSync(archivoDe(segunda))).toBe(false);
  expect((await ver()).body).toEqual({ url: null });
});

it('sólo imágenes de verdad, y no muy grandes', async () => {
  expect((await subir(Buffer.from('no soy una imagen'), 'image/jpeg')).status).toBe(400);
  expect((await subir(jpeg(1_600_000))).status).toBe(413);
});

it('desde otro lavadero no existe', async () => {
  const correo = `ftv-${Date.now()}@ejemplo.co`;
  const otro = await request(app).post('/api/onboarding/register').send({
    aceptaPolitica: true, businessName: 'Otro Foto Vehículo', phone: `33${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
    openingTime: '08:00', closingTime: '18:00', adminEmail: correo, adminPassword: 'Segura123', adminFirstName: 'Otra',
  });
  try {
    await subir(jpeg());
    expect((await ver(otro.body.accessToken)).status).toBe(404);
    expect((await subir(jpeg(), 'image/jpeg', otro.body.accessToken)).status).toBe(404);
  } finally {
    await db.queryAdmin('DELETE FROM tenants WHERE id = $1', [otro.body.tenant.id]);
  }
});

it('eliminar el vehículo borra su foto', async () => {
  const url = (await subir(jpeg())).body.url as string;
  expect((await request(app).delete(`/api/vehicles/${vehiculoId}`).set(auth())).status).toBe(200);
  expect(existsSync(archivoDe(url))).toBe(false);
});

it('si el cliente pide suprimir sus datos, la foto de su carro se borra (la placa se ve)', async () => {
  const url = (await subir(jpeg())).body.url as string;
  await conBypassRlsFueraDePeticion(() => anonimizarCliente(tenantId, customerId));
  expect(existsSync(archivoDe(url))).toBe(false);
  const fila = await db.queryAdmin<{ foto_path: string | null }>('SELECT foto_path FROM vehicles WHERE id = $1', [vehiculoId]);
  expect(fila.rows[0].foto_path).toBeNull();
});
