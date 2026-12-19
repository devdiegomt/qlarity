/**
 * La página pública de cada lavadero (ver modules/pagina/pagina.ts).
 *
 * Columnas en `tenants`, que ya tiene RLS: no hace falta tocar migrate-rls.
 * Las imágenes se guardan en el almacén público y acá sólo su ruta. Se puede
 * correr las veces que se quiera.
 */
import 'dotenv/config';
import { pool } from './index';

export const MIGRACION_PAGINA = `
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pagina_color     VARCHAR(7);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pagina_eslogan   VARCHAR(120);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pagina_sobre     VARCHAR(700);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pagina_instagram VARCHAR(30);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pagina_logo      TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pagina_portada   TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pagina_fotos     TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE tenants DROP CONSTRAINT IF EXISTS chk_tenants_pagina_color;
ALTER TABLE tenants ADD CONSTRAINT chk_tenants_pagina_color
  CHECK (pagina_color IS NULL OR pagina_color ~ '^#[0-9a-fA-F]{6}$');
ALTER TABLE tenants DROP CONSTRAINT IF EXISTS chk_tenants_pagina_fotos;
ALTER TABLE tenants ADD CONSTRAINT chk_tenants_pagina_fotos
  CHECK (cardinality(pagina_fotos) <= 8);
COMMENT ON COLUMN tenants.pagina_fotos IS
  'Fotos de trabajos de la página pública: rutas en el almacén público (bucket pagina-publica). Máximo 8.';
`;

async function migrate(): Promise<void> {
  console.log('🔄 Ejecutando migración de la página del lavadero...');
  try {
    await pool.query(MIGRACION_PAGINA);
    console.log('✅ Migración completada');
    console.log('   📋 tenants.pagina_*');
  } catch (err) {
    console.error('❌ Error:', (err as Error).message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

if (require.main === module) migrate();
