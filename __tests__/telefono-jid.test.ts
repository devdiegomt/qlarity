/**
 * El teléfono de quien le escribe al bot (bot-wa/src/telefonoJid.ts), con las
 * llaves de mensaje de Baileys 7: el número llega en `remoteJidAlt` (en el 6
 * era `senderPn`). Lo que más importa: un LID nunca sale como teléfono.
 */
import { phoneFromJid, resolveCustomerPhone } from '../bot-wa/src/telefonoJid';

const LID = '123456789012345@lid';
const PN = '573001234567@s.whatsapp.net';

describe('teléfono desde el JID', () => {
  it('saca el número y descarta dispositivo y agente', () => {
    expect(phoneFromJid(PN)).toBe('+573001234567');
    expect(phoneFromJid('573001234567:12@s.whatsapp.net')).toBe('+573001234567');
    expect(phoneFromJid('573001234567_1:3@s.whatsapp.net')).toBe('+573001234567');
  });

  it('un LID no es un teléfono', () => {
    expect(phoneFromJid(LID)).toBeNull();
    expect(phoneFromJid('12@s.whatsapp.net')).toBeNull();
    expect(phoneFromJid(undefined)).toBeNull();
  });
});

describe('teléfono de quien escribe (Baileys 7)', () => {
  const vacio = new Map<string, string>();

  it('mensaje por LID: el número viene en remoteJidAlt', () => {
    expect(resolveCustomerPhone({ remoteJid: LID, remoteJidAlt: PN }, vacio)).toBe('+573001234567');
  });

  it('mensaje por número: remoteJidAlt trae el LID, y se usa remoteJid', () => {
    expect(resolveCustomerPhone({ remoteJid: PN, remoteJidAlt: LID }, vacio)).toBe('+573001234567');
  });

  it('LID sin alterno: se busca en el mapa de contactos', () => {
    expect(resolveCustomerPhone({ remoteJid: LID }, new Map([[LID, PN]]))).toBe('+573001234567');
  });

  it('LID sin alterno ni contacto: null, nunca el LID', () => {
    expect(resolveCustomerPhone({ remoteJid: LID }, vacio)).toBeNull();
  });
});
