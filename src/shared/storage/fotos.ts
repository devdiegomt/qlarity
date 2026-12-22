/**
 * Dónde se guardan las fotos de recepción.
 *
 * En producción, en **Supabase Storage**, en un bucket privado: nada es
 * público, y el panel ve cada foto con un enlace firmado que vence en minutos.
 * El backend habla con la API de Storage con la clave de servicio, que vive
 * sólo en el servidor (Render), nunca en el panel.
 *
 * En desarrollo y en las pruebas, en una carpeta del disco, con enlaces
 * firmados por el propio backend (`/api/archivos/...`). Así se prueba todo el
 * flujo sin depender de Supabase.
 *
 * En producción **sin** la configuración de Supabase, las fotos quedan
 * desactivadas en vez de caer al disco: el de Render se borra en cada
 * despliegue, y una foto que se pierde sin aviso es peor que un mensaje que
 * dice que falta configurar algo.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { config } from '../../config';

export interface Almacen {
  readonly nombre: 'supabase' | 'local';
  subir(ruta: string, bytes: Buffer, tipo: string): Promise<void>;
  /** Un enlace que deja ver el archivo durante `segundos`. */
  urlFirmada(ruta: string, segundos: number): Promise<string>;
  borrar(rutas: string[]): Promise<void>;
}

// ─── Supabase ────────────────────────────────────────────────────────────────

export class AlmacenSupabase implements Almacen {
  readonly nombre = 'supabase' as const;
  constructor(
    protected readonly baseUrl: string,
    protected readonly clave: string,
    protected readonly bucket: string,
  ) {}

  private cabeceras(extra: Record<string, string> = {}): Record<string, string> {
    return { Authorization: `Bearer ${this.clave}`, apikey: this.clave, ...extra };
  }

  private async exigir(res: Response, que: string): Promise<void> {
    if (res.ok) return;
    // El cuerpo de error de Storage dice qué pasó (bucket inexistente, clave
    // mala); va al log, no al usuario.
    const detalle = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`Storage: no se pudo ${que} (HTTP ${res.status}) ${detalle}`);
  }

  async subir(ruta: string, bytes: Buffer, tipo: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/storage/v1/object/${this.bucket}/${ruta}`, {
      method: 'POST',
      headers: this.cabeceras({ 'Content-Type': tipo, 'x-upsert': 'false' }),
      body: bytes,
    });
    await this.exigir(res, 'subir la foto');
  }

  async urlFirmada(ruta: string, segundos: number): Promise<string> {
    const res = await fetch(`${this.baseUrl}/storage/v1/object/sign/${this.bucket}/${ruta}`, {
      method: 'POST',
      headers: this.cabeceras({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ expiresIn: segundos }),
    });
    await this.exigir(res, 'firmar el enlace');
    const { signedURL } = (await res.json()) as { signedURL: string };
    return `${this.baseUrl}/storage/v1${signedURL}`;
  }

  async borrar(rutas: string[]): Promise<void> {
    if (rutas.length === 0) return;
    const res = await fetch(`${this.baseUrl}/storage/v1/object/${this.bucket}`, {
      method: 'DELETE',
      headers: this.cabeceras({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefixes: rutas }),
    });
    await this.exigir(res, 'borrar las fotos');
  }
}

// ─── Disco (desarrollo y pruebas) ────────────────────────────────────────────

/** Firma de un enlace local: la ruta y el vencimiento, con el JWT_SECRET. */
function firma(ruta: string, vence: number): string {
  return createHmac('sha256', config.JWT_SECRET).update(`archivo:${ruta}:${vence}`).digest('base64url');
}

/** Rutas que genera este módulo: `<uuid>/<uuid>/<uuid>.jpg`. Nada más se sirve. */
const RUTA_VALIDA = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/;

class AlmacenLocal implements Almacen {
  readonly nombre = 'local' as const;
  constructor(readonly dir: string) {}

  private archivo(ruta: string): string {
    if (!RUTA_VALIDA.test(ruta)) throw new Error('Ruta de archivo inválida');
    return path.join(this.dir, ruta);
  }

  async subir(ruta: string, bytes: Buffer): Promise<void> {
    const f = this.archivo(ruta);
    await mkdir(path.dirname(f), { recursive: true });
    await writeFile(f, bytes, { flag: 'wx' });
  }

  async urlFirmada(ruta: string, segundos: number): Promise<string> {
    const vence = Math.floor(Date.now() / 1000) + segundos;
    return `/api/archivos/${ruta}?vence=${vence}&firma=${firma(ruta, vence)}`;
  }

  async borrar(rutas: string[]): Promise<void> {
    await Promise.all(rutas.map((r) => rm(this.archivo(r), { force: true })));
  }

  /** Para la ruta `/api/archivos/*`: el archivo si la firma vale y no venció. */
  async leerFirmado(ruta: string, vence: number, f: string): Promise<Buffer | null> {
    if (!RUTA_VALIDA.test(ruta) || !Number.isFinite(vence) || vence < Date.now() / 1000) return null;
    const esperada = Buffer.from(firma(ruta, vence));
    const recibida = Buffer.from(f);
    if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return null;
    return readFile(this.archivo(ruta)).catch(() => null);
  }
}

