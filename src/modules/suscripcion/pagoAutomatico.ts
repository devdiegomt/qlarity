/**
 * Pago automático de la mensualidad con una tarjeta guardada en ePayco.
 *
 * ## Inscribir la tarjeta
 *
 * El panel tokeniza la tarjeta en el navegador con una copia revisada de
 * epayco.min.js (frontend/public/vendor): el número va cifrado a ePayco y a
 * Qlarity sólo le llega el token. El servidor lo asocia a un cliente de ePayco
 * (`/token/customer`) y guarda el token cifrado, el customerId, la franquicia,
 * la máscara y los datos del titular (cifrados: ePayco los pide en cada cobro).
 * Hace falta la autorización explícita del administrador; queda quién y cuándo.
 *
 * ## Cobrar
 *
 * `cobrarRenovaciones` (tarea programada) cobra a cada lavadero con tarjeta
 * cuando le toca:
 *
 * - **con mensualidad**: desde el último día pagado (`pagado_hasta <= hoy`) y
 *   mientras no pase la gracia;
 * - **en prueba**: desde el día en que termina la prueba.
 *
 * ## Sólo se cobra el plan que el cliente eligió
 *
 * `plan_elegido` es el plan que el administrador escogió para esta tarjeta. Al
 * terminar la prueba se cobra ése, no el de la prueba (Estudio Pro). Con
 * mensualidad se cobra la renovación de opciones.ts, y sólo si es el plan
 * elegido. Sin plan elegido, o si no coinciden, **no se cobra nada** y el panel
 * pide elegir. Pagar un plan a mano, programar un cambio o cancelarlo también
 * es elegir: `anotarPlanElegido`.
 *
 * El precio es el del plan con su descuento. Un intento por día
 * como máximo; si falla, se reintenta a los 2 y a los 4 días (dentro de los 5
 * de gracia) y después se deja de intentar hasta que se pague a mano o se
 * cambie la tarjeta. El resultado definitivo llega por la confirmación firmada
 * de ePayco, igual que un pago del checkout; si ePayco ya dice cuál fue, se
 * consulta y se procesa enseguida.
 *
 * Cada pago se registra antes de llamar a ePayco y con la tarjeta bloqueada
 * (`FOR UPDATE SKIP LOCKED`): dos procesos a la vez no cobran dos veces.
 */
import type { Request } from 'express';
import { z } from 'zod';
import * as db from '../../shared/db';
import logger from '../../shared/utils/logger';
import { decrypt, encrypt } from '../../shared/utils/crypto';
import { AppError } from '../../shared/middleware/errorHandler';
import { DIAS_DE_GRACIA, hoyEn } from '../../shared/middleware/suscripcion';
import { getPlans } from '../../shared/middleware/planLimits';
import {
  ErrorSesionEpayco,
  cobrarConTarjeta,
  crearClienteConTarjeta,
  epaycoConfigurado,
  epaycoEnPruebas,
  llavePublica,
  montoDeVerificacion,
  quitarTarjetaDelCliente,
  tarjetaDelCliente,
  type Titular,
} from './epayco';
import { planDeRenovacion, situacionDe, sumarDias, type Situacion } from './opciones';
import { consultarEnEpayco, nuevaReferencia, urlApi, verificarQueCabe } from './suscripcion';

/** Días después del primer intento fallido en que se reintenta. */
export const REINTENTOS_DIAS = [2, 4];
export const MAX_INTENTOS = 1 + REINTENTOS_DIAS.length;
/** Días antes del cobro en que el panel lo avisa. */
export const DIAS_DE_AVISO = 3;

const autorizo = z.literal(true, { error: 'Falta tu autorización para el cobro automático' });
const plan = z
  .string({ error: 'Elige el plan que se va a cobrar' })
  .trim()
  .min(1, 'Elige el plan que se va a cobrar')
  .max(20);

/** Elegir (o cambiar) el plan de una tarjeta ya guardada. */
export const esquemaPlanElegido = z.object({ plan, autorizo });

