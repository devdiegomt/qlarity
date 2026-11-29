/**
 * Exportar los datos del lavadero (Configuración → Plan → Tus datos).
 *
 * El sitio de Fulcro y las preguntas de Qlarity lo prometen: «tus datos son
 * tuyos, puedes exportarlos antes de cancelar». Hasta noviembre de 2026 no
 * había cómo. Ahora el administrador baja un CSV por tipo: clientes,
 * vehículos, turnos, pagos y servicios.
 *
 * - CSV para Excel en español: separador `;` (en Colombia la coma es el
 *   decimal), BOM para que las tildes salgan bien, montos en pesos, fechas en
 *   la hora del lavadero.
 * - Va con `GET`, así que funciona también con la cuenta en sólo lectura: es
 *   justo cuando más se necesita.
 * - Cada consulta lleva su `tenant_id` (no sólo RLS).
 * - Una celda que empieza por `=`, `+`, `-` o `@` se antepone con `'`: si no,
 *   Excel la ejecuta como fórmula (inyección CSV con un nombre de cliente).
 */
import type { Request, Response } from 'express';
import * as db from '../../shared/db';
import logger from '../../shared/utils/logger';
import { AppError } from '../../shared/middleware/errorHandler';

type Fila = Record<string, string | number | boolean | null>;

interface Tipo {
  archivo: string;
  consulta: string;
}

/** $1 = tenant. Las fechas, en la zona del lavadero (t.timezone). */
const TIPOS: Record<string, Tipo> = {
  clientes: {
    archivo: 'clientes',
    consulta: `
      SELECT c.first_name AS "Nombre", c.last_name AS "Apellido", c.phone AS "Teléfono", c.email AS "Correo",
             c.document_type AS "Tipo de documento", c.document_number AS "Documento", c.notes AS "Notas",
             c.visit_count AS "Visitas",
             to_char(c.last_visit_at AT TIME ZONE t.timezone, 'YYYY-MM-DD HH24:MI') AS "Última visita",
             to_char(c.consent_at AT TIME ZONE t.timezone, 'YYYY-MM-DD HH24:MI') AS "Autorizó datos",
             CASE WHEN c.bloqueado_web THEN 'sí' ELSE 'no' END AS "Sin reservas web",
             to_char(c.created_at AT TIME ZONE t.timezone, 'YYYY-MM-DD HH24:MI') AS "Creado"
        FROM customers c JOIN tenants t ON t.id = c.tenant_id
       WHERE c.tenant_id = $1 AND c.deleted_at IS NULL AND c.anonymized_at IS NULL
       ORDER BY c.created_at`,
  },
  vehiculos: {
    archivo: 'vehiculos',
    consulta: `
      SELECT v.plate AS "Placa", v.vehicle_type AS "Tipo", v.brand AS "Marca", v.model AS "Modelo",
             v.color AS "Color", v.year AS "Año", v.notes AS "Notas",
             c.first_name AS "Nombre del cliente", c.last_name AS "Apellido del cliente", c.phone AS "Teléfono del cliente"
        FROM vehicles v LEFT JOIN customers c ON c.id = v.customer_id AND c.tenant_id = v.tenant_id
       WHERE v.tenant_id = $1 AND v.deleted_at IS NULL
       ORDER BY v.plate`,
  },
  turnos: {
    archivo: 'turnos',
    consulta: `
      SELECT to_char(a.scheduled_date, 'YYYY-MM-DD') AS "Fecha", to_char(a.scheduled_time, 'HH24:MI') AS "Hora",
             a.status AS "Estado", s.name AS "Servicio", ROUND(a.price / 100.0) AS "Precio",
             v.plate AS "Placa", c.first_name AS "Nombre del cliente", c.last_name AS "Apellido del cliente",
             c.phone AS "Teléfono del cliente", a.source AS "Origen", a.bay_number AS "Bahía",
             u.first_name AS "Operario",
             to_char(a.started_at AT TIME ZONE t.timezone, 'YYYY-MM-DD HH24:MI') AS "Empezó",
             to_char(a.delivered_at AT TIME ZONE t.timezone, 'YYYY-MM-DD HH24:MI') AS "Entregado",
             a.notes AS "Notas"
        FROM appointments a
        JOIN tenants t ON t.id = a.tenant_id
        LEFT JOIN services s ON s.id = a.service_id AND s.tenant_id = a.tenant_id
        LEFT JOIN vehicles v ON v.id = a.vehicle_id AND v.tenant_id = a.tenant_id
        LEFT JOIN customers c ON c.id = a.customer_id AND c.tenant_id = a.tenant_id
        LEFT JOIN users u ON u.id = a.assigned_to AND u.tenant_id = a.tenant_id
       WHERE a.tenant_id = $1
       ORDER BY a.scheduled_date, a.scheduled_time NULLS LAST, a.created_at`,
  },
  pagos: {
    archivo: 'pagos',
    consulta: `
      SELECT to_char(p.created_at AT TIME ZONE t.timezone, 'YYYY-MM-DD HH24:MI') AS "Fecha",
             ROUND(p.amount / 100.0) AS "Monto", p.payment_method AS "Medio",
             CASE p.origen WHEN 'premio' THEN 'premio de sellos' WHEN 'tiquetera' THEN 'tiquetera' ELSE 'normal' END AS "Origen",
             ROUND(p.descuento / 100.0) AS "Descuento",
             s.name AS "Servicio", v.plate AS "Placa", c.first_name AS "Nombre del cliente",
             p.invoice_number AS "Factura", p.notes AS "Notas"
        FROM payments p
        JOIN tenants t ON t.id = p.tenant_id
        LEFT JOIN appointments a ON a.id = p.appointment_id AND a.tenant_id = p.tenant_id
        LEFT JOIN services s ON s.id = a.service_id AND s.tenant_id = p.tenant_id
        LEFT JOIN vehicles v ON v.id = a.vehicle_id AND v.tenant_id = p.tenant_id
        LEFT JOIN customers c ON c.id = a.customer_id AND c.tenant_id = p.tenant_id
       WHERE p.tenant_id = $1
       ORDER BY p.created_at`,
  },
  servicios: {
    archivo: 'servicios',
    consulta: `
      SELECT name AS "Servicio", description AS "Descripción",
             ROUND(price_sedan / 100.0) AS "Precio automóvil", ROUND(price_suv / 100.0) AS "Precio SUV",
             ROUND(price_camioneta / 100.0) AS "Precio camioneta", ROUND(price_pickup / 100.0) AS "Precio pickup",
             ROUND(price_moto / 100.0) AS "Precio moto", estimated_minutes AS "Minutos",
             CASE WHEN es_adicional THEN 'sí' ELSE 'no' END AS "Adicional",
             CASE WHEN is_active THEN 'sí' ELSE 'no' END AS "Activo"
        FROM services WHERE tenant_id = $1 ORDER BY sort_order, name`,
  },
};

