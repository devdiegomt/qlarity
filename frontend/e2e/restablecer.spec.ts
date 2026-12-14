/**
 * Olvidé mi contraseña: el enlace desde el login, el mensaje sin correo, y el
 * recorrido completo con el enlace que genera el superadministrador (crear la
 * contraseña nueva, que la vieja deje de servir y que el enlace no sirva dos
 * veces). Ver modules/auth/restablecer.ts.
 */
import { test, expect } from '@playwright/test';
import { API, EMAIL, PASSWORD, comprobarBackend } from './ayudas';

const SA = { email: 'superadmin@ci.local', password: 'ci-super-password' };

test.beforeAll(async ({ request }) => {
  await comprobarBackend(request);
});

test('desde el login se llega a «olvidé mi contraseña»', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('link', { name: '¿Olvidaste tu contraseña?' }).click();
  await expect(page).toHaveURL(/\/olvide$/);
  await expect(page.getByRole('heading', { name: 'Recupera tu contraseña' })).toBeVisible();
});

test('un enlace inválido lo dice y ofrece pedir otro', async ({ page }) => {
  await page.goto('/restablecer?token=' + 'x'.repeat(43));
  await expect(page.getByRole('alert')).toContainText('ya no sirve');
  await expect(page.getByRole('link', { name: 'Pedir un enlace nuevo' })).toBeVisible();
});

test('con el enlace del superadministrador se crea la contraseña nueva, una sola vez', async ({ page, request }) => {
  const sa = await request.post(`${API}/auth/login`, { data: SA });
  test.skip(!sa.ok(), 'No hay superadministrador en esta base (npm run db:seed-superadmin)');
  const saHeaders = { Authorization: `Bearer ${(await sa.json()).accessToken}` };

  // Un usuario propio de la prueba: no se le cambia la contraseña a los que usan las demás.
  const admin = await request.post(`${API}/auth/login`, { data: { email: EMAIL, password: PASSWORD } });
  const adminHeaders = { Authorization: `Bearer ${(await admin.json()).accessToken}` };
  const email = `olvido-${Date.now()}@elbrillante.co`;
  const creado = await request.post(`${API}/users`, {
    headers: adminHeaders,
    data: { email, password: 'clave-inicial-de-prueba', firstName: 'Olvido', role: 'operator' },
  });
  test.skip(!creado.ok(), 'El plan del lavadero de prueba no deja crear más operarios');
  const { id } = await creado.json();

  const enlace = await (await request.post(`${API}/superadmin/users/${id}/enlace-restablecer`, { headers: saHeaders })).json();
  const ruta = new URL(enlace.url);
  await page.goto(ruta.pathname + ruta.search);
  await expect(page.getByText(/Para la cuenta ol•+@elbrillante\.co/)).toBeVisible();

  await page.getByLabel('Contraseña nueva').fill('12345678');
  await page.getByLabel('Repítela').fill('12345678');
  await page.getByRole('button', { name: 'Guardar contraseña' }).click();
  await expect(page.getByRole('alert')).toContainText('más usadas');

  const nueva = 'una-frase-nueva-de-prueba';
  await page.getByLabel('Contraseña nueva').fill(nueva);
  await page.getByLabel('Repítela').fill(nueva);
  await page.getByRole('button', { name: 'Guardar contraseña' }).click();
  await expect(page.getByRole('status')).toContainText('tu contraseña cambió');

  expect((await request.post(`${API}/auth/login`, { data: { email, password: 'clave-inicial-de-prueba' } })).status()).toBe(401);
  expect((await request.post(`${API}/auth/login`, { data: { email, password: nueva } })).ok()).toBe(true);

  await page.goto(ruta.pathname + ruta.search);
  await expect(page.getByRole('alert')).toContainText('ya no sirve');

  // Limpieza: desactivarlo para no ocupar cupos del plan.
  await request.patch(`${API}/users/${id}/toggle`, { headers: adminHeaders });
});