export const esquemaTarjeta = z.object({
  plan,
  token: z.string().trim().min(5).max(80).regex(/^[0-9A-Za-z*_-]+$/),
  docType: z.enum(['CC', 'CE', 'NIT', 'PPN', 'TI', 'PEP', 'PPT']),
  docNumber: z.string().trim().regex(/^[0-9A-Za-z]{4,20}$/),
  nombre: z.string().trim().min(2).max(50),
  apellido: z.string().trim().min(2).max(50),
  email: z.string().trim().email().max(50),
  celular: z.string().trim().regex(/^3\d{9}$/, 'Celular de 10 dígitos que empiece por 3'),
  autorizo,
});

interface FilaTarjeta {
  tenant_id: string;
  customer_id: string;
  token_cifrado: string;
  franquicia: string | null;
  mascara: string | null;
  titular: string;
  datos_cifrados: string;
  autorizado_at: string;
  intentos: number;
  ultimo_intento: string | null;
  ultimo_error: string | null;
  plan_elegido: string | null;
}

const ultimos4 = (mascara: string | null): string | null => (mascara ? mascara.replace(/\D/g, '').slice(-4) || null : null);

/** Lo que el panel muestra del pago automático. */
export async function estadoPagoAutomatico(tenantId: string) {
  const { rows } = await db.query<FilaTarjeta>('SELECT * FROM tarjetas_suscripcion WHERE tenant_id = $1', [tenantId]);
  const t = rows[0];
  const s = await situacionDe(tenantId);
  const nombres = await getPlans();
  const base = {
    disponible: epaycoConfigurado(),
    llavePublica: llavePublica(),
    prueba: epaycoEnPruebas(),
    // Entre qué planes se elige, cuánto cuesta cada uno y cuándo se cobraría.
    planes: planesElegibles(s)
      .sort((a, b) => nombres[a].sort_order - nombres[b].sort_order)
      .map((id) => ({ id, nombre: nombres[id].name, monto: montoDeVerificacion(tenantId) ?? s.precios[id] })),
    fechaCobro: fechaDeCobro(s),
  };
  if (!t) return { ...base, activo: false as const };
  const plan = planACobrar(s, t.plan_elegido);
  const proximo = await proximoCobro(tenantId, s, t.plan_elegido);
  return {
    ...base,
    activo: true as const,
    franquicia: t.franquicia,
    ultimos4: ultimos4(t.mascara),
    titular: t.titular,
    autorizadoAt: t.autorizado_at,
    intentos: t.intentos,
    ultimoError: t.ultimo_error,
    detenido: t.intentos >= MAX_INTENTOS,
    /** Null: no ha elegido plan (o dejó de coincidir con el suyo) y no se cobra nada. */
    planElegido: plan,
    proximoCobro: proximo,
    diasDeAviso: DIAS_DE_AVISO,
  };
}

/** Con una mensualidad pagada, el plan de la renovación ya está decidido; si no, se elige. */
const tieneMensualidad = (s: Pick<Situacion, 'status' | 'pagadoHasta'>): boolean =>
  s.status === 'active' && s.pagadoHasta !== null;

/**
 * Los planes que se pueden escoger para el cobro automático. Con mensualidad,
 * sólo el que se renueva: cambiar de plan tiene sus reglas (opciones.ts) y se
 * hace desde «Planes».
 */
export function planesElegibles(s: Pick<Situacion, 'status' | 'pagadoHasta' | 'plan' | 'programado' | 'precios'>): string[] {
  const ofrecidos = Object.keys(s.precios);
  return tieneMensualidad(s) ? ofrecidos.filter((p) => p === planDeRenovacion(s)) : ofrecidos;
}

/** El plan que se le puede cobrar a la tarjeta, o null si el cliente no eligió ése. */
export function planACobrar(
  s: Pick<Situacion, 'status' | 'pagadoHasta' | 'plan' | 'programado' | 'precios'>,
  elegido: string | null | undefined,
): string | null {
  return elegido && planesElegibles(s).includes(elegido) ? elegido : null;
}

/** Desde qué día se cobra, según la situación de hoy. Null si no hay nada que cobrar. */
function fechaDeCobro(s: Awaited<ReturnType<typeof situacionDe>>): string | null {
  let fecha: string | null = null;
  if (s.status === 'active' && s.pagadoHasta) fecha = s.pagadoHasta;
  else if (s.status === 'trial' && s.tenant.trial_ends_at) fecha = hoyEn(s.tenant.timezone, new Date(s.tenant.trial_ends_at));
  if (!fecha) return null;
  if (fecha < sumarDias(s.hoy, -DIAS_DE_GRACIA)) return null; // venció hace rato: se paga a mano
  return fecha < s.hoy ? s.hoy : fecha;
}

