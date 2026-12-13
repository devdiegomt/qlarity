/**
 * Qué contraseña nueva se acepta (registro, crear usuario, cambiarla,
 * restablecerla).
 *
 * Sigue la guía del NIST (SP 800-63B): largo mínimo y rechazar las que están
 * en las listas de contraseñas filtradas o son obvias, **sin** reglas de
 * composición («una mayúscula, un símbolo…»), que sólo empujan a usar
 * «Qlarity2026!». El ataque que esto frena es el de probar las contraseñas más
 * comunes contra muchas cuentas; el límite del login frena el resto.
 */

export const LARGO_MINIMO = 8;
export const LARGO_MAXIMO = 128; // bcrypt sólo mira los primeros 72 bytes; más es abuso.

/** Las más usadas en Colombia y en el mundo, y las obvias de este negocio. */
const COMUNES = new Set(
  [
    '12345678', '123456789', '1234567890', '0123456789', '87654321', '11111111', '00000000', '12341234',
    '11223344', '12121212', '123123123', '1q2w3e4r', '1qaz2wsx', 'qwertyui', 'qwerty123', 'qwertyuiop',
    'asdfghjk', 'asdf1234', 'zxcvbnm1', 'password', 'password1', 'password123', 'passw0rd', 'contraseña',
    'contrasena', 'contraseña1', 'contrasena1', 'contraseña123', 'contrasena123', 'iloveyou', 'teamo123',
    'colombia', 'colombia1', 'colombia123', 'bogota123', 'medellin', 'medellin1', 'millonarios', 'nacional1',
    'america1', 'abcd1234', 'abc12345', 'abcdefgh', 'administrador', 'admin123', 'admin1234', 'administrator',
    'superadmin', 'qlarity', 'qlarity1', 'qlarity123', 'lavadero', 'lavadero1', 'lavadero123', 'carwash1',
    'carwash123', 'lavautos', 'autolavado', 'bienvenido', 'bienvenida', 'welcome1', 'welcome123', 'sunshine',
    'princesa', 'princess', 'football', 'futbol123', 'monkey123', 'dragon123', 'master123', 'letmein1',
    'trustno1', 'baseball', 'superman', 'batman123', 'starwars', 'pokemon1', 'whatever', 'computer',
    'internet', 'samsung1', 'iphone123', 'cambiame', 'cambiar123', 'temporal', 'temporal1', 'temporal123',
    'prueba123', 'test1234', 'testing1', 'demo1234',
  ].map((c) => c.toLowerCase()),
);

/** Un caracter repetido, o una secuencia (abcdefgh, 98765432). */
function esObvia(clave: string): boolean {
  if (/^(.)\1+$/.test(clave)) return true;
  const c = clave.toLowerCase();
  let sube = true;
  let baja = true;
  for (let i = 1; i < c.length; i++) {
    const d = c.charCodeAt(i) - c.charCodeAt(i - 1);
    if (d !== 1) sube = false;
    if (d !== -1) baja = false;
  }
  return sube || baja;
}

/** Por qué no sirve esta contraseña, o null si sirve. */
export function problemaDeClave(clave: string, contexto: { email?: string | null; nombres?: Array<string | null | undefined> } = {}): string | null {
  if (clave.length < LARGO_MINIMO) return `La contraseña debe tener al menos ${LARGO_MINIMO} caracteres`;
  if (clave.length > LARGO_MAXIMO) return `La contraseña puede tener máximo ${LARGO_MAXIMO} caracteres`;
  const c = clave.toLowerCase().trim();
  if (COMUNES.has(c) || esObvia(c)) return 'Esa contraseña es de las más usadas y fáciles de adivinar. Elige otra.';
  const usuario = contexto.email?.split('@')[0]?.toLowerCase();
  const propios = [usuario, ...(contexto.nombres ?? []).map((n) => n?.toLowerCase())].filter((v): v is string => Boolean(v && v.length >= 4));
  if (propios.some((p) => c === p || c.replace(/\d+$/, '') === p)) return 'La contraseña no puede ser tu correo o tu nombre. Elige otra.';
  return null;
}
