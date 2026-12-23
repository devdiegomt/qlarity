/**
 * El estilo «Lujo» de la página del lavadero: el dueño lo elige en
 * Configuración › Mi página, sube video, foto de un servicio y un antes y
 * después, escribe sus preguntas frecuentes; el cliente ve la página con el
 * comparador. Y una opinión sale en la página sólo si el cliente lo autorizó.
 */
import { test, expect, type APIRequestContext } from '@playwright/test';
import { API, EMAIL, PASSWORD, comprobarBackend, entrar } from './ayudas';

const VIDEO = 'e2e/fixtures/portada.webm';
const ANTES = 'e2e/fixtures/antes.png';
const DESPUES = 'e2e/fixtures/trabajo.png';

async function cabeceras(request: APIRequestContext) {
  const login = await request.post(`${API}/auth/login`, { data: { email: EMAIL, password: PASSWORD } });
  return { Authorization: `Bearer ${(await login.json()).accessToken}` };
}

test.beforeAll(async ({ request }) => {
  await comprobarBackend(request);
});

// La página es de El Brillante, que comparten las demás pruebas: se deja como estaba.
test.afterEach(async ({ request }) => {
  const headers = await cabeceras(request);
  await request.patch(`${API}/tenants/me/pagina`, { headers, data: { estilo: 'clasico', fundado: null, faq: [] } });
  const cfg = await (await request.get(`${API}/tenants/me/pagina`, { headers })).json();
  const borrar = (q: string) => request.delete(`${API}/tenants/me/pagina/imagen?${q}`, { headers });
  await borrar('tipo=video');
  for (const p of cfg.antesDespues as { antes: { ruta: string } | null }[]) if (p.antes) await borrar(`tipo=antes&ruta=${encodeURIComponent(p.antes.ruta)}`);
  for (const s of cfg.servicios as { id: string; foto: string | null }[]) if (s.foto) await borrar(`tipo=servicio&servicio=${s.id}`);
});