/** Cuándo, cuánto y qué plan se cobraría. Null si no hay nada que cobrar. */
async function proximoCobro(
  tenantId: string,
  s: Awaited<ReturnType<typeof situacionDe>>,
  elegido: string | null | undefined,
): Promise<{ fecha: string; monto: number; plan: string; planNombre: string } | null> {
  const fecha = fechaDeCobro(s);
  const plan = planACobrar(s, elegido);
  if (!fecha || !plan) return null;
  const nombre = (await getPlans())[plan]?.name ?? plan;
  return { fecha, monto: montoDeVerificacion(tenantId) ?? s.precios[plan], plan, planNombre: nombre };
}

/** Rechaza un plan que no se puede escoger hoy, o en el que el lavadero no cabe. */
async function comprobarEleccion(tenantId: string, planId: string): Promise<void> {
  const s = await situacionDe(tenantId);
  if (!planesElegibles(s).includes(planId)) {
    throw new AppError(
      tieneMensualidad(s)
        ? 'El cobro automático renueva el plan que tienes. Para cambiar de plan, hazlo en «Planes».'
        : 'Ese plan no está disponible',
      409,
    );
  }
  // Renovar el plan que ya tiene no es un cambio: sólo se comprueba al escoger otro.
  if (!tieneMensualidad(s)) await verificarQueCabe(tenantId, (await getPlans())[planId]);
}

/** Escoger el plan de una tarjeta ya guardada: la autorización es nueva, y queda quién y cuándo. */
export async function elegirPlan(req: Request) {
  const { plan: planId } = req.body as z.infer<typeof esquemaPlanElegido>;
  await comprobarEleccion(req.tenantId!, planId);
  const { rowCount } = await db.query(
    `UPDATE tarjetas_suscripcion
        SET plan_elegido = $2, autorizado_at = NOW(), autorizado_por = $3, autorizado_ip = $4, updated_at = NOW()
      WHERE tenant_id = $1`,
    [req.tenantId, planId, req.user?.id ?? null, String(req.ip ?? '').slice(0, 64) || null],
  );
  if (!rowCount) throw new AppError('Primero guarda una tarjeta', 404);
  logger.info({ tenantId: req.tenantId, plan: planId }, 'Plan elegido para el pago automático');
  return estadoPagoAutomatico(req.tenantId!);
}

export async function inscribirTarjeta(req: Request) {
  if (!epaycoConfigurado()) throw new AppError('El pago en línea todavía no está disponible.', 503);
  const d = req.body as z.infer<typeof esquemaTarjeta>;
  const titular: Titular = {
    docType: d.docType,
    docNumber: d.docNumber,
    nombre: d.nombre,
    apellido: d.apellido,
    email: d.email,
    celular: d.celular,
  };

  // Antes de hablar con ePayco: si el plan no sirve, no queda una tarjeta guardada.
  await comprobarEleccion(req.tenantId!, d.plan);

  let customerId: string;
  let tarjeta;
  try {
    customerId = await crearClienteConTarjeta(d.token, titular);
    tarjeta = await tarjetaDelCliente(customerId);
  } catch (err) {
    logger.error({ err, tenantId: req.tenantId }, 'ePayco no guardó la tarjeta');
    throw new AppError('ePayco no pudo guardar la tarjeta. Revisa los datos e inténtalo de nuevo.', 502);
  }

  // Una tarjeta anterior se quita también en ePayco: no queda guardada de más.
  const { rows: antes } = await db.query<FilaTarjeta>('SELECT * FROM tarjetas_suscripcion WHERE tenant_id = $1', [req.tenantId]);
  if (antes[0]) await quitarEnEpayco(antes[0]);

  await db.query(
    `INSERT INTO tarjetas_suscripcion
       (tenant_id, customer_id, token_cifrado, franquicia, mascara, titular, datos_cifrados, autorizado_at, autorizado_por, autorizado_ip, plan_elegido)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), $8, $9, $10)
     ON CONFLICT (tenant_id) DO UPDATE SET
       customer_id = EXCLUDED.customer_id, token_cifrado = EXCLUDED.token_cifrado, franquicia = EXCLUDED.franquicia,
       mascara = EXCLUDED.mascara, titular = EXCLUDED.titular, datos_cifrados = EXCLUDED.datos_cifrados,
       autorizado_at = NOW(), autorizado_por = EXCLUDED.autorizado_por, autorizado_ip = EXCLUDED.autorizado_ip,
       plan_elegido = EXCLUDED.plan_elegido, intentos = 0, ultimo_intento = NULL, ultimo_error = NULL, updated_at = NOW()`,
    [
      req.tenantId,
      customerId,
      encrypt(d.token),
      tarjeta.franquicia,
      tarjeta.mascara,
      `${d.nombre} ${d.apellido}`.slice(0, 120),
      encrypt(JSON.stringify(titular)),
      req.user?.id ?? null,
      String(req.ip ?? '').slice(0, 64) || null,
      d.plan,
    ],
  );
  logger.info({ tenantId: req.tenantId, franquicia: tarjeta.franquicia }, 'Pago automático activado');
  return estadoPagoAutomatico(req.tenantId!);
}