export const TIPOS_EXPORTABLES = Object.keys(TIPOS);

/** Una celda de CSV para Excel: comillas si hace falta y sin fórmulas. */
export function celda(valor: unknown): string {
  if (valor === null || valor === undefined) return '';
  let t = String(valor);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return /[;"\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

export function aCsv(filas: Fila[], columnas: string[]): string {
  const lineas = [columnas.map(celda).join(';'), ...filas.map((f) => columnas.map((c) => celda(f[c])).join(';'))];
  return '﻿' + lineas.join('\r\n') + '\r\n';
}

export async function exportar(req: Request, res: Response): Promise<void> {
  const tipo = TIPOS[String(req.params.tipo)];
  if (!tipo) throw new AppError(`Se puede exportar: ${TIPOS_EXPORTABLES.join(', ')}`, 400);

  const resultado = await db.query<Fila>(tipo.consulta, [req.tenantId]);
  const columnas = resultado.fields.map((f) => f.name);
  const { rows: t } = await db.query<{ slug: string; hoy: string }>(
    `SELECT slug, to_char((NOW() AT TIME ZONE timezone)::date, 'YYYY-MM-DD') AS hoy FROM tenants WHERE id = $1`,
    [req.tenantId],
  );

  // Datos personales que salen del sistema: queda anotado quién y cuándo.
  logger.info({ tenantId: req.tenantId, userId: req.user?.id, tipo: tipo.archivo, filas: resultado.rows.length }, 'Exportación de datos');

  const nombre = `qlarity-${t[0]?.slug ?? 'lavadero'}-${tipo.archivo}-${t[0]?.hoy ?? 'hoy'}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(aCsv(resultado.rows, columnas));
}
