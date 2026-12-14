import type { Request } from 'express';

/**
 * Un parámetro de la ruta (`/:id`), como texto.
 *
 * En los tipos de express 5 un parámetro puede ser una lista: es lo que da una
 * ruta con comodín (`/*resto`). Ninguna ruta de Qlarity usa comodines, así que
 * siempre es texto; esto lo dice en un solo lugar en vez de forzar el tipo en
 * cada controlador. Ausente → ''.
 */
export function param(req: Request, nombre: string): string {
  const v = req.params[nombre];
  return Array.isArray(v) ? v.join('/') : (v ?? '');
}
