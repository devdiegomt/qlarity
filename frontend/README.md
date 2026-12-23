# Qlarity — Frontend

**Qlarity** es el nombre del producto: *Q* de *quality* con *clarity*. El código
interno conserva el nombre provisional `carwash` donde cambiarlo rompería algo
—el candado entre pestañas `carwash:refresh`, el paquete npm—; lo que ve una
persona dice Qlarity.

PWA para gestión operativa de lavaderos de autos en Colombia. Diseñado mobile-first para que los operadores la usen desde un celular sin instalación.

**Stack**: React 19 · Vite 8 · React Router 6 · Tailwind 4 · vite-plugin-pwa 2 · TypeScript · Playwright

Además del panel, sirve las páginas públicas: la **página de cada lavadero**
(`/<slug>`, estilos Clásico y Lujo), sus **reservas** (`/reservar/<slug>`), la
encuesta (`/calificar/<token>`) y la calculadora. `middleware.ts` (Vercel) arma
la vista previa al compartir la página de un lavadero en WhatsApp o Instagram.

---

## Setup local

### Requisitos

- Node.js 22.12+
- Backend corriendo: está en la raíz de este mismo repositorio (ver el [README](../README.md))

### Instalación

```bash
# Desde la raíz del repositorio
cd frontend
npm install

# Variables de entorno
echo "VITE_API_URL=http://localhost:3000/api" > .env

npm run dev
```

App en `http://localhost:5173`.

Credenciales demo (necesitas que el backend esté seedeado):
- Admin: `admin@elbrillante.co` / `admin123`
- Super admin: la que hayas puesto en `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD`
  del backend → redirige a `/admin`

> ⚠️ Sólo para desarrollo. El super admin ve **todos** los lavaderos: en
> cualquier entorno accesible desde internet, aunque sea una demo, esa cuenta va
> con una contraseña propia. El backend ya no tiene una por defecto.

---

## Variables de entorno

| Variable | Default | Descripción |
|---|---|---|
| `VITE_API_URL` | `/api` | URL del backend. En producción se deja en `/api`: Vercel la reenvía al backend (ver «Despliegue») |
| `VITE_CONTACTO_VENTAS` | *(vacía)* | Enlace para «elegir plan» en Configuración → Plan: un `https://wa.me/57…` o un `mailto:`. Sin ella, el texto aparece sin enlace |
| `VITE_SENTRY_DSN` | — | Si está, activa Sentry. Opcional |
| `VITE_SENTRY_RELEASE` | — | Tag de release para Sentry. Opcional |
| `VITE_SENTRY_TRACES_RATE` | `0.1` | Sample rate de tracing (0.0–1.0) |

> ⚠️ Las variables `VITE_*` quedan **embebidas en el bundle** y son visibles para cualquier usuario del sitio. **Nunca pongas secrets** ahí (API keys de Alegra, claves de Anthropic, etc). Esas viven solo en el backend.

---

## Estructura

```
middleware.ts               # Vercel: vista previa (og:) al compartir /<slug>
vercel.json                 # Reenvío de /api a Render, cabeceras y CSP

e2e/                        # Pruebas en navegador (Playwright), una por función:
├── ayudas.ts               # Entrar al panel; comprobar que hay backend
├── fixtures/               # Imágenes y video de prueba
├── sesion · mi-cuenta · dos-pasos · restablecer   # cuentas y seguridad
├── plan · cambio-plan · pagos · pago-automatico   # la mensualidad
├── reservas · reservas-confianza · adicionales · fechas · fotos · avisar-listo
├── fidelizacion · tiquetera · resenas · primeros-pasos · calculadora · privacidad
├── pagina-lavadero · pagina-lujo · compartir     # la página del lavadero
└── movil · tema · contraste · csp                # que se vea y se pueda usar

src/
├── App.tsx                 # Rutas (las fijas ganan; /:slug es la página del lavadero)
├── main.tsx                # Arranque (incluye initSentry)
├── index.css               # Tailwind 4 + colores del tema (variables)
├── hooks/useAuth.tsx       # Sesión: login (con segundo paso), signup, logout
├── layouts/                # AppLayout (lavadero) y SuperAdminLayout
├── lib/
│   ├── api.ts              # fetch; access token en memoria, refresh en cookie
│   ├── epayco.ts · tarjeta.ts · suscripcion.ts   # pagos y plan
│   ├── whatsapp.ts         # enlaces wa.me con el mensaje listo
│   ├── imagenes.ts         # achicar y re-codificar fotos (sin metadatos)
│   ├── estados.tsx · fechas.ts · format.ts · metodos-pago.ts · calculadora.ts
│   └── sentry.tsx
├── components/
│   ├── PaginaLavadero.tsx  # La página pública, estilo Clásico (y elige el estilo)
│   ├── PaginaLujo.tsx      # Estilo Lujo (+ paginaLujo.css: animaciones), carga aparte
│   ├── EditorPagina.tsx    # Configuración › Mi página, con vista previa en vivo
│   ├── VisorFotos.tsx      # Fotos en grande sobre la página
│   ├── DosPasos.tsx        # Verificación en dos pasos en Mi cuenta
│   ├── PagoAutomatico.tsx  # Tarjeta guardada y plan elegido
│   ├── FotosRecepcion · FotoVehiculo · QuickTurnModal · PaymentModal
│   ├── BotonAvisarListo · BotonEncuesta · ClientesSinVolver · ProximasReservas
│   ├── SellosCliente · TiqueteraCliente · PaquetesTiquetera · PrimerosPasos
│   ├── Captcha · CasillaAutorizacion · PaginaLegal · AvisoSuscripcion
│   └── ui.tsx              # Toast, diálogos, tarjetas…
└── pages/
    ├── Login · Signup · Olvide · Restablecer · Account (Mi cuenta)
    ├── Dashboard (Inicio) · Board (Tablero) · Appointments (Agenda)
    ├── Customers · Payments · Billing · History · Reports
    ├── Settings            # General · Mi página · Servicios · Equipo · Plan
    ├── PagoResultado       # Vuelta de ePayco
    ├── PaginaPublica (/<slug>) · Reservar · Calificar · Calculadora
    ├── PoliticaPrivacidad · AvisoLavadero
    └── SuperAdmin          # Resumen, Lavaderos, Planes
```

