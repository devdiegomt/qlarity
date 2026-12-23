# Qlarity

Software para lavaderos de autos en Colombia: el panel con el que el lavadero
maneja su día (turnos, tablero, pagos, clientes, facturación electrónica DIAN),
la página web de cada lavadero con reservas en línea, y la mensualidad de
Qlarity cobrada con DaviPay (ePayco).

## Qué hay en este repositorio

| Carpeta | Qué es | Dónde corre |
|---|---|---|
| `/` (raíz) | El backend: API REST, migraciones, tareas programadas | Render (Docker, `./Dockerfile`) |
| [`frontend/`](frontend/README.md) | El panel y las páginas públicas: React + Vite, PWA | Vercel (*Root Directory* = `frontend`) |
| `bot-wa/` | El puente con WhatsApp (Baileys) | Docker, aparte. **Sin desplegar** (ver «Pendientes») |
| `n8n/` | Los flujos del chatbot | Docker, aparte. **Sin desplegar** |
| `scripts/` | Respaldo, verificación del respaldo, `verificar-esquema.sql`, RLS para Supabase | — |
| [`docs/`](docs/) | Arquitectura, requerimientos, modelo de datos, seguridad, metodología | — |

El repositorio es `devdiegomt/qlarity`. Hasta noviembre de 2026 el panel vivía
en otro (`lavadero-front`); se juntaron para que un cambio que toca los dos
lados sea un solo PR, probado entero en CI. El historial del panel vino con él
(`git log -- frontend/…`).

El código interno conserva el nombre provisional `carwash` donde cambiarlo
rompería algo (la base `carwash_app`, el webhook del bot); lo que ve una
persona dice Qlarity.

**Stack**: Node.js 22 · TypeScript · Express 5 · Zod 4 · PostgreSQL (Supabase,
con RLS) · Redis (opcional) · Pino · Helmet · Jest. Panel: React 19 · Vite 8 ·
Tailwind 4 · Playwright.

> Documentación de arquitectura, seguridad y estándares: [`docs/`](docs/). Este
> README cubre qué hace la app, el setup y la operación.

## Índice

