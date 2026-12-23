/**
 * La página del lavadero: el dueño la personaliza en Configuración › Mi página
 * (la vista previa cambia mientras escribe), y cualquiera la ve en /<slug> con
 * el botón para reservar. Ver modules/pagina/pagina.ts.
 */
import { test, expect } from '@playwright/test';
import { API, EMAIL, PASSWORD, comprobarBackend, entrar } from './ayudas';

/** Una imagen de muestra; el panel la achica y re-codifica antes de subirla. */
const FOTO = 'e2e/fixtures/trabajo.png';

test.beforeAll(async ({ request }) => {
  await comprobarBackend(request);
});

// La página es de El Brillante, que comparten las demás pruebas: se deja como estaba.
test.afterEach(async ({ request }) => {
  const login = await request.post(`${API}/auth/login`, { data: { email: EMAIL, password: PASSWORD } });
  const headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
  await request.patch(`${API}/tenants/me/pagina`, { headers, data: { color: null, eslogan: null, sobre: null, instagram: null } });
  const cfg = await (await request.get(`${API}/tenants/me/pagina`, { headers })).json();
  for (const f of cfg.fotos as { ruta: string }[]) {
    await request.delete(`${API}/tenants/me/pagina/imagen?tipo=foto&ruta=${encodeURIComponent(f.ruta)}`, { headers });
  }
  await request.delete(`${API}/tenants/me/pagina/imagen?tipo=portada`, { headers });
  await request.delete(`${API}/tenants/me/pagina/imagen?tipo=logo`, { headers });
});

test('el dueño personaliza su página con vista previa, y el cliente la ve y reserva', async ({ page }) => {
  await entrar(page);
  await page.goto('/settings?tab=pagina');
  const previa = page.getByTestId('vista-previa');
  await expect(previa.getByRole('heading', { level: 1 })).toHaveText('Lavadero El Brillante');

  // La vista previa cambia mientras escribe, antes de guardar.
  const eslogan = 'Tu carro como nuevo, en una hora';
  await page.getByLabel('Eslogan').fill(eslogan);
  await expect(previa.getByText(eslogan)).toBeVisible();
  await page.getByLabel('Sobre nosotros').fill('Lavamos a mano desde 2015.');
  await page.getByLabel('Instagram').fill('@lavadero.elbrillante');
  await page.getByRole('button', { name: 'Color #0F9D58' }).click();
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByRole('button', { name: 'Guardado' })).toBeVisible();

  // Una foto de su trabajo.
  await page.getByLabel('Agregar fotos').setInputFiles(FOTO);
  await expect(page.getByRole('button', { name: 'Borrar la foto 1' })).toBeVisible();

  // La página pública, sin sesión.
  const enlace = (await page.getByTestId('enlace-pagina').textContent())!;
  expect(new URL(enlace).pathname).toBe('/el-brillante');
  const cliente = await page.context().browser()!.newPage();
  await cliente.goto('/el-brillante');
  await expect(cliente.getByRole('heading', { level: 1 })).toHaveText('Lavadero El Brillante');
  await expect(cliente.getByText(eslogan)).toBeVisible();
  await expect(cliente.getByText('Lavamos a mano desde 2015.')).toBeVisible();
  await expect(cliente.getByRole('heading', { name: 'Servicios y precios' })).toBeVisible();
  await expect(cliente.getByRole('img', { name: 'Trabajo 1 de Lavadero El Brillante' })).toBeVisible();

  // La foto se abre en grande sobre la página, sin ir a la dirección del archivo.
  await cliente.getByRole('button', { name: 'Ver en grande el trabajo 1' }).click();
  const visor = cliente.getByRole('dialog', { name: 'Fotos de Lavadero El Brillante' });
  await expect(visor.getByRole('img', { name: 'Trabajo 1 de Lavadero El Brillante' })).toBeVisible();
  await expect(cliente).toHaveURL(/\/el-brillante$/);
  await cliente.keyboard.press('Escape');
  await expect(visor).toHaveCount(0);
  await expect(cliente.getByRole('link', { name: '@lavadero.elbrillante en Instagram' })).toHaveAttribute('href', 'https://www.instagram.com/lavadero.elbrillante/');
  await expect(cliente.getByText(/^(Abierto|Cerrado)/)).toBeVisible();

  // El botón de reservar lleva a la página de reservas del mismo lavadero.
  await cliente.getByRole('link', { name: 'Reservar turno' }).click();
  await expect(cliente).toHaveURL(/\/reservar\/el-brillante$/);
  await cliente.close();
});

test('una dirección que no es de ningún lavadero lo dice', async ({ page }) => {
  await page.goto('/no-existe-este-lavadero');
  await expect(page.getByRole('heading', { name: 'No encontramos esta página' })).toBeVisible();
});