// ─── Cuál se usa ─────────────────────────────────────────────────────────────

let almacen: Almacen | null | undefined;

/** El almacén configurado, o `null` si las fotos están desactivadas. */
export function obtenerAlmacen(): Almacen | null {
  if (almacen !== undefined) return almacen;
  if (config.SUPABASE_URL && config.SUPABASE_SERVICE_ROLE_KEY) {
    almacen = new AlmacenSupabase(config.SUPABASE_URL.replace(/\/$/, ''), config.SUPABASE_SERVICE_ROLE_KEY, config.FOTOS_BUCKET);
  } else if (process.env.NODE_ENV === 'production') {
    almacen = null;
  } else {
    almacen = new AlmacenLocal(config.FOTOS_DIR ?? path.join(tmpdir(), 'qlarity-fotos'));
  }
  return almacen;
}

export function almacenLocal(): AlmacenLocal | null {
  const a = obtenerAlmacen();
  return a instanceof AlmacenLocal ? a : null;
}

/** Para las pruebas: cambiar el almacén por uno falso. */
export function usarAlmacen(a: Almacen | null | undefined): void {
  almacen = a;
}

// ─── Almacén público (la página del lavadero) ────────────────────────────────

/**
 * Las imágenes de la página pública de cada lavadero: logo, portada y fotos de
 * sus trabajos. A diferencia de las de recepción, **son públicas a propósito**:
 * cualquiera que abra la página las ve, así que van en otro bucket, público, y
 * se sirven directo desde el CDN de Supabase (sin pasar por la API, que en el
 * plan gratis de Render se duerme).
 *
 * No se guarda nada privado ahí: el editor lo dice, y las fotos se re-codifican
 * en el panel antes de subirlas, lo que les quita los metadatos (GPS incluido).
 *
 * El bucket se crea solo la primera vez que se sube algo, si no existe.
 */
export interface AlmacenPublico {
  readonly nombre: 'supabase' | 'local';
  subir(ruta: string, bytes: Buffer, tipo: string): Promise<void>;
  borrar(rutas: string[]): Promise<void>;
  /** La dirección pública y permanente del archivo. */
  url(ruta: string): string;
}

/** Rutas de la página: `<tenant uuid>/<uuid>.<ext>`. */
export const RUTA_PUBLICA = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|mp4|webm)$/;

/** Lo que acepta el bucket público: imágenes y el video corto de portada. */
export const TIPOS_PUBLICOS = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'];
export const MAX_BYTES_PUBLICO = 16_000_000;

class AlmacenPublicoSupabase extends AlmacenSupabase implements AlmacenPublico {
  // `nombre` viene de la base: 'supabase'.
  private listo: Promise<void> | null = null;

