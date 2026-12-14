/**
 * Verificación en dos pasos desde el navegador: activarla en «Mi cuenta» con
 * el QR (acá, con la clave escrita), ver los códigos de respaldo, volver a
 * entrar con el código, y entrar con un código de respaldo. Ver
 * backend modules/auth/dosPasos.ts.
 *
 * El código se calcula acá mismo (RFC 6238), como lo haría la app del teléfono.
 */
import { test, expect, type Page } from '@playwright/test';
import { EMAIL as EMAIL_ADMIN, PASSWORD as PASSWORD_ADMIN, API, comprobarBackend } from './ayudas';

const PASSWORD = 'clave-de-la-prueba-de-dos-pasos';
let EMAIL = '';
let userId = '';
let tokenAdmin = '';

// Con Web Crypto y no con `crypto`/`Buffer` de Node: el panel revisa los tipos
// de e2e con las librerías del navegador, sin los tipos de Node.
function deBase32(texto: string): ArrayBuffer {
  const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let valor = 0;
  const bytes: number[] = [];
  for (const c of texto.toUpperCase().replace(/\s/g, '')) {
    valor = (valor << 5) | alfabeto.indexOf(c);
    bits += 5;
    if (bits >= 8) { bytes.push((valor >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(bytes).buffer;
}

async function codigo(secreto: ArrayBuffer, desplazamiento = 0): Promise<string> {
  const paso = Math.floor(Date.now() / 30_000) + desplazamiento;
  const contador = new ArrayBuffer(8);
  new DataView(contador).setBigUint64(0, BigInt(paso));
  const llave = await crypto.subtle.importKey('raw', secreto, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', llave, contador));
  const o = h[h.length - 1] & 0x0f;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

async function contrasena(page: Page): Promise<void> {
  await page.goto('/login');
  await page.fill('#email', EMAIL);
  await page.fill('#password', PASSWORD);
  await page.click('button[type="submit"]');
}

test.beforeAll(async ({ request }) => {
  await comprobarBackend(request);
});

test.beforeEach(async ({ request }) => {
  const login = await request.post(`${API}/auth/login`, { data: { email: EMAIL_ADMIN, password: PASSWORD_ADMIN } });
  tokenAdmin = (await login.json()).accessToken;
  EMAIL = `dos-pasos-${Date.now()}-${Math.floor(Math.random() * 1e6)}@elbrillante.co`;
  const creado = await request.post(`${API}/users`, {
    headers: { Authorization: `Bearer ${tokenAdmin}` },
    data: { email: EMAIL, password: PASSWORD, firstName: 'Dos', role: 'admin' },
  });
  expect(creado.ok(), await creado.text()).toBe(true);
  userId = (await creado.json()).id;
});

test.afterEach(async ({ request }) => {
  if (userId) await request.patch(`${API}/users/${userId}/toggle`, { headers: { Authorization: `Bearer ${tokenAdmin}` } });
});

test('activarla, guardar los códigos y volver a entrar con el código y con uno de respaldo', async ({ page }) => {
  await contrasena(page);
  await expect(page.locator('#password')).toHaveCount(0, { timeout: 15_000 });

  await page.goto('/cuenta');
  const seccion = page.locator('section[aria-labelledby="dos-pasos"]');
  await seccion.getByRole('button', { name: 'Activar verificación en dos pasos' }).click();
  await seccion.getByLabel('Tu contraseña').fill(PASSWORD);
  await seccion.getByRole('button', { name: 'Continuar' }).click();

  await expect(seccion.getByRole('img', { name: 'Código QR para la app autenticadora' })).toBeVisible();
  await seccion.getByText('¿No puedes escanear?').click();
  const secreto = deBase32((await seccion.getByLabel('Clave para la app').textContent()) ?? '');

  await seccion.getByLabel('Código de 6 dígitos').fill('000000');
  await seccion.getByRole('button', { name: 'Activar' }).click();
  await expect(page.getByText('El código no es correcto')).toBeVisible();

  await seccion.getByLabel('Código de 6 dígitos').fill(await codigo(secreto));
  await seccion.getByRole('button', { name: 'Activar' }).click();
  await expect(seccion.getByRole('status')).toContainText('activada');
  const codigos = await seccion.getByRole('list', { name: 'Códigos de respaldo' }).getByRole('listitem').allTextContents();
  expect(codigos).toHaveLength(10);

  await seccion.getByRole('button', { name: 'Ya los guardé, entrar de nuevo' }).click();
  await expect(page.locator('#email')).toBeVisible({ timeout: 15_000 });

  // Con la contraseña sola ya no entra: pide el código.
  await contrasena(page);
  await page.getByLabel('Código de verificación').fill(await codigo(secreto, 1)); // el de activar ya se usó
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expect(page.locator('#codigo')).toHaveCount(0, { timeout: 15_000 });

  await page.goto('/cuenta');
  await expect(page.getByText('Te quedan 10 códigos de respaldo')).toBeVisible();

  // Sin el teléfono: un código de respaldo.
  await page.context().clearCookies();
  await contrasena(page);
  await page.getByLabel('Código de verificación').fill(codigos[0]);
  await page.getByRole('button', { name: 'Verificar' }).click();
  await expect(page.locator('#codigo')).toHaveCount(0, { timeout: 15_000 });
  await page.goto('/cuenta');
  await expect(page.getByText('Te quedan 9 códigos de respaldo')).toBeVisible();
});
