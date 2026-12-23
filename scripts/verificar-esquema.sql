-- Verifica que la base tenga todo lo que crean las migraciones de Qlarity.
-- Solo lee: no cambia nada. Si todo está bien, devuelve UNA fila: 'todo en orden'.
-- Generada desde una base con todas las migraciones (npm run db:reset), incluidas la
-- de dos pasos y las de la página del lavadero (incluido el estilo Lujo). Al agregar una migración nueva, regenerarla o agregar sus columnas.
WITH esperado(tabla, columnas) AS (VALUES
  ('action_log', ARRAY['id', 'tenant_id', 'user_id', 'user_email', 'user_role', 'method', 'route', 'entity', 'entity_id', 'status_code', 'fields', 'ip', 'created_at']),
  ('appointment_extras', ARRAY['id', 'tenant_id', 'appointment_id', 'service_id', 'price', 'minutes', 'created_at']),
  ('appointment_photos', ARRAY['id', 'tenant_id', 'appointment_id', 'storage_path', 'bytes', 'taken_by', 'created_at']),
  ('appointment_reviews', ARRAY['id', 'tenant_id', 'appointment_id', 'token', 'rating', 'comment', 'created_at', 'answered_at', 'google_click_at', 'publicar']),
  ('appointment_status_log', ARRAY['id', 'appointment_id', 'previous_status', 'new_status', 'changed_by', 'notes', 'created_at']),
  ('appointments', ARRAY['id', 'tenant_id', 'customer_id', 'vehicle_id', 'service_id', 'assigned_to', 'scheduled_date', 'scheduled_time', 'bay_number', 'status', 'started_at', 'completed_at', 'delivered_at', 'cancelled_at', 'price', 'source', 'notes', 'created_at', 'updated_at', 'adicional_iniciado_at', 'reclamo_abierto_at', 'reclamo_nota', 'por_confirmar', 'recordado_at']),
  ('billing_errors', ARRAY['id', 'tenant_id', 'payment_id', 'error_message', 'error_details', 'resolved_at', 'created_at']),
  ('billing_sync', ARRAY['id', 'tenant_id', 'entity_type', 'local_id', 'external_id', 'metadata', 'synced_at', 'created_at']),
  ('customers', ARRAY['id', 'tenant_id', 'first_name', 'last_name', 'phone', 'email', 'document_type', 'document_number', 'notes', 'visit_count', 'last_visit_at', 'created_at', 'updated_at', 'deleted_at', 'wa_lid', 'consent_at', 'consent_version', 'consent_source', 'anonymized_at', 'invitado_regreso_at', 'bloqueado_web']),
  ('invoice_archive', ARRAY['id', 'tenant_id', 'payment_id', 'invoice_id', 'invoice_number', 'cufe', 'issued_at', 'kind', 'content', 'content_type', 'bytes', 'sha256', 'archived_at']),
  ('onboarding_log', ARRAY['id', 'tenant_id', 'step', 'metadata', 'created_at']),
  ('pagos_suscripcion', ARRAY['id', 'tenant_id', 'referencia', 'plan', 'monto', 'estado', 'prueba', 'creado_por', 'ref_payco', 'transaccion', 'codigo', 'motivo', 'metodo', 'cubre_desde', 'cubre_hasta', 'created_at', 'updated_at', 'tipo', 'plan_anterior', 'automatico']),
  ('paquetes_lavado', ARRAY['id', 'tenant_id', 'nombre', 'service_id', 'cantidad', 'precio', 'vigencia_dias', 'is_active', 'created_at']),
  ('payments', ARRAY['id', 'tenant_id', 'appointment_id', 'amount', 'payment_method', 'invoice_id', 'invoice_number', 'invoice_cufe', 'invoice_pdf_url', 'invoice_status', 'received_by', 'notes', 'created_at', 'origen', 'descuento', 'tiquetera_id']),
  ('plans', ARRAY['id', 'name', 'price_monthly', 'max_operators', 'max_appointments_month', 'max_services', 'max_bays', 'whatsapp_enabled', 'billing_enabled', 'reports_enabled', 'is_active', 'sort_order', 'created_at']),
  ('refresh_tokens', ARRAY['id', 'user_id', 'token_hash', 'expires_at', 'revoked_at', 'created_at']),
  ('restablecimientos_clave', ARRAY['id', 'user_id', 'token_hash', 'origen', 'creado_por', 'ip', 'expires_at', 'usado_at', 'created_at']),
  ('services', ARRAY['id', 'tenant_id', 'name', 'description', 'price_sedan', 'price_suv', 'price_camioneta', 'price_moto', 'price_pickup', 'estimated_minutes', 'is_active', 'sort_order', 'created_at', 'updated_at', 'es_adicional', 'foto']),
  ('tarjetas_suscripcion', ARRAY['tenant_id', 'customer_id', 'token_cifrado', 'franquicia', 'mascara', 'titular', 'datos_cifrados', 'autorizado_at', 'autorizado_por', 'autorizado_ip', 'intentos', 'ultimo_intento', 'ultimo_error', 'created_at', 'updated_at', 'plan_elegido']),
  ('tenant_usage', ARRAY['id', 'tenant_id', 'month', 'appointments', 'operators', 'services', 'created_at', 'updated_at']),
  ('tenants', ARRAY['id', 'name', 'slug', 'nit', 'owner_name', 'phone', 'email', 'address', 'city', 'timezone', 'opening_time', 'closing_time', 'bays_count', 'currency', 'plan', 'is_active', 'trial_ends_at', 'billing_provider', 'billing_api_key', 'billing_resolution', 'billing_prefix', 'whatsapp_provider', 'whatsapp_phone', 'whatsapp_enabled', 'created_at', 'updated_at', 'plan_limits_checked_at', 'closed_weekdays', 'booking_days_ahead', 'subscription_status', 'discount_pct', 'discount_until', 'google_review_url', 'fidelidad_sellos_meta', 'fidelidad_dias_regreso', 'primeros_pasos', 'reservas_por_confirmar', 'fidelidad_tiquetera_suma_sellos', 'pagado_hasta', 'plan_programado', 'plan_programado_desde', 'pagina_color', 'pagina_eslogan', 'pagina_sobre', 'pagina_instagram', 'pagina_logo', 'pagina_portada', 'pagina_fotos', 'pagina_estilo', 'pagina_video', 'pagina_fundado', 'pagina_faq', 'pagina_antes_despues']),
  ('tiqueteras', ARRAY['id', 'tenant_id', 'customer_id', 'paquete_id', 'service_id', 'nombre', 'cantidad', 'usados', 'precio', 'metodo_pago', 'vence_el', 'vendida_por', 'created_at']),
  ('users', ARRAY['id', 'tenant_id', 'email', 'password_hash', 'first_name', 'last_name', 'phone', 'role', 'is_active', 'last_login_at', 'created_at', 'updated_at', 'totp_secreto', 'totp_activo', 'totp_activado_at', 'totp_ultimo_paso', 'totp_respaldo', 'totp_fallos', 'totp_bloqueado_hasta']),
  ('vehicles', ARRAY['id', 'tenant_id', 'customer_id', 'plate', 'vehicle_type', 'brand', 'model', 'color', 'year', 'notes', 'created_at', 'updated_at', 'deleted_at', 'foto_path', 'foto_at']),
  ('whatsapp_messages', ARRAY['id', 'tenant_id', 'phone', 'direction', 'message_type', 'content', 'flow_step', 'external_id', 'status', 'created_at', 'wa_lid'])
),
faltan AS (
  SELECT e.tabla, col
    FROM esperado e, unnest(e.columnas) AS col
   WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns c
                      WHERE c.table_schema = 'public' AND c.table_name = e.tabla AND c.column_name = col)
),
problemas AS (
  -- Tablas que faltan del todo
  SELECT 'falta la tabla' AS problema, tabla AS detalle FROM esperado e
   WHERE NOT EXISTS (SELECT 1 FROM information_schema.tables t WHERE t.table_schema = 'public' AND t.table_name = e.tabla)
  UNION ALL
  -- Columnas que faltan en tablas que sí existen
  SELECT 'falta la columna', f.tabla || '.' || f.col FROM faltan f
   WHERE EXISTS (SELECT 1 FROM information_schema.tables t WHERE t.table_schema = 'public' AND t.table_name = f.tabla)
  UNION ALL
  -- Tablas sin RLS (todas deben tenerla)
  SELECT 'tabla sin RLS', c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
     AND c.relname IN (SELECT tabla FROM esperado)
  UNION ALL
  -- Tablas con RLS pero sin ninguna política (la app no podría leerlas)
  SELECT 'tabla sin política', c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity
     AND c.relname IN (SELECT tabla FROM esperado)
     AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname)
)
SELECT problema, detalle FROM problemas
UNION ALL
SELECT 'todo en orden', (SELECT count(*) FROM esperado) || ' tablas revisadas'
 WHERE NOT EXISTS (SELECT 1 FROM problemas)
ORDER BY 1, 2;