---

## Diseño: Grafito latón

Grafito con **latón como único acento**. Es oscuro, o claro si el teléfono
está en claro. Usa Archivo como única familia, ancha en títulos y cifras, más
IBM Plex Mono para placas y horas. Se eligió entre varias
propuestas: el panel anterior usaba los colores por defecto de Tailwind y 130
emojis, y para un lavadero exclusivo se veía infantil.

### Dónde viven los colores

En `src/index.css`, como variables. `tailwind.config.js` hace que cada escala
(`gray`, `brand`, `green`, `red`…) lea de ahí, así que **ningún componente tiene
un color escrito a mano**.

Las escalas están **invertidas**: `gray-50` es el fondo más oscuro y `gray-900`
el texto más claro. Por eso las clases conservan su significado —`bg-gray-50`
es «fondo», `text-gray-900` es «texto principal», `bg-green-50 text-green-700`
es «insignia verde»— y el rediseño no tuvo que tocar cada clase. `white` es la
superficie de las tarjetas: `text-white` sobre un botón de latón da texto
oscuro, que es lo correcto.

### Modo día, automático

El panel sigue el modo del teléfono o de la computadora: **oscuro** si está en
oscuro, **claro** («Grafito día») si está en claro. No hay botón. Cambia solo
cuando el sistema cambia, por ejemplo al atardecer si el teléfono lo hace
automático.

Ojo con una consecuencia: un equipo que nunca cambió su modo está en claro,
porque ése es el valor por defecto de los navegadores. Así que **la mayoría de
las computadoras van a ver el modo día**, y el oscuro aparece donde alguien lo
eligió.

Es un bloque de variables bajo `@media (prefers-color-scheme: light)` en
`index.css`. Ahí las escalas van en el orden normal (50 claro, 900 oscuro),
así que cada clase dice lo mismo en los dos modos y **ningún componente sabe
en qué modo está**. El latón se oscurece en claro para que el botón principal
tenga 5:1 de contraste con su texto; la placa queda igual en los dos, porque
una placa es amarilla siempre.

Para verlo en la computadora: DevTools → Rendering → *Emulate CSS media
feature prefers-color-scheme*. `e2e/tema.spec.ts` comprueba los dos modos.

### Reglas

- **Sin emojis.** Íconos de `lucide-react`, con `aria-hidden` cuando acompañan
  un texto. Un emoji entra en el nombre accesible del botón y un lector de
  pantalla lo lee.
- **Un solo acento.** Latón (`brand`) para la acción principal y lo activo.
  Verde, azul, rojo y amarillo son **estados**, no decoración.
- **El estado se ve por la forma**, no sólo por el color: Esperando es un
  anillo, Lavando un punto con halo, Listo un punto lleno. Están en
  `src/lib/estados.tsx` y todas las pantallas leen de ahí.
- **La placa se dibuja como placa** —amarilla, letras negras— con `<Placa>`.
  Es lo que el operario busca cuando llega un carro.
- **Tipografías empaquetadas** (`@fontsource`), no de Google Fonts: la PWA
  tiene que verse igual sin red, y cada fuente externa es un tercero más
  recibiendo datos de quien usa el panel.

---

## Scripts

