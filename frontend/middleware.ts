/**
 * Vista previa al compartir la página de un lavadero (`/<slug>`).
 *
 * Cuando alguien pega el enlace en WhatsApp, Instagram o Facebook, esas apps
 * no ejecutan el JavaScript del panel: leen las etiquetas `og:` del HTML. Y el
 * panel es una sola página, así que todas las direcciones devuelven el mismo
 * HTML con lo de Qlarity. Este middleware (Vercel Routing Middleware) mira
 * quién pide: si es el lector de vista previa de una red social, le responde
 * un HTML corto con el nombre, el eslogan y la foto del lavadero. A cualquier
 * otro lo deja pasar sin tocar nada.
 *
 * Si la API no contesta a tiempo (en el plan gratis de Render se duerme), deja
 * pasar: el enlace se comparte igual, con la vista previa genérica.
 */

export const config = { matcher: '/:slug' };

/** Los lectores de vista previa de las apps donde se comparte el enlace. */
const LECTORES = /facebookexternalhit|facebot|whatsapp|instagram|twitterbot|telegrambot|slackbot|linkedinbot|discordbot|pinterest|skypeuripreview|applebot|googlebot|bingbot|redditbot|embedly/i;

/** Las secciones del panel no son lavaderos (igual que SLUGS_RESERVADOS en el backend). */
const NO_SON_LAVADEROS = new Set([
  'admin', 'api', 'app', 'appointments', 'assets', 'billing', 'board', 'calculadora', 'calificar',
  'cuenta', 'customers', 'dashboard', 'history', 'login', 'logout', 'olvide', 'pagos', 'payments',
  'plan', 'privacidad', 'qlarity', 'reports', 'reservar', 'restablecer', 'settings', 'signup',
  'soporte', 'static', 'vendor', 'www',
]);

const API = 'https://carwash-api-lnst.onrender.com/api';

interface Pagina {
  nombre: string;
  eslogan: string | null;
  sobre: string | null;
  portada: string | null;
  logo: string | null;
  ciudad: string | null;
}

/** Lo que el lavadero escribió va dentro de atributos HTML: se escapa todo. */
export function escapar(texto: string): string {
  return texto.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function htmlParaCompartir(p: Pagina, direccion: string): string {
  const origen = new URL(direccion).origin;
  const absoluta = (u: string | null) => (u ? new URL(u, origen).href : null);
  const titulo = p.eslogan ? `${p.nombre} · ${p.eslogan}` : p.nombre;
  const descripcion = (p.sobre ?? `Servicios, precios, horario y reservas en línea${p.ciudad ? ` en ${p.ciudad}` : ''}.`)
    .replace(/\s+/g, ' ')
    .slice(0, 200);
  const imagen = absoluta(p.portada) ?? absoluta(p.logo);
  const meta = (propiedad: string, valor: string) => `<meta property="${propiedad}" content="${escapar(valor)}">`;
  return [
    '<!doctype html><html lang="es"><head><meta charset="utf-8">',
    `<title>${escapar(titulo)}</title>`,
    `<meta name="description" content="${escapar(descripcion)}">`,
    meta('og:type', 'website'),
    meta('og:site_name', p.nombre),
    meta('og:title', titulo),
    meta('og:description', descripcion),
    meta('og:url', direccion),
    meta('og:locale', 'es_CO'),
    imagen ? meta('og:image', imagen) : '',
    `<meta name="twitter:card" content="${imagen ? 'summary_large_image' : 'summary'}">`,
    `<link rel="canonical" href="${escapar(direccion)}">`,
    '</head><body>',
    `<h1>${escapar(p.nombre)}</h1>`,
    p.eslogan ? `<p>${escapar(p.eslogan)}</p>` : '',
    `<p>${escapar(descripcion)}</p>`,
    '</body></html>',
  ].join('');
}

/** Deja pasar la petición, sin tocarla (lo mismo que `next()` de @vercel/functions). */
function seguir(): Response {
  return new Response(null, { headers: { 'x-middleware-next': '1' } });
}

export default async function middleware(peticion: Request): Promise<Response> {
  if (!LECTORES.test(peticion.headers.get('user-agent') ?? '')) return seguir();

  const url = new URL(peticion.url);
  const slug = decodeURIComponent(url.pathname.slice(1)).toLowerCase();
  if (!/^[a-z0-9-]{3,80}$/.test(slug) || NO_SON_LAVADEROS.has(slug)) return seguir();

  try {
    const r = await fetch(`${API}/publico/lavaderos/${slug}/pagina`, { signal: AbortSignal.timeout(4_000) });
    if (!r.ok) return seguir();
    const pagina = (await r.json()) as Pagina;
    return new Response(htmlParaCompartir(pagina, `${url.origin}/${slug}`), {
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' },
    });
  } catch {
    return seguir();
  }
}
