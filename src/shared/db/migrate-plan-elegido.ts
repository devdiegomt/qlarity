/**
 * El plan que el cliente eligió para el pago automático (ver
 * suscripcion/pagoAutomatico.ts).
 *
 * `tarjetas_suscripcion.plan_elegido`: el único plan que se le puede cobrar a
 * esa tarjeta. NULL es «guardó la tarjeta y no eligió»: no se le cobra nada
 * hasta que elija. La prueba corre con Estudio Pro, y antes ese era el plan que
 * se cobraba al terminar aunque nadie lo hubiera elegido.
 *
 * ## Las tarjetas que ya estaban
 *
 * Al crear la columna, y sólo entonces, se anota el plan de quienes sí lo
 * eligieron: tienen un cambio programado, o pagaron a mano el plan que tienen.
 * Las demás quedan en NULL, también las que ya tuvieron un cobro automático:
 * ese cobro no prueba que lo eligieran.
 *
 * Se puede correr las veces que se quiera. Va antes de desplegar el código que
 * la usa: sin la columna, confirmar un pago falla.
 */
import 'dotenv/config';
import { pool } from './index';

export const MIGRACION_PLAN_ELEGIDO = `
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'tarjetas_suscripcion' AND column_name = 'plan_elegido') THEN
    ALTER TABLE tarjetas_suscripcion ADD COLUMN plan_elegido VARCHAR(20) REFERENCES plans(id);
    -- Recorre todos los lavaderos: sin esto, RLS no muestra ninguna fila.
    PERFORM set_config('app.bypass_rls', 'on', true);
    UPDATE tarjetas_suscripcion t
       SET plan_elegido = COALESCE(n.plan_programado, n.plan)
      FROM tenants n
     WHERE n.id = t.tenant_id
       AND (n.plan_programado IS NOT NULL
            OR EXISTS (SELECT 1 FROM pagos_suscripcion p
                        WHERE p.tenant_id = n.id AND p.estado = 'aceptado' AND NOT p.automatico AND p.plan = n.plan));
    PERFORM set_config('app.bypass_rls', '', true);
  END IF;
END $$;
COMMENT ON COLUMN tarjetas_suscripcion.plan_elegido IS
  'El plan que el administrador eligió para el cobro automático. NULL: no ha elegido y no se le cobra.';
`;

async function migrate(): Promise<void> {
  console.log('🔄 Ejecutando migración del plan elegido para el pago automático...');
  try {
    await pool.query(MIGRACION_PLAN_ELEGIDO);
    console.log('✅ Migración completada');
    console.log('   📋 tarjetas_suscripcion.plan_elegido');
  } catch (err) {
    console.error('❌ Error:', (err as Error).message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

if (require.main === module) migrate();
