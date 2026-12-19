/**
 * La página pública del lavadero: `qlarity…/<slug>`.
 *
 * Es la cara del lavadero en internet, armada con lo que ya vive en Qlarity
 * (servicios y precios, horario, dirección, calificación) más lo que el dueño
 * le pone para que se sienta suya: logo, portada, color, eslogan, «sobre
 * nosotros», Instagram y fotos de sus trabajos.
 *
 *   GET    /api/tenants/me/pagina                  lo que el editor muestra
 *   PATCH  /api/tenants/me/pagina                  textos y color (admin)
 *   POST   /api/tenants/me/pagina/imagen?tipo=     logo | portada | foto (admin)
 *   DELETE /api/tenants/me/pagina/imagen?tipo=&ruta=                    (admin)
 *   GET    /api/publico/lavaderos/:slug/pagina     la página, sin sesión
 *
 * Las imágenes van al almacén **público** (ver shared/storage/fotos.ts): la
 * página no guarda nada que no deba ver cualquiera. De las reseñas sólo sale
 * el promedio y la cantidad, nunca los comentarios: los clientes los
 * escribieron en una encuesta privada, no para publicarlos (Ley 1581).
 */
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import { z } from 'zod';
import * as db from '../../shared/db';
import { AppError } from '../../shared/middleware/errorHandler';
import { obtenerAlmacenPublico, RUTA_PUBLICA, type AlmacenPublico } from '../../shared/storage/fotos';
import { tipoDeImagen, MAX_BYTES_FOTO } from '../appointments/fotos';
import { estadoDeSuscripcion, type FilaSuscripcion } from '../../shared/middleware/suscripcion';
import logger from '../../shared/utils/logger';

export const MAX_FOTOS_PAGINA = 8;
/** Con menos respuestas que esto no se muestra la calificación: una o dos no dicen nada y casi identifican a quien respondió. */
export const MIN_RESENAS_PUBLICAS = 3;

/**
 * Direcciones que no pueden ser el nombre de un lavadero: la página vive en la
 * raíz (`/<slug>`) y estas son secciones del panel o rutas técnicas.
 */
export const SLUGS_RESERVADOS = new Set([
  'admin', 'api', 'app', 'appointments', 'assets', 'billing', 'board', 'calculadora', 'calificar',
  'cuenta', 'customers', 'dashboard', 'history', 'login', 'logout', 'olvide', 'pagos', 'payments',
  'plan', 'privacidad', 'qlarity', 'reports', 'reservar', 'restablecer', 'settings', 'signup',
  'soporte', 'static', 'vendor', 'www',
]);

// ─── Lectura ─────────────────────────────────────────────────────────────────

interface FilaPagina extends FilaSuscripcion {
  slug: string;
  name: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  timezone: string;
  opening_time: string;
  closing_time: string;
  closed_weekdays: number[] | null;
  pagina_color: string | null;
  pagina_eslogan: string | null;
  pagina_sobre: string | null;
  pagina_instagram: string | null;
  pagina_logo: string | null;
  pagina_portada: string | null;
  pagina_fotos: string[];
}

async function leer(tenantId: string): Promise<FilaPagina> {
  const { rows } = await db.query<FilaPagina>(
    `SELECT slug, name, address, city, phone, timezone, opening_time, closing_time, closed_weekdays,
            pagina_color, pagina_eslogan, pagina_sobre, pagina_instagram, pagina_logo, pagina_portada, pagina_fotos,
            plan, subscription_status, trial_ends_at, discount_pct, discount_until,
            to_char(pagado_hasta, 'YYYY-MM-DD') AS pagado_hasta
       FROM tenants WHERE id = $1`,
    [tenantId],
  );
  if (!rows[0]) throw new AppError('Lavadero no encontrado', 404);
  return rows[0];
}

function urlDe(almacen: AlmacenPublico | null, ruta: string | null): string | null {
  return ruta && almacen ? almacen.url(ruta) : null;
}

