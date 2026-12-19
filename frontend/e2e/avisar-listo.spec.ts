/**
 * «Tu carro está listo» por WhatsApp desde el tablero: al pasar a Listo, la
 * tarjeta ofrece avisar al cliente, y el botón abre WhatsApp (wa.me) con el
 * mensaje escrito para enviarlo desde el celular del lavadero. Sin bot.
 */
import { test, expect } from '@playwright/test';
import { API, EMAIL, PASSWORD, comprobarBackend, entrar } from './ayudas';

test.beforeAll(async ({ request }) => {
  await comprobarBackend(request);
});

test('un carro en Listo se le avisa al cliente por WhatsApp con el mensaje escrito', async ({ page, request, context }) => {
  const login = await request.post(`${API}/auth/login`, { data: { email: EMAIL, password: PASSWORD } });
  const headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
  const servicios = (await (await request.get(`${API}/services`, { headers })).json()) as Array<{ id: string; es_adicional?: boolean }>;
  const placa = `LST${String(Date.now()).slice(-3)}`;
  const tel = `316${String(Date.now()).slice(-7)}`;
  const turno = await (await request.post(`${API}/appointments/quick`, {
    headers,
    data: {
      autorizaDatos: true, customerPhone: tel, customerFirstName: 'Camilo', plate: placa,
      vehicleType: 'sedan', brand: 'Mazda', model: '3', serviceId: servicios.find((s) => !s.es_adicional)!.id,
    },
  })).json();
  await request.patch(`${API}/appointments/${turno.id}/status`, { headers, data: { status: 'in_progress' } });

  await context.route('https://wa.me/**', (r) => r.fulfill({ status: 200, body: 'WhatsApp' }));
  await entrar(page);
  await page.goto('/board');
  const tarjeta = page.locator('div.cursor-pointer', { hasText: placa }).filter({ visible: true }).first();

  // Mientras se lava, todavía no hay nada que avisar.
  await expect(tarjeta.getByRole('button', { name: 'Avisar por WhatsApp' })).toHaveCount(0);

  await tarjeta.getByRole('button', { name: /listo/i }).click();
  const enListo = page.locator('div.cursor-pointer', { hasText: placa }).filter({ visible: true }).first();
  const [ventana] = await Promise.all([
    page.waitForEvent('popup'),
    enListo.getByRole('button', { name: 'Avisar por WhatsApp' }).click(),
  ]);
  await ventana.waitForURL(/wa\.me/);
  const wa = new URL(ventana.url());
  expect(wa.pathname).toBe(`/57${tel}`);
  const texto = wa.searchParams.get('text')!;
  expect(texto).toContain('Hola Camilo');
  expect(texto).toContain(`Mazda 3 de placa ${placa} ya está listo para recoger en Lavadero El Brillante`);
  await ventana.close();

  await expect(enListo.getByRole('button', { name: 'Avisado' })).toBeVisible();
});
