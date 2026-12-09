/**
 * Pago automático de la mensualidad con tarjeta guardada (ver
 * suscripcion/pagoAutomatico.ts).
 *
 * - `tarjetas_suscripcion`: una por lavadero. De la tarjeta sólo se guarda lo
 *   que da ePayco: el token (cifrado), el customerId, la franquicia y la
 *   máscara. El número nunca pasa por Qlarity. También quién autorizó el cobro
 *   automático y cuándo, y los intentos de cobro del periodo.
 * - `pagos_suscripcion.automatico`: el pago lo hizo el cobro automático.
 *
 * Tiene tenant_id: `db:migrate-rls` le pone su política. Se puede correr las
 * veces que se quiera.
 */
import 'dotenv/config';
import { pool } from './index';

export const MIGRACION_PAGO_AUTOMATICO = `
CREATE TABLE IF NOT EXISTS tarjetas_suscripcion (
  tenant_id        UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id      VARCHAR(60) NOT NULL,
  token_cifrado    TEXT NOT NULL,
  franquicia       VARCHAR(30),
  mascara          VARCHAR(40),
  titular          VARCHAR(120) NOT NULL,
  datos_cifrados   TEXT NOT NULL,
  autorizado_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  autorizado_por   UUID REFERENCES users(id) ON DELETE SET NULL,
  autorizado_ip    VARCHAR(64),
  intentos         SMALLINT NOT NULL DEFAULT 0,
  ultimo_intento   TIMESTAMPTZ,
  ultimo_error     VARCHAR(200),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE tarjetas_suscripcion IS
  'Tarjeta guardada en ePayco para el cobro automático de la mensualidad. Sin el número: token cifrado, customerId, franquicia y máscara.';
COMMENT ON COLUMN tarjetas_suscripcion.datos_cifrados IS
  'Documento, nombre, apellido, correo y celular del titular (JSON cifrado): ePayco los pide en cada cobro.';

ALTER TABLE pagos_suscripcion ADD COLUMN IF NOT EXISTS automatico BOOLEAN NOT NULL DEFAULT false;
`;

async function migrate(): Promise<void> {
  console.log('🔄 Ejecutando migración del pago automático...');
  try {
    await pool.query(MIGRACION_PAGO_AUTOMATICO);
    console.log('✅ Migración completada');
    console.log('   📋 tarjetas_suscripcion (corre db:migrate-rls después)');
    console.log('   📋 pagos_suscripcion.automatico');
  } catch (err) {
    console.error('❌ Error:', (err as Error).message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

if (require.main === module) migrate();