/** Lo que el dueño edita, con las imágenes ya como direcciones. */
function personalizacion(f: FilaPagina) {
  const almacen = obtenerAlmacenPublico();
  return {
    color: f.pagina_color,
    eslogan: f.pagina_eslogan,
    sobre: f.pagina_sobre,
    instagram: f.pagina_instagram,
    logo: urlDe(almacen, f.pagina_logo),
    portada: urlDe(almacen, f.pagina_portada),
    fotos: f.pagina_fotos.map((ruta) => ({ ruta, url: almacen?.url(ruta) ?? null })).filter((x) => x.url),
  };
}

/**
 * ¿Está abierto ahora? Con la hora del lavadero (su zona horaria), sus días
 * cerrados y su horario. Si está cerrado, cuándo abre.
 */
export function estadoAhora(
  cfg: Pick<FilaPagina, 'timezone' | 'opening_time' | 'closing_time' | 'closed_weekdays'>,
  ahora: Date = new Date(),
): { abierto: boolean; cierra: string | null; abre: { enDias: number; hora: string } | null } {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: cfg.timezone || 'America/Bogota', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(ahora);
  const p = (t: string) => partes.find((x) => x.type === t)?.value ?? '';
  const dia = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p('weekday'));
  const minutos = Number(p('hour')) * 60 + Number(p('minute'));
  const aMin = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
  const abre = aMin(cfg.opening_time);
  const cierra = aMin(cfg.closing_time);
  const cerrados = new Set(cfg.closed_weekdays ?? []);

  if (!cerrados.has(dia) && minutos >= abre && minutos < cierra) {
    return { abierto: true, cierra: cfg.closing_time.slice(0, 5), abre: null };
  }
  // El próximo día que abre: hoy si todavía no abrió, si no desde mañana.
  for (let d = 0; d <= 7; d++) {
    const diaSemana = (dia + d) % 7;
    if (cerrados.has(diaSemana)) continue;
    if (d === 0 && minutos >= abre) continue;
    return { abierto: false, cierra: null, abre: { enDias: d, hora: cfg.opening_time.slice(0, 5) } };
  }
  return { abierto: false, cierra: null, abre: null };
}

// ─── Editor (panel) ──────────────────────────────────────────────────────────

/** `GET /api/tenants/me/pagina` */
export async function ver(req: Request, res: Response): Promise<void> {
  const f = await leer(req.tenantId!);
  res.json({
    slug: f.slug,
    direccionCorta: !SLUGS_RESERVADOS.has(f.slug),
    imagenesActivas: obtenerAlmacenPublico() !== null,
    ...personalizacion(f),
  });
}

/** Un usuario de Instagram, venga como `@usuario`, `usuario` o la URL del perfil. */
const instagram = z
  .string()
  .trim()
  .transform((v) => v.replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/\/.*$/, ''))
  .refine((v) => v === '' || /^[A-Za-z0-9._]{1,30}$/.test(v), 'Escribe tu usuario de Instagram, por ejemplo @lavadero.elbrillante');

const textoOpcional = (max: number) =>
  z.string().trim().max(max, `Máximo ${max} caracteres`).transform((v) => v || null).nullable();

export const esquemaPagina = z.object({
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'El color tiene que ser como #1A73E8').nullable().optional(),
  eslogan: textoOpcional(120).optional(),
  sobre: textoOpcional(700).optional(),
  instagram: instagram.transform((v) => v || null).nullable().optional(),
}).strict();