1. [Qué hace la app](#qué-hace-la-app)
2. [Arquitectura](#arquitectura)
3. [Setup local](#setup-local)
4. [Variables de entorno](#variables-de-entorno)
5. [Scripts](#scripts)
6. [Migraciones y cambios de esquema](#migraciones-y-cambios-de-esquema)
7. [Pruebas](#pruebas)
8. [Despliegue](#despliegue)
9. [Operación en producción](#operación-en-producción)
10. [Pendientes](#pendientes)
11. [Chatbot de WhatsApp](#chatbot-de-whatsapp)
12. [Troubleshooting](#troubleshooting)

---

## Qué hace la app

**El día del lavadero (panel, `/`)**
- **Tablero** de turnos (esperando → lavando → listo → entregado), asignación de
  operario, adicionales («encera tú mismo»), «¿No vino?», y **«Avisar por
  WhatsApp»** cuando el carro está listo: abre WhatsApp con el mensaje escrito,
  sin bot ni costo.
- **Agenda**, turno rápido, **fotos de recepción** (privadas, con reclamo que
  las protege del borrado), foto del vehículo.
- **Pagos** (efectivo, Nequi, Daviplata, transferencia, tarjeta) y
  **facturación electrónica DIAN** con Alegra (copia archivada de cada factura).
- **Clientes**, historial por placa, **fidelización** (sellos: el N-ésimo lavado
  gratis), **tiquetera** (paquetes prepagados), clientes que no vuelven con
  invitación por WhatsApp.
- **Reseñas:** encuesta al cliente por WhatsApp; la buena calificación se lleva
  a Google.
- **Reportes**, primeros pasos guiados, calculadora de precios.
- **Datos personales (Ley 1581):** autorización del cliente, aviso de privacidad
  por lavadero, anonimización a pedido y retención con plazos.

**Lo público (sin sesión)**
- **La página del lavadero** en `/<slug>`, en dos estilos que el dueño elige en
  Configuración › Mi página:
  - *Clásico*: claro u oscuro, sencillo.
  - *Lujo*: negro con su color de acento, portada con video o foto a pantalla
    completa, cifras reales, servicios con foto, comparador antes/después,
    opiniones autorizadas, preguntas frecuentes y animaciones.
  Las fotos se abren en un visor; al compartir el enlace en WhatsApp o
  Instagram se ve el nombre, el eslogan y la portada del lavadero
  (`frontend/middleware.ts`).
- **Reservas en línea** en `/reservar/<slug>`, con horarios reales, captcha y
  modo «por confirmar».
- Encuesta de satisfacción (`/calificar/<token>`), calculadora de precios,
  políticas de privacidad.

**La mensualidad de Qlarity**
- Planes **Estudio** y **Estudio Pro**, prueba gratis y precio fundador.
- Pago con **DaviPay / ePayco** (Smart Checkout); renovar, adelantar meses, subir
  de plan con prorrateo, bajar al terminar lo pagado.
- **Pago automático** con tarjeta guardada: la tarjeta se tokeniza en el
  navegador (nunca pasa por Qlarity) y se cobra **sólo el plan que el
  administrador eligió** (`plan_elegido`); reintentos y sin cobros dobles.
- Límites de cada plan (operarios, servicios, bahías) aplicados en todas las
  puertas; cuenta en sólo lectura al vencer, con días de gracia.

**Cuentas y seguridad**
- Sesión con access token en memoria y refresh token en cookie `httpOnly`.
- «Olvidé mi contraseña» con enlace de un solo uso (por correo cuando haya
  dominio; mientras tanto lo genera el superadministrador).
- Política de contraseñas (NIST), captcha Turnstile en registro, reservas y
  «olvidé».
- **Verificación en dos pasos** (app autenticadora): cualquier usuario la puede
  activar y para el **superadministrador es obligatoria**.
- Multi-tenant con **Row Level Security** en PostgreSQL, rol de aplicación sin
  privilegios (`carwash_app`), CSP, bitácora de acciones, respaldos nocturnos
  verificados. Detalle en [Seguridad](docs/05-seguridad.md).

**Superadministrador** (`/admin`): lavaderos, mensualidades, planes, enlace
para restablecer contraseña.

---

## Arquitectura

```
┌──────────────────────────────┐        ┌──────────────────────────────────────┐
│ Panel + páginas públicas      │  /api  │ API (Express 5, Render, Docker)      │
│ React 19 · Vite 8 · PWA       │──────▶│ • JWT + refresh en cookie httpOnly    │
│ Vercel (+ middleware para la  │        │ • Multi-tenant con RLS               │
│   vista previa al compartir)  │        │ • Tareas programadas (setInterval)   │
└──────────────────────────────┘        └───────┬──────────┬──────────┬────────┘
                                                │          │          │
                     ┌──────────────────────────┘          │          └─────────────┐
                     ▼                                     ▼                        ▼
          ┌─────────────────────┐            ┌──────────────────────┐   ┌──────────────────┐
          │ Supabase            │            │ DaviPay / ePayco     │   │ Alegra (DIAN)    │
          │ • PostgreSQL + RLS  │            │ • Smart Checkout     │   │ facturación      │
          │ • Storage: fotos de │            │ • cobro con tarjeta  │   │ electrónica      │
          │   recepción (priv.) │            │   tokenizada         │   └──────────────────┘
          │   y página (pública)│            └──────────────────────┘
          └─────────────────────┘
```

Otros servicios: Cloudflare Turnstile (captcha), Sentry (opcional), Resend
(correo, pendiente de dominio). El bot de WhatsApp (bot-wa + n8n + Claude) está
construido pero no desplegado.

**Módulos** (`src/modules/`): `appointments`, `audit`, `auth`, `billing`,
`customers`, `fidelizacion`, `history`, `onboarding`, `pagina`, `payments`,
`primeros-pasos`, `publico`, `reports`, `resenas`, `services`, `superadmin`,
`suscripcion`, `tenants`, `users`, `vehicles`, `whatsapp`.

**Multi-tenancy**: cada consulta lleva `tenant_id` y además la base lo impone con
RLS (`app.tenant_id` por conexión, `FORCE ROW LEVEL SECURITY`). Las pocas rutas
que cruzan lavaderos (autenticación, superadministrador, tareas programadas) lo
piden de forma explícita (`conBypassRls`). Ver
[Seguridad §3](docs/05-seguridad.md) y
[Arquitectura](docs/01-arquitectura.md).

---

## Setup local

### Requisitos

- Node.js 22.12+
- PostgreSQL 14+
- Redis 6+ (opcional: lo usa el agendamiento por WhatsApp)
- Chromium para las pruebas del panel (Playwright)

### Instalación

```bash
git clone https://github.com/devdiegomt/qlarity.git
cd qlarity   # el backend en la raíz, el panel en frontend/

npm install

cp .env.example .env
# Genera tus propias claves, no uses las del ejemplo:
node -e "console.log('ENCRYPTION_KEY=' + require('crypto').randomBytes(32).toString('hex'))"
node -e "console.log('JWT_SECRET=' + require('crypto').randomBytes(48).toString('hex'))"

createdb carwash_dev
npm run db:migrate-all          # todas las migraciones, en orden, y RLS al final
npm run db:seed                 # lavadero de demo «El Brillante»
SUPER_ADMIN_EMAIL=… SUPER_ADMIN_PASSWORD=… npm run db:seed-superadmin

npm run dev                     # http://localhost:3000 · salud: GET /api/health
```

Después, el panel: ver [`frontend/README.md`](frontend/README.md)
(`cd frontend && npm install && npm run dev` → `http://localhost:5173`).

Credenciales de la demo (`npm run db:seed`): `admin@elbrillante.co` /
`admin123`. **Sólo para desarrollo**: el seed se niega a correr en producción
(salvo `SEED_EN_PRODUCCION=si`).

El superadministrador **no tiene contraseña por defecto**: sale de
`SUPER_ADMIN_EMAIL` y `SUPER_ADMIN_PASSWORD`, y sin ellas el script no corre.
En local, con `SUPERADMIN_2FA=opcional` entra sin verificación en dos pasos; en
producción ese valor no se acepta.

> ⚠️ Nunca subas el `.env`. El `.env.example` sólo tiene marcadores.

---

## Variables de entorno

La lista completa, con comentarios, está en `.env.example`. Las que importan:

**Base**

| Variable | Obligatoria | Qué es |
|---|---|---|
| `DATABASE_URL` | ✅ | PostgreSQL. En producción, con el rol `carwash_app` (sin privilegios, pasa por RLS) |
| `JWT_SECRET` | ✅ | 48+ bytes aleatorios |
| `ENCRYPTION_KEY` | ✅ | 64 caracteres hex. Cifra claves de Alegra, semillas de 2FA y más. **Perderla es perder esos datos** |
| `CORS_ORIGIN` | ✅ | Origen del panel |
| `PANEL_URL` / `API_URL_PUBLICA` | ⬜ | A dónde vuelve el cliente después de pagar / dónde confirma ePayco. Por defecto se deducen |
| `REDIS_URL` | ⬜ | Sólo para el agendamiento por WhatsApp |
| `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` | ✅ | Superadministrador |
| `SUPERADMIN_2FA` | ⬜ | `obligatoria` (por defecto). `opcional` sólo para pruebas; producción no arranca con él |

**Mensualidad (DaviPay / ePayco)**

| Variable | Qué es |
|---|---|
| `P_CUST_ID_CLIENT`, `P_KEY` | Comercio y llave para validar la firma de la confirmación |
| `PUBLIC_KEY`, `PRIVATE_KEY` | Llaves de la API (sesión del Smart Checkout, cobro con tarjeta) |
| `EPAYCO_PRUEBAS` | `true` para el modo de pruebas de ePayco. En producción `false` |
| `EPAYCO_VERIFICACION_TENANT` (+ `_MONTO`) | Cobra un monto mínimo a un lavadero para probar pagos reales. **Quitarla después de probar** |
| `EPAYCO_APIFY_URL` | `simulado` sólo en CI. **Nunca en producción** |

**Archivos (Supabase Storage)**

| Variable | Qué es |
|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Sin ellas, en producción las fotos quedan desactivadas |
| `FOTOS_BUCKET` | Fotos de recepción, **privado** (por defecto `fotos-recepcion`) |
| `PAGINA_BUCKET` | Imágenes y video de la página del lavadero, **público** (por defecto `pagina-publica`; se crea solo) |
| `FOTOS_DIR` | Carpeta local para desarrollo y pruebas |

**Otros**

| Variable | Qué es |
|---|---|
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET` | Captcha. Sin ellas, no hay captcha |
| `RESEND_API_KEY`, `CORREO_REMITENTE` | Correo («olvidé mi contraseña»). Sin ellas, el enlace lo genera el superadministrador |
| `FUNDADORES_CUPOS`, `FUNDADORES_DESCUENTO` | Precio fundador del primer año |
| `DATA_RETENTION_*` | Plazos de retención (Ley 1581) |
| `RATE_LIMIT_MAX`, `STRICT_RATE_LIMIT_MAX` | Topes de peticiones (general y login) |
| `AUTH_COOKIE_SAMESITE` | `none` si panel y API están en dominios distintos |
| `SENTRY_DSN` | Errores, opcional |
| `TENANT_PHONE`, `N8N_*`, `ANTHROPIC_API_KEY`, `BOT_WA_*` | Sólo para el bot de WhatsApp |

---

## Scripts

```bash
npm run dev                # API con recarga automática
npm run build && npm start # compilar y correr como en producción
npm run typecheck
npm test                   # Jest + supertest, contra PostgreSQL y Redis reales
npm run test:rls           # la suite con el rol carwash_app (RLS de verdad)

npm run db:migrate-all     # todas las migraciones, en orden (idempotentes)
npm run db:reset           # migraciones + seed de demo
npm run db:seed            # lavadero de demo
npm run db:seed-superadmin # crea o rota la contraseña del superadministrador
npm run db:demo            # datos de demo más amplios
npm run db:migrate-rls     # rol de aplicación y políticas de RLS
npm run db:rotate-key      # rotar ENCRYPTION_KEY (hacer respaldo antes)
npm run db:archivar-facturas / db:verificar-facturas   # copias de las facturas DIAN
npm run medir / medir:rls / medir:bot                   # mediciones de rendimiento
```

Cada migración también tiene su script suelto (`db:migrate-<nombre>`), y su
variante `:prod` que corre el JavaScript compilado. Ver `package.json`.

---

## Migraciones y cambios de esquema

- Las migraciones son **scripts de TypeScript** en `src/shared/db/migrate-*.ts`,
  sin librería. Todas son **idempotentes** (`IF NOT EXISTS`, `DROP CONSTRAINT IF
  EXISTS` + `ADD`) y `db:migrate-all` las corre en orden, con `db:migrate-rls`
  al final.
- **Producción (Supabase) no corre migraciones sola.** Cada PR que agrega
  columnas o tablas trae su SQL en la descripción, probado en una base sin
  migrar y dos veces seguidas. **Se corre en el SQL Editor de Supabase antes de
  fusionar el PR**; si se fusiona antes, la API nueva puede fallar al usar una
  columna que no existe.
- **Para comprobar que producción está al día:** correr
  `scripts/verificar-esquema.sql` en el SQL Editor (sólo lee). Si todo está,
  devuelve una fila: `todo en orden`. Si falta algo, dice qué tabla o columna,
  o qué tabla quedó sin RLS. Al agregar una migración, se regenera desde una
  base con `db:migrate-all`.
- Una tabla nueva tiene que quedar con RLS (en `migrate-rls.ts`); las globales
  (sin lavadero), en la lista `globales` y en `scripts/rls-supabase.sql`.

Empezar de cero en local:

```bash
dropdb carwash_dev && createdb carwash_dev
npm run db:reset
SUPER_ADMIN_EMAIL=… SUPER_ADMIN_PASSWORD=… npm run db:seed-superadmin
```

---

## Pruebas

- **Backend** (`__tests__/`, Jest + supertest): más de 680 pruebas contra
  PostgreSQL y Redis reales, como superusuario y con el rol de aplicación
  (`npm run test:rls`). Los pagos con ePayco van simulados.
- **Panel** (`frontend/e2e/`, Playwright): el recorrido real en el navegador,
  contra el build de producción y el backend levantado, en escritorio, móvil,
  Firefox, Safari y Safari móvil. Ver [`frontend/README.md`](frontend/README.md#pruebas-en-navegador).
- **CI** (`.github/workflows/`): `ci.yml` (tipos y suite del backend, compila el
  bot), `panel.yml` (tipos, build y las pruebas en los cinco navegadores) y
  `respaldo.yml` (respaldo nocturno).

---

## Despliegue

| Pieza | Dónde | Cómo |
|---|---|---|
| API | **Render**, runtime Docker con `./Dockerfile` (Node 22) | Auto-deploy al fusionar en `main`. Variables en el panel de Render |
| Panel y páginas públicas | **Vercel**, *Root Directory* `frontend` | Auto-deploy. `vercel.json` reenvía `/api` a Render y pone la CSP |
| Base de datos y archivos | **Supabase** (PostgreSQL + Storage) | El esquema se cambia a mano con el SQL de cada PR |
| Respaldos | GitHub Actions (`respaldo.yml`) | Cada noche, cifrados y verificados |

> **Plan gratis de Render:** la API se duerme tras 15 minutos sin uso y la
> primera petición tarda 50 s o más; las tareas programadas (cobro automático,
> recordatorios) sólo corren mientras está despierta. Antes de tener lavaderos
> pagando, pasar a un plan que no se duerma.

Para migraciones fuera de Supabase, en un PaaS: `npm run db:migrate-all:prod &&
npm start`. **`:prod`, no la variante sin sufijo**: `db:migrate-all` usa
`ts-node`, que es devDependency y no existe en producción; las `:prod` corren
el JavaScript de `dist/` (después de `npm run build`).

---

## Operación en producción

**Tareas programadas** (`src/shared/db/cron.ts`, corren dentro de la API):

| Tarea | Cada |
|---|---|
| Cobro automático de la mensualidad (con reintentos) | 3 h, y 60 s después de arrancar |
| Aplicar cambios de plan programados | 1 h |
| Recordatorios de turno | 5 min |
| Limpiar sesiones vencidas | 6 h |
| Retención Ley 1581 (mensajes, fotos, clientes inactivos, bitácora) y errores de facturación viejos | 24 h |

**Superadministrador:** entra con contraseña **y** código de la app
autenticadora; sin la verificación en dos pasos activa, `/admin` no responde.
Si se pierden el teléfono y los códigos de respaldo, el SQL para desactivarla
está en [Seguridad](docs/05-seguridad.md) («Verificación en dos pasos»).

**Secretos y rotación:** [Seguridad §8](docs/05-seguridad.md#8-gestión-de-secretos).
Para `ENCRYPTION_KEY`, `npm run db:rotate-key`, con respaldo antes.

**Logs y errores:** Pino en JSON (sin datos personales de la URL); Sentry si hay
`SENTRY_DSN` (sólo 5xx).

### Respaldos

Cada noche, a las 3 a. m. de Colombia, `.github/workflows/respaldo.yml` saca un
respaldo de la base, lo cifra con AES-256, **lo restaura en una base vacía y
compara tabla por tabla** que no falte ninguna fila, y lo guarda 30 días como
artefacto. Si el job está en verde, el respaldo de esa noche se pudo restaurar
entero.

Para activarlo, dos secretos en *Settings → Secrets and variables → Actions*:

| Secreto | Valor |
|---|---|
| `RESPALDO_DATABASE_URL` | La URL del *Session pooler* de Supabase con el usuario `postgres.<referencia>`. No `carwash_app`: ése sólo ve un lavadero a la vez |
| `RESPALDO_CLAVE` | Una clave larga. **Guardarla también fuera de GitHub**: sin ella los respaldos no se abren |

**Por qué no es un `pg_dump` a secas:** las tablas tienen `FORCE ROW LEVEL
SECURITY`, que alcanza también al dueño; `scripts/respaldo.sh` respalda con
`app.bypass_rls = on`, la misma puerta que usan las migraciones.

**Para restaurar** (en una base nueva, no encima de producción):

```bash
# 1. Bajar el artefacto «respaldo-…» de la ejecución que se quiera, en Actions
# 2. Restaurar y comparar (crea las extensiones y salta «CREATE SCHEMA public»):
DESTINO_URL="<URL de la base nueva>" scripts/verificar-respaldo.sh qlarity-AAAA-MM-DD.dump.gpg
# 3. Recrear el rol de la aplicación y sus permisos, que el respaldo no lleva
DATABASE_URL="<URL de la base nueva>" DB_APP_PASSWORD="<la de producción>" npm run db:migrate-rls
```

---

## Pendientes

- **DaviPay:** cambiar el *client ID* de la cuenta (quedó registrada como
  persona jurídica). Al cambiarlo: actualizar `P_CUST_ID_CLIENT`, `P_KEY`,
  `PUBLIC_KEY` y `PRIVATE_KEY` en Render, volver a guardar la tarjeta del pago
  automático y confirmar una tokenización real.
- **Correo (Resend):** necesita un dominio verificado. Destraba «olvidé mi
  contraseña» automático, avisos de vencimiento y verificación del correo.
- **Dominio propio** (por ejemplo `qlarity.com.co`): subdominio por lavadero
  (`elbrillante.qlarity.com.co`) y dominio propio del lavadero en Estudio Pro.
- **WhatsApp con bot:** ver la sección siguiente.
- **Render:** pasar a un plan que no se duerma.

---

## Chatbot de WhatsApp

Construido, **no desplegado**. Hoy el lavadero le escribe al cliente con los
botones del panel («Avisar por WhatsApp», recordatorio, encuesta, invitación),
que abren WhatsApp con el mensaje listo: gratis y sin riesgo.

El bot (`bot-wa/` con Baileys 7, `n8n/` y Claude) usa una conexión **no
oficial**: WhatsApp puede bloquear el número. La ruta oficial pensada es que
cada lavadero conecte su propio número (API de Meta directa o 360dialog con
*coexistence*) con su propia cuenta de Meta; está por decidir.

Para probarlo en local:

```bash
# TENANT_PHONE, N8N_API_KEY, ANTHROPIC_API_KEY y BOT_WA_SEND_TOKEN en .env
docker compose up -d
docker compose logs -f bot-wa      # el QR para vincular WhatsApp
# n8n en http://localhost:5678: importar n8n/workflows/whatsapp-main.json
```

```
Cliente → WhatsApp → bot-wa (Baileys) → n8n → Claude
                                         ↓
                          API (/api/wa-bridge/*) ← n8n
                                         ↓
                          bot-wa → WhatsApp → Cliente
```

---

## Troubleshooting

**Una página nueva da 500 después de desplegar**
- Casi siempre es una columna que no existe: faltó correr el SQL del PR en
  Supabase. `scripts/verificar-esquema.sql` dice cuál.

**El panel me saca a cada rato / «Sesión expirada»**
- El refresh va en una cookie `httpOnly`. Si el panel y la API quedaron en
  dominios distintos, hace falta `AUTH_COOKIE_SAMESITE=none`. Ver
  [`frontend/README.md`](frontend/README.md#cors-y-la-cookie-de-sesión).

**La primera carga tarda casi un minuto**
- La API en el plan gratis de Render se durmió. Ver «Despliegue».

**`Tenant no identificado`**
- Estás como superadministrador (sin lavadero) en una ruta de lavadero. Usa
  `/admin` o entra como administrador de un lavadero.

**El superadministrador ve «Activa la verificación en dos pasos»**
- Es obligatoria: actívala en Mi cuenta con una app autenticadora.

**`ENCRYPTION_KEY no está configurada`**
- La API no arranca sin ella:
  `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

**Las imágenes de la página no se suben («todavía no están configuradas»)**
- Faltan `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` en Render.

**Alegra rechaza facturas**
- Configuración → Facturación → «Probar conexión». Revisar el formato
  `correo:token` y la resolución DIAN activa.

**El login me bloqueó por intentos**
- Espera 15 minutos. En desarrollo, sube `STRICT_RATE_LIMIT_MAX`.

---

## Licencia

Privada. © Diego Mayorga / Fulcro.
