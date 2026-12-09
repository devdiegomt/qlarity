/**
 * Qué puede hacer un lavadero con cada plan: pagar, renovar, adelantar,
 * subir, bajar o mantener. El panel muestra lo que dice esto, y crear un pago
 * o programar un cambio vuelve a preguntarlo: el navegador no decide nada.
 *
 * ## Las reglas
 *
 * **Sin un periodo pagado vigente** (prueba, prueba vencida, mensualidad
 * vencida o en gracia, activado a mano sin fecha): cualquier plan se paga
 * por un mes (`pagar_mes`). Durante la prueba el mes empieza cuando termina la
 * prueba: pagar antes no hace perder días gratis.
 *
 * **Con un periodo pagado vigente:**
 *
 * - El plan actual se **renueva** en los últimos `DIAS_PARA_RENOVAR` días
 *   (`renovar`). Antes se puede **adelantar** un mes hasta tener
 *   `MESES_DE_ADELANTO` meses pagados por delante (`adelantar`); más, no
 *   (`tope`), para no acumular pagos que haya que devolver si cambian los
 *   precios.
 * - Un plan **más caro** se toma ya (`mejorar`): se cobra la diferencia por
 *   los días que faltan y la fecha de vencimiento no cambia.
 * - Un plan **más barato** no cobra nada y queda **programado** para el día
 *   siguiente al último pagado (`programar`). Hasta entonces sigue con el plan
 *   que pagó. Con un cambio programado, ese plan es el que se renueva, y el
 *   plan actual ofrece **mantenerse** (`mantener`: cancelar el cambio).
 *
 * ## Para la renovación automática
 *
 * Cuando ePayco explique el incidente de sus scripts y se cobre la tarjeta
 * guardada, el cobro de cada mes será la opción `renovar` de este archivo: el
 * plan que se renueva (`planDeRenovacion`, que ya tiene en cuenta un cambio
 * programado) y su precio. No hace falta otra regla.
 */
import * as db from '../../shared/db';
import { getPlans } from '../../shared/middleware/planLimits';
import { COLUMNAS_SUSCRIPCION, hoyEn, precioConDescuento, type FilaSuscripcion } from '../../shared/middleware/suscripcion';

export const DIAS_PARA_RENOVAR = 7;
export const MESES_DE_ADELANTO = 3;
/** Lo menos que se cobra por subir de plan: un cobro de centavos no vale la comisión. */
export const MINIMO_MEJORA = 1_000;

export type Accion =
  | 'pagar_mes'
  | 'renovar'
  | 'adelantar'
  | 'tope'
  | 'mejorar'
  | 'programar'
  | 'programado'
  | 'mantener';

/** Las acciones que crean un pago. */
export const ACCIONES_CON_PAGO: ReadonlySet<Accion> = new Set(['pagar_mes', 'renovar', 'adelantar', 'mejorar']);

export interface Opcion {
  plan: string;
  accion: Accion;
  /** En pesos. Null cuando no se cobra nada. */
  monto: number | null;
  /** Días que cubre la diferencia (sólo `mejorar`). */
  dias?: number;
  /** Desde cuándo rige el cambio (`programar`, `programado`). */
  desde?: string;
  /** Hasta cuándo quedaría pagado (`renovar`, `adelantar`). */
  hastaQuedaria?: string;
}

export interface Situacion {
  hoy: string;
  status: string;
  plan: string;
  pagadoHasta: string | null;
  programado: { plan: string; desde: string } | null;
  /** Precio mensual en pesos de cada plan ofrecido, con el descuento del lavadero. */
  precios: Record<string, number>;
}

const DIA_MS = 86_400_000;
const diasEntre = (desde: string, hasta: string): number =>
  Math.round((Date.parse(hasta + 'T00:00:00Z') - Date.parse(desde + 'T00:00:00Z')) / DIA_MS);

