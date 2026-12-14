/**
 * Verificación en dos pasos (modules/auth/dosPasos.ts): la matemática del
 * TOTP contra los vectores del RFC 6238, y el recorrido completo con un
 * superadministrador propio de la suite — obligatoria para entrar al panel de
 * administración, activar, entrar con código, que un código no sirva dos
 * veces, códigos de respaldo de un solo uso, bloqueo al quinto error y
 * desactivar.
 */
import request from 'supertest';
import app from '../src/index';
import * as db from '../src/shared/db';
import { config } from '../src/config';
import { hashPassword } from '../src/shared/utils/password';
import { NOMBRE_COOKIE, CABECERA_INTENCION } from '../src/modules/auth/cookies';
import {
  aBase32, deBase32, codigoHotp, pasoDe, pasoValido, PERIODO_S, MAX_FALLOS,
} from '../src/modules/auth/dosPasos';

const EMAIL = `sa-2fa-${Date.now()}@ci.local`;
const PASSWORD = 'una-clave-de-superadmin-larga';
const antes = config.SUPERADMIN_2FA;

const entrar = () => request(app).post('/api/auth/login').send({ email: EMAIL, password: PASSWORD });
const conToken = (t: string) => ({ Authorization: `Bearer ${t}` });
const cookieDe = (res: request.Response) =>
  ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${NOMBRE_COOKIE}=`))?.split(';')[0];

beforeAll(async () => {
  (config as { SUPERADMIN_2FA: string }).SUPERADMIN_2FA = 'obligatoria';
  await db.queryAdmin(
    `INSERT INTO users (tenant_id, email, password_hash, first_name, last_name, role)
     VALUES (NULL, $1, $2, 'Super', 'DosPasos', 'super_admin')`,
    [EMAIL, await hashPassword(PASSWORD)],
  );
});

afterAll(async () => {
  (config as { SUPERADMIN_2FA: string }).SUPERADMIN_2FA = antes;
  await db.queryAdmin('DELETE FROM users WHERE email = $1', [EMAIL]);
  await db.pool.end();
});

describe('TOTP', () => {
  // RFC 6238, apéndice B (SHA-1, semilla "12345678901234567890", 8 dígitos).
  const semilla = Buffer.from('12345678901234567890');
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
  ])('vector del RFC en t=%i', (t, esperado) => {
    expect(codigoHotp(semilla, Math.floor(t / PERIODO_S), 8)).toBe(esperado);
  });

  it('base32 ida y vuelta (RFC 4648)', () => {
    expect(aBase32(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(deBase32('MZXW 6YTB OI').toString()).toBe('foobar');
  });

  it('acepta un paso de tolerancia hacia cada lado, no dos', () => {
    const ahora = 1_700_000_000_000;
    const p = pasoDe(ahora);
    expect(pasoValido(semilla, codigoHotp(semilla, p - 1), ahora)).toBe(p - 1);
    expect(pasoValido(semilla, codigoHotp(semilla, p + 1), ahora)).toBe(p + 1);
    expect(pasoValido(semilla, codigoHotp(semilla, p + 2), ahora)).toBeNull();
    expect(pasoValido(semilla, 'abcdef', ahora)).toBeNull();
  });
});

describe('verificación en dos pasos del superadministrador', () => {
  let secreto: Buffer;
  let respaldo: string[];

  it('sin activarla, el panel de administración no responde', async () => {
    const login = await entrar();
    expect(login.status).toBe(200);
    const r = await request(app).get('/api/superadmin/dashboard').set(conToken(login.body.accessToken));
    expect(r.status).toBe(403);
    expect(r.body.details).toEqual({ codigo: '2FA_REQUERIDA' });

    const me = await request(app).get('/api/auth/me').set(conToken(login.body.accessToken));
    expect(me.body.dosPasos).toEqual({ activa: false, obligatoria: true });
  });

  it('activarla pide la contraseña y un código correcto; da 10 códigos de respaldo y cierra las sesiones', async () => {
    const login = await entrar();
    const token = login.body.accessToken as string;
    const cookie = cookieDe(login)!;

    const mal = await request(app).post('/api/auth/2fa/iniciar').set(conToken(token)).send({ password: 'otra' });
    expect(mal.status).toBe(400);

    const ini = await request(app).post('/api/auth/2fa/iniciar').set(conToken(token)).send({ password: PASSWORD });
    expect(ini.status).toBe(200);
    expect(ini.body.uri).toMatch(/^otpauth:\/\/totp\/Qlarity%3Asa-2fa-.*issuer=Qlarity/);
    secreto = deBase32(ini.body.secreto);

    // En la base queda cifrada, no la semilla tal cual.
    const { rows } = await db.queryAdmin<{ totp_secreto: string }>('SELECT totp_secreto FROM users WHERE email = $1', [EMAIL]);
    expect(rows[0].totp_secreto).not.toContain(ini.body.secreto);

    const equivocado = await request(app).post('/api/auth/2fa/activar').set(conToken(token)).send({ codigo: '000000' });
    expect(equivocado.status).toBe(400);

    const act = await request(app).post('/api/auth/2fa/activar').set(conToken(token))
      .send({ codigo: codigoHotp(secreto, pasoDe()) });
    expect(act.status).toBe(200);
    expect(act.body.codigos).toHaveLength(10);
    expect(act.body.codigos[0]).toMatch(/^[a-z2-7]{5}-[a-z2-7]{5}$/);
    respaldo = act.body.codigos;

    // La sesión abierta con la contraseña sola ya no se renueva.
    const ref = await request(app).post('/api/auth/refresh').set('Cookie', cookie).set(CABECERA_INTENCION, '1');
    expect(ref.status).toBe(401);
  });

  it('con ella activa, la contraseña sola no abre sesión: devuelve un desafío', async () => {
    const login = await entrar();
    expect(login.status).toBe(200);
    expect(login.body.requiere2fa).toBe(true);
    expect(login.body.accessToken).toBeUndefined();
    expect(cookieDe(login)).toBeUndefined();

    // El desafío no sirve como sesión.
    const r = await request(app).get('/api/auth/me').set(conToken(login.body.desafio));
    expect(r.status).toBe(401);
  });

  it('el código abre la sesión, una sola vez; el mismo código no sirve de nuevo', async () => {
    const { body } = await entrar();
    const codigo = codigoHotp(secreto, pasoDe() + 1); // el de activar ya se usó
    const ok = await request(app).post('/api/auth/2fa/verificar').send({ desafio: body.desafio, codigo });
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toBeTruthy();
    expect(cookieDe(ok)).toBeTruthy();

    const panel = await request(app).get('/api/superadmin/dashboard').set(conToken(ok.body.accessToken));
    expect(panel.status).toBe(200);

    const otra = await request(app).post('/api/auth/2fa/verificar').send({ desafio: body.desafio, codigo });
    expect(otra.status).toBe(401);
  });

  it('un código de respaldo sirve una vez', async () => {
    const { body } = await entrar();
    const r1 = await request(app).post('/api/auth/2fa/verificar').send({ desafio: body.desafio, codigo: respaldo[0].toUpperCase() });
    expect(r1.status).toBe(200);
    const r2 = await request(app).post('/api/auth/2fa/verificar').send({ desafio: body.desafio, codigo: respaldo[0] });
    expect(r2.status).toBe(401);

    const estado = await request(app).get('/api/auth/2fa').set(conToken(r1.body.accessToken));
    expect(estado.body).toEqual({ activa: true, codigosRespaldo: 9, obligatoria: true });
  });

  it(`al ${MAX_FALLOS}.º código equivocado se bloquea 15 minutos, aunque después llegue el correcto`, async () => {
    // Los errores de las pruebas anteriores (el código repetido) ya cuentan.
    await db.queryAdmin('UPDATE users SET totp_fallos = 0 WHERE email = $1', [EMAIL]);
    const { body } = await entrar();
    for (let i = 1; i < MAX_FALLOS; i++) {
      const r = await request(app).post('/api/auth/2fa/verificar').send({ desafio: body.desafio, codigo: '000000' });
      expect(r.status).toBe(401);
    }
    const quinto = await request(app).post('/api/auth/2fa/verificar').send({ desafio: body.desafio, codigo: '000000' });
    expect(quinto.status).toBe(429);
    const bueno = await request(app).post('/api/auth/2fa/verificar').send({ desafio: body.desafio, codigo: respaldo[1] });
    expect(bueno.status).toBe(429);
    await db.queryAdmin('UPDATE users SET totp_bloqueado_hasta = NULL WHERE email = $1', [EMAIL]);
  });

  it('si la contraseña cambia, el desafío pendiente deja de servir', async () => {
    const { body } = await entrar();
    await db.queryAdmin('UPDATE users SET password_hash = $1 WHERE email = $2', [await hashPassword(PASSWORD), EMAIL]);
    const r = await request(app).post('/api/auth/2fa/verificar').send({ desafio: body.desafio, codigo: respaldo[2] });
    expect(r.status).toBe(401);
    expect(r.body.error).toMatch(/venció/);
  });

  it('desactivarla pide contraseña y código; después el panel vuelve a cerrarse', async () => {
    const { body } = await entrar();
    const ses = await request(app).post('/api/auth/2fa/verificar').send({ desafio: body.desafio, codigo: respaldo[3] });
    const token = ses.body.accessToken as string;

    const sinCodigo = await request(app).post('/api/auth/2fa/desactivar').set(conToken(token))
      .send({ password: PASSWORD, codigo: '000000' });
    expect(sinCodigo.status).toBe(400);
    const ok = await request(app).post('/api/auth/2fa/desactivar').set(conToken(token))
      .send({ password: PASSWORD, codigo: respaldo[4] });
    expect(ok.status).toBe(200);

    const login = await entrar();
    expect(login.body.accessToken).toBeTruthy();
    const panel = await request(app).get('/api/superadmin/dashboard').set(conToken(login.body.accessToken));
    expect(panel.status).toBe(403);
  });
});