```bash
npm run dev        # Vite dev server (con --host expone en LAN)
npm run build      # Build de producción → dist/
npm run preview    # Sirve dist/ localmente para verificar build
npm run typecheck  # tsc --noEmit sobre src/ y e2e/
npm run e2e        # Pruebas en navegador (ver abajo)
npm run e2e:ui     # Las mismas, en modo interactivo
```

---

## Pruebas en navegador

`e2e/` corre el panel en Chromium con Playwright, en dos tamaños: escritorio
(Desktop Chrome) y móvil (Pixel 5).

Existen por dos razones. La primera es **RNF-COM-3** —que el panel funcione en
móvil— que hasta ahora se había mirado, no comprobado. La segunda es la que las
hizo urgentes: **la sesión vive en una cookie `httpOnly` y eso no se puede
probar sin un navegador.** Las pruebas del backend usan `supertest`, que copia
cabeceras: no aplica `HttpOnly`, ni `SameSite`, ni `Path`, ni decide si una
petición cross-origin lleva la cookie.

La primera corrida encontró dos fallas que las 500+ pruebas del backend no
podían ver, las dos introducidas por el cambio de sesión a cookie:

- Escribir mal la contraseña decía **"Sesión expirada"**. Un 401 del login
  disparaba el camino de renovar el token.
- Entrar a Pagos o a Config **cerraba la sesión sola**. El backend rota el
  refresh token en cada uso; al cargar una pantalla el panel dispara varias
  consultas a la vez, todas sin access token, y cada una pedía su propia
  renovación. Ganaba una y las demás llegaban con un token ya revocado.

### Los cinco navegadores

`escritorio` y `móvil` son Chromium; `firefox`, `safari` y `safari-móvil` son los
otros dos motores. `NAVEGADORES` los filtra:

```bash
NAVEGADORES=escritorio npm run e2e        # sólo uno, para iterar
NAVEGADORES=safari,safari-móvil npm run e2e
```

> ⚠️ Los proyectos de Firefox y Safari **nunca se corrieron** donde se
> escribieron: el entorno bloqueaba el CDN de Playwright. La configuración es
> correcta, pero la primera corrida de verdad es la tuya. Que encuentren algo es
> el punto — **WebKit es el más restrictivo con cookies**, y si el panel y la API
> quedan en sitios distintos es donde la sesión tiene más chance de romperse.

### Cómo correrlas

El dev server de Vite lo levanta Playwright. El backend no —necesita su base
y su propio proceso— así que va aparte, desde la raíz del repositorio:

```bash
# Terminal 1: el backend (desde frontend/, sube a la raíz)
cd ..
npm run db:reset
NODE_ENV=development RATE_LIMIT_MAX=100000 STRICT_RATE_LIMIT_MAX=100 npm run dev

# Terminal 2: las pruebas
npx playwright install            # una sola vez: los tres motores
npm run e2e
```

Los límites altos no son cosmética: `STRICT_RATE_LIMIT_MAX` son cinco intentos
de login fallidos por email cada quince minutos, y la prueba de la contraseña
equivocada gasta uno por corrida y por proyecto. Sin subirlo, la sexta corrida
falla como si el login estuviera roto. Las pruebas lo detectan y lo dicen antes
de empezar.

Si hay un Chromium instalado pero no el que Playwright pide, `CHROMIUM_PATH`
apunta al binario y se saltea la descarga.

### Lo que no cubren

- **`SameSite` de verdad.** `localhost:5173` y `localhost:3000` son orígenes
  distintos pero el *mismo sitio*, así que la cookie viaja igual. En producción
  el panel y la API sí están en sitios distintos: ver abajo.

---

## PWA

La app es instalable como PWA. La configuración está en `vite.config.ts` con `vite-plugin-pwa`. Service worker generado automáticamente en `npm run build`.

Los íconos `public/icon-192.png` y `icon-512.png` salen de `public/favicon.svg`. El manifiesto los pedía desde el principio, pero no existían: instalar el panel daba un ícono genérico.

Para probar la PWA en local **necesitas el build, no el dev server**:

```bash
npm run build
npm run preview
# Abrir en Chrome → ícono de instalación en la barra de URL
```

En móvil: Android Chrome → menú → "Agregar a pantalla de inicio". iOS Safari → Compartir → "Añadir a inicio".

---

## Sentry (opcional)

Para activarlo:

```bash
npm install @sentry/react
echo "VITE_SENTRY_DSN=https://xxx@sentry.io/xxx" >> .env
```

Luego en `main.tsx`:

```jsx
import { initSentry, ErrorBoundary } from './lib/sentry';

await initSentry();

createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
```

Y en `useAuth.tsx`, llamar `setUser(user)` después de login para asociar errores al usuario:

```jsx
import { setUser as setSentryUser } from '../lib/sentry';
// dentro de login() y al hidratar el user del localStorage:
setSentryUser(user);
```

---

## Despliegue

