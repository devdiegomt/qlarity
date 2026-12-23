/**
 * El límite global de peticiones: por usuario cuando hay sesión, por IP cuando no.
 *
 * Era sólo por IP, y en producción la IP no es la del usuario. El servidor no
 * declara `trust proxy`, así que detrás del balanceador de Render `req.ip` es
 * la del balanceador: **la misma para todos**. Las 100 peticiones cada 15
 * minutos se repartían entre todos los que usaran el panel a la vez.
 *
 * Y el panel las gasta solo: el Tablero se refresca cada 30 segundos. Dos
 * tablets con el Tablero abierto ya pasan de 100 en 15 minutos, y a partir de
 * ahí todos —también quien está entrando— reciben «Demasiadas solicitudes».
 *
 * Es el mismo error que ya tuvo `wa-bridge` (ver wa-bridge-limite.test.ts):
 * una cuota que parece individual y la comparte todo el mundo.
 *
 * ## Por qué por usuario y no arreglando la IP
 *
 * `trust proxy` haría que `req.ip` saliera de `X-Forwarded-For`, pero cuántos
 * saltos hay que confiar depende de lo que haya delante —Render solo, Render
 * detrás de Vercel—, y con un número mal puesto cualquiera elige su IP
 * escribiendo esa cabecera. El usuario del token, en cambio, no depende de la
 * infraestructura: el token va firmado.
 *
 * Por eso **se verifica la firma**. Leer el `sub` sin verificar dejaría a
 * cualquiera inventarse un token para gastar la cuota de otro usuario, o para
 * tener una cuota nueva en cada petición. Un token que no verifica cuenta por
 * IP, como si no hubiera token.
 *
 * Lo que sigue compartido: las peticiones sin sesión —login, refresh, salud—.
 * Son pocas: un login por persona y un refresh cada 15 minutos. El login
 * además tiene su propio límite por email (auth.routes.ts).
 */
import jwt from 'jsonwebtoken';
import rateLimit, { ipKeyGenerator, type RateLimitRequestHandler } from 'express-rate-limit';
import type { Request } from 'express';
import { config } from '../../config';
import type { JwtPayload } from '../../types/api';

/** La clave con la que se cuenta una petición. Exportada para las pruebas. */
export function claveDelLimite(req: Request): string {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    try {
      const payload = jwt.verify(header.slice(7), config.JWT_SECRET) as JwtPayload;
      if (payload.sub) return `usuario:${payload.sub}`;
    } catch {
      // Firma inválida o token vencido: cuenta por IP. Un token vencido igual
      // va a recibir un 401 más adelante; acá sólo importa no darle cuota propia.
    }
  }
  // Con IPv6 cada conexión tiene miles de direcciones de su mismo bloque: se
  // cuenta por el bloque (/56), no por la dirección, o rotarlas se saltaría el
  // límite. Lo que la operadora móvil le da a un celular es un bloque así.
  return req.ip ? `ip:${ipKeyGenerator(req.ip)}` : 'ip:desconocida';
}

/**
 * `max` es para las peticiones sin sesión (por IP); `maxUsuario`, para cada
 * usuario con sesión. Eran el mismo número —100 cada 15 minutos— y un panel en
 * uso lo agota solo: el Tablero abierto consulta cada 30 segundos (30 en 15
 * minutos), entrar a Inicio son 5 y al Tablero 3. Con el tablero en una tablet
 * y el celular navegando con la misma cuenta, salía «Demasiadas solicitudes» a
 * los pocos minutos (diciembre de 2026). Un usuario con sesión es alguien que
 * entró con su contraseña: merece un cupo de uso normal. El abuso anónimo
 * —donde están los ataques— sigue con el cupo chico.
 */
export function crearLimiteGlobal(opciones: { windowMs: number; max: number; maxUsuario?: number }): RateLimitRequestHandler {
  // Con sesión nunca menos que sin sesión: si alguien sube RATE_LIMIT_MAX (las
  // pruebas lo ponen en 100000), el cupo de los usuarios no puede quedar abajo.
  const maxUsuario = Math.max(opciones.maxUsuario ?? opciones.max, opciones.max);
  return rateLimit({
    windowMs: opciones.windowMs,
    max: (req: Request) => (claveDelLimite(req).startsWith('usuario:') ? maxUsuario : opciones.max),
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: claveDelLimite,
    message: {
      error: 'Demasiadas solicitudes. Intenta de nuevo en unos minutos.',
    },
  });
}

/**
 * El slug del lavadero de una ruta pública (`/lavaderos/:slug/...`), relativo a
 * donde se monta el limitador (`/api/publico`).
 */
function slugDe(path: string): string {
  return /^\/lavaderos\/([a-z0-9-]{1,80})(?:\/|$)/i.exec(path)?.[1]?.toLowerCase() ?? '-';
}

/** La clave de una petición pública: por lavadero, y dentro de él por IP. */
export function claveDelLimitePublico(req: Request): string {
  return `publico:${slugDe(req.path)}|${claveDelLimite(req)}`;
}

/**
 * Límite de las rutas públicas (aviso de privacidad y página de reservas),
 * **aparte del global**.
 *
 * Cuando `req.ip` era la del balanceador (brecha #7, cerrada a medias en
 * diciembre de 2026: ver shared/http/ipCliente.ts), la cuota anónima la
 * compartía todo internet. Con las páginas públicas en el mismo balde, cien
 * peticiones a una página de reservas —un bot, o alguien recargando a
 * propósito— dejaban **sin poder iniciar sesión a todos los lavaderos**. Se
 * comprobó contra el servidor: 100 GET a la página y el login siguiente dio 429.
 *
 * Separadas, lo peor que logra quien martille la página de un lavadero es
 * frenar **esa** página por 15 minutos: el panel y las páginas de los demás
 * lavaderos siguen. Cuando se cierre la brecha #7 la clave pasa a ser por
 * persona de verdad, sin tocar esto.
 */
export function crearLimitePublico(opciones: { windowMs: number; max: number }): RateLimitRequestHandler {
  return rateLimit({
    windowMs: opciones.windowMs,
    max: opciones.max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: claveDelLimitePublico,
    message: {
      error: 'Hay demasiadas solicitudes a esta página. Intenta de nuevo en unos minutos.',
    },
  });
}
