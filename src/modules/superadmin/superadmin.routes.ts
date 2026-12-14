import { Router } from 'express';
import * as ctrl from './superadmin.controller';
import { authenticate, authorize } from '../../shared/middleware/auth';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { conBypassRls } from '../../shared/middleware/rls';
import { validate, validarUuid, schemas } from '../../shared/middleware/validate';
import { exigirDosPasosSuperadmin } from '../auth/dosPasos';

const router = Router();
router.use(authenticate, authorize('super_admin'));

// Ver todos los lavaderos es, literalmente, para lo que existe este módulo. Acá
// el control es `authorize('super_admin')`, no RLS.
router.use(conBypassRls('super admin: administra todos los tenants'));

// La cuenta que ve todos los lavaderos no entra sólo con contraseña: sin la
// verificación en dos pasos activa, nada de acá responde (403 2FA_REQUERIDA).
// Va después de conBypassRls porque consulta `users`. Ver auth/dosPasos.ts.
router.use(asyncHandler(exigirDosPasosSuperadmin));

router.get('/dashboard',              asyncHandler(ctrl.dashboard));
router.get('/tenants',                validate(schemas.queryListado, 'query'), asyncHandler(ctrl.listTenants));
router.get('/tenants/:id',            validarUuid('id'), asyncHandler(ctrl.getTenantDetail));
// Enlace de un solo uso para que una persona cree contraseña nueva: el
// superadministrador se lo manda por WhatsApp (ver auth/restablecer.ts).
router.post('/users/:id/enlace-restablecer', validarUuid('id'), asyncHandler(ctrl.enlaceRestablecer));
router.patch('/tenants/:id',          validarUuid('id'), asyncHandler(ctrl.updateTenant));
router.patch('/tenants/:id/plan',     validarUuid('id'), asyncHandler(ctrl.changePlan));
router.patch('/tenants/:id/toggle',   validarUuid('id'), asyncHandler(ctrl.toggleTenant));
router.get('/plans',                  asyncHandler(ctrl.listPlans));
router.put('/plans/:id',              asyncHandler(ctrl.updatePlan));

export default router;