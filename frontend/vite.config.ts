import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';

/**
 * Las cabeceras de seguridad de producción (vercel.json), también en
 * `vite preview`: así las pruebas del panel corren con la misma CSP que ve el
 * usuario y una regla que rompa algo se descubre antes de desplegar.
 *
 * Si el panel habla con la API en otro origen (las pruebas usan
 * localhost:3000), ese origen se suma a `connect-src`. En producción la API va
 * por el mismo origen (`/api`, reescrito por Vercel) y no cambia nada.
 */
function cabecerasDeProduccion(): Record<string, string> {
  const vercel = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')) as {
    headers: Array<{ headers: Array<{ key: string; value: string }> }>;
  };
  const cabeceras = Object.fromEntries(vercel.headers.flatMap((h) => h.headers).map((h) => [h.key, h.value]));
  const api = process.env.VITE_API_URL;
  if (api && /^https?:\/\//.test(api)) {
    const origen = new URL(api).origin;
    cabeceras['Content-Security-Policy'] = cabeceras['Content-Security-Policy'].replace(
      'connect-src ',
      `connect-src ${origen} `,
    );
  }
  return cabeceras;
}

/**
 * La misma CSP, dentro de index.html como `<meta http-equiv>`.
 *
 * La cabecera de Vercel no alcanza sola: el service worker de la PWA guarda
 * index.html y lo entrega desde el teléfono o el computador **con las
 * cabeceras de cuando lo guardó**. Quien tenía el panel antes de la CSP seguía
 * recibiendo la copia vieja, sin ella (se vio en producción el 4 de diciembre
 * de 2026: «200 OK (from service worker)», sin `content-security-policy`).
 * En la página, la política viaja con el HTML guardado.
 *
 * Sale de vercel.json, así que no se desincronizan. Sin `frame-ancestors` ni
 * `report-uri`: en un `<meta>` el navegador los ignora (y avisa en la
 * consola); esos dos siguen en la cabecera. Sólo en el build: en desarrollo
 * Vite inyecta scripts en línea y un websocket que esta política bloquearía.
 */
function cspEnLaPagina(): Plugin {
  return {
    name: 'qlarity-csp-en-la-pagina',
    apply: 'build',
    transformIndexHtml() {
      const politica = cabecerasDeProduccion()
        ['Content-Security-Policy'].split(';')
        .map((d) => d.trim())
        .filter((d) => d && !/^(frame-ancestors|report-uri|report-to|sandbox)\b/.test(d))
        .join('; ');
      return [
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: politica }, injectTo: 'head-prepend' },
      ];
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    cspEnLaPagina(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Qlarity — Panel del lavadero',
        short_name: 'Qlarity',
        description: 'La operación de tu lavadero, clara: turnos, tablero, pagos y clientes.',
        theme_color: '#121416',
        background_color: '#17191B',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          // A sangre y con la Q dentro de la zona segura: Android recorta el
          // ícono con la máscara del teléfono (círculo, gota, cuadrado).
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
        // **Las respuestas de la API no se guardan en el teléfono.** Antes había
        // un `runtimeCaching` que copiaba cinco minutos todo GET a `/api/`
        // —clientes, teléfonos, placas, pagos— en el almacenamiento del
        // navegador. Ahí quedaban aunque se cerrara la sesión, y con la red
        // caída se mostraban sin pedir sesión. En un teléfono que comparten
        // varios operarios eso es entregar datos personales a quien lo levante
        // (Ley 1581). El costo: sin red, el panel no muestra datos viejos.
        //
        // Y `/api` es ahora del mismo origen (Vercel la reenvía al backend):
        // sin esto, navegar a una URL de la API devolvería el HTML del panel.
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  resolve: {
    alias: {
      // Habilita @/ como alias de src/ (alineado con tsconfig paths)
      '@': '/src',
    },
  },
  preview: {
    port: 5173,
    headers: cabecerasDeProduccion(),
    // Los reportes de la CSP (report-uri /api/csp-reporte) llegan al backend,
    // como en producción por el rewrite de Vercel.
    proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: true } },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
});