/** `PATCH /api/tenants/me/pagina` */
export async function actualizar(req: Request, res: Response): Promise<void> {
  const datos = req.body as z.infer<typeof esquemaPagina>;
  const campos: Record<string, string> = { color: 'pagina_color', eslogan: 'pagina_eslogan', sobre: 'pagina_sobre', instagram: 'pagina_instagram' };
  const sets: string[] = [];
  const valores: (string | null)[] = [req.tenantId!];
  for (const [clave, columna] of Object.entries(campos)) {
    if (clave in datos) {
      valores.push(((datos as Record<string, string | null | undefined>)[clave]) ?? null);
      sets.push(`${columna} = $${valores.length}`);
    }
  }
  if (sets.length > 0) {
    await db.query(`UPDATE tenants SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1`, valores);
  }
  await ver(req, res);
}

const esquemaTipo = z.enum(['logo', 'portada', 'foto']);

function exigirAlmacen(): AlmacenPublico {
  const a = obtenerAlmacenPublico();
  if (!a) {
    throw new AppError(
      'Las imágenes todavía no están configuradas en este servidor. Pídele al administrador de Qlarity que las active.',
      503,
      { codigo: 'IMAGENES_SIN_CONFIGURAR' },
    );
  }
  return a;
}

/** `POST /api/tenants/me/pagina/imagen?tipo=logo|portada|foto` (cuerpo: la imagen) */
export async function subirImagen(req: Request, res: Response): Promise<void> {
  const tipo = esquemaTipo.safeParse(req.query.tipo);
  if (!tipo.success) throw new AppError('Tipo de imagen inválido: logo, portada o foto', 400);
  const almacen = exigirAlmacen();

  const cuerpo = req.body as unknown;
  if (!Buffer.isBuffer(cuerpo) || cuerpo.length === 0) throw new AppError('Manda la imagen (JPEG, PNG o WebP)', 400);
  if (cuerpo.length > MAX_BYTES_FOTO) throw new AppError('La imagen es demasiado grande', 413);
  const imagen = tipoDeImagen(cuerpo);
  if (!imagen) throw new AppError('El archivo no es una imagen JPEG, PNG o WebP', 400);

  const f = await leer(req.tenantId!);
  if (tipo.data === 'foto' && f.pagina_fotos.length >= MAX_FOTOS_PAGINA) {
    throw new AppError(`La página puede tener hasta ${MAX_FOTOS_PAGINA} fotos. Borra una para subir otra.`, 409, { codigo: 'TOPE_FOTOS' });
  }

  const ruta = `${req.tenantId}/${randomUUID()}.${imagen.ext}`;
  await almacen.subir(ruta, cuerpo, imagen.tipo);

  let anterior: string | null = null;
  try {
    if (tipo.data === 'foto') {
      // Atómico: dos subidas a la vez no pasan el tope.
      const { rowCount } = await db.query(
        `UPDATE tenants SET pagina_fotos = array_append(pagina_fotos, $2), updated_at = NOW()
          WHERE id = $1 AND cardinality(pagina_fotos) < $3`,
        [req.tenantId, ruta, MAX_FOTOS_PAGINA],
      );
      if (!rowCount) throw new AppError(`La página puede tener hasta ${MAX_FOTOS_PAGINA} fotos.`, 409, { codigo: 'TOPE_FOTOS' });
    } else {
      const columna = tipo.data === 'logo' ? 'pagina_logo' : 'pagina_portada';
      anterior = tipo.data === 'logo' ? f.pagina_logo : f.pagina_portada;
      await db.query(`UPDATE tenants SET ${columna} = $2, updated_at = NOW() WHERE id = $1`, [req.tenantId, ruta]);
    }
  } catch (err) {
    await almacen.borrar([ruta]).catch((e: unknown) => logger.error({ err: e, ruta }, 'No se pudo borrar una imagen huérfana'));
    throw err;
  }
  // La que se reemplazó ya no la usa nadie.
  if (anterior) await almacen.borrar([anterior]).catch((e: unknown) => logger.warn({ err: e, ruta: anterior }, 'No se pudo borrar la imagen anterior'));

  res.status(201).json({ ruta, url: almacen.url(ruta) });
}

