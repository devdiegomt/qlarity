/**
 * «Pago automático» en Configuración → Plan: guardar la tarjeta para que la
 * mensualidad se cobre sola, elegir qué plan se cobra, ver el próximo cobro y
 * quitarla. Sin plan elegido no se cobra nada: durante la prueba no viene
 * ninguno marcado, y a quien guardó la tarjeta sin elegir se le pide.
 *
 * Los campos de la tarjeta no tienen `name` ni pasan por el estado de React:
 * los lee la copia revisada de epayco.min.js (lib/tarjeta.ts) por su atributo
 * `data-epayco`, los cifra y los manda a ePayco. Al servidor de Qlarity sólo
 * va el token y los datos del titular. Al terminar, el formulario se limpia.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { CreditCard } from 'lucide-react';
import { api } from '../lib/api';
import { fechaCorta } from '../lib/fechas';
import { formatCOP } from '../lib/format';
import { tokenizarTarjeta } from '../lib/tarjeta';
import { useAuth } from '../hooks/useAuth';
import { ConfirmDialog, useToast } from './ui';

interface PlanElegible {
  id: string;
  nombre: string;
  /** En pesos, con el descuento del lavadero. */
  monto: number;
}

interface Estado {
  disponible: boolean;
  llavePublica: string | null;
  prueba: boolean;
  activo: boolean;
  planes: PlanElegible[];
  fechaCobro: string | null;
  planElegido?: string | null;
  franquicia?: string | null;
  ultimos4?: string | null;
  titular?: string;
  intentos?: number;
  ultimoError?: string | null;
  detenido?: boolean;
  proximoCobro?: { fecha: string; monto: number; plan: string; planNombre: string } | null;
  diasDeAviso?: number;
}

