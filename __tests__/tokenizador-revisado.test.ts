/**
 * La copia de epayco.min.js que usa el panel para guardar la tarjeta
 * (frontend/public/vendor) es la que se revisó: la limpia que ePayco publicó
 * el 30 de noviembre de 2026 (last-modified 22:08:11 UTC), después de quitar
 * el bloque que el 29 leía todos los campos de la página y los mandaba a
 * dashboard.davipay.com.
 *
 * Si cambia un byte, esta prueba falla: una versión nueva se revisa entera
 * antes de reemplazarla (ver pagoAutomatico.ts y docs/05-seguridad.md).
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const ARCHIVO = path.join(__dirname, '../frontend/public/vendor/epayco-tokenizador-1c21a240.js');
const HUELLA = '1c21a2405849fda1b6d873f44c0622b9cdae0cd9d5d9fec4024ca6f0e7059a45';

describe('el tokenizador de ePayco que usa el panel', () => {
  const codigo = fs.readFileSync(ARCHIVO, 'utf8');

  it('es exactamente la versión revisada', () => {
    expect(crypto.createHash('sha256').update(fs.readFileSync(ARCHIVO)).digest('hex')).toBe(HUELLA);
  });

  it('sólo habla con api.secure.payco.co y no tiene formas de sacar datos a escondidas', () => {
    const dominios = new Set(codigo.match(/https?:\/\/[a-zA-Z0-9.-]+\.[a-z]{2,}/g));
    expect([...dominios]).toEqual(['https://api.secure.payco.co']);
    for (const prohibido of ['sendBeacon', 'davipay', 'fetch(', 'document.cookie', 'eval(', 'new Function', 'querySelectorAll']) {
      expect(codigo).not.toContain(prohibido);
    }
  });
});