export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(fecha + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Un mes después, como lo cuenta PostgreSQL (31 de enero + 1 mes = 28 o 29 de febrero). */
export function sumarMes(fecha: string, meses = 1): string {
  const [a, m, d] = fecha.split('-').map(Number);
  const destino = new Date(Date.UTC(a, m - 1 + meses, 1));
  const ultimo = new Date(Date.UTC(destino.getUTCFullYear(), destino.getUTCMonth() + 1, 0)).getUTCDate();
  destino.setUTCDate(Math.min(d, ultimo));
  return destino.toISOString().slice(0, 10);
}

/** Si tiene un periodo pagado que todavía no termina. */
export const periodoVigente = (s: Pick<Situacion, 'status' | 'pagadoHasta' | 'hoy'>): boolean =>
  s.status === 'active' && s.pagadoHasta !== null && s.pagadoHasta >= s.hoy;

/** El plan que se cobra al renovar: el programado si hay un cambio, si no el actual. */
export const planDeRenovacion = (s: Pick<Situacion, 'plan' | 'programado'>): string => s.programado?.plan ?? s.plan;

export function opciones(s: Situacion): Opcion[] {
  return Object.keys(s.precios).map((plan) => opcionPara(s, plan));
}

export function opcionPara(s: Situacion, plan: string): Opcion {
  const precio = s.precios[plan];
  if (!periodoVigente(s)) return { plan, accion: 'pagar_mes', monto: precio };

  const pagadoHasta = s.pagadoHasta!;
  const diasQueQuedan = diasEntre(s.hoy, pagadoHasta) + 1;
  const siguiente = sumarDias(pagadoHasta, 1);
  const renovacion = planDeRenovacion(s);

  // El plan que se renueva: el actual, o el programado si hay un cambio.
  if (plan === renovacion) {
    if (diasQueQuedan <= DIAS_PARA_RENOVAR) {
      return { plan, accion: 'renovar', monto: precio, hastaQuedaria: sumarDias(sumarMes(siguiente), -1) };
    }
    if (s.programado) return { plan, accion: 'programado', monto: null, desde: s.programado.desde };
    if (pagadoHasta < sumarMes(s.hoy, MESES_DE_ADELANTO)) {
      return { plan, accion: 'adelantar', monto: precio, hastaQuedaria: sumarDias(sumarMes(siguiente), -1) };
    }
    return { plan, accion: 'tope', monto: null };
  }

  // Con un cambio programado, el plan actual puede quedarse.
  if (plan === s.plan) return { plan, accion: 'mantener', monto: null };

  const actual = s.precios[s.plan];
  if (actual === undefined || precio > actual) {
    // Un plan que ya no se ofrece no tiene precio con qué comparar: se paga el mes.
    if (actual === undefined) return { plan, accion: 'pagar_mes', monto: precio };
    const diferencia = Math.round(((precio - actual) * diasQueQuedan) / 30);
    return { plan, accion: 'mejorar', monto: Math.max(MINIMO_MEJORA, diferencia), dias: diasQueQuedan };
  }
  return { plan, accion: 'programar', monto: null, desde: siguiente };
}

// ─── Con la base ────────────────────────────────────────────────────────────

interface FilaTenant extends FilaSuscripcion {
  plan: string;
  plan_programado: string | null;
  plan_programado_desde: string | null;
}

/**
 * Aplica los cambios de plan programados cuyo día ya llegó. Con `tenantId`,
 * sólo el de ese lavadero (al mirar sus opciones o pagar); sin él, todos (la
 * tarea programada, con bypass de RLS).
 */
export async function aplicarCambiosProgramados(tenantId?: string): Promise<number> {
  const { rowCount } = await db.query(
    `UPDATE tenants
        SET plan = plan_programado, plan_programado = NULL, plan_programado_desde = NULL
      WHERE plan_programado IS NOT NULL
        AND plan_programado_desde <= (NOW() AT TIME ZONE COALESCE(timezone, 'America/Bogota'))::date
        ${tenantId ? 'AND id = $1' : ''}`,
    tenantId ? [tenantId] : [],
  );
  return rowCount ?? 0;
}

export async function situacionDe(tenantId: string): Promise<Situacion & { tenant: FilaTenant & { name: string; email: string | null } }> {
  await aplicarCambiosProgramados(tenantId);
  const { rows } = await db.query<FilaTenant & { name: string; email: string | null }>(
    `SELECT name, email, plan, plan_programado, to_char(plan_programado_desde, 'YYYY-MM-DD') AS plan_programado_desde,
            ${COLUMNAS_SUSCRIPCION}
       FROM tenants WHERE id = $1`,
    [tenantId],
  );
  const t = rows[0];
  const planes = await getPlans();
  const precios: Record<string, number> = {};
  for (const p of Object.values(planes)) {
    if (p.is_active && p.price_monthly > 0) precios[p.id] = Math.round(precioConDescuento(p.price_monthly, t) / 100);
  }
  return {
    tenant: t,
    hoy: hoyEn(t.timezone),
    status: t.subscription_status,
    plan: t.plan,
    pagadoHasta: t.pagado_hasta ? String(t.pagado_hasta).slice(0, 10) : null,
    programado: t.plan_programado && t.plan_programado_desde ? { plan: t.plan_programado, desde: t.plan_programado_desde } : null,
    precios,
  };
}
