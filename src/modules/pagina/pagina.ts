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
export const MAX_PARES = 3;
export const MAX_PREGUNTAS = 6;
/** El video de portada: corto y liviano, que la página cargue con datos móviles. */
export const MAX_BYTES_VIDEO = 15_000_000;
/** Desde cuántos carros atendidos se muestra la cifra: «+12 vehículos» no luce. */
export const MIN_ATENDIDOS_PUBLICOS = 20;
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

interface Par { antes: string; despues: string | null }
interface Pregunta { pregunta: string; respuesta: string }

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
  pagina_estilo: 'clasico' | 'lujo';
  pagina_color: string | null;
  pagina_eslogan: string | null;
  pagina_sobre: string | null;
  pagina_instagram: string | null;
  pagina_logo: string | null;
  pagina_portada: string | null;
  pagina_video: string | null;
  pagina_fundado: number | null;
  pagina_fotos: string[];
  pagina_faq: Pregunta[];
  pagina_antes_despues: Par[];
}

async function leer(tenantId: string): Promise<FilaPagina> {
  const { rows } = await db.query<FilaPagina>(
    `SELECT slug, name, address, city, phone, timezone, opening_time, closing_time, closed_weekdays,
            pagina_estilo, pagina_color, pagina_eslogan, pagina_sobre, pagina_instagram, pagina_logo,
            pagina_portada, pagina_video, pagina_fundado, pagina_fotos, pagina_faq, pagina_antes_despues,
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

const archivo = (almacen: AlmacenPublico | null, ruta: string | null) =>
  ruta && almacen ? { ruta, url: almacen.url(ruta) } : null;

/** Lo que el dueño edita, con las imágenes ya como direcciones. */
function personalizacion(f: FilaPagina) {
  const almacen = obtenerAlmacenPublico();
  return {
    estilo: f.pagina_estilo,
    color: f.pagina_color,
    eslogan: f.pagina_eslogan,
    sobre: f.pagina_sobre,
    instagram: f.pagina_instagram,
    fundado: f.pagina_fundado,
    faq: f.pagina_faq,
    logo: urlDe(almacen, f.pagina_logo),
    portada: urlDe(almacen, f.pagina_portada),
    video: urlDe(almacen, f.pagina_video),
    fotos: f.pagina_fotos.map((ruta) => ({ ruta, url: almacen?.url(ruta) ?? null })).filter((x) => x.url),
    antesDespues: f.pagina_antes_despues.map((p) => ({ antes: archivo(almacen, p.antes), despues: archivo(almacen, p.despues) })),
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
  const almacen = obtenerAlmacenPublico();
  // Los servicios, para ponerle foto a cada uno (estilo Lujo).
  const { rows: servicios } = await db.query<{ id: string; name: string; foto: string | null; es_adicional: boolean }>(
    `SELECT id, name, foto, es_adicional FROM services WHERE tenant_id = $1 AND is_active = true ORDER BY es_adicional, sort_order, name`,
    [req.tenantId],
  );
  res.json({
    slug: f.slug,
    direccionCorta: !SLUGS_RESERVADOS.has(f.slug),
    imagenesActivas: almacen !== null,
    ...personalizacion(f),
    servicios: servicios.map((s) => ({ id: s.id, nombre: s.name, adicional: s.es_adicional, foto: urlDe(almacen, s.foto) })),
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
  estilo: z.enum(['clasico', 'lujo']).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'El color tiene que ser como #1A73E8').nullable().optional(),
  eslogan: textoOpcional(120).optional(),
  sobre: textoOpcional(700).optional(),
  instagram: instagram.transform((v) => v || null).nullable().optional(),
  fundado: z.number().int().min(1950, 'Año de fundación inválido').max(new Date().getFullYear(), 'Año de fundación inválido').nullable().optional(),
  faq: z
    .array(z.object({
      pregunta: z.string().trim().min(3, 'Escribe la pregunta').max(120, 'La pregunta es muy larga'),
      respuesta: z.string().trim().min(2, 'Escribe la respuesta').max(500, 'La respuesta es muy larga'),
    }).strict())
    .max(MAX_PREGUNTAS, `Hasta ${MAX_PREGUNTAS} preguntas`)
    .optional(),
}).strict();

/** `PATCH /api/tenants/me/pagina` */
export async function actualizar(req: Request, res: Response): Promise<void> {
  const datos = req.body as z.infer<typeof esquemaPagina>;
  const columnas: Record<string, string> = {
    estilo: 'pagina_estilo', color: 'pagina_color', eslogan: 'pagina_eslogan', sobre: 'pagina_sobre',
    instagram: 'pagina_instagram', fundado: 'pagina_fundado', faq: 'pagina_faq',
  };
  const sets: string[] = [];
  const valores: (string | number | null)[] = [req.tenantId!];
  for (const [clave, columna] of Object.entries(columnas)) {
    if (!(clave in datos)) continue;
    const v = (datos as Record<string, unknown>)[clave];
    valores.push(clave === 'faq' ? JSON.stringify(v ?? []) : ((v as string | number | null | undefined) ?? null));
    sets.push(`${columna} = $${valores.length}${clave === 'faq' ? '::jsonb' : ''}`);
  }
  if (sets.length > 0) {
    await db.query(`UPDATE tenants SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1`, valores);
  }
  await ver(req, res);
}

/**
 * Qué se sube:
 * - logo, portada: una cada una; la nueva reemplaza (y borra) la anterior.
 * - foto: fotos de trabajos, hasta 8.
 * - video: video corto de portada (MP4 o WebM), uno.
 * - servicio: la foto de un servicio (`&servicio=<id>`).
 * - antes: abre un par antes/después nuevo (hasta 3); despues: completa el
 *   par cuyo «antes» es `&par=<ruta>`.
 */
const esquemaTipo = z.enum(['logo', 'portada', 'foto', 'video', 'servicio', 'antes', 'despues']);
const uuid = z.guid();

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

/** MP4 (`ftyp` en los bytes 4-8) o WebM (cabecera EBML), por su firma, no por lo que diga la cabecera. */
export function tipoDeVideo(b: Buffer): { tipo: string; ext: 'mp4' | 'webm' } | null {
  if (b.length > 12 && b.subarray(4, 8).toString('ascii') === 'ftyp') return { tipo: 'video/mp4', ext: 'mp4' };
  if (b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { tipo: 'video/webm', ext: 'webm' };
  return null;
}

async function servicioDe(tenantId: string, id: unknown): Promise<{ id: string; foto: string | null }> {
  const s = uuid.safeParse(id);
  if (!s.success) throw new AppError('Servicio inválido', 400);
  const { rows } = await db.query<{ id: string; foto: string | null }>(
    'SELECT id, foto FROM services WHERE id = $1 AND tenant_id = $2',
    [s.data, tenantId],
  );
  if (!rows[0]) throw new AppError('Servicio no encontrado', 404);
  return rows[0];
}

const mensajeTope = {
  foto: `La página puede tener hasta ${MAX_FOTOS_PAGINA} fotos. Borra una para subir otra.`,
  antes: `La página puede tener hasta ${MAX_PARES} pares de antes y después. Borra uno para subir otro.`,
};

/** `POST /api/tenants/me/pagina/imagen?tipo=…` (cuerpo: la imagen o el video) */
export async function subirImagen(req: Request, res: Response): Promise<void> {
  const tipo = esquemaTipo.safeParse(req.query.tipo);
  if (!tipo.success) throw new AppError('Tipo de archivo inválido', 400);
  const almacen = exigirAlmacen();
  const tenantId = req.tenantId!;

  const cuerpo = req.body as unknown;
  if (!Buffer.isBuffer(cuerpo) || cuerpo.length === 0) {
    throw new AppError(tipo.data === 'video' ? 'Manda el video (MP4 o WebM)' : 'Manda la imagen (JPEG, PNG o WebP)', 400);
  }
  let formato: { tipo: string; ext: string } | null;
  if (tipo.data === 'video') {
    if (cuerpo.length > MAX_BYTES_VIDEO) throw new AppError('El video pesa más de 15 MB. Recórtalo a unos 10-20 segundos o bájale la calidad.', 413);
    // Un MOV de iPhone también trae `ftyp` (marca «qt  »), pero Chrome en Android
    // no lo reproduce: el video saldría en negro.
    if (cuerpo.length > 12 && cuerpo.subarray(4, 8).toString('ascii') === 'ftyp' && cuerpo.subarray(8, 12).toString('ascii') === 'qt  ') {
      throw new AppError('El video está en formato MOV (iPhone), que no se ve en todos los teléfonos. Expórtalo como MP4 e inténtalo de nuevo.', 400, { codigo: 'VIDEO_MOV' });
    }
    formato = tipoDeVideo(cuerpo);
    if (!formato) throw new AppError('El archivo no es un video MP4 o WebM', 400);
  } else {
    if (cuerpo.length > MAX_BYTES_FOTO) throw new AppError('La imagen es demasiado grande', 413);
    formato = tipoDeImagen(cuerpo);
    if (!formato) throw new AppError('El archivo no es una imagen JPEG, PNG o WebP', 400);
  }

  const f = await leer(tenantId);
  // Lo que hace falta comprobar antes de subir, para no dejar archivos huérfanos.
  const servicio = tipo.data === 'servicio' ? await servicioDe(tenantId, req.query.servicio) : null;
  const par = tipo.data === 'despues' ? String(req.query.par ?? '') : null;
  if (par !== null && !f.pagina_antes_despues.some((p) => p.antes === par)) throw new AppError('Ese par de antes y después no existe', 404);
  if (tipo.data === 'foto' && f.pagina_fotos.length >= MAX_FOTOS_PAGINA) throw new AppError(mensajeTope.foto, 409, { codigo: 'TOPE_FOTOS' });
  if (tipo.data === 'antes' && f.pagina_antes_despues.length >= MAX_PARES) throw new AppError(mensajeTope.antes, 409, { codigo: 'TOPE_PARES' });

  const ruta = `${tenantId}/${randomUUID()}.${formato.ext}`;
  await almacen.subir(ruta, cuerpo, formato.tipo);

  let anterior: string | null = null;
  try {
    switch (tipo.data) {
      case 'foto': {
        // Atómico: dos subidas a la vez no pasan el tope.
        const { rowCount } = await db.query(
          `UPDATE tenants SET pagina_fotos = array_append(pagina_fotos, $2), updated_at = NOW()
            WHERE id = $1 AND cardinality(pagina_fotos) < $3`,
          [tenantId, ruta, MAX_FOTOS_PAGINA],
        );
        if (!rowCount) throw new AppError(mensajeTope.foto, 409, { codigo: 'TOPE_FOTOS' });
        break;
      }
      case 'antes': {
        const { rowCount } = await db.query(
          `UPDATE tenants SET pagina_antes_despues = pagina_antes_despues || jsonb_build_array(jsonb_build_object('antes', $2::text, 'despues', NULL)),
                  updated_at = NOW()
            WHERE id = $1 AND jsonb_array_length(pagina_antes_despues) < $3`,
          [tenantId, ruta, MAX_PARES],
        );
        if (!rowCount) throw new AppError(mensajeTope.antes, 409, { codigo: 'TOPE_PARES' });
        break;
      }
      case 'despues': {
        anterior = f.pagina_antes_despues.find((p) => p.antes === par)?.despues ?? null;
        await db.query(
          `UPDATE tenants SET pagina_antes_despues = (
              SELECT COALESCE(jsonb_agg(CASE WHEN e->>'antes' = $2 THEN jsonb_set(e, '{despues}', to_jsonb($3::text)) ELSE e END ORDER BY i), '[]')
                FROM jsonb_array_elements(pagina_antes_despues) WITH ORDINALITY AS x(e, i)
            ), updated_at = NOW()
            WHERE id = $1`,
          [tenantId, par, ruta],
        );
        break;
      }
      case 'servicio':
        anterior = servicio!.foto;
        await db.query('UPDATE services SET foto = $3 WHERE id = $1 AND tenant_id = $2', [servicio!.id, tenantId, ruta]);
        break;
      default: {
        const columna = { logo: 'pagina_logo', portada: 'pagina_portada', video: 'pagina_video' }[tipo.data];
        anterior = { logo: f.pagina_logo, portada: f.pagina_portada, video: f.pagina_video }[tipo.data];
        await db.query(`UPDATE tenants SET ${columna} = $2, updated_at = NOW() WHERE id = $1`, [tenantId, ruta]);
      }
    }
  } catch (err) {
    await almacen.borrar([ruta]).catch((e: unknown) => logger.error({ err: e, ruta }, 'No se pudo borrar un archivo huérfano'));
    throw err;
  }
  // El que se reemplazó ya no lo usa nadie.
  if (anterior) await almacen.borrar([anterior]).catch((e: unknown) => logger.warn({ err: e, ruta: anterior }, 'No se pudo borrar el archivo anterior'));

  res.status(201).json({ ruta, url: almacen.url(ruta) });
}

/** `DELETE /api/tenants/me/pagina/imagen?tipo=…&ruta=|servicio=` (`tipo=antes` borra el par entero) */
export async function borrarImagen(req: Request, res: Response): Promise<void> {
  const tipo = esquemaTipo.safeParse(req.query.tipo);
  if (!tipo.success || tipo.data === 'despues') throw new AppError('Tipo de archivo inválido', 400);
  const almacen = exigirAlmacen();
  const tenantId = req.tenantId!;
  const f = await leer(tenantId);

  let rutas: string[] = [];
  switch (tipo.data) {
    case 'foto': {
      const ruta = String(req.query.ruta ?? '');
      if (!RUTA_PUBLICA.test(ruta) || !f.pagina_fotos.includes(ruta)) throw new AppError('Foto no encontrada', 404);
      await db.query('UPDATE tenants SET pagina_fotos = array_remove(pagina_fotos, $2), updated_at = NOW() WHERE id = $1', [tenantId, ruta]);
      rutas = [ruta];
      break;
    }
    case 'antes': {
      const ruta = String(req.query.ruta ?? '');
      const p = f.pagina_antes_despues.find((x) => x.antes === ruta);
      if (!p) throw new AppError('Ese par de antes y después no existe', 404);
      await db.query(
        `UPDATE tenants SET pagina_antes_despues = (
            SELECT COALESCE(jsonb_agg(e ORDER BY i), '[]') FROM jsonb_array_elements(pagina_antes_despues) WITH ORDINALITY AS x(e, i)
             WHERE e->>'antes' <> $2
          ), updated_at = NOW()
          WHERE id = $1`,
        [tenantId, ruta],
      );
      rutas = [p.antes, ...(p.despues ? [p.despues] : [])];
      break;
    }
    case 'servicio': {
      const s = await servicioDe(tenantId, req.query.servicio);
      await db.query('UPDATE services SET foto = NULL WHERE id = $1 AND tenant_id = $2', [s.id, tenantId]);
      rutas = s.foto ? [s.foto] : [];
      break;
    }
    default: {
      const columna = { logo: 'pagina_logo', portada: 'pagina_portada', video: 'pagina_video' }[tipo.data];
      const ruta = { logo: f.pagina_logo, portada: f.pagina_portada, video: f.pagina_video }[tipo.data];
      await db.query(`UPDATE tenants SET ${columna} = NULL, updated_at = NOW() WHERE id = $1`, [tenantId]);
      rutas = ruta ? [ruta] : [];
    }
  }
  if (rutas.length) await almacen.borrar(rutas).catch((e: unknown) => logger.warn({ err: e, rutas }, 'No se pudo borrar el archivo'));
  res.status(204).end();
}

// ─── Pública ─────────────────────────────────────────────────────────────────

interface FilaServicio {
  name: string;
  description: string | null;
  estimated_minutes: number | null;
  es_adicional: boolean;
  foto: string | null;
  price_sedan: number | null;
  price_suv: number | null;
  price_camioneta: number | null;
  price_moto: number | null;
  price_pickup: number | null;
}

interface FilaOpinion {
  rating: number;
  comment: string;
  first_name: string;
  last_name: string | null;
  brand: string | null;
  model: string | null;
}

/** «Carlos Martínez» → «Carlos M.». El nombre de relleno «Cliente» no se muestra. */
function nombreCorto(nombre: string, apellido: string | null): string | null {
  const n = nombre.trim();
  if (!n || /^cliente$/i.test(n)) return null;
  const inicial = apellido?.trim().charAt(0);
  return inicial ? `${n.split(/\s+/)[0]} ${inicial.toUpperCase()}.` : n.split(/\s+/)[0];
}

/** `GET /api/publico/lavaderos/:slug/pagina` (con el contexto del lavadero ya abierto). */
export async function publica(req: Request, res: Response): Promise<void> {
  const tenantId = req.tenantId!;
  const f = await leer(tenantId);
  const almacen = obtenerAlmacenPublico();

  const { rows: servicios } = await db.query<FilaServicio>(
    `SELECT name, description, estimated_minutes, es_adicional, foto,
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
  // Sólo las que el cliente autorizó publicar, buenas y con algo escrito.
  const { rows: opiniones } = await db.query<FilaOpinion>(
    `SELECT r.rating, r.comment, c.first_name, c.last_name, v.brand, v.model
       FROM appointment_reviews r
       JOIN appointments a ON a.id = r.appointment_id AND a.tenant_id = r.tenant_id
       JOIN customers c ON c.id = a.customer_id AND c.tenant_id = r.tenant_id
       LEFT JOIN vehicles v ON v.id = a.vehicle_id AND v.tenant_id = r.tenant_id
      WHERE r.tenant_id = $1 AND r.publicar AND r.rating >= 4 AND length(trim(coalesce(r.comment, ''))) >= 10
        AND c.anonymized_at IS NULL
      ORDER BY r.answered_at DESC LIMIT 6`,
    [tenantId],
  );
  const { rows: atendidos } = await db.query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM appointments WHERE tenant_id = $1 AND status = 'delivered'`,
    [tenantId],
  );
  const nAtendidos = Number(atendidos[0]?.n ?? 0);

  res.json({
    slug: f.slug,
    nombre: f.name,
    ...personalizacion(f),
    // A la vista pública sólo los pares completos.
    antesDespues: f.pagina_antes_despues
      .filter((p) => p.despues)
      .map((p) => ({ antes: urlDe(almacen, p.antes), despues: urlDe(almacen, p.despues) }))
      .filter((p) => p.antes && p.despues),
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
          foto: urlDe(almacen, s.foto),
          desde: precios.length ? Math.min(...precios) : null,
        };
      })
      .filter((s) => s.desde !== null),
    calificacion: total >= MIN_RESENAS_PUBLICAS ? { promedio: Number(resenas[0].promedio), total } : null,
    opiniones: opiniones.map((o) => ({
      nombre: nombreCorto(o.first_name, o.last_name),
      carro: [o.brand, o.model].filter(Boolean).join(' ') || null,
      estrellas: o.rating,
      comentario: o.comment.trim(),
    })),
    cifras: { atendidos: nAtendidos >= MIN_ATENDIDOS_PUBLICOS ? nAtendidos : null },
    // Con la mensualidad vencida la página se sigue viendo, pero no recibe reservas.
    recibeReservas: !estadoDeSuscripcion(f).soloLectura,
  });
}
