/**
 * Lo que habla con ePayco, sin base de datos: credenciales, firma y códigos.
 *
 * ## Credenciales
 *
 * Las del panel de ePayco (Integraciones → Llaves API), como variables de
 * entorno en Render:
 *
 * | Variable           | Para qué                                              |
 * |--------------------|-------------------------------------------------------|
 * | `P_CUST_ID_CLIENT` | ID del cliente: entra en la firma                     |
 * | `P_KEY`            | Llave secreta de la firma. **Nunca sale del servidor** |
 * | `PUBLIC_KEY`       | Con `PRIVATE_KEY`, entra a la API de ePayco (Apify)   |
 * | `PRIVATE_KEY`      | Crea la sesión del Smart Checkout. **Nunca sale del servidor** |
 * | `EPAYCO_PRUEBAS`   | `false` para cobrar de verdad. Cualquier otra cosa, o sin definir: modo prueba |
 * | `EPAYCO_VERIFICACION_TENANT` | (Temporal) id de UN lavadero que paga `EPAYCO_VERIFICACION_MONTO` (por defecto $1.000) en lugar del plan |
 *
 * Sin las cuatro, el pago desde el panel no se ofrece y crear un pago responde
 * 503.
 *
 * ## Smart Checkout (checkout v2)
 *
 * El checkout v1 (`checkout.js` con los datos del pago en el navegador) dejó de
 * funcionar en computador en diciembre de 2026: la lista de países del
 * formulario de tarjeta quedaba vacía y el botón de pagar fallaba. ePayco pide
 * migrar al Smart Checkout: el servidor crea una **sesión** en Apify
 * (`/login` con Basic PUBLIC_KEY:PRIVATE_KEY → token; `/payment/session/create`
 * con el monto, la factura y las URLs) y el navegador sólo abre esa sesión
 * con `checkout-v2.js`. Así el monto ni siquiera pasa por el navegador.
 *
 * `EPAYCO_APIFY_URL=simulado` (nunca en producción) no llama a ePayco y
 * devuelve una sesión de mentira: lo usan las pruebas del panel en CI, que no
 * tienen salida a internet.
 *
 * ## La firma de la confirmación
 *
 * ePayco firma cada confirmación con
 *
 *     sha256(P_CUST_ID_CLIENT ^ P_KEY ^ x_ref_payco ^ x_transaction_id ^ x_amount ^ x_currency_code)
 *
 * en hexadecimal, con `^` literal como separador y los valores tal como llegan
 * (x_amount como texto: «149000» no es lo mismo que «149000.00»). Quien no
 * conoce `P_KEY` no puede fabricar una confirmación válida: es lo que impide que
 * alguien llame a la URL de confirmación y se active el plan gratis.
 */
import crypto from 'crypto';

export const URL_CHECKOUT_JS = 'https://checkout.epayco.co/checkout-v2.js';
export const URL_VALIDACION = 'https://secure.epayco.co/validation/v1/reference/';

interface Credenciales {
  cliente: string;
  pKey: string;
  publica: string;
  privada: string;
}

function credenciales(): Credenciales | null {
  const cliente = (process.env.P_CUST_ID_CLIENT ?? process.env.P_CUST_ID_CLIENTE ?? '').trim();
  const pKey = (process.env.P_KEY ?? '').trim();
  const publica = (process.env.PUBLIC_KEY ?? '').trim();
  const privada = (process.env.PRIVATE_KEY ?? '').trim();
  if (!cliente || !pKey || !publica || !privada) return null;
  return { cliente, pKey, publica, privada };
}

export const epaycoConfigurado = (): boolean => credenciales() !== null;

/** Modo prueba salvo que se diga lo contrario: cobrar de verdad es lo que se elige. */
export const epaycoEnPruebas = (): boolean => (process.env.EPAYCO_PRUEBAS ?? '').trim().toLowerCase() !== 'false';

/**
 * Pago de verificación: comprobar en producción que un pago real aprobado
 * activa el plan, sin pagar una mensualidad completa (y su comisión).
 *
 * Con `EPAYCO_VERIFICACION_TENANT=<id del lavadero>`, ese lavadero —y sólo
 * ese— paga `EPAYCO_VERIFICACION_MONTO` pesos (por defecto 1.000) por
 * cualquier plan. El pago sigue todas las reglas: firma, monto (el de
 * verificación queda guardado en el pago) y un mes de plan. Se quita la
 * variable al terminar la prueba.
 */
export function montoDeVerificacion(tenantId: string | undefined): number | null {
  const id = (process.env.EPAYCO_VERIFICACION_TENANT ?? '').trim().toLowerCase();
  if (!id || !tenantId || id !== tenantId.toLowerCase()) return null;
  const monto = parseInt(process.env.EPAYCO_VERIFICACION_MONTO ?? '', 10);
  return Number.isFinite(monto) && monto > 0 ? monto : 1000;
}

/** Lo que se le manda a ePayco para crear la sesión (ver docs.davipay.com/docs/checkout-implementacion). */
export interface DatosSesion {
  name: string;
  description: string;
  amount: number;
  invoice: string;
  response: string;
  confirmation: string;
  extras: { extra1: string };
  billing?: { email?: string; name?: string };
}

/**
 * Sin tildes ni eñes: ePayco las codifica mal y el comprobante del cliente
 * mostraba «verificaciÃ³n» (visto en producción el 9 de diciembre de 2026).
 */
