/**
 * La vista previa al compartir la página de un lavadero (middleware.ts): a
 * los lectores de WhatsApp/Facebook les da el nombre y la foto del lavadero;
 * a todos los demás los deja pasar. Sin navegador: se llama la función.
 */
import { test, expect } from '@playwright/test';
import middleware, { escapar } from '../middleware';

const WHATSAPP = 'WhatsApp/2.23.20.0 A';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const pedir = (ruta: string, ua: string) => middleware(new Request(`https://qlarity.app${ruta}`, { headers: { 'user-agent': ua } }));
const siguio = (r: Response) => r.headers.get('x-middleware-next') === '1';

const original = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = original; });

function apiResponde(cuerpo: object, status = 200) {
  const pedidas: string[] = [];
  globalThis.fetch = (async (u: string) => {
    pedidas.push(String(u));
    return new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return pedidas;
}

test('a WhatsApp le da el nombre, el eslogan y la portada del lavadero', async () => {
  const pedidas = apiResponde({
    nombre: 'Lavadero El Brillante', eslogan: 'Tu carro como nuevo', sobre: 'Lavamos a mano.',
    portada: 'https://x.supabase.co/storage/v1/object/public/pagina-publica/a/b.jpg', logo: null, ciudad: 'Bogotá',
  });
  const r = await pedir('/el-brillante', WHATSAPP);
  expect(siguio(r)).toBe(false);
  expect(pedidas[0]).toMatch(/\/publico\/lavaderos\/el-brillante\/pagina$/);
  const html = await r.text();
  expect(html).toContain('<meta property="og:title" content="Lavadero El Brillante · Tu carro como nuevo">');
  expect(html).toContain('<meta property="og:image" content="https://x.supabase.co/storage/v1/object/public/pagina-publica/a/b.jpg">');
  expect(html).toContain('<meta property="og:url" content="https://qlarity.app/el-brillante">');
});

test('lo que escribió el lavadero no puede inyectar HTML', async () => {
  apiResponde({ nombre: '"><script>alert(1)</script>', eslogan: null, sobre: null, portada: null, logo: null, ciudad: null });
  const html = await (await pedir('/el-brillante', WHATSAPP)).text();
  expect(html).not.toContain('<script>');
  expect(escapar('"<>&\'')).toBe('&quot;&lt;&gt;&amp;&#39;');
});

test('a un navegador normal, a una sección del panel o a un lavadero que no existe los deja pasar', async () => {
  const pedidas = apiResponde({}, 404);
  expect(siguio(await pedir('/el-brillante', CHROME))).toBe(true);
  expect(siguio(await pedir('/board', WHATSAPP))).toBe(true);
  expect(siguio(await pedir('/sw.js', WHATSAPP))).toBe(true);
  expect(siguio(await pedir('/no-existe', WHATSAPP))).toBe(true);
  expect(pedidas).toHaveLength(1); // sólo el último llegó a la API
});

test('si la API no contesta, deja pasar', async () => {
  globalThis.fetch = (async () => { throw new Error('timeout'); }) as typeof fetch;
  expect(siguio(await pedir('/el-brillante', WHATSAPP))).toBe(true);
});
