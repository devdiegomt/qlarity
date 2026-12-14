/**
 * Verificación en dos pasos (TOTP) — ver modules/auth/dosPasos.ts.
 *
 * Columnas en `users`, que ya tiene sus políticas de RLS: no hace falta tocar
 * migrate-rls. Se puede correr las veces que se quiera.
 *
 * - `totp_secreto`: la semilla de la app autenticadora, **cifrada** con
 *   ENCRYPTION_KEY. Existe desde que la persona escanea el QR; sólo cuenta
 *   cuando `totp_activo` es true (antes de confirmar con un código, es una
 *   configuración a medio hacer).
 * - `totp_ultimo_paso`: el último intervalo de 30 s ya usado. Un código no
 *   sirve dos veces, aunque siga vigente.
 * - `totp_respaldo`: los hashes SHA-256 de los códigos de respaldo que quedan.
 * - `totp_fallos` / `totp_bloqueado_hasta`: cinco códigos equivocados bloquean
 *   el segundo paso 15 minutos.
 */
import 'dotenv/config';
import { pool } from './index';

export const MIGRACION_DOS_PASOS = `
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secreto         TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_activo          BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_activado_at     TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_ultimo_paso     BIGINT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_respaldo        TEXT[];
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_fallos          SMALLINT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_bloqueado_hasta TIMESTAMPTZ;
COMMENT ON COLUMN users.totp_secreto IS
  'Semilla TOTP cifrada con ENCRYPTION_KEY. Sólo cuenta si totp_activo.';
COMMENT ON COLUMN users.totp_respaldo IS
  'Hashes SHA-256 de los códigos de respaldo que quedan sin usar.';
`;

async function migrate(): Promise<void> {
  console.log('🔄 Ejecutando migración de verificación en dos pasos...');
  try {
    await pool.query(MIGRACION_DOS_PASOS);
    console.log('✅ Migración completada');
    console.log('   📋 users.totp_*');
  } catch (err) {
    console.error('❌ Error:', (err as Error).message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

if (require.main === module) migrate();