  /**
   * Crea el bucket público si no existe, y si ya existía le deja la
   * configuración al día (público, tipos y tamaño): se creó primero sólo para
   * imágenes y después se sumó el video. Una vez por proceso.
   */
  private asegurarBucket(): Promise<void> {
    this.listo ??= (async () => {
      const cabeceras = { Authorization: `Bearer ${this.clave}`, apikey: this.clave, 'Content-Type': 'application/json' };
      const ajustes = { public: true, file_size_limit: MAX_BYTES_PUBLICO, allowed_mime_types: TIPOS_PUBLICOS };
      const creado = await fetch(`${this.baseUrl}/storage/v1/bucket`, {
        method: 'POST',
        headers: cabeceras,
        body: JSON.stringify({ id: this.bucket, name: this.bucket, ...ajustes }),
      });
      if (creado.ok) return;
      const detalle = (await creado.text().catch(() => '')).slice(0, 300);
      // Storage responde 409, o 400 «Duplicate» en algunas versiones, si ya existe.
      if (creado.status !== 409 && !/already exists|duplicate/i.test(detalle)) {
        this.listo = null;
        throw new Error(`Storage: no se pudo crear el bucket ${this.bucket} (HTTP ${creado.status}) ${detalle}`);
      }
      const ajustado = await fetch(`${this.baseUrl}/storage/v1/bucket/${this.bucket}`, {
        method: 'PUT',
        headers: cabeceras,
        body: JSON.stringify(ajustes),
      });
      if (!ajustado.ok) {
        this.listo = null;
        const d = (await ajustado.text().catch(() => '')).slice(0, 300);
        throw new Error(`Storage: no se pudo ajustar el bucket ${this.bucket} (HTTP ${ajustado.status}) ${d}`);
      }
    })();
    return this.listo;
  }

  override async subir(ruta: string, bytes: Buffer, tipo: string): Promise<void> {
    await this.asegurarBucket();
    await super.subir(ruta, bytes, tipo);
  }

  url(ruta: string): string {
    return `${this.baseUrl}/storage/v1/object/public/${this.bucket}/${ruta}`;
  }
}

class AlmacenPublicoLocal implements AlmacenPublico {
  readonly nombre = 'local' as const;
  constructor(readonly dir: string) {}

  private archivo(ruta: string): string {
    if (!RUTA_PUBLICA.test(ruta)) throw new Error('Ruta de archivo inválida');
    return path.join(this.dir, ruta);
  }

  async subir(ruta: string, bytes: Buffer): Promise<void> {
    const f = this.archivo(ruta);
    await mkdir(path.dirname(f), { recursive: true });
    await writeFile(f, bytes, { flag: 'wx' });
  }

  async borrar(rutas: string[]): Promise<void> {
    await Promise.all(rutas.map((r) => rm(this.archivo(r), { force: true })));
  }

  url(ruta: string): string {
    return `/api/publicos/${ruta}`;
  }

  /** Para la ruta `/api/publicos/*` (sólo desarrollo y pruebas). */
  async leer(ruta: string): Promise<Buffer | null> {
    if (!RUTA_PUBLICA.test(ruta)) return null;
    return readFile(this.archivo(ruta)).catch(() => null);
  }
}

let almacenPublico: AlmacenPublico | null | undefined;

/** El almacén de la página pública, o `null` si las imágenes no están configuradas. */
export function obtenerAlmacenPublico(): AlmacenPublico | null {
  if (almacenPublico !== undefined) return almacenPublico;
  if (config.SUPABASE_URL && config.SUPABASE_SERVICE_ROLE_KEY) {
    almacenPublico = new AlmacenPublicoSupabase(
      config.SUPABASE_URL.replace(/\/$/, ''),
      config.SUPABASE_SERVICE_ROLE_KEY,
      config.PAGINA_BUCKET,
    );
  } else if (process.env.NODE_ENV === 'production') {
    almacenPublico = null;
  } else {
    almacenPublico = new AlmacenPublicoLocal(path.join(config.FOTOS_DIR ?? path.join(tmpdir(), 'qlarity-fotos'), 'publico'));
  }
  return almacenPublico;
}

export function almacenPublicoLocal(): AlmacenPublicoLocal | null {
  const a = obtenerAlmacenPublico();
  return a instanceof AlmacenPublicoLocal ? a : null;
}

/** Para las pruebas. */
export function usarAlmacenPublico(a: AlmacenPublico | null | undefined): void {
  almacenPublico = a;
}
