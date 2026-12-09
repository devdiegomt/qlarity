/**
 * Activar y quitar el pago automático desde la pantalla. El tokenizador de
 * ePayco se reemplaza por un sustituto que, como el real, lee los campos
 * `data-epayco` del formulario y devuelve un token; el backend corre con
 * EPAYCO_APIFY_URL=simulado. Lo que se comprueba además: el número de la
 * tarjeta no viaja a Qlarity.
 */
import { test, expect } from '@playwright/test';
import { API, EMAIL, PASSWORD, comprobarBackend, entrar } from './ayudas';

const NUMERO = '4575623182290326';
const SUSTITUTO = `window.ePayco = {
  setPublicKey: function () {}, setLanguage: function () {},
  token: { create: function (form, cb) {
    var leidos = {};
    form.querySelectorAll('[data-epayco]').forEach(function (i) { leidos[i.getAttribute('data-epayco')] = i.value; });
    window.__leidos = leidos;
    setTimeout(function () { cb(null, 'tokE2E' + Date.now()); }, 50);
  } }
};`;

test.beforeAll(async ({ request }) => {
  await comprobarBackend(request);
});

test('activar el pago automático guarda la tarjeta sin mandar el número a Qlarity, y se puede quitar', async ({ page, request }) => {
  const login = await request.post(`${API}/auth/login`, { data: { email: EMAIL, password: PASSWORD } });
  const headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
  const estado = await (await request.get(`${API}/suscripcion/pago-automatico`, { headers })).json();
  test.skip(!estado.disponible, 'El backend no tiene llaves de ePayco');
  if (estado.activo) await request.delete(`${API}/suscripcion/pago-automatico`, { headers });

  await page.route('**/vendor/epayco-tokenizador-*.js', (r) =>
    r.fulfill({ status: 200, contentType: 'text/javascript', body: SUSTITUTO }),
  );
  await entrar(page);
  await page.goto('/settings?tab=plan');
  await page.getByRole('button', { name: 'Activar pago automático' }).click();

  await page.getByLabel('Nombre del titular').fill('Ana');
  await page.getByLabel('Apellido').fill('Pérez');
  await page.getByLabel('Número de documento').fill('1234567890');
  await page.getByLabel('Celular').fill('3001234567');
  await page.getByLabel('Número de la tarjeta').fill(NUMERO);
  await page.getByLabel('Mes (MM)').fill('12');
  await page.getByLabel('Año (AAAA)').fill('2030');
  await page.getByLabel('CVV').fill('123');

  // Sin autorización no se guarda.
  await page.getByRole('button', { name: 'Guardar tarjeta' }).click();
  await expect(page.getByText('Falta tu autorización para el cobro automático.')).toBeVisible();

  await page.getByRole('checkbox').check();
  const envio = page.waitForRequest((r) => r.url().endsWith('/suscripcion/pago-automatico') && r.method() === 'POST');
  await page.getByRole('button', { name: 'Guardar tarjeta' }).click();
  const cuerpo = (await envio).postData() ?? '';
  expect(cuerpo).not.toContain(NUMERO);
  expect(cuerpo).not.toContain('"123"');
  expect(JSON.parse(cuerpo)).toMatchObject({ docNumber: '1234567890', nombre: 'Ana', apellido: 'Pérez', autorizo: true });

  // El tokenizador leyó la tarjeta del formulario; el titular, de los campos ocultos.
  const leidos = await page.evaluate(() => (window as unknown as { __leidos: Record<string, string> }).__leidos);
  expect(leidos).toMatchObject({ 'card[number]': NUMERO, 'card[cvc]': '123', 'card[name]': 'Ana Pérez' });

  // El «Próximo cobro» depende de la fecha pagada del lavadero de prueba
  // (activado a mano no tiene): las reglas de cuándo cobra están en
  // __tests__/pago-automatico.test.ts.
  await expect(page.getByText('Visa •••• 4242')).toBeVisible();

  await page.getByRole('button', { name: 'Quitar tarjeta' }).click();
  await page.getByRole('button', { name: 'Quitar tarjeta' }).last().click();
  await expect(page.getByText('Quitamos la tarjeta. La mensualidad ya no se cobra sola.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Activar pago automático' })).toBeVisible();
});
