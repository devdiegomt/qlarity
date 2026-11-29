/**
 * Migración: foto de perfil del vehículo.
 * Ejecutar: npm run db:migrate-foto-vehiculo
 *
 * Una foto del carro —sólo del carro— para reconocerlo al llegar. Va en el
 * mismo almacenamiento que las fotos de recepción, pero **no se borra a los 90
 * días** como ellas: dura lo que dure el vehículo. Se borra con la supresión
 * del cliente (Ley 1581): la placa se ve.
 */
import 'dotenv/config';
import { pool } from './index';

const migration = `
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS foto_path TEXT;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS foto_at TIMESTAMPTZ;
COMMENT ON COLUMN vehicles.foto_path IS
  'Ruta en el almacenamiento de fotos de la foto de perfil del vehículo. NULL: sin foto.';
`;

async function migrate(): Promise<void> {
  console.log('🔄 Ejecutando migración de foto del vehículo...');
  try {
    await pool.query(migration);
    console.log('✅ Migración completada');
    console.log('   📋 vehicles.foto_path, vehicles.foto_at');
  } catch (err) {
    console.error('❌ Error:', (err as Error).message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

migrate();
