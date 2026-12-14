/**
 * Verificación en dos pasos, en «Mi cuenta». Ver backend
 * modules/auth/dosPasos.ts.
 *
 * Activar: contraseña → QR para la app autenticadora → primer código → 10
 * códigos de respaldo (se ven una sola vez) → se cierran todas las sesiones y
 * se vuelve a entrar, ya con el código. Para el superadministrador es
 * obligatoria: sin ella el panel de administración no abre.
 *
 * El QR se dibuja acá (qrcode-generator, sin red): la semilla no sale del
 * navegador hacia ningún servicio de QR.
 */
import { ShieldCheck, ShieldAlert } from 'lucide-react';
import qrcode from 'qrcode-generator';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../hooks/useAuth';
import { useToast } from './ui';

interface Estado {
  activa: boolean;
  codigosRespaldo: number;
  obligatoria: boolean;
}

type Paso =
  | { tipo: 'reposo' }
  | { tipo: 'clave' }
  | { tipo: 'qr'; secreto: string; uri: string }
  | { tipo: 'respaldo'; codigos: string[] }
  | { tipo: 'desactivar' };

const mensaje = (err: unknown, porDefecto: string) =>
  (err instanceof ApiError ? err.message : (err as Error).message) || porDefecto;

const input =
  'w-full px-3 py-2.5 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-brand-500 outline-hidden';
const botonPrincipal =
  'w-full py-2.5 bg-brand-600 hover:bg-brand-700 text-white font-semibold rounded-xl transition disabled:opacity-50 text-sm';

