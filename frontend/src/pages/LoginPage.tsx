import { useState, type FormEvent } from 'react';
import MarcaQ from '../components/MarcaQ';
import { useAuth } from '../hooks/useAuth';
import { useNavigate, Link } from 'react-router-dom';
import { ApiError } from '../lib/api';

export default function LoginPage() {
  const { login, verificarDosPasos } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [error, setError]       = useState('');
  const [loading, setLoading]   = useState(false);
  // Segundo paso: si la cuenta tiene verificación en dos pasos, la contraseña
  // sola no abre sesión y el servidor devuelve un desafío (vale 5 minutos).
  const [desafio, setDesafio]   = useState<string | null>(null);
  const [codigo, setCodigo]     = useState('');

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      if (desafio) {
        await verificarDosPasos(desafio, codigo);
        navigate('/');
        return;
      }
      const r = await login(email, password);
      if ('desafio' in r) {
        setDesafio(r.desafio);
        setPassword('');
        return;
      }
      navigate('/');
    } catch (err) {
      // El desafío venció (5 minutos): volver a pedir correo y contraseña.
      if (desafio && err instanceof ApiError && err.status === 401 && /venció/.test(err.message)) {
        setDesafio(null);
        setCodigo('');
      }
      const msg = err instanceof ApiError ? err.message : (err as Error).message;
      setError(msg || 'Error al iniciar sesión');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4 py-10">
      <div className="w-full max-w-sm">
        {/* Marca: la Q y la palabra, ancha y espaciada, con una línea de latón. */}
        <div className="mb-10">
          <div className="flex items-center gap-3">
            <MarcaQ size={30} className="text-brand-600 shrink-0" />
            <p
              className="text-[1.6rem] font-semibold uppercase text-gray-900 leading-none"
              style={{ fontStretch: '125%', letterSpacing: '0.18em' }}
            >
              Qlarity
            </p>
          </div>
          <div aria-hidden="true" className="w-10 h-px bg-brand-600 my-4" />
          <h1 className="text-sm font-normal text-gray-500" style={{ fontStretch: '100%' }}>Panel del lavadero</h1>
        </div>

        {/* Card */}
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-gray-100 rounded-xl shadow-2xl shadow-sombra p-6 space-y-5"
        >
          {error && (
            <div role="alert" className="bg-red-50 border border-red-200 text-red-800 text-sm px-4 py-3 rounded-lg">
              {error}
            </div>
          )}

          {desafio ? (
            <div>
              <label htmlFor="codigo" className="block etiqueta text-gray-500 mb-2">
                Código de verificación
              </label>
              <input
                id="codigo"
                value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                required
                autoFocus
                inputMode="text"
                autoComplete="one-time-code"
                maxLength={20}
                className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-lg focus:ring-2 focus:ring-brand-600 focus:border-transparent outline-hidden transition text-lg tracking-widest text-gray-900 placeholder:text-gray-400 placeholder:text-sm placeholder:tracking-normal"
                placeholder="123456"
              />
              <p className="text-xs text-gray-500 mt-2">
                Escribe el código de 6 dígitos de tu app autenticadora. Si no tienes el
                teléfono, usa uno de tus códigos de respaldo.
              </p>
              <p className="text-right mt-2">
                <button
                  type="button"
                  onClick={() => { setDesafio(null); setCodigo(''); setError(''); }}
                  className="text-xs text-brand-700 hover:text-brand-800 font-semibold"
                >
                  Entrar con otra cuenta
                </button>
              </p>
            </div>
          ) : (
            <>
            <div>
              <label htmlFor="email" className="block etiqueta text-gray-500 mb-2">
                Correo
              </label>
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-lg focus:ring-2 focus:ring-brand-600 focus:border-transparent outline-hidden transition text-sm text-gray-900 placeholder:text-gray-400"
                placeholder="tu@correo.com"
              />
            </div>

            <div>
              <label htmlFor="password" className="block etiqueta text-gray-500 mb-2">
                Contraseña
              </label>
              <input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
                className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-lg focus:ring-2 focus:ring-brand-600 focus:border-transparent outline-hidden transition text-sm text-gray-900 placeholder:text-gray-400"
                placeholder="••••••••"
              />
              <p className="text-right mt-2">
                <Link to="/olvide" className="text-xs text-brand-700 hover:text-brand-800 font-semibold">
                  ¿Olvidaste tu contraseña?
                </Link>
              </p>
            </div>
            </>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 bg-brand-600 hover:bg-brand-700 text-white font-semibold rounded-lg transition disabled:opacity-50 disabled:cursor-not-allowed text-sm"
          >
            {loading ? 'Ingresando...' : desafio ? 'Verificar' : 'Ingresar'}
          </button>

          {/* Signup link - feature de Phase 3 (onboarding self-service) */}
          <div className="text-center text-sm text-gray-500 pt-3 border-t border-gray-100">
            ¿No tienes cuenta?{' '}
            <Link to="/signup" className="text-brand-700 hover:text-brand-800 font-semibold">
              Crea tu lavadero
            </Link>
          </div>
        </form>

        <p className="text-center text-xs text-gray-500 mt-6">
          <Link to="/privacidad" className="hover:text-gray-800 underline underline-offset-2">
            Política de tratamiento de datos
          </Link>
        </p>
      </div>
    </div>
  );
}