-- ════════════════════════════════════════════════════════════════════════════
-- Qlarity: dejar la base de Supabase lista para conectarse como carwash_app.
--
-- Es lo mismo que `npm run db:migrate-rls`, en SQL para pegar en Supabase →
-- SQL Editor. Se puede correr las veces que se quiera. NO pone contraseña: eso
-- es un paso aparte (ver docs/05-seguridad.md, «Producción con carwash_app»).
--
-- Qué hace:
--   1. Crea el rol carwash_app si no existe (sin SUPERUSER ni BYPASSRLS).
--   2. Le da permisos de datos (leer/escribir filas), ninguno de esquema.
--   3. Activa y fuerza RLS en cada tabla con tenant_id —descubiertas, no
--      listadas—, en tenants y en appointment_status_log.
--   4. plans, refresh_tokens y restablecimientos_clave: sólo carwash_app.
--   5. Les quita todo a los roles de la API de Supabase (anon, authenticated).
-- ════════════════════════════════════════════════════════════════════════════

-- 1. El rol
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'carwash_app') THEN
    CREATE ROLE carwash_app LOGIN;
  END IF;
END $$;

-- 2. Permisos de datos
GRANT USAGE ON SCHEMA public TO carwash_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO carwash_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO carwash_app;
-- Las tablas que creen las migraciones futuras (que corren como postgres).
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO carwash_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO carwash_app;
-- Las extensiones (uuid_generate_v4 para los id): en Supabase viven en `extensions`.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions') THEN
    GRANT USAGE ON SCHEMA extensions TO carwash_app;
  END IF;
END $$;

-- 3. RLS por lavadero en toda tabla con tenant_id
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.table_name
      FROM information_schema.columns c
      JOIN information_schema.tables tb ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
     WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND tb.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_por_tenant', t);
    EXECUTE format(
      $p$CREATE POLICY %I ON %I
           USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
                  OR current_setting('app.bypass_rls', true) = 'on')
           WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
                  OR current_setting('app.bypass_rls', true) = 'on')$p$,
      t || '_por_tenant', t);
  END LOOP;
END $$;

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenants_propio ON tenants;
CREATE POLICY tenants_propio ON tenants
  USING (id = nullif(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.bypass_rls', true) = 'on')
  WITH CHECK (id = nullif(current_setting('app.tenant_id', true), '')::uuid
         OR current_setting('app.bypass_rls', true) = 'on');

ALTER TABLE appointment_status_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointment_status_log FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS appointment_status_log_por_turno ON appointment_status_log;
CREATE POLICY appointment_status_log_por_turno ON appointment_status_log
  USING (current_setting('app.bypass_rls', true) = 'on'
         OR EXISTS (SELECT 1 FROM appointments a
                     WHERE a.id = appointment_status_log.appointment_id
                       AND a.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid))
  WITH CHECK (current_setting('app.bypass_rls', true) = 'on'
         OR EXISTS (SELECT 1 FROM appointments a
                     WHERE a.id = appointment_status_log.appointment_id
                       AND a.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid));

-- 4. Globales: sólo la aplicación
ALTER TABLE plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS plans_aplicacion ON plans;
CREATE POLICY plans_aplicacion ON plans TO carwash_app USING (true) WITH CHECK (true);
ALTER TABLE refresh_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS refresh_tokens_aplicacion ON refresh_tokens;
CREATE POLICY refresh_tokens_aplicacion ON refresh_tokens TO carwash_app USING (true) WITH CHECK (true);
ALTER TABLE restablecimientos_clave ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS restablecimientos_clave_aplicacion ON restablecimientos_clave;
CREATE POLICY restablecimientos_clave_aplicacion ON restablecimientos_clave TO carwash_app USING (true) WITH CHECK (true);

-- 5. Nada para la API de datos de Supabase
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- Resultado: debe decir carwash_app | f | f | t, y "sin_politica" vacío.
SELECT rolname, rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = 'carwash_app';
SELECT c.relname AS sin_politica
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind = 'r'
   AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid);
