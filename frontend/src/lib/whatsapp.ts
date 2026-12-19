/**
 * Mensajes de WhatsApp que manda el lavadero desde su propio celular.
 *
 * No pasan por ningún servidor ni por la API de Meta: el botón abre WhatsApp
 * (`wa.me`) con el mensaje ya escrito y el operario lo envía. Gratis, sin
 * riesgo de bloqueo y sin depender del bot.
 */

/** `+57 300 123 4567` → `573001234567`. Un celular colombiano sin indicativo lo recibe. */
export function soloDigitos(telefono: string): string {
  const d = telefono.replace(/\D/g, '');
  return d.length === 10 && d.startsWith('3') ? `57${d}` : d;
}

export function enlaceWhatsApp(telefono: string, mensaje: string): string {
  return `https://wa.me/${soloDigitos(telefono)}?text=${encodeURIComponent(mensaje)}`;
}

/** Abre WhatsApp con el mensaje listo. En el celular, la app; en el computador, WhatsApp Web. */
export function abrirWhatsApp(telefono: string, mensaje: string): void {
  window.open(enlaceWhatsApp(telefono, mensaje), '_blank', 'noopener');
}

const saludo = (nombre?: string | null) =>
  nombre && nombre !== 'Cliente' ? `Hola ${nombre}` : 'Hola';

/** «Tu carro está listo»: cuando el turno pasa a Listo. */
export function mensajeListo(
  t: { customer_first_name?: string | null; plate: string; brand?: string | null; model?: string | null },
  lavadero: string,
): string {
  const carro = [t.brand, t.model].filter(Boolean).join(' ');
  return `${saludo(t.customer_first_name)}, tu ${carro || 'vehículo'} de placa ${t.plate} ya está listo para recoger en ${lavadero}. ¡Te esperamos!`;
}
