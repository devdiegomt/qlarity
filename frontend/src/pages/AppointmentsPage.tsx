import Vacio from "../components/Vacio";
import PistaPrimeraVez from "../components/PistaPrimeraVez";
import { ESTADOS, PastillaEstado, Placa, PuntoEstado } from "../lib/estados";
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useSearchParams } from "react-router-dom";
import { etiquetaDia, fechaLocal, inicioDeEspera, noHaLlegado, soloFecha, sumarDias } from "../lib/fechas";
import EtiquetaWeb from "../components/EtiquetaWeb";
import BotonEncuesta from "../components/BotonEncuesta";
import { useState, useEffect, useCallback } from "react";
import { api } from "../lib/api";
import { formatCOP, formatTime } from "../lib/format";
import { useToast, ConfirmDialog } from "../components/ui";
import QuickTurnModal from "../components/QuickTurnModal";
import type { AppointmentStatus } from "../types";

// ─── Types ────────────────────────────────────────────────────────────────────

interface Appointment {
  id: string;
  status: AppointmentStatus;
  plate: string;
  brand: string | null;
  model: string | null;
  color: string | null;
  customer_first_name: string;
  customer_last_name: string | null;
  customer_phone: string;
  service_name: string;
  price: number;
  estimated_minutes: number;
  scheduled_date: string;
  scheduled_time: string | null;
  source: string;
  adicionales?: Array<{ id: string; nombre: string; precio: number; minutos: number }>;
  minutos_adicionales?: number;
  adicional_iniciado_at?: string | null;
  por_confirmar?: boolean;
  bay_number: number | null;
  started_at: string | null;
  created_at: string;
  operator_first_name: string | null;
}

// ─── AppointmentsPage ─────────────────────────────────────────────────────────

