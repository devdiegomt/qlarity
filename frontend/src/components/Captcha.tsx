/**
 * Captcha de Cloudflare Turnstile (casi siempre invisible: no le pide nada a
 * una persona). Lo usan las páginas públicas: reservas, registro y «olvidé mi
 * contraseña». Sólo aparece si el backend manda la clave pública.
 */
import { useEffect, useRef } from 'react';

declare global {
  interface Window {
    turnstile?: {
      render(el: HTMLElement, opciones: { sitekey: string; callback(token: string): void; 'expired-callback'(): void; language?: string }): string;
    };
  }
}

export default function Captcha({ clave, onToken }: { clave: string; onToken(t: string | null): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const pintar = () => {
      if (ref.current && window.turnstile && !ref.current.dataset.listo) {
        ref.current.dataset.listo = '1';
        window.turnstile.render(ref.current, {
          sitekey: clave,
          callback: (t) => onToken(t),
          'expired-callback': () => onToken(null),
          language: 'es',
        });
      }
    };
    if (window.turnstile) {
      pintar();
      return;
    }
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = pintar;
    document.head.appendChild(s);
  }, [clave, onToken]);
  return <div ref={ref} className="min-h-[65px]" />;
}