test('el dueño arma su página Lujo y el cliente la ve, con el comparador de antes y después', async ({ page }) => {
  await entrar(page);
  await page.goto('/settings?tab=pagina');
  const previa = page.getByTestId('vista-previa');

  await page.getByRole('radio', { name: /Lujo/ }).click();
  await expect(previa.getByRole('heading', { name: 'Servicios' })).toBeVisible();
  await page.getByLabel('Año en que abrieron').fill('2015');
  await page.getByRole('button', { name: 'Agregar pregunta' }).click();
  await page.getByLabel('Pregunta 1').fill('¿Atienden sin cita?');
  await page.getByLabel('Respuesta 1').fill('Sí, por orden de llegada.');
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByRole('button', { name: 'Guardado' })).toBeVisible();

  await page.getByLabel('Subir video de portada').setInputFiles(VIDEO);
  await expect(page.getByLabel('Video de portada')).toBeVisible();
  await page.getByLabel('Foto de Lavado Básico', { exact: true }).setInputFiles(DESPUES);
  await expect(page.getByRole('button', { name: 'Quitar la foto de Lavado Básico' })).toBeVisible();
  await page.getByLabel('Agregar un antes').setInputFiles(ANTES);
  await page.getByLabel('Subir la foto de después 1').setInputFiles(DESPUES);
  await expect(page.getByRole('img', { name: 'Después 1' })).toBeVisible();

  // La página pública, sin sesión.
  const cliente = await page.context().browser()!.newPage();
  await cliente.goto('/el-brillante');
  await expect(cliente.locator('header video')).toHaveAttribute('src', /\/api\/publicos\/.+\.webm$/);
  await expect(cliente.getByRole('img', { name: 'Lavado Básico' })).toBeVisible();
  await expect(cliente.getByRole('heading', { name: 'Quiénes somos' }).or(cliente.getByRole('heading', { name: 'Visítanos' })).first()).toBeVisible();

  // El comparador: al mover la línea, la foto de «antes» se recorta.
  const comparador = cliente.getByLabel('Comparar antes y después, trabajo 1');
  await comparador.scrollIntoViewIfNeeded();
  await comparador.fill('20');
  await expect(cliente.getByRole('img', { name: 'Antes, trabajo 1' })).toHaveAttribute('style', /inset\(0px 80% 0px 0px\)|inset\(0 80% 0 0\)/);

  // Preguntas frecuentes, desplegables.
  await cliente.getByText('¿Atienden sin cita?').click();
  await expect(cliente.getByText('Sí, por orden de llegada.')).toBeVisible();

  await expect(cliente.getByRole('link', { name: 'Escribirle a Lavadero El Brillante por WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/57/);
  await cliente.getByRole('link', { name: /Reservar turno/ }).first().click();
  await expect(cliente).toHaveURL(/\/reservar\/el-brillante$/);
  await cliente.close();
});

test('una opinión sale en la página sólo si el cliente lo autorizó', async ({ page, request }) => {
  const headers = await cabeceras(request);
  const servicios = (await (await request.get(`${API}/services`, { headers })).json()) as Array<{ id: string; es_adicional?: boolean }>;
  const comentario = `El mejor lavado que le han hecho a mi carro ${Date.now()}`;
  const turno = await (await request.post(`${API}/appointments/quick`, {
    headers,
    data: {
      autorizaDatos: true, customerPhone: `318${String(Date.now()).slice(-7)}`, customerFirstName: 'Andrea', customerLastName: 'Pérez',
      plate: `OPN${String(Date.now()).slice(-3)}`, vehicleType: 'sedan', brand: 'Kia', model: 'Picanto',
      serviceId: servicios.find((s) => !s.es_adicional)!.id,
    },
  })).json();
  for (const status of ['in_progress', 'done', 'delivered']) {
    await request.patch(`${API}/appointments/${turno.id}/status`, { headers, data: { status } });
  }
  const { token } = await (await request.post(`${API}/appointments/${turno.id}/encuesta`, { headers })).json();
  await request.patch(`${API}/tenants/me/pagina`, { headers, data: { estilo: 'lujo' } });

  // El cliente responde la encuesta y autoriza publicarla.
  await page.goto(`/calificar/${token}`);
  await page.getByRole('radio', { name: '5 estrellas' }).click();
  await page.locator('#comentario').fill(comentario);
  const permiso = page.getByLabel(/Autorizo que mi opinión aparezca en la página/);
  await expect(permiso).not.toBeChecked();
  await permiso.check();
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('¡Gracias por contarnos!');

  await page.goto('/el-brillante');
  const opiniones = page.locator('section', { has: page.getByRole('heading', { name: 'Lo que dicen nuestros clientes' }) });
  const tarjeta = opiniones.getByRole('listitem').filter({ hasText: comentario });
  await expect(tarjeta).toBeVisible();
  await expect(tarjeta.getByText('Andrea P.')).toBeVisible();
  await expect(tarjeta.getByText('Kia Picanto')).toBeVisible();
});

test.describe('con «reducir movimiento»', () => {
  test.use({ reducedMotion: 'reduce' });

  test('todo aparece en su lugar, sin animar, y las cifras muestran su valor final', async ({ page, request }) => {
    const headers = await cabeceras(request);
    await request.patch(`${API}/tenants/me/pagina`, { headers, data: { estilo: 'lujo', fundado: 2015 } });
    await page.goto('/el-brillante');
    const anios = String(new Date().getFullYear() - 2015);
    // El número final, de una, sin contar desde cero.
    await expect(page.getByText(anios, { exact: true }).first()).toBeVisible();
    // Lo que aparece al bajar ya está marcado como visible, sin bajar.
    const pendientes = await page.locator('[data-revelar]:not([data-visible])').count();
    expect(pendientes).toBe(0);
  });
});
