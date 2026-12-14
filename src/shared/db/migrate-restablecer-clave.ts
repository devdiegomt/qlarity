/**
 * Enlaces de un solo uso para restablecer la contraseña (ver
 * modules/auth/restablecer.ts).
 *
 * Se guarda el **hash** del token, nunca el token: quien lea la base no puede
 * usar un enlace. Cada enlace vence, se usa una vez, y uno nuevo anula los
 * anteriores del mismo usuario.
 *
 * No es de ningún lavadero (el superadministrador también puede olvidar la
 * suya): como `refresh_tokens`, RLS que deja entrar sólo a la aplicación
 * (`db:migrate-rls`). Se puede correr las veces que se quiera.
 */
import 'dotenv/config';
import { pool } from './index';

export const MIGRACION_RESTABLECER = `
CREATE TABLE IF NOT EXISTS restablecimientos_clave (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  CHAR(64) NOT NULL UNIQUE,
  origen      VARCHAR(20) NOT NULL,
  creado_por  UUID REFERENCES users(id) ON DELETE SET NULL,
  ip          VARCHAR(64),
  expires_at  TIMESTAMPTZ NOT NULL,
  usado_at    TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_restablecimientos_origen CHECK (origen IN ('correo', 'superadmin'))
);
CREATE INDEX IF NOT EXISTS idx_restablecimientos_usuario ON restablecimientos_clave (user_id, created_at DESC);
COMMENT ON TABLE restablecimientos_clave IS
  'Enlaces de un solo uso para restablecer la contraseña. Sólo el hash SHA-256 del token.';
`;

async function migrate(): Promise<void> {
  console.log('🔄 Ejecutando migración de restablecer contraseña...');
  try {
    await pool.query(MIGRACION_RESTABLECER);
    console.log('✅ Migración completada');
    console.log('   📋 restablecimientos_clave (corre db:migrate-rls después)');
  } catch (err) {
    console.error('❌ Error:', (err as Error).message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

if (require.main === module) migrate();
