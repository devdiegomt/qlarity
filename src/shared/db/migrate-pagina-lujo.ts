/**
 * Estilo «Lujo» de la página del lavadero (ver modules/pagina/pagina.ts).
 *
 * - `tenants.pagina_estilo`: 'clasico' (el de siempre) o 'lujo'.
 * - `tenants.pagina_video`: video corto de portada, en el almacén público.
 * - `tenants.pagina_fundado`: año de fundación, para «N años de experiencia».
 * - `tenants.pagina_faq`: preguntas frecuentes, [{pregunta, respuesta}], máx. 6.
 * - `tenants.pagina_antes_despues`: pares de fotos [{antes, despues}], máx. 3.
 * - `services.foto`: una foto por servicio, para sus tarjetas.
 * - `appointment_reviews.publicar`: el cliente autorizó que su opinión salga en
 *   la página, con su nombre de pila e inicial (Ley 1581: autorización previa).
 *
 * Las tres tablas ya tienen RLS. Se puede correr las veces que se quiera.
 */
import 'dotenv/config';
import { pool } from './index';

export const MIGRACION_PAGINA_LUJO = `
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pagina_estilo VARCHAR(10) NOT NULL DEFAULT 'clasico';
ALTER TABLE tenants DROP CONSTRAINT IF EXISTS chk_tenants_pagina_estilo;
ALTER TABLE tenants ADD CONSTRAINT chk_tenants_pagina_estilo CHECK (pagina_estilo IN ('clasico', 'lujo'));
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pagina_video TEXT;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pagina_fundado SMALLINT;
ALTER TABLE tenants DROP CONSTRAINT IF EXISTS chk_tenants_pagina_fundado;
ALTER TABLE tenants ADD CONSTRAINT chk_tenants_pagina_fundado
  CHECK (pagina_fundado IS NULL OR pagina_fundado BETWEEN 1950 AND 2100);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pagina_faq JSONB NOT NULL DEFAULT '[]';
ALTER TABLE tenants DROP CONSTRAINT IF EXISTS chk_tenants_pagina_faq;
ALTER TABLE tenants ADD CONSTRAINT chk_tenants_pagina_faq
  CHECK (jsonb_typeof(pagina_faq) = 'array' AND jsonb_array_length(pagina_faq) <= 6);
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS pagina_antes_despues JSONB NOT NULL DEFAULT '[]';
ALTER TABLE tenants DROP CONSTRAINT IF EXISTS chk_tenants_pagina_antes_despues;
ALTER TABLE tenants ADD CONSTRAINT chk_tenants_pagina_antes_despues
  CHECK (jsonb_typeof(pagina_antes_despues) = 'array' AND jsonb_array_length(pagina_antes_despues) <= 3);
ALTER TABLE services ADD COLUMN IF NOT EXISTS foto TEXT;
ALTER TABLE appointment_reviews ADD COLUMN IF NOT EXISTS publicar BOOLEAN NOT NULL DEFAULT false;
COMMENT ON COLUMN appointment_reviews.publicar IS
  'El cliente autorizó publicar su opinión en la página del lavadero (nombre de pila e inicial).';
`;

async function migrate(): Promise<void> {
  console.log('🔄 Ejecutando migración del estilo Lujo...');
  try {
    await pool.query(MIGRACION_PAGINA_LUJO);
    console.log('✅ Migración completada');
    console.log('   📋 tenants.pagina_estilo/video/fundado/faq/antes_despues, services.foto, appointment_reviews.publicar');
  } catch (err) {
    console.error('❌ Error:', (err as Error).message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

if (require.main === module) migrate();