### Vercel / Netlify

1. Conectar el repo
2. Build command: `npm run build`
3. Output directory: `dist`
4. **`VITE_API_URL` sin definir**, o en `/api`. El panel le habla a su propio
   dominio y Vercel reenvía `/api/*` al backend (ver abajo). Si quedó definida
   con la URL de Render, el reenvío no se usa y vuelve el problema de la cookie.
5. `vercel.json` tiene los dos *rewrites*: primero `/api/*` → el backend en
   Render, y después cualquier otra ruta → `/index.html`, que es lo que necesita
   una SPA. El orden importa: al revés, `/api/*` devolvería el HTML del panel.

### CORS y la cookie de sesión

Si el backend está en otro dominio, asegúrate de que `CORS_ORIGIN` en el backend incluya el dominio del frontend.

Y hay una segunda cosa, que no es CORS y se confunde con CORS. La sesión vive en
una cookie `httpOnly`; el navegador decide si la manda según **`SameSite`**, que
mira el sitio, no el origen:

| Panel | API | ¿Mismo sitio? | Qué hace falta |
|---|---|---|---|
| `localhost:5173` | `localhost:3000` | Sí (el puerto no cuenta) | Nada: `Lax` alcanza |
| `panel.tu-dominio.com` | `api.tu-dominio.com` | Sí | Nada: `Lax` alcanza |
| `tu-panel.vercel.app` | `tu-api.up.railway.app` | **No** | `AUTH_COOKIE_SAMESITE=none` en el backend, y HTTPS. **No alcanza en Safari** |
| `tu-panel.vercel.app` | `/api` reenviado por Vercel | Sí | Nada: es lo que está desplegado |

El tercer caso es el que muerde: todo anda en local, se despliega, el login
parece funcionar y la sesión se cae en la primera recarga sin ningún error que
lo explique —el navegador simplemente no mandó la cookie—. Con `SameSite=None`
la cookie es obligatoriamente `Secure`, así que el backend tiene que estar en
HTTPS.

Lo más simple es evitar el caso, y es lo que hace este repositorio.

**Lo que está desplegado: `/api` pasa por Vercel.** `vercel.json` reenvía
`/api/*` a `https://carwash-api-lnst.onrender.com/api/*`. Para el navegador el
panel y la API son el mismo origen, así que la cookie es de primera parte:
`SameSite=Lax` alcanza, no hace falta `AUTH_COOKIE_SAMESITE` y tampoco CORS.

Se eligió esto y no `SameSite=None` por **Safari**: bloquea las cookies entre
sitios aunque tengan `SameSite=None`. Con el panel en `vercel.app` y la API en
`onrender.com`, en un iPhone la sesión se habría cerrado a los 15 minutos, al
vencer el primer token, sin ningún error. Y un iPhone es justo donde un dueño
de lavadero mira el tablero.

Dos cosas que vienen con el reenvío:

- **La primera petición después de un rato puede tardar o fallar.** El plan
  gratuito de Render apaga el servidor tras 15 minutos sin uso y tarda cerca de
  un minuto en despertar, y Vercel puede cortar la espera antes. Si el
  login falla con un error de red justo al entrar, reintentar a los pocos
  segundos.
- **Si cambia la URL del backend, hay que cambiarla acá.** `vercel.json` no lee
  variables de entorno.

---

## Troubleshooting

**Login funciona pero al recargar pierde sesión**
- Casi siempre es la cookie, no el token. El access token vive en memoria y no
  se persiste: al recargar hay que pedir uno nuevo con la cookie `refresh_token`.
  Si el navegador no la manda, no hay sesión que restaurar.
- En DevTools → Application → Cookies: la cookie tiene que estar, con
  `HttpOnly` y `Path=/api/auth`. Si no está, el navegador nunca la guardó —falta
  `Access-Control-Allow-Credentials: true` del backend, o `CORS_ORIGIN` no
  coincide exactamente con el origen del panel (el `*` no sirve con credenciales).
- Si está pero no viaja: es `SameSite`. Ver "CORS y la cookie de sesión".
- Y recién después: que `JWT_SECRET` no haya cambiado en el backend.

**`Failed to fetch` en cualquier llamada**
- Verifica `VITE_API_URL` y que el backend esté corriendo. En dev, normalmente `http://localhost:3000/api`.

**Error de CORS en consola**
- El dominio del frontend no está en `CORS_ORIGIN` del backend.

**El service worker está mostrando una versión vieja de la app**
- DevTools → Application → Service Workers → Unregister. Recargar.

**El menú "Facturación" no aparece en el sidebar**
- Solo es visible para `role='admin'`. Si eres operador, no lo verás. Si eres admin y aún no aparece, revisa el localStorage para confirmar que el rol está bien.

---

## Licencia

Privada. © Diego Mayorga / Fulcro.