/**
 * Cambios de plan y adelantos de la mensualidad (ver suscripcion/opciones.ts).
 *
 * - `tenants.plan_programado` / `plan_programado_desde`: bajar de plan no cobra
 *   nada y queda programado para cuando termina lo pagado.
 * - `pagos_suscripcion.tipo`: `mensualidad` (un mes, se suma al final de lo
 *   pagado) o `mejora` (la diferencia prorrateada para subir de plan ya, sin
 *   mover la fecha de vencimiento). `plan_anterior` es el plan que tenía al
 *   pagar la mejora: una reversión lo devuelve.
 *
 * Se puede correr las veces que se quiera.
 */
import 'dotenv/config';
import { pool } from './index';

export const MIGRACION_CAMBIO_PLAN = `
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS plan_programado VARCHAR(20) REFERENCES plans(id);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS plan_programado_desde DATE;
COMMENT ON COLUMN tenants.plan_programado IS
  'Plan al que pasa el lavadero en plan_programado_desde (bajar de plan se programa para el fin de lo pagado).';

ALTER TABLE pagos_suscripcion ADD COLUMN IF NOT EXISTS tipo VARCHAR(20) NOT NULL DEFAULT 'mensualidad';
ALTER TABLE pagos_suscripcion ADD COLUMN IF NOT EXISTS plan_anterior VARCHAR(20) REFERENCES plans(id);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_pagos_suscripcion_tipo') THEN
    ALTER TABLE pagos_suscripcion ADD CONSTRAINT chk_pagos_suscripcion_tipo CHECK (tipo IN ('mensualidad', 'mejora'));
  END IF;
END $$;
`;

async function migrate(): Promise<void> {
  console.log('🔄 Ejecutando migración de cambios de plan...');
  try {
    await pool.query(MIGRACION_CAMBIO_PLAN);
    console.log('✅ Migración completada');
    console.log('   📋 tenants.plan_programado, plan_programado_desde');
    console.log('   📋 pagos_suscripcion.tipo, plan_anterior');
  } catch (err) {
    console.error('❌ Error:', (err as Error).message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

if (require.main === module) migrate();
