/**
 * Brecha #7: la IP del visitante, con las cadenas de proxies que se vieron en
 * producción (Cloudflare delante de Render, y Vercel delante para el panel), y
 * sin que se pueda inventar escribiendo X-Forwarded-For.
 */
import express from 'express';
import request from 'supertest';
import { confiarEnProxy } from '../src/shared/http/ipCliente';

const app = express();
app.set('trust proxy', confiarEnProxy);
app.get('/ip', (req, res) => {
  res.json({ ip: req.ip });
});
const ipCon = async (xff?: string) =>
  (await (xff ? request(app).get('/ip').set('X-Forwarded-For', xff) : request(app).get('/ip'))).body.ip as string;

describe('la IP del visitante', () => {
  it('directo a Render: cliente → Cloudflare → red interna', async () => {
    expect(await ipCon('191.104.20.30, 172.71.5.6, 10.24.1.2')).toBe('191.104.20.30');
  });

  it('desde el panel: llega la de Vercel (no se confía en Vercel)', async () => {
    expect(await ipCon('191.104.20.30, 98.81.7.8, 172.68.5.6, 10.28.1.2')).toBe('98.81.7.8');
  });

  it('inventar entradas en la cabecera no sirve: quedan a la izquierda de la real', async () => {
    // El atacante (200.1.2.3) manda «X-Forwarded-For: 8.8.8.8»; Cloudflare y
    // Render agregan lo suyo a la derecha.
    expect(await ipCon('8.8.8.8, 200.1.2.3, 172.71.5.6, 10.24.1.2')).toBe('200.1.2.3');
    // Ni haciéndose pasar por Cloudflare.
    expect(await ipCon('172.64.0.1, 200.1.2.3, 172.71.5.6, 10.24.1.2')).toBe('200.1.2.3');
  });

  it('dos visitantes distintos ya no comparten IP', async () => {
    const a = await ipCon('191.104.20.30, 172.71.5.6, 10.24.1.2');
    const b = await ipCon('186.80.1.1, 172.68.9.9, 10.24.1.2');
    expect(a).not.toBe(b);
  });

  it('sin proxies (desarrollo, pruebas) es la conexión', async () => {
    expect(await ipCon()).toMatch(/127\.0\.0\.1/);
  });
});
