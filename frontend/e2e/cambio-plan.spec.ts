/**
 * Bajar de plan desde la pantalla: no se cobra, se programa para cuando
 * termina lo pagado y se puede cancelar. Las reglas completas (renovar,
 * adelantar, prorrateo) están en __tests__/cambio-plan.test.ts.
 */
import { test, expect } from '@playwright/test';
import { API, EMAIL, PASSWORD, comprobarBackend, entrar } from './ayudas';

const CLIENTE = 'ci-epayco-cliente';
const P_KEY = 'ci-epayco-llave';

async function sha256(texto: string): Promise<string> {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

test.beforeAll(async ({ request }) => {
  await comprobarBackend(request);
});

test('bajar de plan se programa sin pagar y se puede cancelar', async ({ page, request }) => {
  const login = await request.post(`${API}/auth/login`, { data: { email: EMAIL, password: PASSWORD } });
  const headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };
  const opcionDe = async (plan: string) =>
    (await (await request.get(`${API}/suscripcion/opciones`, { headers })).json()).opciones.find(
      (o: { plan: string }) => o.plan === plan,
    ) as { accion: string } | undefined;

  // Hace falta Estudio Pro pagado y vigente: si no lo está, se paga por la
  // API con una confirmación firmada como la de ePayco (llaves de CI).
  if ((await opcionDe('estudio'))?.accion !== 'programar') {
    const pago = await request.post(`${API}/suscripcion/checkout`, { headers, data: { plan: 'estudio_pro' } });
    test.skip(!pago.ok(), 'El backend no ofrece pagar (sin llaves de ePayco de CI)');
    const { referencia, monto, checkout } = await pago.json();
    test.skip(!String(checkout.sessionId).startsWith('sesion-simulada-'), 'El backend habla con ePayco de verdad');
    const ref = String(Date.now());
    const d: Record<string, string> = {
      x_cust_id_cliente: CLIENTE, x_ref_payco: ref, x_transaction_id: `tx${ref}`, x_amount: String(monto),
      x_currency_code: 'COP', x_id_invoice: referencia, x_response: 'Aceptada', x_test_request: 'TRUE',
    };
    d.x_signature = await sha256([CLIENTE, P_KEY, d.x_ref_payco, d.x_transaction_id, d.x_amount, d.x_currency_code].join('^'));
    expect((await request.post(`${API}/epayco/confirmacion`, { form: d })).status()).toBe(200);
  }
  test.skip((await opcionDe('estudio'))?.accion !== 'programar', 'El lavadero no quedó con Estudio Pro vigente');

  await entrar(page);
  await page.goto('/settings?tab=plan');
  await page.getByRole('button', { name: /^Cambiar desde el / }).click();
  await page.getByRole('button', { name: 'Programar el cambio' }).click();
  await expect(page.getByText(/pasas a Estudio\. Hasta entonces sigues con Estudio Pro/)).toBeVisible();

  await page.getByRole('button', { name: 'Quedarme en Estudio Pro' }).click();
  await expect(page.getByText(/Te quedas en Estudio Pro/)).toBeVisible();
  await expect(page.getByRole('button', { name: /^Cambiar desde el / })).toBeVisible();
});
