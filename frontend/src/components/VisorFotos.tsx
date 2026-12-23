/**
 * Visor de fotos de la página del lavadero: la foto en grande sobre la misma
 * página, sin salir de ella. Antes cada foto era un enlace al archivo, y el
 * visitante terminaba en una pestaña con la dirección de Supabase.
 *
 * Flechas (o deslizar con el dedo) para pasar, Esc, la X o tocar afuera para
 * cerrar. Mientras está abierto la página de atrás no se desplaza, y al
 * cerrar el foco vuelve a la foto que se abrió.
 */
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

export interface FotoVisor {
  url: string;
  alt: string;
}

interface Props {
  fotos: FotoVisor[];
  /** La que se ve; null = cerrado. */
  indice: number | null;
  onCambiar(i: number): void;
  onCerrar(): void;
  /** Para el lector de pantalla: «Fotos de Lavadero El Brillante». */
  titulo: string;
}

export default function VisorFotos({ fotos, indice, onCambiar, onCerrar, titulo }: Props) {
  const cerrar = useRef<HTMLButtonElement>(null);
  const inicioToque = useRef<number | null>(null);
  const abierto = indice !== null && fotos.length > 0;
  const total = fotos.length;
  const anterior = () => indice !== null && onCambiar((indice - 1 + total) % total);
  const siguiente = () => indice !== null && onCambiar((indice + 1) % total);

  useEffect(() => {
    if (!abierto) return;
    const devolverFoco = document.activeElement as HTMLElement | null;
    cerrar.current?.focus();
    const desplazamiento = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const teclas = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCerrar();
      else if (e.key === 'ArrowLeft') anterior();
      else if (e.key === 'ArrowRight') siguiente();
    };
    window.addEventListener('keydown', teclas);
    return () => {
      window.removeEventListener('keydown', teclas);
      document.body.style.overflow = desplazamiento;
      devolverFoco?.focus?.();
    };
    // anterior/siguiente cambian con el índice; basta con reaccionar a él.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto, indice]);

  if (!abierto) return null;
  const foto = fotos[indice!];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={titulo}
      className="fixed inset-0 z-50 flex items-center justify-center"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.92)' }}
      onClick={onCerrar}
      onTouchStart={(e) => { inicioToque.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => {
        if (inicioToque.current === null) return;
        const dx = e.changedTouches[0].clientX - inicioToque.current;
        inicioToque.current = null;
        if (Math.abs(dx) > 50) (dx > 0 ? anterior : siguiente)();
      }}
    >
      <img
        key={foto.url}
        src={foto.url}
        alt={foto.alt}
        className="max-w-[94vw] max-h-[84vh] object-contain select-none"
        style={{ animation: 'visor-aparecer 0.35s ease-out both' }}
        onClick={(e) => e.stopPropagation()}
        draggable={false}
      />

      <button
        ref={cerrar}
        type="button"
        onClick={onCerrar}
        aria-label="Cerrar"
        className="absolute top-4 right-4 w-11 h-11 rounded-full flex items-center justify-center hover:bg-white/10 transition"
        style={{ color: '#ffffff' }}
      >
        <X size={26} aria-hidden="true" />
      </button>

      {total > 1 && (
        <>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); anterior(); }}
            aria-label="Foto anterior"
            className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full flex items-center justify-center hover:bg-white/10 transition"
            style={{ color: '#ffffff' }}
          >
            <ChevronLeft size={30} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); siguiente(); }}
            aria-label="Foto siguiente"
            className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full flex items-center justify-center hover:bg-white/10 transition"
            style={{ color: '#ffffff' }}
          >
            <ChevronRight size={30} aria-hidden="true" />
          </button>
          <p className="absolute bottom-5 left-1/2 -translate-x-1/2 text-sm tabular-nums" style={{ color: 'rgba(255,255,255,.75)' }} aria-live="polite">
            {indice! + 1} / {total}
          </p>
        </>
      )}
    </div>,
    document.body,
  );
}