export default function AppointmentsPage() {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  // La fecha va en la URL (?fecha=), para que «Próximas reservas» pueda
  // enlazar a un día; sin ella, hoy **en la hora del celular** (ver fechas.ts).
  const [params, setParams] = useSearchParams();
  const pedida = params.get("fecha");
  const selectedDate = pedida && /^\d{4}-\d{2}-\d{2}$/.test(pedida) ? pedida : fechaLocal();
  const setSelectedDate = (f: string) =>
    setParams(f === fechaLocal() ? {} : { fecha: f }, { replace: true });
  const toast = useToast();

  const fetchAppointments = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api<{ data: Appointment[] }>(
        `/appointments?date=${selectedDate}&limit=100`,
      );
      setAppointments(data.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    fetchAppointments();
  }, [fetchAppointments]);

  // El cliente de una reserva para otro día llegó antes: se pasa a hoy, y desde
  // ahí se inicia como cualquier turno (un turno futuro no se puede iniciar).
  const handleAtenderHoy = async (id: string) => {
    try {
      await api(`/appointments/${id}`, { method: "PATCH", body: { scheduledDate: fechaLocal() } });
      toast.success("Pasado a hoy: ya puedes iniciarlo");
      setSelectedDate(fechaLocal());
      fetchAppointments();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  // Terminó el lavado y empieza el adicional («encera tú mismo»).
  const handleAdicional = async (id: string) => {
    try {
      await api(`/appointments/${id}/adicional`, { method: "PATCH" });
      toast.success("Empieza el adicional");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      fetchAppointments();
    }
  };

  const handleStatusChange = async (
    id: string,
    newStatus: AppointmentStatus,
  ) => {
    try {
      await api(`/appointments/${id}/status`, {
        method: "PATCH",
        body: { status: newStatus },
      });
      toast.success(
        newStatus === "cancelled" ? "Turno cancelado"
          : newStatus === "no_show" ? "Marcado: no vino. La bahía queda libre"
          : "Estado actualizado",
      );
      fetchAppointments();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleCreated = () => {
    setShowModal(false);
    toast.success("Turno creado exitosamente");
    fetchAppointments();
  };

  const isToday = selectedDate === fechaLocal();

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Agenda</h1>
          <p className="text-sm text-gray-500">
            {appointments.length} {appointments.length === 1 ? "turno" : "turnos"} ·{" "}
            {etiquetaDia(selectedDate)}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => setSelectedDate(sumarDias(selectedDate, -1))}
              aria-label="Día anterior"
              className="p-2 rounded-lg text-gray-500 hover:text-gray-900 hover:bg-gray-100 transition"
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(sumarDias(selectedDate, 1))}
              aria-label="Día siguiente"
              className="p-2 rounded-lg text-gray-500 hover:text-gray-900 hover:bg-gray-100 transition"
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
          {!isToday && (
            <button
              type="button"
              onClick={() => setSelectedDate(fechaLocal())}
              className="text-sm text-brand-700 hover:text-brand-800 font-semibold px-2 py-2"
            >
              Hoy
            </button>
          )}
          <input
            title="Seleccionar fecha para ver los turnos programados"
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="text-sm border border-gray-200 rounded-lg px-3 py-2 focus:ring-2 focus:ring-brand-500 outline-hidden"
          />
          <button
            onClick={() => setShowModal(true)}
            className="bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold px-4 py-2 rounded-lg transition whitespace-nowrap"
          >
            + Nuevo turno
          </button>
        </div>
      </div>

      <PistaPrimeraVez id="agenda">
        La <strong>Agenda</strong> muestra los turnos de cualquier día, incluidas las reservas web (con la etiqueta «Web»).
        Para lo que está pasando ahora mismo en el lavadero, usa el <strong>Tablero</strong>.
      </PistaPrimeraVez>

      {/* Status summary pills */}
      {!loading && appointments.length > 0 && (
        <div className="flex gap-2 flex-wrap">
          {(
            Object.keys(ESTADOS) as AppointmentStatus[]
          ).map((key) => {
            const count = appointments.filter((a) => a.status === key).length;
            if (count === 0) return null;
            return (
              <span
                key={key}
                className="inline-flex items-center gap-2 text-xs font-medium px-3 py-1.5 rounded-lg border border-gray-100 bg-white text-gray-700"
              >
                <PuntoEstado status={key} />
                {ESTADOS[key].label}
                <span className="font-mono text-gray-900">{count}</span>
              </span>
            );
          })}
        </div>
      )}

      {/* Appointment list */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="bg-white rounded-xl p-4 h-28 animate-pulse"
            />
          ))}
        </div>
      ) : appointments.length === 0 ? (
        <Vacio
          icono={CalendarDays}
          titulo={isToday ? 'Hoy no hay turnos todavía' : 'No hay turnos para este día'}
          accion={
            isToday && (
              <button
                onClick={() => setShowModal(true)}
                className="bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold px-6 py-2.5 rounded-lg transition"
              >
                Crear un turno
              </button>
            )
          }
        >
          Aquí ves los turnos de un día: los que crea tu equipo y las reservas de tu página web. Cambia de día con las
          flechas.
        </Vacio>
      ) : (
        <div className="space-y-3">
          {appointments.map((apt) => (
            <AppointmentCard
              key={apt.id}
              appointment={apt}
              onStatusChange={handleStatusChange}
              onAdicional={handleAdicional}
              onAtenderHoy={handleAtenderHoy}
            />
          ))}
        </div>
      )}

      {/* Modal */}
      {showModal && (
        <QuickTurnModal
          onClose={() => setShowModal(false)}
          onCreated={handleCreated}
        />
      )}
    </div>
  );
}

// ─── AppointmentCard ──────────────────────────────────────────────────────────

interface AppointmentCardProps {
  appointment: Appointment;
  onStatusChange(id: string, status: AppointmentStatus): void;
  onAdicional(id: string): void;
  onAtenderHoy(id: string): void;
}

const NEXT_STATUS: Partial<Record<AppointmentStatus, AppointmentStatus>> = {
  pending: "in_progress",
  in_progress: "done",
  done: "delivered",
};

const NEXT_LABEL: Partial<Record<AppointmentStatus, string>> = {
  pending: "Iniciar lavado",
  in_progress: "Marcar listo",
  done: "Entregar",
};