const campo = 'w-full px-3 py-2.5 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-brand-500 outline-hidden bg-white';
const FRANQUICIA: Record<string, string> = { visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', diners: 'Diners' };
const nombreFranquicia = (f?: string | null) => (f ? (FRANQUICIA[f.toLowerCase()] ?? f) : 'Tarjeta');

const diasHasta = (fecha: string) =>
  Math.round((Date.parse(fecha + 'T12:00:00') - Date.parse(new Date().toLocaleDateString('en-CA') + 'T12:00:00')) / 86_400_000);

export default function PagoAutomatico() {
  const { user } = useAuth();
  const toast = useToast();
  const [estado, setEstado] = useState<Estado | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [eligiendo, setEligiendo] = useState(false);
  const [planMarcado, setPlanMarcado] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [quitar, setQuitar] = useState(false);
  const [datos, setDatos] = useState({
    nombre: user?.firstName ?? '',
    apellido: user?.lastName ?? '',
    docType: 'CC',
    docNumber: '',
    celular: '',
    email: user?.email ?? '',
    autorizo: false,
  });
  const form = useRef<HTMLFormElement>(null);

  const cargar = useCallback(() => {
    api<Estado>('/suscripcion/pago-automatico').then(setEstado).catch(() => setEstado(null));
  }, []);
  useEffect(cargar, [cargar]);

  if (!estado || !estado.disponible || !estado.llavePublica) return null;
  const cambiar = (k: keyof typeof datos) => (e: { target: { value: string } }) => setDatos((d) => ({ ...d, [k]: e.target.value }));
  // Con mensualidad sólo hay uno (el que se renueva) y no hay nada que marcar.
  const elegido =
    estado.planes.find((p) => p.id === (planMarcado ?? estado.planElegido)) ?? (estado.planes.length === 1 ? estado.planes[0] : null);
  const faltaPlan = estado.activo && !estado.planElegido;

  const guardar = async (e: { preventDefault(): void }) => {
    e.preventDefault();
    if (!form.current || !estado.llavePublica) return;
    if (!elegido) {
      toast.error('Elige el plan que se va a cobrar.');
      return;
    }
    if (!datos.autorizo) {
      toast.error('Falta tu autorización para el cobro automático.');
      return;
    }
    setGuardando(true);
    try {
      const token = await tokenizarTarjeta(form.current, estado.llavePublica);
      const nuevo = await api<Estado>('/suscripcion/pago-automatico', {
        method: 'POST',
        body: {
          token,
          plan: elegido.id,
          docType: datos.docType,
          docNumber: datos.docNumber.trim(),
          nombre: datos.nombre.trim(),
          apellido: datos.apellido.trim(),
          email: datos.email.trim(),
          celular: datos.celular.replace(/\D/g, ''),
          autorizo: true,
        },
      });
      form.current.reset();
      setDatos((d) => ({ ...d, autorizo: false }));
      setEstado(nuevo);
      setPlanMarcado(null);
      setAbierto(false);
      toast.success(`Listo: la mensualidad de ${elegido.nombre} se cobrará sola a esta tarjeta.`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  const guardarPlan = async (e: { preventDefault(): void }) => {
    e.preventDefault();
    if (!elegido) {
      toast.error('Elige el plan que se va a cobrar.');
      return;
    }
    if (!datos.autorizo) {
      toast.error('Falta tu autorización para el cobro automático.');
      return;
    }
    setGuardando(true);
    try {
      setEstado(await api<Estado>('/suscripcion/pago-automatico/plan', { method: 'POST', body: { plan: elegido.id, autorizo: true } }));
      setDatos((d) => ({ ...d, autorizo: false }));
      setPlanMarcado(null);
      setEligiendo(false);
      toast.success(`Listo: se cobrará ${elegido.nombre} a esta tarjeta.`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setGuardando(false);
    }
  };

  // Abrir un formulario cierra el otro y desmarca lo que se había marcado.
  const mostrar = (cual: 'tarjeta' | 'plan' | null) => {
    setAbierto(cual === 'tarjeta');
    setEligiendo(cual === 'plan');
    setPlanMarcado(null);
    setDatos((d) => ({ ...d, autorizo: false }));
  };

  const confirmarQuitar = () => {
    setQuitar(false);
    api('/suscripcion/pago-automatico', { method: 'DELETE' })
      .then(() => {
        toast.success('Quitamos la tarjeta. La mensualidad ya no se cobra sola.');
        cargar();
      })
      .catch((err: Error) => toast.error(err.message));
  };

  const proximo = estado.proximoCobro;
  const pronto = proximo && diasHasta(proximo.fecha) <= (estado.diasDeAviso ?? 3);

  const eleccionYAutorizacion = (
    <>
      <EleccionDePlan planes={estado.planes} elegido={elegido?.id ?? null} onElegir={setPlanMarcado} />
      <label className="flex items-start gap-2 text-sm text-gray-700">
        <input
          type="checkbox"
          className="mt-1"
          checked={datos.autorizo}
          onChange={(e) => setDatos((d) => ({ ...d, autorizo: e.target.checked }))}
        />
        <span>
          Autorizo a Qlarity a cobrar automáticamente la mensualidad de{' '}
          {elegido ? `${elegido.nombre} (hoy ${formatCOP(elegido.monto * 100)})` : 'el plan que elija'} a esta tarjeta cada mes
          {estado.fechaCobro ? `, desde el ${fechaCorta(estado.fechaCobro)}` : ', el último día pagado'}. Puedo quitar la tarjeta en
          cualquier momento desde aquí.
        </span>
      </label>
    </>
  );

  return (
    <section className="bg-white rounded-xl border border-gray-100 p-6 space-y-4">
      <div className="flex items-start gap-3">
        <CreditCard aria-hidden="true" size={20} className="text-brand-700 mt-0.5" />
        <div className="flex-1">
          <h3 className="text-base font-semibold text-gray-900">Pago automático</h3>
          <p className="text-sm text-gray-500 mt-0.5">
            La mensualidad del plan que elijas se cobra sola a tu tarjeta el último día pagado, o al terminar la prueba.
            Puedes quitarla cuando quieras.
          </p>
        </div>
      </div>

      {estado.activo ? (
        <div className="space-y-3">
          <p className="text-sm text-gray-900">
            <strong>
              {nombreFranquicia(estado.franquicia)}
              {estado.ultimos4 ? ` •••• ${estado.ultimos4}` : ''}
            </strong>
            <span className="text-gray-500"> · {estado.titular}</span>
          </p>
          {estado.detenido ? (
            <Aviso tono="rojo">
              No pudimos cobrar la mensualidad a esta tarjeta
              {estado.ultimoError ? ` (${estado.ultimoError})` : ''}. Cambia la tarjeta o paga desde «Planes».
            </Aviso>
          ) : estado.ultimoError ? (
            <Aviso tono="rojo">
              El último cobro no pasó ({estado.ultimoError}). Lo intentamos de nuevo en unos días.
            </Aviso>
          ) : null}
          {faltaPlan && (
            <Aviso tono="rojo">
              {estado.planes.length > 0
                ? 'No has elegido qué plan cobrar: no se cobrará nada a esta tarjeta hasta que lo elijas.'
                : 'Tu plan ya no se ofrece: no se cobrará nada a esta tarjeta. Elige otro en «Planes».'}
            </Aviso>
          )}
          {proximo && !estado.detenido && (
            <Aviso tono={pronto ? 'marca' : 'gris'}>
              Próximo cobro: <strong>{fechaCorta(proximo.fecha)}</strong> · {formatCOP(proximo.monto * 100)} ({proximo.planNombre}).
            </Aviso>
          )}
          <div className="flex flex-wrap gap-3">
            {estado.planes.length > 0 && (faltaPlan || estado.planes.length > 1) && (
              <button
                type="button"
                onClick={() => mostrar(eligiendo ? null : 'plan')}
                className={
                  faltaPlan
                    ? 'px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white rounded-lg text-sm font-semibold'
                    : 'px-4 py-2 border border-gray-200 rounded-lg text-sm font-semibold text-gray-900 hover:border-gray-300'
                }
              >
                {faltaPlan ? 'Elegir plan' : 'Cambiar el plan que se cobra'}
              </button>
            )}
            {estado.planes.length > 0 && (
              <button
                type="button"
                onClick={() => mostrar(abierto ? null : 'tarjeta')}
                className="px-4 py-2 border border-gray-200 rounded-lg text-sm font-semibold text-gray-900 hover:border-gray-300"
              >
                Cambiar tarjeta
              </button>
            )}
            <button
              type="button"
              onClick={() => setQuitar(true)}
              className="px-4 py-2 rounded-lg text-sm font-semibold text-red-700 hover:bg-red-50"
            >
              Quitar tarjeta
            </button>
          </div>
        </div>
      ) : (
        !abierto &&
        (estado.planes.length === 0 ? (
          <p className="text-sm text-gray-500">Tu plan ya no se ofrece. Para activarlo, elige otro en «Planes».</p>
        ) : (
          <button
            type="button"
            onClick={() => mostrar('tarjeta')}
            className="px-4 py-2.5 bg-brand-600 hover:bg-brand-700 text-white rounded-lg text-sm font-semibold"
          >
            Activar pago automático
          </button>
        ))
      )}

      {eligiendo && (
        <form onSubmit={guardarPlan} className="space-y-4 border-t border-gray-100 pt-4">
          {eleccionYAutorizacion}
          <div className="flex gap-3">
            <button
              type="submit"
              disabled={guardando}
              className="px-4 py-2.5 bg-brand-600 hover:bg-brand-700 text-white rounded-lg text-sm font-semibold disabled:opacity-60"
            >
              {guardando ? 'Guardando…' : 'Guardar plan'}
            </button>
            <button type="button" onClick={() => mostrar(null)} className="px-4 py-2.5 text-sm text-gray-600">
              Cancelar
            </button>
          </div>
        </form>
      )}

      {abierto && (
        <form ref={form} onSubmit={guardar} className="space-y-4 border-t border-gray-100 pt-4" autoComplete="on">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Etiqueta texto="Nombre del titular">
              <input className={campo} value={datos.nombre} onChange={cambiar('nombre')} required autoComplete="cc-given-name" />
            </Etiqueta>
            <Etiqueta texto="Apellido">
              <input className={campo} value={datos.apellido} onChange={cambiar('apellido')} required autoComplete="cc-family-name" />
            </Etiqueta>
            <Etiqueta texto="Documento">
              <div className="flex gap-2">
                <select className={`${campo} w-24`} value={datos.docType} onChange={cambiar('docType')} aria-label="Tipo de documento">
                  <option value="CC">CC</option>
                  <option value="CE">CE</option>
                  <option value="NIT">NIT</option>
                  <option value="PPN">Pasaporte</option>
                  <option value="PPT">PPT</option>
                </select>
                <input className={campo} value={datos.docNumber} onChange={cambiar('docNumber')} required inputMode="numeric" aria-label="Número de documento" />
              </div>
            </Etiqueta>
            <Etiqueta texto="Celular">
              <input className={campo} value={datos.celular} onChange={cambiar('celular')} required inputMode="tel" placeholder="3001234567" autoComplete="tel-national" />
            </Etiqueta>
            <Etiqueta texto="Correo para el comprobante" ancho>
              <input className={campo} type="email" value={datos.email} onChange={cambiar('email')} required autoComplete="email" />
            </Etiqueta>
          </div>

          {/* Los lee epayco.min.js por data-epayco. Sin name: no viajan con ningún envío del formulario. */}
          <input type="hidden" data-epayco="card[name]" value={`${datos.nombre} ${datos.apellido}`.trim()} readOnly />
          <input type="hidden" data-epayco="card[email]" value={datos.email} readOnly />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Etiqueta texto="Número de la tarjeta" ancho>
              <input className={campo} data-epayco="card[number]" inputMode="numeric" autoComplete="cc-number" required placeholder="•••• •••• •••• ••••" />
            </Etiqueta>
            <Etiqueta texto="Mes (MM)">
              <input className={campo} data-epayco="card[exp_month]" inputMode="numeric" autoComplete="cc-exp-month" required maxLength={2} placeholder="MM" />
            </Etiqueta>
            <Etiqueta texto="Año (AAAA)">
              <input className={campo} data-epayco="card[exp_year]" inputMode="numeric" autoComplete="cc-exp-year" required maxLength={4} placeholder="AAAA" />
            </Etiqueta>
            <Etiqueta texto="CVV">
              <input className={campo} data-epayco="card[cvc]" inputMode="numeric" autoComplete="cc-csc" required maxLength={4} placeholder="CVV" />
            </Etiqueta>
          </div>

          {eleccionYAutorizacion}
          <p className="text-xs text-gray-500">
            La tarjeta la guarda ePayco, cifrada. Qlarity no ve ni guarda el número ni el CVV.
            {estado.prueba && <strong className="block mt-1 text-brand-800">Modo de prueba: los cobros no son reales.</strong>}
          </p>
          <div className="flex gap-3">
            <button
              type="submit"
              disabled={guardando}
              className="px-4 py-2.5 bg-brand-600 hover:bg-brand-700 text-white rounded-lg text-sm font-semibold disabled:opacity-60"
            >
              {guardando ? 'Guardando…' : 'Guardar tarjeta'}
            </button>
            <button type="button" onClick={() => mostrar(null)} className="px-4 py-2.5 text-sm text-gray-600">
              Cancelar
            </button>
          </div>
        </form>
      )}

      {quitar && (
        <ConfirmDialog
          title="¿Quitar la tarjeta?"
          message="La mensualidad ya no se cobrará sola. Podrás pagarla desde «Planes» cuando venza."
          confirmLabel="Quitar tarjeta"
          danger
          onConfirm={confirmarQuitar}
          onCancel={() => setQuitar(false)}
        />
      )}
    </section>
  );
}

/** Qué plan se cobra. Con uno solo (el que se renueva) se dice cuál es; con varios, hay que marcarlo. */
function EleccionDePlan({ planes, elegido, onElegir }: { planes: PlanElegible[]; elegido: string | null; onElegir(id: string): void }) {
  const precio = (p: PlanElegible) => `${formatCOP(p.monto * 100)} al mes`;
  if (planes.length === 1) {
    return (
      <p className="text-sm text-gray-700">
        Plan que se cobra: <strong>{planes[0].nombre}</strong>, {precio(planes[0])}. Para cambiarlo, usa «Planes».
      </p>
    );
  }
  return (
    <fieldset>
      <legend className="text-sm text-gray-600 mb-1">¿Qué plan se cobra?</legend>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {planes.map((p) => (
          <label
            key={p.id}
            className={`flex items-start gap-2 border rounded-lg px-3 py-2.5 text-sm cursor-pointer ${
              p.id === elegido ? 'border-brand-600 bg-brand-50' : 'border-gray-200'
            }`}
          >
            <input type="radio" name="plan-automatico" className="mt-1" checked={p.id === elegido} onChange={() => onElegir(p.id)} />
            <span>
              <strong className="block text-gray-900">{p.nombre}</strong>
              <span className="text-gray-600">{precio(p)}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Etiqueta({ texto, ancho, children }: { texto: string; ancho?: boolean; children: ReactNode }) {
  return (
    <label className={`block text-sm ${ancho ? 'col-span-2' : ''}`}>
      <span className="block text-gray-600 mb-1">{texto}</span>
      {children}
    </label>
  );
}

function Aviso({ tono, children }: { tono: 'rojo' | 'marca' | 'gris'; children: ReactNode }) {
  const clase =
    tono === 'rojo'
      ? 'bg-red-50 border-red-100 text-red-800'
      : tono === 'marca'
        ? 'bg-brand-50 border-brand-100 text-gray-800'
        : 'bg-gray-50 border-gray-100 text-gray-700';
  return <p className={`text-sm border rounded-lg px-3 py-2 ${clase}`}>{children}</p>;
}
