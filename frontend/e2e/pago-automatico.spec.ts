/**
 * Activar y quitar el pago automático desde la pantalla. El tokenizador de
 * ePayco se reemplaza por un sustituto que, como el real, lee los campos
 * `data-epayco` del formulario y devuelve un token; el backend corre con
 * EPAYCO_APIFY_URL=simulado. Lo que se comprueba además: el número de la
 * tarjeta no viaja a Qlarity.
 */
import { test, expect } from '@playwright/test';
import { API, comprobarBackend, entrar } from './ayudas';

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
  // Un lavadero nuevo: está en prueba, que es cuando hay que elegir plan. El de
  // la demo puede tener una mensualidad pagada por otra prueba.
  const email = `automatico-${Date.now()}@ejemplo.co`;
  const registro = await request.post(`${API}/onboarding/register`, {
    data: {
      aceptaPolitica: true, businessName: 'Lavadero Automático', phone: `30${String(Date.now()).slice(-8)}`,
      openingTime: '08:00', closingTime: '18:00', adminEmail: email, adminPassword: 'Segura123', adminFirstName: 'Ana',
    },
  });
  expect(registro.status()).toBe(201);
  const headers = { Authorization: `Bearer ${(await registro.json()).accessToken}` };
  const estado = await (await request.get(`${API}/suscripcion/pago-automatico`, { headers })).json();
  test.skip(!estado.disponible, 'El backend no tiene llaves de ePayco');

  await page.route('**/vendor/epayco-tokenizador-*.js', (r) =>
    r.fulfill({ status: 200, contentType: 'text/javascript', body: SUSTITUTO }),
  );
  await entrar(page, email, 'Segura123');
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

  // Sin elegir plan no se guarda, y no viene ninguno marcado.
  const autorizacion = page.getByRole('checkbox');
  await autorizacion.check();
  await expect(page.getByRole('radio', { name: /Estudio/ })).toHaveCount(2);
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Guardar tarjeta' }).click();
  await expect(page.getByText('Elige el plan que se va a cobrar.')).toBeVisible();
  await page.getByRole('radio', { name: 'Estudio $' }).check();
  await expect(page.getByText(/cobrar automáticamente la mensualidad de Estudio \(hoy/)).toBeVisible();

  // Sin autorización no se guarda.
  await autorizacion.uncheck();
  await page.getByRole('button', { name: 'Guardar tarjeta' }).click();
  await expect(page.getByText('Falta tu autorización para el cobro automático.')).toBeVisible();

  await autorizacion.check();
  const envio = page.waitForRequest((r) => r.url().endsWith('/suscripcion/pago-automatico') && r.method() === 'POST');
  await page.getByRole('button', { name: 'Guardar tarjeta' }).click();
  const cuerpo = (await envio).postData() ?? '';
  expect(cuerpo).not.toContain(NUMERO);
  expect(cuerpo).not.toContain('"123"');
  expect(JSON.parse(cuerpo)).toMatchObject({ docNumber: '1234567890', nombre: 'Ana', apellido: 'Pérez', autorizo: true, plan: 'estudio' });

  // El tokenizador leyó la tarjeta del formulario; el titular, de los campos ocultos.
  const leidos = await page.evaluate(() => (window as unknown as { __leidos: Record<string, string> }).__leidos);
  expect(leidos).toMatchObject({ 'card[number]': NUMERO, 'card[cvc]': '123', 'card[name]': 'Ana Pérez' });

  // Se anuncia el cobro del plan elegido, no el de la prueba (Estudio Pro). Las
  // reglas de cuándo cobra están en __tests__/pago-automatico.test.ts.
  await expect(page.getByText(/Próximo cobro/)).toContainText('(Estudio)');
  await expect(page.getByText('Visa •••• 4242')).toBeVisible();

  await page.getByRole('button', { name: 'Quitar tarjeta' }).click();
  await page.getByRole('button', { name: 'Quitar tarjeta' }).last().click();
  await expect(page.getByText('Quitamos la tarjeta. La mensualidad ya no se cobra sola.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Activar pago automático' })).toBeVisible();
});

test('a quien guardó la tarjeta sin elegir plan se le avisa que no se cobra, y lo elige sin volver a escribirla', async ({ page }) => {
  const planes = [
    { id: 'estudio', nombre: 'Estudio', monto: 149000 },
    { id: 'estudio_pro', nombre: 'Estudio Pro', monto: 249000 },
  ];
  // Una tarjeta de antes de que se pidiera el plan: la API ya no deja crearla.
  const estado = {
    disponible: true, llavePublica: 'pub', prueba: true, activo: true, franquicia: 'visa', ultimos4: '4242', titular: 'Ana Pérez',
    planes, fechaCobro: '2030-01-15', planElegido: null as string | null, proximoCobro: null as unknown, intentos: 0,
  };
  let enviado: unknown;
  await page.route('**/api/suscripcion/pago-automatico', (r) =>
    r.fulfill({ json: estado, headers: { 'access-control-allow-origin': 'http://localhost:5173', 'access-control-allow-credentials': 'true' } }),
  );
  await page.route('**/api/suscripcion/pago-automatico/plan', (r) => {
    if (r.request().method() === 'OPTIONS') return r.continue();
    enviado = r.request().postDataJSON();
    return r.fulfill({
      json: { ...estado, planElegido: 'estudio', proximoCobro: { fecha: '2030-01-15', monto: 149000, plan: 'estudio', planNombre: 'Estudio' } },
      headers: { 'access-control-allow-origin': 'http://localhost:5173', 'access-control-allow-credentials': 'true' },
    });
  });
  await entrar(page);
  await page.goto('/settings?tab=plan');

  await expect(page.getByText(/no se cobrará nada a esta tarjeta hasta que lo elijas/)).toBeVisible();
  await expect(page.getByText('Próximo cobro')).toHaveCount(0);
  await page.getByRole('button', { name: 'Elegir plan' }).click();
  await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
  await page.getByRole('radio', { name: 'Estudio $' }).check();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Guardar plan' }).click();

  await expect(page.getByText(/Próximo cobro/)).toContainText('Estudio');
  await expect(page.getByText(/hasta que lo elijas/)).toHaveCount(0);
  expect(enviado).toEqual({ plan: 'estudio', autorizo: true });
});