function AppointmentCard({
  appointment: a,
  onStatusChange,
  onAdicional,
  onAtenderHoy,
}: AppointmentCardProps) {
  // Una reserva de otro día no se inicia: el carro todavía no está.
  const esFuturo = soloFecha(a.scheduled_date) > fechaLocal();
  // Con adicionales, el lavado termina antes de marcar listo: ver BoardPage.
  const pendienteAdicional =
    a.status === "in_progress" && (a.adicionales?.length ?? 0) > 0 && !a.adicional_iniciado_at;
  const [confirmCancel, setConfirmCancel] = useState(false);
  const nextStatus = NEXT_STATUS[a.status];
  const nextLabel = NEXT_LABEL[a.status];

  // Tiempo transcurrido en estado actual
  const getElapsed = (): string | null => {
    const start = inicioDeEspera(a);
    if (!start) return null;
    const mins = Math.floor((Date.now() - start.getTime()) / 60_000);
    if (mins < 60) return `${mins} min`;
    return `${Math.floor(mins / 60)}h ${mins % 60}m`;
  };

  const elapsed = getElapsed();

  return (
    <div className={`bg-white rounded-xl border border-gray-100 border-l-[3px] ${ESTADOS[a.status]?.borde ?? ""} p-4`}>
      <div className="flex items-start justify-between gap-3">
        {/* Left side */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <PastillaEstado status={a.status} />
            <EtiquetaWeb source={a.source} />
            {a.por_confirmar && a.status === "pending" && (
              <span className="text-[0.68rem] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-sm border border-orange-600/50 text-orange-800 bg-orange-50">
                Por confirmar
              </span>
            )}
            {a.scheduled_time && (
              <span className="font-mono text-xs text-gray-500">
                {formatTime(a.scheduled_time)}
              </span>
            )}
            {elapsed &&
              (a.status === "pending" || a.status === "in_progress") && (
                <span className="font-mono text-xs text-orange-700 font-medium">
                  {elapsed}
                </span>
              )}
            {a.bay_number && (
              <span className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded-sm">
                B{a.bay_number}
              </span>
            )}
          </div>

          <p className="text-gray-900 text-sm flex items-center gap-2 flex-wrap mt-2">
            <Placa placa={a.plate} />
            <span>{a.brand} {a.model}</span>
            <span className="text-gray-500">{a.color}</span>
          </p>
          <p className="text-sm text-gray-500">
            {a.customer_first_name} {a.customer_last_name} — {a.customer_phone}
          </p>
          <p className="text-xs text-gray-400 mt-1">
            {a.service_name} · {formatCOP(a.price)} · ~{a.estimated_minutes + (a.minutos_adicionales ?? 0)} min
          </p>
          {(a.adicionales?.length ?? 0) > 0 && (
            <p className="text-xs text-brand-800">
              + {a.adicionales!.map((x) => x.nombre).join(", ")}
              {a.adicional_iniciado_at && a.status === "in_progress" ? " · en curso" : ""}
            </p>
          )}
          {a.operator_first_name && (
            <p className="text-xs text-gray-400">
              Operador: {a.operator_first_name}
            </p>
          )}
        </div>

        {/* Right side: action button */}
        <div className="flex flex-col gap-2 shrink-0">
          {esFuturo && a.status === "pending" ? (
            <button
              onClick={() => onAtenderHoy(a.id)}
              title="El cliente llegó antes: pasar el turno a hoy para poder iniciarlo"
              className="text-xs font-semibold px-3 py-2 rounded-lg border border-brand-400 text-brand-800 hover:bg-brand-50 transition whitespace-nowrap"
            >
              Atender hoy
            </button>
          ) : pendienteAdicional ? (
            <button
              onClick={() => onAdicional(a.id)}
              className="text-xs font-semibold px-3 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white transition whitespace-nowrap"
            >
              Lavado listo → {a.adicionales!.map((x) => x.nombre).join(" y ")}
            </button>
          ) : (
            nextStatus && nextLabel && (
              <button
                onClick={() => onStatusChange(a.id, nextStatus)}
                className="text-xs font-semibold px-3 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white transition whitespace-nowrap"
              >
                {nextLabel}
              </button>
            )
          )}
          {a.status === "delivered" && <BotonEncuesta appointmentId={a.id} compacto />}
          {noHaLlegado(a) && (
            <button
              onClick={() => onStatusChange(a.id, "no_show")}
              title="Pasaron más de 30 minutos de la hora: libera la bahía y cuenta como falta del cliente"
              className="text-xs font-semibold text-orange-800 hover:text-orange-900"
            >
              ¿No vino?
            </button>
          )}
          {a.status === "no_show" && (
            <button onClick={() => onStatusChange(a.id, "pending")} className="text-xs font-semibold text-brand-700 hover:text-brand-800">
              Sí vino
            </button>
          )}
          {a.status !== "cancelled" && a.status !== "delivered" && (
            <button
              onClick={() => setConfirmCancel(true)}
              className="text-xs text-red-700 hover:text-red-800 transition"
            >
              Cancelar
            </button>
          )}
        </div>
      </div>

      {confirmCancel && (
        <ConfirmDialog
          title="Cancelar turno"
          message={`¿Seguro que quieres cancelar el turno de la placa ${a.plate}? Esta acción no se puede deshacer.`}
          confirmLabel="Cancelar turno"
          cancelLabel="Volver"
          danger
          onCancel={() => setConfirmCancel(false)}
          onConfirm={() => {
            setConfirmCancel(false);
            onStatusChange(a.id, "cancelled");
          }}
        />
      )}
    </div>
  );
}
