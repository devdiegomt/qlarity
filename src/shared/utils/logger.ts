/**
 * Logger estructurado con Pino.
 *
 * PATRÓN DE EXPORT: usa `export =` (CommonJS puro) para que los archivos
 * JS que aún no se han migrado puedan seguir haciendo:
 *   const logger = require('../../shared/utils/logger');
 *   logger.info(...);
 *   const { httpLogger } = require('../../shared/utils/logger');
 *
 * Archivos TS nuevos usan:
 *   import logger from '../../shared/utils/logger';   // esModuleInterop
 *   import { httpLogger } from '../../shared/utils/logger';
 *
 * Datos sensibles redactados automáticamente.
 */

import pino, { type Logger } from 'pino';
import type { Request, Response, NextFunction, RequestHandler } from 'express';

const isDev = process.env.NODE_ENV !== 'production';

const logger: Logger = pino({
  level: process.env.LOG_LEVEL ?? (isDev ? 'debug' : 'info'),

  ...(isDev
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'HH:MM:ss',
            ignore: 'pid,hostname',
          },
        },
      }
    : {}),

  // Redactar datos sensibles automáticamente en todos los logs
  redact: {
    paths: [
      'req.headers.authorization',
      'password',
      'password_hash',
      'token',
      'refreshToken',
      'billing_api_key',
    ],
    censor: '[REDACTED]',
  },

  serializers: {
    req: (req: Request) => ({
      method: req.method,
      url: urlParaLog(req.url),
      tenantId: req.tenantId,
      userId: req.user?.id,
    }),
    err: pino.stdSerializers.err,
  },
});

/**
 * Parámetros de la URL cuyo valor sí va al log. El resto se anota como «…»:
 * el nombre del parámetro queda (sirve para depurar), el valor no.
 *
 * Por qué una lista de los que **sí** y no de los que no: ePayco manda la
 * confirmación del pago con todo en la URL —nombre, cédula, correo, teléfono,
 * dirección, IP y parte de la tarjeta del cliente— y quedaba entera en los
 * logs de Render (visto el 9 de diciembre de 2026). La búsqueda de clientes
 * también lleva nombres y teléfonos. Un parámetro nuevo queda tapado hasta que
 * alguien decida que es inofensivo (Ley 1581: minimizar los datos personales).
 */
const PARAMETROS_VISIBLES = new Set([
  'page', 'limit', 'offset', 'sort', 'order', 'tab', 'view', 'status', 'estado',
  'date', 'fecha', 'from', 'to', 'desde', 'hasta', 'periodo', 'mes', 'semana', 'dia',
  'plan', 'tipo', 'ref_payco', 'referencia',
  'x_ref_payco', 'x_id_invoice', 'x_id_factura', 'x_cod_response', 'x_response', 'x_test_request',
]);

/** La URL para el log: la ruta completa, y de la consulta sólo los valores de PARAMETROS_VISIBLES. */
function urlParaLog(url: string): string {
  const i = url.indexOf('?');
  if (i === -1) return url;
  const consulta = new URLSearchParams(url.slice(i + 1));
  const partes: string[] = [];
  for (const [clave, valor] of consulta) {
    partes.push(PARAMETROS_VISIBLES.has(clave) ? `${clave}=${valor.slice(0, 60)}` : `${clave}=…`);
  }
  return `${url.slice(0, i)}?${partes.join('&')}`;
}

/**
 * Middleware HTTP para Express.
 * Loguea cada request con método, URL, status code, duración,
 * tenantId y userId. Añade el header `X-Request-Id` a la response.
 */
function httpLogger(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const start = Date.now();

    // Request ID para trazar errores en producción
    const requestId =
      (req.headers['x-request-id'] as string | undefined) ??
      `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

    (req as Request & { id?: string }).id = requestId;
    res.setHeader('X-Request-Id', requestId);

    res.on('finish', () => {
      const ms = Date.now() - start;
      const data = {
        requestId,
        method: req.method,
        url: urlParaLog(req.originalUrl),
        status: res.statusCode,
        ms,
        tenantId: req.tenantId ?? null,
        userId: req.user?.id ?? null,
      };

      if (res.statusCode >= 500) {
        logger.error(data, 'Server error');
      } else if (res.statusCode >= 400) {
        logger.warn(data, 'Client error');
      } else if (ms > 1_000) {
        logger.warn(data, 'Slow request');
      } else if (!isDev || req.originalUrl !== '/api/health') {
        // En dev, suprimir health checks para no llenar el terminal
        logger.info(data, 'Request');
      }
    });

    next();
  };
}

// ─── Exportación compatible con CommonJS ──────────────────────────────────────
// `export =` compila a `module.exports = ...`, que es lo que esperan los
// archivos JS que aún hacen `const logger = require('./logger')`.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LoggerWithHttp = Logger & { httpLogger: () => RequestHandler; urlParaLog: (url: string) => string };
const exportObj = logger as LoggerWithHttp;
exportObj.httpLogger = httpLogger;
exportObj.urlParaLog = urlParaLog;

export = exportObj;