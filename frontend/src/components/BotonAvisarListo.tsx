/**
 * «Avisar por WhatsApp» cuando el carro está listo: abre WhatsApp en el
 * celular del lavadero con el mensaje escrito (ver lib/whatsapp.ts). No usa
 * el bot ni la API de Meta.
 *
 * Marca «Avisado» mientras la pantalla esté abierta, para que se note a quién
 * ya se le escribió; no se guarda en la base.
 */
import { Check, MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { abrirWhatsApp, mensajeListo } from '../lib/whatsapp';

interface Props {
  turno: {
    customer_first_name?: string | null;
    customer_phone?: string | null;
    plate: string;
    brand?: string | null;
    model?: string | null;
  };
  className?: string;
}

export default function BotonAvisarListo({ turno, className = '' }: Props) {
  const { user } = useAuth();
  const [avisado, setAvisado] = useState(false);
  if (!turno.customer_phone) return null;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        abrirWhatsApp(turno.customer_phone!, mensajeListo(turno, user?.tenant?.name ?? 'el lavadero'));
        setAvisado(true);
      }}
      title="Abre WhatsApp con el mensaje «tu carro está listo» para enviarlo desde este celular"
      className={`w-full flex items-center justify-center gap-1.5 text-xs font-semibold py-2 rounded-lg border transition ${
        avisado
          ? 'border-green-600/40 text-green-800 bg-green-50'
          : 'border-gray-200 text-gray-700 hover:bg-gray-100'
      } ${className}`}
    >
      {avisado ? <Check aria-hidden="true" size={14} /> : <MessageCircle aria-hidden="true" size={14} />}
      {avisado ? 'Avisado' : 'Avisar por WhatsApp'}
    </button>
  );
}
