/**
 * Foto de perfil del vehículo: una sola por carro, para reconocerlo al llegar.
 *
 *   GET    /api/vehicles/:id/foto   { url } firmada, o { url: null }
 *   PUT    /api/vehicles/:id/foto   la reemplaza (cuerpo: la imagen)
 *   DELETE /api/vehicles/:id/foto
 *
 * Mismas reglas que las fotos de recepción (modules/appointments/fotos.ts):
 * hasta 1,5 MB, tipo comprobado por los primeros bytes, cada consulta con su
 * tenant_id. A diferencia de ellas no vence a los 90 días: dura lo que el
 * vehículo, y se borra con la supresión del cliente (retencion.ts).
 */
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';
import * as db from '../../shared/db';
import { AppError } from '../../shared/middleware/errorHandler';
import logger from '../../shared/utils/logger';
import { obtenerAlmacen } from '../../shared/storage/fotos';
import { MAX_BYTES_FOTO, exigirAlmacen, tipoDeImagen } from '../appointments/fotos';

const SEGUNDOS_ENLACE = 15 * 60;

async function vehiculo(req: Request): Promise<{ foto_path: string | null }> {
  const { rows } = await db.query<{ foto_path: string | null }>(
    'SELECT foto_path FROM vehicles WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL',
    [req.params.id, req.tenantId],
  );
  if (!rows[0]) throw new AppError('Vehículo no encontrado', 404);
  return rows[0];
}

export async function obtener(req: Request, res: Response): Promise<void> {
  const v = await vehiculo(req);
  if (!v.foto_path) {
    res.json({ url: null });
    return;
  }
  res.json({ url: await exigirAlmacen().urlFirmada(v.foto_path, SEGUNDOS_ENLACE) });
}

export async function subir(req: Request, res: Response): Promise<void> {
  const v = await vehiculo(req);
  const almacen = exigirAlmacen();

  const cuerpo = req.body as unknown;
  if (!Buffer.isBuffer(cuerpo) || cuerpo.length === 0) throw new AppError('Manda la foto como imagen (JPEG, PNG o WebP)', 400);
  if (cuerpo.length > MAX_BYTES_FOTO) throw new AppError('La foto es demasiado grande', 413);
  const imagen = tipoDeImagen(cuerpo);
  if (!imagen) throw new AppError('El archivo no es una imagen JPEG, PNG o WebP', 400);

  // Misma forma que las de recepción (<lavadero>/<id>/<uuid>), la única que el
  // almacén sirve. No se cruzan con ellas: la purga de 90 días va por la tabla
  // appointment_photos, no por la ruta.
  const ruta = `${req.tenantId}/${req.params.id}/${randomUUID()}.${imagen.ext}`;
  await almacen.subir(ruta, cuerpo, imagen.tipo);
  try {
    await db.query(
      'UPDATE vehicles SET foto_path = $1, foto_at = NOW(), updated_at = NOW() WHERE id = $2 AND tenant_id = $3',
      [ruta, req.params.id, req.tenantId],
    );
  } catch (err) {
    await almacen.borrar([ruta]).catch((e: unknown) => logger.error({ err: e, ruta }, 'No se pudo borrar una foto huérfana'));
    throw err;
  }
  // La anterior ya no la usa nadie.
  if (v.foto_path) {
    await almacen.borrar([v.foto_path]).catch((e: unknown) => logger.warn({ err: e }, 'No se pudo borrar la foto anterior del vehículo'));
  }
  res.status(201).json({ url: await almacen.urlFirmada(ruta, SEGUNDOS_ENLACE) });
}

export async function borrar(req: Request, res: Response): Promise<void> {
  const v = await vehiculo(req);
  if (v.foto_path) {
    await exigirAlmacen().borrar([v.foto_path]);
    await db.query(
      'UPDATE vehicles SET foto_path = NULL, foto_at = NULL, updated_at = NOW() WHERE id = $1 AND tenant_id = $2',
      [req.params.id, req.tenantId],
    );
  }
  res.status(204).end();
}

/** Borra la foto de un vehículo (al eliminarlo). Un fallo de Storage no frena la eliminación. */
export async function borrarFotoDeVehiculo(tenantId: string, vehicleId: string, ruta: string): Promise<void> {
  const almacen = obtenerAlmacen();
  if (!almacen) return;
  try {
    await almacen.borrar([ruta]);
    await db.query('UPDATE vehicles SET foto_path = NULL, foto_at = NULL WHERE id = $1 AND tenant_id = $2', [vehicleId, tenantId]);
  } catch (err) {
    logger.warn({ err, vehicleId }, 'No se pudo borrar la foto del vehículo eliminado');
  }
}