export default function DosPasos() {
  const { logout } = useAuth();
  const toast = useToast();
  const [estado, setEstado] = useState<Estado | null>(null);
  const [paso, setPaso] = useState<Paso>({ tipo: 'reposo' });
  const [password, setPassword] = useState('');
  const [codigo, setCodigo] = useState('');
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    api<Estado>('/auth/2fa').then(setEstado).catch(() => setEstado(null));
  }, []);

  const limpiar = () => { setPassword(''); setCodigo(''); };

  async function iniciar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setEnviando(true);
    try {
      const r = await api<{ secreto: string; uri: string }>('/auth/2fa/iniciar', { method: 'POST', body: { password } });
      limpiar();
      setPaso({ tipo: 'qr', ...r });
    } catch (err) {
      toast.error(mensaje(err, 'No se pudo empezar'));
    } finally {
      setEnviando(false);
    }
  }

  async function activar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setEnviando(true);
    try {
      const r = await api<{ codigos: string[] }>('/auth/2fa/activar', { method: 'POST', body: { codigo: codigo.replace(/\s/g, '') } });
      limpiar();
      setPaso({ tipo: 'respaldo', codigos: r.codigos });
    } catch (err) {
      toast.error(mensaje(err, 'No se pudo activar'));
    } finally {
      setEnviando(false);
    }
  }

  async function desactivar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setEnviando(true);
    try {
      const r = await api<{ message: string }>('/auth/2fa/desactivar', { method: 'POST', body: { password, codigo } });
      limpiar();
      toast.success(r.message);
      setPaso({ tipo: 'reposo' });
      setEstado((s) => (s ? { ...s, activa: false, codigosRespaldo: 0 } : s));
    } catch (err) {
      toast.error(mensaje(err, 'No se pudo desactivar'));
    } finally {
      setEnviando(false);
    }
  }

  if (!estado) return null;

  return (
    <section aria-labelledby="dos-pasos" className="bg-white rounded-2xl border border-gray-100 p-5 space-y-4">
      <div className="flex items-start gap-3">
        {estado.activa
          ? <ShieldCheck aria-hidden="true" size={22} strokeWidth={1.6} className="text-green-600 shrink-0 mt-0.5" />
          : <ShieldAlert aria-hidden="true" size={22} strokeWidth={1.6} className="text-amber-600 shrink-0 mt-0.5" />}
        <div>
          <h2 id="dos-pasos" className="text-sm font-semibold text-gray-900">Verificación en dos pasos</h2>
          <p className="text-xs text-gray-500 mt-1">
            {estado.activa
              ? `Activa. Al entrar te pedimos el código de tu app autenticadora. Te quedan ${estado.codigosRespaldo} códigos de respaldo.`
              : 'Además de la contraseña, un código de tu teléfono que cambia cada 30 segundos. Si alguien consigue tu contraseña, no entra sin tu teléfono.'}
          </p>
        </div>
      </div>

      {estado.obligatoria && !estado.activa && paso.tipo !== 'respaldo' && (
        <p role="alert" className="text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2">
          Es obligatoria para el superadministrador: el panel de administración no abre hasta que la actives.
        </p>
      )}

      {paso.tipo === 'reposo' && !estado.activa && (
        <button type="button" onClick={() => setPaso({ tipo: 'clave' })} className={botonPrincipal}>
          Activar verificación en dos pasos
        </button>
      )}
      {paso.tipo === 'reposo' && estado.activa && (
        <button
          type="button"
          onClick={() => setPaso({ tipo: 'desactivar' })}
          className="text-xs font-semibold text-red-700 hover:text-red-800"
        >
          Desactivar
        </button>
      )}

      {paso.tipo === 'clave' && (
        <form onSubmit={iniciar} className="space-y-3">
          <Campo id="dp-clave" label="Tu contraseña" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
          <Botones enviando={enviando} texto="Continuar" onCancelar={() => { limpiar(); setPaso({ tipo: 'reposo' }); }} />
        </form>
      )}

      {paso.tipo === 'qr' && (
        <form onSubmit={activar} className="space-y-3">
          <ol className="text-xs text-gray-600 space-y-1 list-decimal pl-4">
            <li>Instala una app autenticadora (Google Authenticator, Microsoft Authenticator, 1Password...).</li>
            <li>En la app, agrega una cuenta y escanea este código.</li>
            <li>Escribe el código de 6 dígitos que te muestra.</li>
          </ol>
          <CodigoQr uri={paso.uri} />
          <details className="text-xs text-gray-500">
            <summary className="cursor-pointer">¿No puedes escanear? Escribe esta clave en la app</summary>
            <code className="block mt-2 font-mono text-gray-800 break-all select-all" aria-label="Clave para la app">
              {paso.secreto.match(/.{1,4}/g)?.join(' ')}
            </code>
          </details>
          <Campo
            id="dp-codigo"
            label="Código de 6 dígitos"
            value={codigo}
            onChange={setCodigo}
            autoComplete="one-time-code"
            inputMode="numeric"
          />
          <Botones enviando={enviando} texto="Activar" onCancelar={() => { limpiar(); setPaso({ tipo: 'reposo' }); }} />
        </form>
      )}

      {paso.tipo === 'respaldo' && (
        <div className="space-y-3">
          <p role="status" className="text-sm text-gray-900 font-medium">Verificación en dos pasos activada.</p>
          <p className="text-xs text-gray-600">
            Guarda estos códigos de respaldo en un lugar seguro (no en este teléfono). Cada uno sirve
            <strong> una sola vez</strong> para entrar si pierdes el teléfono. <strong>No los vas a volver a ver.</strong>
          </p>
          <ul aria-label="Códigos de respaldo" className="grid grid-cols-2 gap-2 font-mono text-sm bg-gray-50 rounded-lg p-3">
            {paso.codigos.map((c) => <li key={c}>{c}</li>)}
          </ul>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(paso.codigos.join('\n')).then(
                () => toast.success('Códigos copiados'),
                () => toast.error('No se pudo copiar; anótalos a mano'),
              );
            }}
            className="w-full py-2 border border-gray-200 rounded-xl text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Copiar códigos
          </button>
          <p className="text-xs text-gray-500">
            Por seguridad se cerraron todas las sesiones. Entra de nuevo con tu contraseña y el código.
          </p>
          <button type="button" onClick={() => void logout()} className={botonPrincipal}>
            Ya los guardé, entrar de nuevo
          </button>
        </div>
      )}

      {paso.tipo === 'desactivar' && (
        <form onSubmit={desactivar} className="space-y-3">
          <Campo id="dp-clave2" label="Tu contraseña" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
          <Campo
            id="dp-codigo2"
            label="Código de la app o de respaldo"
            value={codigo}
            onChange={setCodigo}
            autoComplete="one-time-code"
          />
          <Botones enviando={enviando} texto="Desactivar" onCancelar={() => { limpiar(); setPaso({ tipo: 'reposo' }); }} />
        </form>
      )}
    </section>
  );
}

function CodigoQr({ uri }: { uri: string }) {
  const src = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(uri);
    qr.make();
    return qr.createDataURL(5, 4);
  }, [uri]);
  // Fondo blanco siempre: en modo oscuro un QR invertido no lo leen todas las apps.
  return (
    <div className="flex justify-center">
      <img src={src} alt="Código QR para la app autenticadora" className="bg-white p-2 rounded-lg w-48 h-48 [image-rendering:pixelated]" />
    </div>
  );
}

interface CampoProps {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  type?: string;
  inputMode?: 'numeric' | 'text';
}

function Campo({ id, label, value, onChange, autoComplete, type = 'text', inputMode }: CampoProps) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
      <input
        id={id}
        type={type}
        value={value}
        required
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        inputMode={inputMode}
        maxLength={type === 'password' ? 200 : 20}
        className={input}
      />
    </div>
  );
}

function Botones({ enviando, texto, onCancelar }: { enviando: boolean; texto: string; onCancelar: () => void }) {
  return (
    <div className="flex gap-2">
      <button type="button" onClick={onCancelar} className="flex-1 py-2.5 border border-gray-200 rounded-xl text-sm font-medium text-gray-700 hover:bg-gray-50">
        Cancelar
      </button>
      <button type="submit" disabled={enviando} className={`flex-1 ${botonPrincipal}`}>
        {enviando ? 'Un momento...' : texto}
      </button>
    </div>
  );
}
