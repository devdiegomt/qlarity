import * as primerosPasos from '../primeros-pasos/primeros-pasos';
import express, { Router } from 'express';
import * as pagina from '../pagina/pagina';
import * as tenantController from './tenant.controller';
import { exportar } from './exportar';
import { authenticate, authorize, requireTenant } from '../../shared/middleware/auth';
import { asyncHandler } from '../../shared/utils/asyncHandler';
import { validate, schemas } from '../../shared/middleware/validate';

const router = Router();
router.use(authenticate, requireTenant);

router.get('/me',           asyncHandler(tenantController.getCurrent));
router.patch('/me',         authorize('admin'), validate(schemas.tenantUpdate), asyncHandler(tenantController.updateCurrent));
router.get('/me/stats',     validate(schemas.queryListado, 'query'), asyncHandler(tenantController.getDayStats));
router.get('/me/operators', asyncHandler(tenantController.getOperators));
router.get('/me/primeros-pasos', asyncHandler(primerosPasos.estado));
router.post('/me/primeros-pasos', authorize('admin'), validate(primerosPasos.esquemaPaso), asyncHandler(primerosPasos.marcar));
router.get('/me/usage',     asyncHandler(tenantController.getUsage)); // bugfix: faltaba en el original
router.get('/me/exportar/:tipo', authorize('admin'), asyncHandler(exportar));

// La página pública del lavadero (ver modules/pagina/pagina.ts). La edita el
// administrador; express.raw va por encima del tope para que el exceso lo
// rechace el controlador con un mensaje claro.
router.get('/me/pagina', asyncHandler(pagina.ver));
router.patch('/me/pagina', authorize('admin'), validate(pagina.esquemaPagina), asyncHandler(pagina.actualizar));
router.post(
  '/me/pagina/imagen',
  authorize('admin'),
  // 16 MB por el video de portada; las imágenes tienen su propio tope (1,5 MB)
  // en el controlador.
  express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'], limit: '16mb' }),
  asyncHandler(pagina.subirImagen),
);
router.delete('/me/pagina/imagen', authorize('admin'), asyncHandler(pagina.borrarImagen));

export default router;