export const sinTildes = (texto: string): string => texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const simulado = (): boolean =>
  (process.env.EPAYCO_APIFY_URL ?? '').trim() === 'simulado' && process.env.NODE_ENV !== 'production';

const urlApify = (): string => (process.env.EPAYCO_APIFY_URL ?? 'https://apify.epayco.co').trim().replace(/\/+$/, '');

/** Error de ePayco al crear la sesión: el motivo va al log, no al usuario. */
export class ErrorSesionEpayco extends Error {}

/**
 * Crea la sesión del Smart Checkout y devuelve su `sessionId`. Cada pago pide
 * su propio token: son pocos pagos al mes y así no se guarda nada entre
 * peticiones.
 */
export async function crearSesion(datos: DatosSesion): Promise<string> {
  if (simulado()) return `sesion-simulada-${datos.invoice}`;
  const cred = credenciales();
  if (!cred) throw new ErrorSesionEpayco('sin credenciales');
  const base = urlApify();
  const tiempo = () => AbortSignal.timeout(10_000);

  const login = await fetch(`${base}/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Basic ${Buffer.from(`${cred.publica}:${cred.privada}`).toString('base64')}`,
    },
    signal: tiempo(),
  });
  const cuerpoLogin = (await login.json().catch(() => null)) as { token?: string; bearer_token?: string } | null;
  const token = cuerpoLogin?.token ?? cuerpoLogin?.bearer_token;
  if (!login.ok || !token) throw new ErrorSesionEpayco(`login ${login.status}`);

  const r = await fetch(`${base}/payment/session/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      checkout_version: '2',
      currency: 'COP',
      country: 'CO',
      lang: 'ES',
      tax: 0,
      taxBase: 0,
      taxIco: 0,
      method: 'POST',
      ...datos,
      name: sinTildes(datos.name),
      description: sinTildes(datos.description),
      ...(datos.billing ? { billing: { ...datos.billing, name: datos.billing.name && sinTildes(datos.billing.name) } } : {}),
    }),
    signal: tiempo(),
  });
  const cuerpo = (await r.json().catch(() => null)) as
    | { success?: boolean; data?: { sessionId?: string }; textResponse?: string }
    | null;
  const sessionId = cuerpo?.data?.sessionId;
  if (!r.ok || !cuerpo?.success || !sessionId) {
    throw new ErrorSesionEpayco(`sesión ${r.status}: ${String(cuerpo?.textResponse ?? '').slice(0, 200)}`);
  }
  return sessionId;
}

export function llavePublica(): string | null {
  return credenciales()?.publica ?? null;
}

export function idCliente(): string | null {
  return credenciales()?.cliente ?? null;
}

/** Los campos de una confirmación que entran en la firma. */
export interface CamposFirma {
  x_ref_payco: string;
  x_transaction_id: string;
  x_amount: string;
  x_currency_code: string;
}

export function calcularFirma(c: CamposFirma, cliente: string, pKey: string): string {
  return crypto
    .createHash('sha256')
    .update([cliente, pKey, c.x_ref_payco, c.x_transaction_id, c.x_amount, c.x_currency_code].join('^'), 'utf8')
    .digest('hex');
}

export function firmaValida(c: CamposFirma & { x_signature?: string }): boolean {
  const cred = credenciales();
  if (!cred || typeof c.x_signature !== 'string') return false;
  const esperada = Buffer.from(calcularFirma(c, cred.cliente, cred.pKey), 'utf8');
  const recibida = Buffer.from(c.x_signature.trim().toLowerCase(), 'utf8');
  return esperada.length === recibida.length && crypto.timingSafeEqual(esperada, recibida);
}

export type EstadoPago = 'pendiente' | 'aceptado' | 'rechazado' | 'reversado';

/**
 * `x_cod_response` de ePayco: 1 aceptada, 2 rechazada, 3 pendiente, 4 fallida,
 * 6 reversada, 7 retenida, 8 iniciada, 9 expirada, 10 abandonada,
 * 11 cancelada, 12 antifraude.
 */
export function estadoDeCodigo(codigo: number): EstadoPago {
  if (codigo === 1) return 'aceptado';
  if (codigo === 3 || codigo === 7 || codigo === 8) return 'pendiente';
  if (codigo === 6) return 'reversado';
  return 'rechazado';
}

/**
 * El estado de una confirmación. El checkout v1 mandaba `x_cod_response`
 * (número); la documentación del Smart Checkout sólo lista `x_response`
 * («Aceptada», «Rechazada», «Pendiente», «Fallida») y `x_transaction_state`.
 * Se usa el número si llega y, si no, el texto.
 */
export function estadoDeConfirmacion(d: Record<string, unknown>): EstadoPago {
  const codigo = Number(d.x_cod_response);
  if (String(d.x_cod_response ?? '').trim() !== '' && Number.isFinite(codigo)) return estadoDeCodigo(codigo);
  const texto = String(d.x_response ?? d.x_transaction_state ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (texto.startsWith('acept') || texto.startsWith('aprob')) return 'aceptado';
  if (texto.startsWith('pendiente') || texto.startsWith('retenid') || texto.startsWith('iniciad')) return 'pendiente';
  if (texto.startsWith('revers')) return 'reversado';
  return 'rechazado';
}

/** `x_test_request` llega como «TRUE»/«FALSE» (o «true», «1»…). */
export const esDePrueba = (v: unknown): boolean => /^(true|1|si|sí)$/i.test(String(v ?? '').trim());
