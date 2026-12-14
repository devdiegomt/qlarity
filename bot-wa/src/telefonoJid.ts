/**
 * El teléfono real de quien escribe, a partir de la llave del mensaje.
 *
 * WhatsApp identifica a muchos contactos con un LID (`123…@lid`) en lugar del
 * número. El backend necesita el número para encontrar al cliente, así que se
 * busca en este orden:
 *
 * 1. `remoteJidAlt`: el otro identificador del mismo contacto. Si el mensaje
 *    llegó por LID, es el JID de número. (En Baileys 6 se llamaba `senderPn`.)
 * 2. `remoteJid`, si ya es un número (`…@s.whatsapp.net`).
 * 3. El mapa LID → JID que arma el bot con `contacts.upsert`.
 *
 * Devuelve null si no hay cómo saberlo: el backend nunca debe recibir un LID
 * disfrazado de número.
 *
 * Va aparte de baileys.ts para poder probarlo: Baileys 7 es un módulo ESM y
 * jest no lo carga.
 */

export interface LlaveMensaje {
  remoteJid?: string | null;
  remoteJidAlt?: string | null;
}

/** `573001234567:12@s.whatsapp.net` → `+573001234567`; un LID → null. */
export function phoneFromJid(value?: string | null): string | null {
  if (!value) return null;
  const [usuario, servidor] = value.split('@');
  if (servidor === 'lid') return null;
  // Sin el sufijo de dispositivo (`:12`) ni el de agente (`_1`).
  const user = (usuario ?? '').split(':')[0].split('_')[0];
  if (!user || !/^\d{7,15}$/.test(user)) return null;
  return '+' + user;
}

export function resolveCustomerPhone(key: LlaveMensaje, lidToJid: ReadonlyMap<string, string>): string | null {
  const alterno = phoneFromJid(key.remoteJidAlt);
  if (alterno) return alterno;

  const directo = phoneFromJid(key.remoteJid);
  if (directo) return directo;

  if (key.remoteJid?.endsWith('@lid')) {
    return phoneFromJid(lidToJid.get(key.remoteJid));
  }
  return null;
}
