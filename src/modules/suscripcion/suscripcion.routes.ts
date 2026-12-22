/**
 * Rutas de la mensualidad:
 *
 * - `/api/suscripcion/*`, con sesión: crear el pago, verificarlo al volver del
 *   checkout y ver el historial. Pagar es cosa del administrador.
 * - `/api/epayco/confirmacion`, sin sesión: la llama el servidor de ePayco. Lo
 *   que la protege es la firma (ver epayco.ts), no quién la llama. El lavadero
 *   se encuentra por la referencia del pago, igual que las páginas públicas
 *   por su slug (abrirContextoResolviendo).
 */
import express, { Router } from 'express';
import type { Request, Response } from 'express';
import { authenticate, authorize, requireTenant } from '../../shared/middleware/auth';
import { abrirContextoResolviendo } from '../../shared/middleware/rls';
import { validate } from '../../shared/middleware/validate';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import {
  cancelarCambio,
  crearCheckout,
  esquemaCheckout,
  esquemaProgramar,
  listarPagos,
  procesarConfirmacion,
  programarCambio,
  verificar,
  type DatosEpayco,
} from './suscripcion';
import { DIAS_PARA_RENOVAR, MESES_DE_ADELANTO, opciones, situacionDe } from './opciones';
import { elegirPlan, esquemaPlanElegido, esquemaTarjeta, estadoPagoAutomatico, inscribirTarjeta, quitarTarjeta } from './pagoAutomatico';

export const suscripcionRoutes = Router();
suscripcionRoutes.use(authenticate, requireTenant);

suscripcionRoutes.post(
  '/checkout',
  authorize('admin'),
  validate(esquemaCheckout),
  asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json(await crearCheckout(req));
  }),
);

// Qué se puede hacer con cada plan hoy (opciones.ts). El panel muestra esto.
suscripcionRoutes.get(
  '/opciones',
  asyncHandler(async (req: Request, res: Response) => {
    const s = await situacionDe(req.tenantId!);
    res.json({
      hoy: s.hoy,
      plan: s.plan,
      pagadoHasta: s.pagadoHasta,
      programado: s.programado,
      diasParaRenovar: DIAS_PARA_RENOVAR,
      mesesDeAdelanto: MESES_DE_ADELANTO,
      opciones: opciones(s),
    });
  }),
);

suscripcionRoutes.post(
  '/programar',
  authorize('admin'),
  validate(esquemaProgramar),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await programarCambio(req));
  }),
);

suscripcionRoutes.delete(
  '/programado',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    await cancelarCambio(req.tenantId!);
    res.status(204).end();
  }),
);

// Pago automático con tarjeta guardada (pagoAutomatico.ts).
suscripcionRoutes.get(
  '/pago-automatico',
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await estadoPagoAutomatico(req.tenantId!));
  }),
);

suscripcionRoutes.post(
  '/pago-automatico',
  authorize('admin'),
  validate(esquemaTarjeta),
  asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json(await inscribirTarjeta(req));
  }),
);

suscripcionRoutes.post(
  '/pago-automatico/plan',
  authorize('admin'),
  validate(esquemaPlanElegido),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await elegirPlan(req));
  }),
);

suscripcionRoutes.delete(
  '/pago-automatico',
  authorize('admin'),
  asyncHandler(async (req: Request, res: Response) => {
    await quitarTarjeta(req.tenantId!);
    res.status(204).end();
  }),
);

suscripcionRoutes.get(
  '/verificar',
  asyncHandler(async (req: Request, res: Response) => {
    res.json(
      await verificar(
        req.tenantId!,
        String(req.query.ref_payco ?? ''),
        req.query.referencia ? String(req.query.referencia) : undefined,
      ),
    );
  }),
);

suscripcionRoutes.get(
  '/pagos',
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await listarPagos(req.tenantId!));
  }),
);

export const confirmacionEpaycoRoutes = Router();

// ePayco manda la confirmación como formulario (POST) o en la URL (GET),
// según cómo esté configurada la cuenta: se aceptan las dos.
const datos = (req: Request): DatosEpayco => ({
  ...(req.query as DatosEpayco),
  ...((req.body ?? {}) as DatosEpayco),
});

const confirmar = [
  abrirContextoResolviendo(
    (req) => {
      const d = datos(req);
      const ref = String(d.x_id_invoice ?? d.x_extra1 ?? '').trim();
      return /^QL[0-9A-Z]{6,30}$/.test(ref) ? ref : null;
    },
    'SELECT tenant_id AS id FROM pagos_suscripcion WHERE referencia = $1',
    'Pago no encontrado',
  ),
  asyncHandler(async (req: Request, res: Response) => {
    // abrirContextoResolviendo dejó en req.tenantId el lavadero del pago.
    const r = await procesarConfirmacion(datos(req), req.tenantId!);
    // Firma o monto que no cuadran: 400 y nada cambia. Lo demás, 200, para que
    // ePayco no siga reintentando algo ya procesado.
    res.status(r.ignorado ? 400 : 200).json({ estado: r.estado, ...(r.ignorado ? { error: r.ignorado } : {}) });
  }),
];

confirmacionEpaycoRoutes.post(
  '/confirmacion',
  express.urlencoded({ extended: false, limit: '20kb' }),
  ...confirmar,
);
confirmacionEpaycoRoutes.get('/confirmacion', ...confirmar);