async function quitarEnEpayco(t: FilaTarjeta): Promise<void> {
  try {
    await quitarTarjetaDelCliente(t.customer_id, { franquicia: t.franquicia, mascara: t.mascara });
  } catch (err) {
    // Sin el token en Qlarity nadie puede cobrar con ella: se sigue igual.
    logger.warn({ err, tenantId: t.tenant_id }, 'No se pudo quitar la tarjeta en ePayco');
  }
}

export async function quitarTarjeta(tenantId: string): Promise<void> {
  const { rows } = await db.query<FilaTarjeta>('DELETE FROM tarjetas_suscripcion WHERE tenant_id = $1 RETURNING *', [tenantId]);
  if (rows[0]) {
    await quitarEnEpayco(rows[0]);
    logger.info({ tenantId }, 'Pago automático desactivado');
  }
}

// ─── El cobro ───────────────────────────────────────────────────────────────

/** Si a este lavadero le toca un intento hoy (sin mirar la base: para probar las reglas). */
export function tocaIntento(
  t: { intentos: number; ultimo_intento: string | Date | null },
  ahora: Date = new Date(),
): boolean {
  if (t.intentos >= MAX_INTENTOS) return false;
  if (t.intentos === 0 || !t.ultimo_intento) return true;
  const espera = REINTENTOS_DIAS[t.intentos - 1] - (REINTENTOS_DIAS[t.intentos - 2] ?? 0);
  return ahora.getTime() - new Date(t.ultimo_intento).getTime() >= espera * 86_400_000 - 3_600_000;
}

/**
 * Intenta el cobro de un lavadero si le toca. Corre con el contexto del
 * lavadero abierto (o con bypass, desde la tarea programada).
 */
