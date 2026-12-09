/**
 * Guardar la tarjeta del pago automático: el navegador la cifra y la manda
 * directo a ePayco, que devuelve un token. El número nunca va a Qlarity.
 *
 * Se usa una **copia revisada** de epayco.min.js servida desde el panel
 * (public/vendor), no la de checkout.epayco.co: el 29 de noviembre de 2026
 * ese archivo amaneció con un bloque que leía todos los campos de la página y
 * los mandaba a otro dominio. La copia es la versión limpia del 30 de
 * noviembre; __tests__/tokenizador-revisado.test.ts falla si cambia un byte.
 * Además la CSP sólo deja enviar a api.secure.payco.co.
 *
 * El script necesita jQuery (`$.ajax`): se carga sólo aquí, cuando se abre el
 * formulario, no en el resto del panel.
 */
const URL_TOKENIZADOR = '/vendor/epayco-tokenizador-1c21a240.js';

interface EpaycoTokenizador {
  setPublicKey(k: string): void;
  setLanguage(l: string): void;
  token: { create(form: HTMLFormElement, cb: (error: unknown, token?: string) => void): void };
}

let cargando: Promise<EpaycoTokenizador> | null = null;

function cargar(): Promise<EpaycoTokenizador> {
  cargando ??= (async () => {
    const { default: jQuery } = await import('jquery');
    const w = window as unknown as { $?: unknown; jQuery?: unknown; ePayco?: EpaycoTokenizador };
    w.$ = w.jQuery = jQuery;
    if (!w.ePayco?.token) {
      await new Promise<void>((ok, falla) => {
        const s = document.createElement('script');
        s.src = URL_TOKENIZADOR;
        s.async = true;
        s.onload = () => ok();
        s.onerror = () => falla(new Error('No se pudo cargar el formulario seguro de ePayco.'));
        document.head.appendChild(s);
      });
    }
    if (!w.ePayco?.token) throw new Error('No se pudo cargar el formulario seguro de ePayco.');
    return w.ePayco;
  })().catch((err) => {
    cargando = null;
    throw err;
  });
  return cargando;
}

function mensajeDe(error: unknown): string {
  if (typeof error === 'string') return error;
  const e = error as { description?: string; message?: string; data?: { description?: string } } | null;
  return e?.description ?? e?.data?.description ?? e?.message ?? 'ePayco no pudo validar la tarjeta. Revisa los datos.';
}

/** Tokeniza la tarjeta de los campos `data-epayco` del formulario. Devuelve el token de ePayco. */
export async function tokenizarTarjeta(form: HTMLFormElement, llavePublica: string): Promise<string> {
  const ePayco = await cargar();
  // Su código toma el identificador de sesión antes de guardarlo y la primera
  // vez manda la sesión vacía: se crea antes.
  try {
    if (!localStorage.getItem('keyUserIndex')) localStorage.setItem('keyUserIndex', crypto.randomUUID());
  } catch {
    // Sin almacenamiento sigue igual; ePayco decide.
  }
  ePayco.setPublicKey(llavePublica);
  ePayco.setLanguage('es');
  return new Promise<string>((ok, falla) => {
    const tiempo = setTimeout(() => falla(new Error('ePayco no respondió. Inténtalo de nuevo.')), 30_000);
    ePayco.token.create(form, (error, token) => {
      clearTimeout(tiempo);
      // Su código da por bueno cualquier respuesta: sin token, no lo es.
      if (error || !token || typeof token !== 'string') falla(new Error(mensajeDe(error)));
      else ok(token);
    });
  });
}
