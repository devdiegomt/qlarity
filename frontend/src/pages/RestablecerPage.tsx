/**
 * Crear una contraseña nueva con el enlace de un solo uso (?token=…). Al
 * terminar se cierran todas las sesiones abiertas de esa cuenta.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import MarcaQ from '../components/MarcaQ';
import { api } from '../lib/api';

export const campoPublico =
  'w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-lg focus:ring-2 focus:ring-brand-600 focus:border-transparent outline-hidden transition text-sm text-gray-900 placeholder:text-gray-400';

/** El marco de las páginas sin sesión (como el login). */
export function MarcoPublico({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center mb-6">
          <MarcaQ className="w-12 h-12" />
          <h1 className="text-lg font-semibold text-gray-900 mt-4">{titulo}</h1>
        </div>
        <div className="bg-white border border-gray-100 rounded-xl shadow-2xl shadow-sombra p-6 space-y-5">{children}</div>
      </div>
    </div>
  );
}

export default function RestablecerPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [cuenta, setCuenta] = useState<string | null>(null);
  const [invalido, setInvalido] = useState<string | null>(null);
  const [clave, setClave] = useState('');
  const [repetir, setRepetir] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [listo, setListo] = useState(false);

  useEffect(() => {
    if (!token) {
      setInvalido('Falta el enlace. Ábrelo desde el mensaje que te llegó.');
      return;
    }
    api<{ email: string }>(`/auth/restablecer?token=${encodeURIComponent(token)}`)
      .then((r) => setCuenta(r.email))
      .catch((err: Error) => setInvalido(err.message));
  }, [token]);

  const guardar = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (clave !== repetir) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setEnviando(true);
    try {
      await api('/auth/restablecer', { method: 'POST', body: { token, password: clave } });
      setListo(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <MarcoPublico titulo="Crea una contraseña nueva">
      {listo ? (
        <div className="space-y-4 text-sm text-gray-700">
          <p role="status">Listo: tu contraseña cambió y cerramos las sesiones que estaban abiertas.</p>
          <Link to="/login" className="block text-center w-full py-3 bg-brand-600 hover:bg-brand-700 text-white font-semibold rounded-lg">Iniciar sesión</Link>
        </div>
      ) : invalido ? (
        <div className="space-y-3 text-sm">
          <p role="alert" className="text-red-800">{invalido}</p>
          <Link to="/olvide" className="text-brand-700 font-semibold underline underline-offset-2">Pedir un enlace nuevo</Link>
        </div>
      ) : !cuenta ? (
        <div className="h-24 animate-pulse bg-gray-50 rounded-lg" />
      ) : (
        <form onSubmit={guardar} className="space-y-4">
          <p className="text-sm text-gray-600">Para la cuenta <strong>{cuenta}</strong>.</p>
          {error && (
            <div role="alert" className="bg-red-50 border border-red-200 text-red-800 text-sm px-4 py-3 rounded-lg">{error}</div>
          )}
          <div>
            <label htmlFor="clave" className="block etiqueta text-gray-500 mb-2">Contraseña nueva</label>
            <input id="clave" type="password" required minLength={8} autoComplete="new-password" value={clave} onChange={(e) => setClave(e.target.value)} className={campoPublico} />
            <p className="text-xs text-gray-500 mt-1">Mínimo 8 caracteres. Una frase corta es más segura que una palabra con símbolos.</p>
          </div>
          <div>
            <label htmlFor="repetir" className="block etiqueta text-gray-500 mb-2">Repítela</label>
            <input id="repetir" type="password" required autoComplete="new-password" value={repetir} onChange={(e) => setRepetir(e.target.value)} className={campoPublico} />
          </div>
          <button type="submit" disabled={enviando} className="w-full py-3 bg-brand-600 hover:bg-brand-700 text-white font-semibold rounded-lg transition disabled:opacity-50 text-sm">
            {enviando ? 'Guardando…' : 'Guardar contraseña'}
          </button>
        </form>
      )}
    </MarcoPublico>
  );
}
