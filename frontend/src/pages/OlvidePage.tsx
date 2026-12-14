/**
 * «¿Olvidaste tu contraseña?»: pide el correo y, si Qlarity puede mandar
 * correos, envía un enlace de un solo uso. Mientras no haya correo (falta el
 * dominio), ofrece escribirle a soporte, que genera el enlace desde el panel
 * de superadministración. La respuesta es la misma exista o no la cuenta.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { CONTACTO_VENTAS } from '../lib/suscripcion';
import Captcha from '../components/Captcha';
import { MarcoPublico, campoPublico } from './RestablecerPage';

export default function OlvidePage() {
  const [publico, setPublico] = useState<{ captchaSiteKey: string | null; correo: boolean } | null>(null);
  const [email, setEmail] = useState('');
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [respuesta, setRespuesta] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ captchaSiteKey: string | null; correo: boolean }>('/auth/publico')
      .then(setPublico)
      .catch(() => setPublico({ captchaSiteKey: null, correo: false }));
  }, []);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setEnviando(true);
    try {
      const r = await api<{ message: string }>('/auth/olvide', { method: 'POST', body: { email: email.trim(), captcha: captcha ?? undefined } });
      setRespuesta(r.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const soporte = CONTACTO_VENTAS ? (
    <a href={CONTACTO_VENTAS} target="_blank" rel="noopener" className="text-brand-700 font-semibold underline underline-offset-2">
      Escríbenos
    </a>
  ) : (
    'Escríbenos'
  );

  return (
    <MarcoPublico titulo="Recupera tu contraseña">
      {!publico ? (
        <div className="h-24 animate-pulse bg-gray-50 rounded-lg" />
      ) : respuesta ? (
        <p role="status" className="text-sm text-gray-700">{respuesta}</p>
      ) : !publico.correo ? (
        <div className="space-y-3 text-sm text-gray-700">
          <p>
            {soporte} por WhatsApp desde el número del lavadero y te enviamos un enlace para crear una contraseña nueva.
          </p>
          <p className="text-gray-500">
            Si eres operario, pídele al administrador de tu lavadero que te ponga una contraseña nueva desde Usuarios.
          </p>
        </div>
      ) : (
        <form onSubmit={enviar} className="space-y-4">
          {error && (
            <div role="alert" className="bg-red-50 border border-red-200 text-red-800 text-sm px-4 py-3 rounded-lg">
              {error}
            </div>
          )}
          <p className="text-sm text-gray-600">Te enviamos un enlace para crear una contraseña nueva. Vence en 30 minutos.</p>
          <div>
            <label htmlFor="email" className="block etiqueta text-gray-500 mb-2">Correo</label>
            <input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={campoPublico} placeholder="tu@correo.com" />
          </div>
          {publico.captchaSiteKey && <Captcha clave={publico.captchaSiteKey} onToken={setCaptcha} />}
          <button type="submit" disabled={enviando || (Boolean(publico.captchaSiteKey) && !captcha)} className="w-full py-3 bg-brand-600 hover:bg-brand-700 text-white font-semibold rounded-lg transition disabled:opacity-50 text-sm">
            {enviando ? 'Enviando…' : 'Enviar enlace'}
          </button>
        </form>
      )}
      <p className="text-center text-sm pt-3 border-t border-gray-100">
        <Link to="/login" className="text-brand-700 hover:text-brand-800 font-semibold">Volver a iniciar sesión</Link>
      </p>
    </MarcoPublico>
  );
}
