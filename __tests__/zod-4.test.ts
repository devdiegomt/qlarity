/**
 * Lo que zod 4 cambió sin dar error de tipos, y que se rompía en silencio:
 *
 * 1. Un `.default()` envuelto en `.optional()` ahora **se aplica**: editar sólo
 *    el nombre de un servicio le ponía todos los precios en 0.
 * 2. `.uuid()` exige el formato del RFC; los ids del lavadero de demo
 *    (`c0000000-…`) los guarda PostgreSQL sin problema, y se rechazaban.
 * 3. `errorMap` dejó de existir: los mensajes propios en español tienen que
 *    seguir saliendo.
 */
import request from 'supertest';
import app from '../src/index';
import * as db from '../src/shared/db';
import { schemas } from '../src/shared/middleware/validate';

afterAll(async () => {
  await db.pool.end();
});

describe('zod 4', () => {
  it('editar sólo el nombre de un servicio no le toca los precios', async () => {
    expect(schemas.serviceUpdate.parse({ name: 'Otro nombre' })).toEqual({ name: 'Otro nombre' });

    const login = await request(app).post('/api/auth/login').send({ email: 'admin@elbrillante.co', password: 'admin123' });
    const auth = { Authorization: `Bearer ${login.body.accessToken}` };
    const { rows } = await db.queryAdmin<{ id: string; name: string; price_sedan: number; price_suv: number }>(
      `SELECT id, name, price_sedan, price_suv FROM services
        WHERE tenant_id = 'a0000000-0000-0000-0000-000000000001' AND price_sedan > 0 LIMIT 1`,
    );
    const s = rows[0];
    try {
      const r = await request(app).patch(`/api/services/${s.id}`).set(auth).send({ name: `${s.name} (prueba)` });
      expect(r.status).toBe(200);
      const despues = await db.queryAdmin<{ price_sedan: number; price_suv: number }>(
        'SELECT price_sedan, price_suv FROM services WHERE id = $1', [s.id],
      );
      expect(despues.rows[0]).toEqual({ price_sedan: s.price_sedan, price_suv: s.price_suv });
    } finally {
      await db.queryAdmin('UPDATE services SET name = $2, price_sedan = $3, price_suv = $4 WHERE id = $1',
        [s.id, s.name, s.price_sedan, s.price_suv]);
    }
  });

  it('acepta ids que PostgreSQL guarda aunque no sigan el RFC', () => {
    const r = schemas.appointmentCreate.safeParse({
      customerId: 'c0000000-0000-0000-0000-000000000001',
      vehicleId: 'd0000000-0000-0000-0000-000000000001',
      serviceId: '488ebe3a-482b-4016-bef4-17fb04881fd1',
      scheduledDate: '2027-01-15',
      scheduledTime: '10:00',
    });
    expect(r.success).toBe(true);
    expect(schemas.appointmentCreate.safeParse({ customerId: 'no-es-un-id' }).success).toBe(false);
  });

  it('los mensajes propios siguen saliendo', () => {
    const r = schemas.customerCreate.safeParse({ autorizaDatos: false, firstName: 'Ana', phone: '3001234567' });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.message)).toContain(
      'Falta la autorización del cliente para guardar sus datos (Ley 1581). Muéstrale el aviso de privacidad y confírmala.',
    );
  });
});