/** `DELETE /api/tenants/me/pagina/imagen?tipo=logo|portada|foto&ruta=` */
export async function borrarImagen(req: Request, res: Response): Promise<void> {
  const tipo = esquemaTipo.safeParse(req.query.tipo);
  if (!tipo.success) throw new AppError('Tipo de imagen inválido: logo, portada o foto', 400);
  const almacen = exigirAlmacen();
  const f = await leer(req.tenantId!);

  let ruta: string | null;
  if (tipo.data === 'foto') {
    ruta = String(req.query.ruta ?? '');
    if (!RUTA_PUBLICA.test(ruta) || !f.pagina_fotos.includes(ruta)) throw new AppError('Foto no encontrada', 404);
    await db.query('UPDATE tenants SET pagina_fotos = array_remove(pagina_fotos, $2), updated_at = NOW() WHERE id = $1', [req.tenantId, ruta]);
  } else {
    const columna = tipo.data === 'logo' ? 'pagina_logo' : 'pagina_portada';
    ruta = tipo.data === 'logo' ? f.pagina_logo : f.pagina_portada;
    await db.query(`UPDATE tenants SET ${columna} = NULL, updated_at = NOW() WHERE id = $1`, [req.tenantId]);
  }
  if (ruta) await almacen.borrar([ruta]).catch((e: unknown) => logger.warn({ err: e, ruta }, 'No se pudo borrar la imagen'));
  res.status(204).end();
}

// ─── Pública ─────────────────────────────────────────────────────────────────

interface FilaServicio {
  name: string;
  description: string | null;
  estimated_minutes: number | null;
  es_adicional: boolean;
  price_sedan: number | null;
  price_suv: number | null;
  price_camioneta: number | null;
  price_moto: number | null;
  price_pickup: number | null;
}

/** `GET /api/publico/lavaderos/:slug/pagina` (con el contexto del lavadero ya abierto). */
export async function publica(req: Request, res: Response): Promise<void> {
  const tenantId = req.tenantId!;
  const f = await leer(tenantId);

  const { rows: servicios } = await db.query<FilaServicio>(
    `SELECT name, description, estimated_minutes, es_adicional,
            price_sedan, price_suv, price_camioneta, price_moto, price_pickup
       FROM services WHERE tenant_id = $1 AND is_active = true
      ORDER BY es_adicional, sort_order, name`,
    [tenantId],
  );
  const { rows: resenas } = await db.query<{ promedio: string | null; total: string }>(
    `SELECT ROUND(AVG(rating)::numeric, 1)::text AS promedio, COUNT(*)::text AS total
       FROM appointment_reviews WHERE tenant_id = $1 AND answered_at IS NOT NULL`,
    [tenantId],
  );
  const total = Number(resenas[0]?.total ?? 0);

  res.json({
    slug: f.slug,
    nombre: f.name,
    ...personalizacion(f),
    direccion: f.address,
    ciudad: f.city,
    telefono: f.phone,
    horario: {
      apertura: f.opening_time.slice(0, 5),
      cierre: f.closing_time.slice(0, 5),
      diasCerrados: f.closed_weekdays ?? [],
    },
    ahora: estadoAhora(f),
    servicios: servicios
      .map((s) => {
        const precios = [s.price_sedan, s.price_suv, s.price_camioneta, s.price_moto, s.price_pickup]
          .filter((p): p is number => p !== null && p > 0);
        return {
          nombre: s.name,
          descripcion: s.description,
          minutos: s.estimated_minutes,
          adicional: s.es_adicional,
          desde: precios.length ? Math.min(...precios) : null,
        };
      })
      .filter((s) => s.desde !== null),
    calificacion: total >= MIN_RESENAS_PUBLICAS ? { promedio: Number(resenas[0].promedio), total } : null,
    // Con la mensualidad vencida la página se sigue viendo, pero no recibe reservas.
    recibeReservas: !estadoDeSuscripcion(f).soloLectura,
  });
}