export async function cobrarSiToca(tenantId: string): Promise<'cobrado' | 'nada'> {
  const { rows: guardada } = await db.query<Pick<FilaTarjeta, 'plan_elegido'>>(
    'SELECT plan_elegido FROM tarjetas_suscripcion WHERE tenant_id = $1',
    [tenantId],
  );
  const s = await situacionDe(tenantId);
  const proximo = await proximoCobro(tenantId, s, guardada[0]?.plan_elegido);
  if (!proximo || proximo.fecha > s.hoy) return 'nada';

  const referencia = nuevaReferencia();
  let tarjeta: FilaTarjeta | undefined;
  await db.query('BEGIN');
  try {
    const { rows } = await db.query<FilaTarjeta>(
      'SELECT * FROM tarjetas_suscripcion WHERE tenant_id = $1 FOR UPDATE SKIP LOCKED',
      [tenantId],
    );
    tarjeta = rows[0];
    // Otro proceso lo tiene, no toca reintentar todavía, o un cobro anterior
    // sigue pendiente en ePayco (revisión antifraude, por ejemplo): mientras
    // no se resuelva no se intenta otro, para no cobrar dos veces el mes.
    const enCurso = await db.query(
      `SELECT 1 FROM pagos_suscripcion WHERE tenant_id = $1 AND automatico AND estado = 'pendiente'
          AND created_at > NOW() - INTERVAL '${DIAS_DE_GRACIA + 2} days'`,
      [tenantId],
    );
    // O escogió otro plan mientras se calculaba el cobro: se cobra en la próxima vuelta.
    if (!tarjeta || tarjeta.plan_elegido !== proximo.plan || !tocaIntento(tarjeta) || enCurso.rowCount) {
      await db.query('ROLLBACK');
      return 'nada';
    }
    await db.query(
      `INSERT INTO pagos_suscripcion (tenant_id, referencia, plan, tipo, monto, prueba, automatico)
       VALUES ($1, $2, $3, 'mensualidad', $4, $5, true)`,
      [tenantId, referencia, proximo.plan, proximo.monto, epaycoEnPruebas()],
    );
    await db.query(
      `UPDATE tarjetas_suscripcion SET intentos = intentos + 1, ultimo_intento = NOW(), updated_at = NOW() WHERE tenant_id = $1`,
      [tenantId],
    );
    await db.query('COMMIT');
  } catch (err) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw err;
  }

  const fallo = async (motivo: string) => {
    await db.query(
      `UPDATE pagos_suscripcion SET estado = 'rechazado', motivo = $3, updated_at = NOW()
        WHERE referencia = $1 AND tenant_id = $2 AND estado = 'pendiente'`,
      [referencia, tenantId, motivo.slice(0, 200)],
    );
    await db.query('UPDATE tarjetas_suscripcion SET ultimo_error = $2, updated_at = NOW() WHERE tenant_id = $1', [
      tenantId,
      motivo.slice(0, 200),
    ]);
    logger.warn({ tenantId, referencia, motivo }, 'El cobro automático no pasó');
  };

  try {
    const titular = JSON.parse(decrypt(tarjeta.datos_cifrados)!) as Titular;
    const r = await cobrarConTarjeta({
      value: proximo.monto,
      invoice: referencia,
      description: `Cobro automatico Qlarity ${proximo.planNombre}`,
      urlConfirmation: `${urlApi()}/api/epayco/confirmacion`,
      cardTokenId: decrypt(tarjeta.token_cifrado)!,
      customerId: tarjeta.customer_id,
      titular,
    });
    if (r.refPayco) {
      await db.query(
        `UPDATE pagos_suscripcion SET ref_payco = $3, updated_at = NOW() WHERE referencia = $1 AND tenant_id = $2`,
        [referencia, tenantId, r.refPayco.slice(0, 40)],
      );
    }
    if (r.estado === 'rechazado') {
      await fallo(r.motivo ?? 'Rechazado por ePayco');
    } else if (r.refPayco && r.estado === 'aceptado') {
      // Lo procesa con la firma de ePayco, no con lo que dijo esta respuesta.
      await consultarEnEpayco(tenantId, r.refPayco);
    }
    logger.info({ tenantId, referencia, estado: r.estado }, 'Cobro automático enviado a ePayco');
  } catch (err) {
    await fallo(err instanceof ErrorSesionEpayco ? err.message : 'No se pudo hablar con ePayco');
    logger.error({ err, tenantId, referencia }, 'Error en el cobro automático');
  }
  return 'cobrado';
}

/** La tarea programada: recorre los lavaderos con tarjeta (con bypass de RLS). */
export async function cobrarRenovaciones(): Promise<number> {
  if (!epaycoConfigurado()) return 0;
  const { rows } = await db.query<{ tenant_id: string }>(
    `SELECT t.tenant_id FROM tarjetas_suscripcion t JOIN tenants n ON n.id = t.tenant_id
      WHERE t.intentos < $1 AND n.subscription_status IN ('active', 'trial')`,
    [MAX_INTENTOS],
  );
  let cobrados = 0;
  for (const { tenant_id } of rows) {
    try {
      if ((await cobrarSiToca(tenant_id)) === 'cobrado') cobrados++;
    } catch (err) {
      logger.error({ err, tenantId: tenant_id }, 'Falló el cobro automático de un lavadero');
    }
  }
  return cobrados;
}
