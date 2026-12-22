# 05 · Seguridad

Este documento describe **lo que hay**, con la misma honestidad que lo que
falta. Las brechas están en la §7, priorizadas. No hay certificación formal en
curso; el marco de referencia es OWASP Top 10 más las obligaciones legales de
la §5 y la §6.

## 1. Autenticación

### Contraseñas

`bcrypt` con **12 rondas**, el valor recomendado por OWASP. Sólo se guarda el
hash, en `users.password_hash`.

El costo vive en `shared/utils/password.ts`, no repetido en cada llamada:
estaba escrito a mano en cinco archivos, y subirlo implicaba encontrarlos
todos. Un test verifica que no vuelva a dispersarse.

Subirlo no invalidó nada: bcrypt guarda el costo dentro del hash, así que los
de 10 rondas siguen validando. `necesitaRehash()` permite rehashear al vuelo
cuando alguien inicia sesión con un hash viejo.

**Política de contraseñas:** mínimo 8 caracteres, aplicado en los tres caminos
que fijan una contraseña — alta de usuario, registro self-service y cambio de
contraseña. No hay verificación contra listas de contraseñas filtradas.

### Tokens

Dos tokens, con roles distintos:

| Token | Vida | Dónde vive en el cliente | Para qué |
|---|---|---|---|
| **Access** | 15 min | En memoria del panel, sin persistir | Autoriza cada petición, por header |
| **Refresh** | 7 días | Cookie `httpOnly` (en la base, hasheado con SHA-256) | Obtiene un access nuevo |

El refresh token **rota de verdad**: al usarlo se revoca (`revoked_at = NOW()`)
y se emite uno nuevo. Si alguien roba un refresh y lo usa, el legítimo deja de
funcionar — la anomalía se vuelve visible.

**Con un margen de 30 segundos** (`MARGEN_ROTACION_S`): el token recién rotado
todavía sirve ese tiempo. Sin margen, perder la respuesta de un refresh —el
navegador la corta al recargar y navegar enseguida, o se cae la señal del
celular— sacaba al usuario: el servidor ya había anulado el viejo y la cookie
nueva nunca llegó. Lo atraparon las pruebas del panel en Firefox y Safari móvil.
Es el «reuse interval» de Auth0. Cerrar sesión y cambiar la contraseña **no
tienen margen**: vencen los tokens en el acto (`expires_at = NOW()`), incluidos
los rotados hace segundos.

En la base sólo se guarda el **hash** del refresh, no el token. Quien lea la
tabla no puede suplantar a nadie.

`POST /api/auth/logout` revoca; sin un token concreto revoca todas las sesiones
del usuario.

### Dónde vive la sesión en el navegador

Los dos tokens se guardaban en `localStorage`, y eso es legible por cualquier
JavaScript de la página: una dependencia comprometida o un texto sin escapar se
llevaba el **refresh token**, y con él siete días de sesión renovable que
sobreviven al cierre del navegador y a un cambio de contraseña hasta que alguien
revoque.

- **El refresh token va en una cookie `httpOnly`**, acotada a `/api/auth`, con
  `SameSite` y `Secure` en producción. El JavaScript del panel no la puede leer —
  tampoco el propio.
- **El access token vive en memoria**, sin persistir. Un XSS lo puede robar, pero
  dura 15 minutos y no se puede renovar sin la cookie. Se pasa de *"sesión
  comprometida indefinidamente"* a *"quince minutos"*.

El costo es que al recargar la página no hay access token y hay que pedir uno con
la cookie. El panel lo hace al arrancar.

**Por qué esto no fue el proyecto de CSRF que la brecha anunciaba.** La entrada
decía *"Alto (implica cookies httpOnly y CSRF)"*, y esa estimación asumía mover
**los dos** tokens a cookies. Si la autenticación de cada petición viajara en una
cookie, el navegador la adjuntaría sola en cualquier petición que un sitio ajeno
provoque, y haría falta un token CSRF en las 81 rutas.

Dejando el access token en un header, **las rutas que cambian algo quedan inmunes
por construcción**: el navegador nunca adjunta `Authorization` por su cuenta. La
superficie de CSRF se reduce a `refresh` y `logout`, los dos únicos que se
autentican con la cookie, y ahí se cubre con dos capas:

| Capa | Qué frena |
|---|---|
| `SameSite` (`lax` por defecto) | El POST cross-site no lleva la cookie |
| Cabecera `x-panel-request` | Un `<form>` ajeno no puede ponerla, y un `fetch` que la pone dispara un preflight que CORS rechaza |

La cabecera va **además** de `SameSite` y no en su lugar: un despliegue con el
panel y la API en dominios distintos necesita `SameSite=None`, y entonces es lo
único que queda. Sólo se exige cuando la petición llega **con** la cookie — si el
token viene en el cuerpo, quien lo manda ya lo tenía y no hay nada que provocar.

**Transición.** `AUTH_REFRESH_IN_BODY` hace que el login además devuelva el
refresh token en el cuerpo. Por defecto es `false`, porque devolverlo invita a
guardarlo donde no debe. Existe para no dejar sin sesión a un frontend viejo
mientras se despliega el nuevo; conviene volverlo a `false` después. Lo correcto
es desplegar backend y panel juntos.

#### Lo que sólo se ve en un navegador

Las once pruebas de este flujo usan `supertest`, que copia cabeceras: **no aplica
`HttpOnly`, ni `SameSite`, ni `Path`, ni decide si una petición cross-origin
lleva la cookie.** Todo eso lo decide el navegador. El panel tiene ahora una
suite de Playwright ([`frontend/e2e/`](../frontend/e2e))
que lo comprueba, y en su primera corrida encontró dos fallas que acá no se
podían ver:

- **Escribir mal la contraseña decía "Sesión expirada".** El panel responde a
  cualquier 401 pidiendo un token nuevo, y el 401 del login no es un token
  vencido: son credenciales que no sirven. El mensaje del servidor se perdía.
- **Entrar a ciertas pantallas cerraba la sesión sola.** `POST /auth/refresh`
  **rota** el token: emite uno nuevo y revoca el anterior en el acto. Eso es lo
  correcto, pero vuelve fatal renovar dos veces a la vez — y eso es lo normal, no
  lo raro: al cargar una pantalla el panel dispara varias consultas en paralelo
  y, recién cargado el documento, ninguna tiene access token, así que todas
  responden 401 y todas querrían renovar. Ganaba una; las demás llegaban con un
  token revocado y el panel mandaba al login. Tres de nueve pantallas, y el log
  del backend tenía exactamente tres `Refresh token inválido o expirado`.

Las dos se arreglaron en el panel (no acá): no renovar ante un 401 del login, y
renovar de a una.

**Dos pestañas, que era lo que quedaba.** Comparten la cookie pero no la variable
que serializa las renovaciones, así que cada una tenía su propia cola y volvía a
pasar lo mismo. Reproducido recargando dos juntas: tres de cada cuatro intentos
dejaban alguna en el login, y uno dejó a **las dos** — llegan con el mismo token,
una lo revoca y la otra se queda sin nada.

Cerrado en el panel con un candado de `navigator.locks`, que es del origen y no
de la pestaña: la segunda espera y, cuando le toca, renueva con la cookie que
dejó la primera. Se descartó la alternativa habitual —una **ventana de gracia**
acá, aceptando el token recién rotado unos segundos— porque debilita justo lo que
la rotación compra: detectar que alguien reusó un token robado.

Dos cosas que conviene saber:

- **No protege en HTTP plano.** `navigator.locks` sólo existe en contexto seguro.
  Con HTTPS —o `localhost`— está; sin él se renueva sin candado, como antes.
- **La prueba comprueba el mecanismo, no la carrera.** Recargar dos pestañas y
  ver si alguna pierde la sesión atrapaba el fallo 1 de cada 8 veces contra una
  base local, porque la ventana dura lo que tarda el refresh: 2 ms acá. Que sea
  difícil de reproducir en una máquina no lo hace raro en producción, donde la
  ventana es el ida y vuelta a la API —de 30 a 300 ms— y es entre 15 y 150 veces
  más ancha.

Tampoco está comprobado el caso que de verdad importa en producción:
`localhost:5173` y `localhost:3000` son orígenes distintos pero el **mismo
sitio**, así que `SameSite=Lax` no estorba. Con el panel en Vercel y la API en
Render son sitios distintos y la cookie no viajaría: hace falta
`AUTH_COOKIE_SAMESITE=none` (y con eso, `Secure`, o sea HTTPS). Comprobarlo
requiere desplegar en dos dominios.

### Autorización

Tres roles: `super_admin`, `admin`, `operator`. El middleware `authorize(...roles)`
los verifica, y `super_admin` pasa siempre.

```ts
router.post('/', authenticate, requireTenant, authorize('admin'), crearServicio);
```

### La cuenta con más poder, y lo que se descubrió de ella (2026-09)

El `super_admin` no pertenece a ningún tenant y ve todos los lavaderos. Al
recrear la base de producción aparecieron dos cosas que convivían mal:

1. **El seed tenía una contraseña por omisión escrita en el código**
   (`process.env.SUPER_ADMIN_PASSWORD || 'super123!'`), y publicada además en los
   README de los dos repositorios. Un despliegue sin esa variable creaba, sin
   fallar ni avisar, un superadministrador con una credencial pública.
2. **Esa cuenta no podía cambiar su propia contraseña.** Las rutas de
   `/api/users` van bajo `requireTenant` y filtran por `tenant_id`; sin tenant, el
   superadministrador recibía `400 Tenant no identificado`. La única cuenta del
   sistema sin forma de rotar su credencial era justo la que más lo necesitaba.

Por separado cada una es un descuido. Juntas son una puerta abierta que no se
puede cerrar.

Ahora: el seed **exige** `SUPER_ADMIN_EMAIL` y `SUPER_ADMIN_PASSWORD`, no imprime
la contraseña, y si la cuenta ya existe le rota la contraseña en vez de plantarse
con "ya existe". Y hay `PATCH /api/auth/password`, que sirve para cualquier
usuario —sin tenant— y **revoca todas las sesiones**: si se cambia una contraseña
es porque puede estar comprometida, y dejar vivas las sesiones abiertas con la
anterior da siete días más de acceso a quien la tuviera.

Lo que generaliza: **un valor por omisión para una credencial es una credencial
publicada.** El código lo trataba como una comodidad de desarrollo, y el entorno
que se saltea las comodidades de desarrollo es exactamente el de producción.

## 2. Superficie expuesta

| Control | Configuración | Nota |
|---|---|---|
| `helmet()` | Por defecto | Cabeceras de seguridad estándar |
| CORS | Origen desde `CORS_ORIGIN`, `credentials: true` | Un solo origen, no comodín |
| Rate limit | 100 peticiones / 15 min sobre `/api/` | **Por usuario** si hay sesión, por IP si no — **excepto `/api/wa-bridge`**. Ver abajo |
| Rate limit de `wa-bridge` | 120 / 15 min **por cliente de WhatsApp** | Ver abajo |
| Body limit | 1 MB | Contra cargas grandes |
| Validación | Zod en altas, `PATCH` y query; `validarUuid` en todo `:id`; códigos de PostgreSQL traducidos a 400 | `wa-bridge` valida a mano, a propósito (§7) |

### Límite específico del login

`POST /api/auth/login` tiene su propio limitador, además del global:

| Parámetro | Valor | Por qué |
|---|---|---|
| Máximo | `STRICT_RATE_LIMIT_MAX` (5 por defecto) | Mucho más estricto que el global |
| Ventana | `RATE_LIMIT_WINDOW_MS` (15 min) | |
| Clave | `email\|IP` | Un atacante no evade cambiando de cuenta, ni bloquea a un usuario legítimo desde otra IP |
| `skipSuccessfulRequests` | `true` | Un login exitoso no consume cupo |

La clave compuesta es la parte que más importa: limitar sólo por IP permitiría
recorrer cuentas desde una misma dirección, y limitar sólo por email dejaría
bloquear a cualquiera a voluntad.

### Por qué el límite global va por usuario

Iba por IP, y en producción **la IP no es la del usuario**. El servidor no
declara `trust proxy`, así que detrás del balanceador de Render `req.ip` es la
del balanceador: la misma para todos. Las 100 peticiones cada 15 minutos las
compartía todo el panel, y el Tablero se refresca cada 30 segundos: dos tablets
con el Tablero abierto ya las agotaban, y a partir de ahí todos recibían
«Demasiadas solicitudes».

Ahora la clave es el usuario del token cuando hay sesión
(`shared/middleware/limiteGlobal.ts`). **Se verifica la firma**: leer el `sub`
sin verificarlo dejaría a cualquiera gastar la cuota de otro, o estrenar cuota
en cada petición. Un token que no verifica cuenta por IP. Lo prueba
`__tests__/limite-por-usuario.test.ts`, que con la clave por IP falla.

No se arregló con `trust proxy` porque cuántos saltos confiar depende de lo que
haya delante —Render solo, o Render detrás del reenvío de Vercel—, y con el
número mal puesto cualquiera elige su IP escribiendo `X-Forwarded-For`. El
usuario del token no depende de eso.

**Lo que sigue roto por la misma causa**, anotado en la §7: todo lo demás que
usa `req.ip` en producción ve la del balanceador.

### Por qué `wa-bridge` no va por IP

Todo el tráfico de `/api/wa-bridge` llega desde n8n, que es **una sola
dirección**. Con el límite global, la cuota de 100 peticiones cada 15 minutos
la compartían *todos* los clientes del lavadero: unos 20 mensajes la agotaban y
el bot dejaba de responderle a cualquiera. Es una denegación de servicio que no
necesita atacante — basta con que el negocio funcione.

Ocurrió en producción, y **el síntoma no delataba la causa**: un 429 en
`booking-step` hace que n8n crea que no hay conversación en curso y mande el
mensaje a Claude, así que se veía como si el agendamiento estuviera roto.

Ahora esas rutas llevan su propio limitador, contado por
`tenant + (LID o teléfono)`. Va **después** de `n8nAuth`: quien llega ahí ya
demostró conocer el secreto compartido, así que lo que queda por contener no es
un atacante anónimo sino un cliente —o un bucle— hablando de más.

### Content-Security-Policy del panel

El panel sale con una CSP (`frontend/vercel.json`) que le dice al navegador a
qué dominios puede cargar scripts, abrir marcos y **enviar datos**. Lo que no
está en la lista se bloquea, aunque lo intente un script de un tercero.

**Por qué existe.** El 29 de noviembre de 2026 los scripts de pago de ePayco
(`checkout.epayco.co/checkout.js` y `epayco.min.js`, modificados en su
servidor a las 19:05 UTC) traían al final un bloque que leía cada 0,6 s todos
los campos de la página y los mandaba en texto plano, con `sendBeacon`, a
`dashboard.davipay.com`. El pago se apagó en Render (sin `PUBLIC_KEY`) y se
reportó a ePayco. Con esta CSP, aunque el script vuelva a estar comprometido,
desde las páginas de Qlarity no puede sacar nada: `connect-src` no incluye
ese dominio. Lo que pase **dentro** de la ventana de pago de ePayco
(`secure.epayco.co`) no lo controla Qlarity.

| Directiva | Qué permite |
|---|---|
| `script-src` | El panel, Turnstile (`challenges.cloudflare.com`) y el checkout de ePayco |
| `connect-src` | La API (por `/api` o directo a Render), Supabase (fotos), los dominios que usa el checkout de ePayco y `api.secure.payco.co` (donde la copia revisada de epayco.min.js manda la tarjeta cifrada para el pago automático) |
| `frame-src` | Turnstile y la ventana de pago de ePayco |
| `img-src` | El panel, `data:`/`blob:`, Supabase y el botón de ePayco |
| `frame-ancestors 'none'` | Nadie puede meter el panel en un `<iframe>` (clickjacking) |

**También va dentro de la página.** El service worker de la PWA guarda
`index.html` y lo entrega con las cabeceras de cuando lo guardó: quien tenía
el panel antes de la CSP recibía la copia vieja, sin ella (visto en producción
el 4 de diciembre de 2026, «200 OK (from service worker)»). Por eso el build
pone la misma política en un `<meta http-equiv>` al principio de `<head>`
(`cspEnLaPagina` en `vite.config.ts`, generada desde `vercel.json`). En el
`<meta>` no van `frame-ancestors` ni `report-uri`, que el navegador ignora
ahí; esos siguen en la cabecera. Cambiar la CSP cambia `index.html`, y eso
hace que el service worker renueve su copia.

**Lo que bloquee se ve en el log**: `report-uri /api/csp-reporte` →
«La CSP del panel bloqueó algo», con la directiva, el origen bloqueado y la
página sin query string (`shared/http/reporteCsp.ts`).

**Las pruebas del panel corren con esta CSP** (`E2E_PRODUCCION=1`, así corre
CI): `vite preview` sirve el build con las cabeceras de `vercel.json`. Una
regla que bloquee algo que el panel necesita rompe las pruebas antes que a los
usuarios. `e2e/csp.spec.ts` comprueba que un envío como el del skimmer queda
bloqueado.

**Al agregar un servicio externo** (Sentry, analítica, otra pasarela), hay que
sumar su dominio a la directiva que corresponda, o el navegador lo bloquea.
**Al reactivar el pago con ePayco**, hacer un pago y revisar el log: las
pruebas simulan el checkout y no ven sus dominios. Los de `checkout-v2.js`
(`apiflow.epayco.co`, `apiflow.epayco.io`, `new-checkout.epayco.co`) se
sumaron el 3 de diciembre de 2026, revisando el archivo ya limpio: ePayco lo
reemplazó el 30 de noviembre (20:49 UTC `checkout.js`, 22:08 UTC
`epayco.min.js`) sin el bloque añadido.

## 3. Aislamiento multi-tenant

El aislamiento es **por columna**: cada tabla de negocio tiene `tenant_id` y
toda consulta lo incluye. `req.tenantId` sale del JWT vía `requireTenant`.

Eso era todo lo que había, y el riesgo era evidente: una sola consulta de 212 que
olvide el `tenant_id` filtra datos entre lavaderos. Ahora hay una segunda capa
que no depende de que nadie se acuerde.

### Row Level Security

PostgreSQL aplica las políticas: una consulta sin `WHERE tenant_id` devuelve sólo
las filas del lavadero en curso, y una que pida el registro de otro no devuelve
nada. No es que la aplicación filtre mejor — es que el motor no deja ver el
resto.

**El rol es la mitad que se pasa por alto.** RLS **no se aplica a superusuarios
ni a roles con `BYPASSRLS`**, y la aplicación se conectaba como `postgres`, que
es los dos. Habilitar políticas sin cambiar el rol deja un esquema que *parece*
protegido y en ejecución no hace nada — el mismo engaño de `validateId` puesto en
una sola ruta y de `decryptIfNeeded` aceptando texto plano. Por eso
`db:migrate-rls` crea `carwash_app` (`NOSUPERUSER`, `NOBYPASSRLS`) y el servidor
**avisa al arrancar** si las políticas están inertes.

**Cómo sabe el motor de qué tenant se trata.** De `current_setting('app.tenant_id')`,
que `requireTenant` fija sobre la conexión de la petición. Va ahí y no en un
middleware aparte que cada router deba encadenar: todos usan `requireTenant`, así
que no queda ninguno afuera. La conexión viaja en un `AsyncLocalStorage`
(`shared/db/contexto.ts`), y por eso `db.query()` la usa sin que ninguna de las
212 consultas haya tenido que cambiar. El costo es que cada petición retiene una
conexión del pool mientras dura.

**Falla cerrado.** Sin contexto, `current_setting` devuelve NULL y no se ve
ninguna fila. Una ruta que se olvide de abrirlo devuelve vacío, que se nota
enseguida; al revés, el olvido no se notaría nunca — que es la fuga que se viene
a cerrar.

**Las tres puertas de atrás**, que son deliberadas y conviene nombrar:

| Camino | Por qué |
|---|---|
| Autenticación | El login busca al usuario por email para averiguar de qué lavadero es. No se puede filtrar por tenant para averiguar el tenant |
| Onboarding | Crea el tenant: no puede filtrar por algo que todavía no existe |
| Super admin | Ver todos los lavaderos es para lo que existe. Acá el control es `authorize('super_admin')` |

Las tareas de fondo —recordatorios, retención, migraciones de datos— también
cruzan tenants, y tienen que pedirlo con `conBypassRlsFueraDePeticion` o
`queryAdmin`. Que sea explícito es el punto: hace visible en el código que cruzan
tenants, en vez de funcionar por casualidad.

Es un agujero, sí. La diferencia con no tener RLS es que ahora está en cinco
lugares que se leen en un minuto, en vez de repartido en 212 consultas.

**Las dos globales.** `plans` es el catálogo de la plataforma y no es de nadie, y
`refresh_tokens` se consulta por el hash del token antes de saber de qué lavadero
es la sesión. No se aíslan por tenant. Hasta 2026-11 quedaban **sin** RLS, y eso
bastaba para la aplicación, pero no para Supabase: publica toda tabla de `public`
por su API de datos (PostgREST), y una tabla sin RLS ahí la lee cualquiera con la
clave pública del proyecto. Supabase lo avisó por correo.

Ahora tienen RLS con una política `TO carwash_app USING (true)`: la aplicación
entra igual que antes, y los roles de la API de Supabase (`anon`,
`authenticated`), que no tienen política, no ven nada. Además `db:migrate-rls` les
quita a esos dos roles todo permiso sobre las tablas de `public`, incluidas las
futuras: Qlarity no usa esa API, así que no tiene por qué estar abierta.
`__tests__/rls-todas-las-tablas.test.ts` falla si una migración deja una tabla sin
RLS. `refresh_tokens` sigue guardando sólo hashes.

**Cómo se verifica.** `npm run test:rls` corre la suite entera conectada como
`carwash_app`, con las políticas aplicándose de verdad. `__tests__/rls.test.ts`
además intenta leer, modificar, borrar e insertar en el lavadero vecino y
comprueba que el motor lo impide. Probar esto como `postgres` daría verde sin
medir nada.

#### Lo que esa suite verde no cubría (2026-09)

Toda esa suite entra **por HTTP**, y ahí el contexto de tenant lo abre
`requireTenant`. Lo que corre **fuera de una petición** —seeds, crons, scripts de
mantenimiento— no pasa por ahí, y no lo cubría nada. Se descubrió intentando
rotar la contraseña del superadministrador contra una base con RLS activo:

```
❌ Error: new row violates row-level security policy for table "users"
```

El superadministrador tiene `tenant_id = NULL`, y la política dice
`tenant_id = current_setting('app.tenant_id')`. En SQL `NULL = cualquier cosa` no
es verdadero: **esa fila no se puede insertar sin el bypass, nunca.**

Mirando el resto aparecieron tres más, y la segunda es la que preocupa:

| Dónde | Qué pasaba |
|---|---|
| `seed.ts`, `demo-seed.ts`, `rotate-encryption-key.ts` | El mismo error, ruidoso |
| **La limpieza de `billing_errors`** | El `DELETE` **no falla: borra cero filas y no dice nada** |
| `REFRESH MATERIALIZED VIEW mv_daily_summary` | `must be owner of materialized view` cada quince minutos |

La del medio es la peor forma de romperse. Un error se ve en el log; un no-op
silencioso no se ve nunca — la tabla simplemente crece para siempre. Está
comprobado contra la base: la fila candidata seguía ahí después de correr la
limpieza.

La tercera resultó ser trabajo muerto: **nadie lee `mv_daily_summary`**. Se
creaba, se indexaba y se refrescaba cada quince minutos, y ningún controller,
prueba ni reporte la consulta. Se quitó el refresco, y más abajo se cuenta por
qué terminó borrándose la vista entera.

**La regla que sale de esto:** todo lo que escriba en la base **fuera de una
petición** cruza tenants por definición, y necesita el bypass explícito. Los
seeds abren una conexión con `app.bypass_rls` puesto para todo el script; los
crons van envueltos en `conBypassRlsFueraDePeticion`. Y hay una prueba —
`__tests__/crons-bajo-rls.test.ts`— que corre la limpieza y **comprueba que
borró**, no que no falló.

**El cuarto bypass, desde 2026-11: `GET /api/publico/lavaderos/:slug`.** Es lo
único de la API que se lee sin sesión: el nombre, NIT y contacto del lavadero
para su aviso de privacidad, que el Decreto 1377 exige mostrar. Va con bypass
porque se busca por slug, sin tenant que fijar, y está acotado a una consulta
de siete columnas fijas del negocio —ni clientes, ni usuarios, ni plan—. Lo
prueba `__tests__/privacidad.test.ts`, que verifica exactamente qué campos
devuelve. Un lavadero desactivado no aparece.

**La página de reservas, desde 2026-11: no es un bypass más.**
`/api/publico/lavaderos/:slug/reservas` es la primera ruta anónima que
**escribe** (clientes, vehículos, turnos). Por eso no lleva `conBypassRls`:
`abrirContextoPorSlug` (en `rls.ts`) usa la puerta de atrás sólo para traducir
el slug a un tenant, dentro de una transacción con `set_config(..., true)` que
se deshace sola, y después deja la conexión con `app.tenant_id` fijado como en
cualquier petición del panel. Todo lo que la reserva lee o escribe pasa por RLS.
`reservas-web.test.ts` corre también con el rol `carwash_app`.

Lo que esa ruta **no** tiene es la verificación del celular: cualquiera puede
escribir cualquier número. Lo que lo acota:

- No revela nada: la respuesta sólo repite lo que la persona escribió, nunca
  dice si el teléfono o la placa ya existían, y no pisa el nombre de un cliente
  existente.
- Tope de 2 reservas pendientes por teléfono y de 40 reservas web por día y
  lavadero; un campo trampa para bots; exige la autorización de datos
  (`consent_source = 'web'`, versión del aviso del lavadero).
- Un candado por lavadero (`pg_advisory_xact_lock`) para que dos personas no
  tomen la última bahía a la vez.

**Límite de peticiones propio, por lavadero.** Al principio las páginas
públicas gastaban del balde anónimo del límite global, y con la brecha #7 ese
balde es uno solo para todo internet. Atacándolo en local se comprobó lo peor:
100 GET a la página de reservas y **el login siguiente de cualquier lavadero
daba 429**. Ahora `/api/publico` tiene su propio limitador (300 cada 15 minutos,
`PUBLIC_RATE_LIMIT_MAX`) con clave por slug: quien martille la página de un
lavadero frena esa página —y su aviso de privacidad— por 15 minutos, pero el
panel y las páginas de los demás siguen. Lo prueba `limite-publico.test.ts`.
Cerrar la brecha #7 sigue pendiente: hasta entonces, el bloqueo de una página
lo sufren todos sus visitantes a la vez.

**Lo que se atacó, 2026-11-07** (contra el servidor local, con el límite de
producción):

| Ataque | Resultado |
|---|---|
| 10 reservas simultáneas al mismo horario, 3 bahías | Entran 3, las otras 7 reciben 409; la hora deja de ofrecerse |
| Inyección SQL en nombre, teléfono, placa, fecha, servicio, slug y query | Validación la rechaza (400/404) o se guarda como texto literal; todas las consultas son parametrizadas. Tablas intactas |
| `<img onerror>` y `<script>` en nombre y notas | Se guardan como texto; el panel los muestra como texto (React escapa), ningún script se ejecuta |
| Precio, estado, `source` o `tenant_id` inyectados en el cuerpo | Se ignoran: el precio sale del servicio y el tenant del slug |
| Teléfono `123`, fijo, letras; placa inventada; tipo inexistente; fecha pasada o imposible; hora fuera de la grilla | 400 con un mensaje que dice qué corregir |
| JSON roto, cuerpo de 2 MB | 400 y 413 (antes **500**, en toda la API) |

**Contra los que no van y los datos falsos (2026-11).** Sin verificar el
celular, una reserva falsa no se puede impedir del todo; lo que se hizo es que
cueste y que se note:

- **«No vino»** (`no_show`) libera la bahía y cuenta como falta. Con 2 faltas en
  90 días ese número no reserva más por la web; el lavadero también puede
  bloquear un número a mano. La respuesta no dice por qué (no revela el
  historial de nadie).
- **Captcha opcional** (Cloudflare Turnstile, gratis) contra los bots. Si
  Cloudflare no responde, la reserva pasa y se anota: los topes por teléfono y
  por día siguen.
- **Modo «por confirmar»** para lavaderos de servicios largos: la reserva guarda
  su cupo pero queda pendiente hasta que el lavadero habla con el cliente.
- Un carro que llegó sin reservar **ocupa su bahía** en la disponibilidad web.
- Pendiente para cuando haya pasarela de pagos: **anticipo** al reservar.
| `__proto__` en el cuerpo | Sin efecto (Zod descarta las claves que no conoce) |

**La encuesta de satisfacción, desde 2026-11.** `/api/publico/calificaciones/:token`
usa el mismo esquema que la página de reservas (`abrirContextoResolviendo`): la
puerta de atrás sólo traduce el token a un lavadero, y lo demás pasa por RLS. El
token es aleatorio de 128 bits, uno por turno; la página muestra el lavadero, el
servicio y la fecha, nunca datos del cliente, y la respuesta se guarda una sola
vez (la condición va en el `UPDATE`). Lo prueba `resenas.test.ts`.

**Los bypasses son el punto débil, y hay que tratarlos como tal.** Ahí el
aislamiento no lo sostiene el motor sino una línea de `authorize` o el orden del
código. `superadmin` —ocho rutas, el módulo que más poder concentra— **no tenía
ninguna prueba** hasta 2026-09; ahora `__tests__/superadmin.test.ts` comprueba
que un admin de lavadero no llega a ninguna de las ocho, que sin sesión tampoco,
y que el bypass efectivamente trae filas (sin él devolvería vacío).

**RLS no alcanza a todo tipo de objeto, y eso hay que mirarlo.** PostgreSQL
**no admite políticas sobre una vista materializada**. `mv_daily_summary` tenía
los ingresos y el volumen diario de todos los lavaderos, y no se podía proteger:
sin contexto de tenant, `appointments` devolvía 0 filas y la vista las devolvía
todas. No era una fuga —nadie la leía— sino algo peor de tener: un objeto cargado
con datos de todos que el motor no puede vigilar, esperando a que alguien lo
conectara a una pantalla. Se borró.

`__tests__/sin-objetos-sin-rls.test.ts` lo deja fijo: ninguna vista materializada
con `tenant_id`, y ninguna tabla con `tenant_id` sin RLS y sin política. Se
comprobó creando una vista de prueba: la suite se pone en rojo y la nombra.

**Borrar el objeto no alcanza: hay que borrar a quien lo nombra.** El `REFRESH`
del cron se quitó, pero quedó otro en `demo-seed.ts`, y ahí nadie lo vio durante
seis días porque **ninguna prueba corre los seeds**. `npm run db:demo` insertaba
todo y recién en la última línea moría con `relation "mv_daily_summary" does not
exist`: datos correctos, código de salida 1, y sin llegar a imprimir el usuario
con el que se entra. El arreglo de fondo no es la línea borrada sino el paso
**«Los datos de demo»** del CI, que corre ese script en cada PR — un script que
habla con la base y que nada ejecuta es un script que ya está roto y todavía no
se sabe.

Si alguna vez hace falta precalcular reportes, va una **tabla normal** con su
política, llenada por una tarea con bypass.

**Al escribir una consulta nueva**, la pregunta sigue siendo: *¿puede esta
consulta devolver una fila de otro tenant?* El `WHERE tenant_id` se sigue
poniendo. RLS es la red debajo, no el reemplazo: una consulta sin filtro dentro
del contexto correcto devuelve lo que corresponde, pero también trae de más
—todas las filas de ese lavadero— y eso sigue siendo un bug.

## 4. Datos en reposo

### Cifrado

Las claves de API de facturación (`tenants.billing_api_key`) se guardan cifradas
con **AES-256-GCM**, clave en `ENCRYPTION_KEY` (32 bytes hex). GCM además
autentica: un ciphertext manipulado falla al descifrar en lugar de devolver
basura.

Hay rotación implementada: `npm run db:rotate-key` descifra con la vieja y
re-cifra con la nueva.

**El cifrado es obligatorio, no opcional**, y eso son dos cosas:

- **Al leer**, `descifrarCredencial()` exige que el valor esté cifrado. Si está
  en claro lanza `CredencialIlegible` con el comando que lo arregla. Antes esto
  lo hacía `decryptIfNeeded()`, que devolvía el texto plano tal cual: una
  credencial podía quedarse sin cifrar para siempre y todo funcionaba igual, sin
  que nada avisara. Un cifrado opcional no es una medida de seguridad.
- **Al escribir**, `PUT /api/billing/config/credentials` cifra antes del
  `UPDATE`. Es la pieza que faltaba: cifrar al leer no sirve de nada si no hay
  una puerta que cifre al guardar. Antes la única vía era un `UPDATE` por SQL,
  que es justamente cómo terminaban en claro.

Queda `npm run encrypt` para producir un ciphertext a mano, pero ya no es el
camino normal.

**Orden al desplegar.** `db:encrypt-billing-keys` está dentro de
`db:migrate-all`, así que correr las migraciones antes de dar tráfico —que es lo
que dice la [metodología §7](07-metodologia.md)— resuelve la dependencia. Si se
despliega al revés, las facturas fallan con un error que nombra el comando, y
quedan en `billing_errors` para reintentar.

`GET /api/billing/config` devuelve `credencialCifrada`, para que el estado real
se vea desde el panel. También se puede mirar directo:

```sql
SELECT slug, billing_api_key LIKE '%:%:%' AS parece_cifrada
FROM tenants WHERE billing_api_key IS NOT NULL;
```

> **`ENCRYPTION_KEY` no se puede perder.** Sin ella no hay forma de recuperar
> las credenciales de facturación de los tenants. Va en un gestor de secretos,
> no en el repositorio.

### Sin cifrar

Todo lo demás, incluidos los datos personales de la §5. Es una decisión
consciente —el cifrado a nivel de columna complica las búsquedas— pero implica
que **quien acceda a la base ve los datos de los clientes en claro**. La
protección de esos datos depende del control de acceso a la base, no de la
criptografía.

## 5. Datos personales (Ley 1581)

El sistema trata datos personales de terceros, así que la **Ley 1581 de 2012**
y el **Decreto 1377 de 2013** aplican. Esto no es opcional.

### Qué datos se guardan

| Tabla | Columnas | Titular |
|---|---|---|
| `customers` | `first_name`, `last_name`, `phone`, `email`, `document_type`, `document_number`, `wa_lid` | Cliente del lavadero |
| `vehicles` | `plate` | Cliente (la placa identifica indirectamente) |
| `whatsapp_messages` | `phone`, `wa_lid`, `content` | Cliente — **el contenido de sus mensajes** |
| `users` | `first_name`, `last_name`, `email`, `phone` | Personal del lavadero |
| `tenants` | `email`, `phone`, `address`, `whatsapp_phone` | Dueño del lavadero |

`customers.document_number` es la cédula: dato personal directo. Y
`whatsapp_messages.content` guarda el texto literal de las conversaciones —
sensible, porque el cliente puede escribir cualquier cosa ahí.

### Obligaciones y estado actual

| Obligación | Estado |
|---|---|
| Autorización previa del titular | ✅ En WhatsApp, a clientes nuevos y a los que ya existían. **Y en el panel desde 2026-11** (ver abajo) |
| Aviso de privacidad accesible | ✅ Publicado en el panel: la política de Qlarity en `/privacidad` y el aviso de cada lavadero en `/privacidad/:slug`. **Faltan los datos del responsable** (`frontend/src/lib/responsable.ts`): la página los marca en rojo mientras estén vacíos |
| Finalidad declarada | ✅ En el texto del aviso, versionado |
| Derecho de acceso | ✅ *MIS DATOS* por WhatsApp; también hay endpoint en el panel |
| Derecho de rectificación | ✅ Parcial — el nombre se corrige solo por WhatsApp; el resto, por asesor (canal atendido). Ver abajo |
| Derecho de supresión | ✅ *BORRAR MIS DATOS* + confirmación, y `POST /api/customers/:id/anonimizar` |
| Retención limitada | ✅ Tareas de cron con plazo configurable |
| Registro de bases ante la SIC | ⚠️ El Decreto 090 de 2018 lo limita a sociedades y entidades sin ánimo de lucro con activos de más de 100.000 UVT, y a entidades públicas. Una persona natural —quien opera Qlarity— y un lavadero pequeño quedarían por fuera. **Verificar con un abogado**; no es asesoría legal |
| Medidas de seguridad | ✅ Parcial — control de acceso y cifrado de credenciales |

### La autorización

La ley la exige **previa, expresa e informada**. Son tres condiciones distintas
y `src/modules/whatsapp/consentimiento.ts` las trata como tales:

- **Previa** — el paso `awaiting_consent` va después de pedir el nombre y
  **antes** del `INSERT` en `customers`. Ese orden es el requisito: preguntar
  después de guardar no sirve de nada.
- **Expresa** — sólo un sí explícito (`si`, `acepto`, `autorizo`, `ok`…)
  autoriza. Cualquier otra respuesta, incluido seguir conversando normalmente,
  se trata como ambigua y se repregunta. El silencio nunca es un sí.
- **Informada** — el aviso dice qué se guarda, para qué, que no se comparte con
  terceros comerciales, y cómo ejercer los derechos: escribiendo *ASESOR*, que
  es la palabra que el bot enruta de verdad (intent `human_help`, tanto por
  Claude como por el fallback de palabras clave). El canal es humano, no
  automático; la ley pide que exista, no que sea un endpoint.

Poder *demostrarla* es parte de la obligación, no un extra. Por eso el alta
guarda tres columnas y no un booleano:

| Columna | Para qué |
|---|---|
| `consent_at` | Cuándo autorizó |
| `consent_version` | **Qué texto** aceptó (`VERSION_AVISO`) |
| `consent_source` | Por qué canal: `whatsapp` \| `panel` \| `onboarding` |

Si mañana cambia la finalidad, cambia `VERSION_AVISO` y queda registro de a
quién se le informó qué. Un `consent = true` no permitiría reconstruir eso.

#### Desde el panel

**Esta tabla decía `panel` como canal posible, y ningún código lo usaba**:
un cliente creado por un operario —en *Clientes* o en el turno rápido—
quedaba con `consent_at` vacío. Mientras el bot de WhatsApp no está activo,
ése es justamente como trabaja un lavadero, así que cada cliente nuevo quedaba
sin la autorización que la ley pone primero.

Ahora el operario le muestra al cliente el aviso del lavadero
(`/privacidad/:slug`, que también se puede mandar por enlace o poner en un QR
en el mostrador) y marca una casilla. Sin ella el backend no crea el cliente
(`autorizaDatos` en el schema), y en el turno rápido responde
`FALTA_AUTORIZACION` también para un cliente que ya existía sin autorización.
Se guarda con `consent_source = 'panel'` y la versión del aviso del lavadero
(`VERSION_AVISO_LAVADERO`). A quien ya autorizó no se le vuelve a pedir, y no se
pisa la fecha original.

#### Los dos papeles

Qlarity es **responsable** de los datos de quienes usan el panel —el dueño que
registra el lavadero y su equipo— y **encargado** de los datos de los clientes
de cada lavadero, cuyo responsable es el lavadero. Por eso hay dos textos: la
política de Qlarity, que acepta quien registra un lavadero (queda en
`onboarding_log` con su versión, `VERSION_POLITICA_QLARITY`), y el aviso de cada
lavadero, que es el que acepta su cliente.

La política declara los encargados y las transferencias internacionales:
Supabase, Render, Vercel y GitHub (respaldos cifrados), en Estados Unidos; y si
el lavadero usa el bot, **Anthropic** —el texto de los mensajes de WhatsApp va a
Claude para clasificar la intención— y Meta. Esto último no lo decía ningún
texto hasta ahora.

Si el titular no autoriza, el flujo termina: no se crea el cliente, no se
agenda. Se le sigue pudiendo responder precios y servicios, que no requieren
guardar nada.

### Los clientes que ya existían

Los creados antes de que existiera este paso quedaron con `consent_at IS NULL`.
Durante un tiempo esto se anotó como «pasivo a regularizar, proceso y no
código», y esa lectura era **incompleta**: la consulta que busca el vehículo ni
siquiera miraba `consent_at`, así que al volver, el flujo los reconocía por la
placa y **agendaba de nuevo sin pedírsela nunca**. No era un pasivo quieto — se
volvía a ejercer en cada visita.

Ahora, cuando un cliente conocido sin autorización da su placa, se le pide una
sola vez antes de dejarle agendar. Si acepta, queda en su ficha; si no, no se
agenda. `registrarAutorizacion()` **no pisa una autorización anterior**: la
fecha y la versión originales son la prueba de qué se le informó y cuándo.

Así el pasivo se vacía solo a medida que la gente vuelve.
`clientesSinAutorizacion(tenantId)` sigue contando los que quedan — los que no
han vuelto—, y para esos sí hace falta una decisión del responsable: contactarlos,
o dejar que la retención los anonimice al vencer el plazo.

### Retención

`src/shared/db/retencion.ts`, dos tareas que corren cada 24 h:

| Tarea | Qué hace | Variable | Defecto |
|---|---|---|---|
| `purgarMensajesViejos` | Borra conversaciones más viejas que el plazo | `DATA_RETENTION_MESSAGES_MONTHS` | 12 meses |
| `anonimizarClientesInactivos` | Anonimiza clientes sin visitas en el plazo | `DATA_RETENTION_CUSTOMERS_MONTHS` | `0` (desactivado) |
| `purgarFotosViejas` | Borra las fotos de recepción más viejas que el plazo, **salvo** las de turnos con reclamo abierto | `DATA_RETENTION_PHOTOS_DAYS` | 90 días |

**Fotos de recepción (2026-11).** Son la prueba de cómo llegó el carro, así que
pueden mostrar la placa y son dato personal del cliente. Viven en un bucket
**privado** de Supabase Storage; el panel las ve con enlaces firmados que vencen
a los 15 minutos, y el backend comprueba que cada archivo sea una imagen por sus
primeros bytes. Se borran a los 90 días, salvo las de un turno con **reclamo
abierto**, que es justamente cuando hay que conservar la prueba. Con un reclamo
abierto tampoco se pueden borrar a mano. Si el cliente pide suprimir sus datos,
sus fotos se borran también, salvo las de un reclamo abierto (deber de conservar
la prueba). Al borrar, primero se borra el archivo y después la fila: si Storage
falla, la fila queda y la purga lo reintenta. Lo prueban `fotos.test.ts` y
`fotos-supabase.test.ts`.

**Los plazos son una decisión del responsable del tratamiento, no una constante
técnica.** Por eso salen de configuración y `0` desactiva la tarea. Los valores
por defecto son un punto de partida defendible, no asesoría legal.

La anonimización de clientes viene desactivada a propósito: es irreversible y
afecta la relación comercial del lavadero. Que la active quien decide sobre
esos datos.

**Anonimizar es un `UPDATE`, no un `DELETE`.** Los campos que identifican a una
persona se ponen en `NULL` y se marca `anonymized_at`; la fila y sus turnos
siguen existiendo. Un `DELETE` rompería la integridad referencial y perdería el
historial de negocio, que no es dato personal. Por eso el `CHECK` de identidad
de `customers` admite una tercera opción:

```sql
CHECK (phone IS NOT NULL OR wa_lid IS NOT NULL OR anonymized_at IS NOT NULL)
```

### Cómo ejerce el titular sus derechos

| Escribe por WhatsApp | Qué pasa |
|---|---|
| `MIS DATOS` | Le muestra qué se guarda de él, y cómo corregirlo o borrarlo |
| `CORREGIR MIS DATOS` | Pregunta el nombre nuevo y lo guarda |
| `BORRAR MIS DATOS` | **No borra**: avisa de lo irreversible y pide confirmación |
| `CONFIRMO` | Ahí sí suprime |
| `0` | Desiste, no se toca nada |

Y desde el panel, para quien lo pide por otro canal:
`POST /api/customers/:id/anonimizar`, restringido a `admin`.

**Por qué la rectificación sólo alcanza al nombre.** Es el único dato personal
que el bot capturó **del propio titular** y que puede estar mal sin consecuencias
para nadie más. Lo demás se deriva a un asesor, y no por pereza:

| Dato | Por qué no se corrige solo |
|---|---|
| Teléfono y LID | **Son la credencial.** En este canal la identidad *es* la cuenta de WhatsApp desde la que se escribe; dejar cambiarlos sería dejar que alguien reclame los datos de otro |
| Tipo de vehículo | **Fija el precio.** `getServicePrice` cobra según él: poder cambiarlo a `moto` es poder pagar menos |
| Placa | Es como el lavadero encuentra el carro, y podría chocar con la de otro cliente del mismo lavadero |

Derivar esos casos a un asesor es un canal atendido, que es lo que la ley pide.
Lo que no era aceptable era que **todo** dependiera de que alguien conteste.

**La corrección no pide confirmación, el borrado sí.** La asimetría es
deliberada: el borrado no se deshace, y una corrección de nombre sí —quien se
equivoque vuelve a escribir `CORREGIR MIS DATOS`—. Pedir un `CONFIRMO` ahí sería
fricción sin nada a cambio.

**Ojo con `DELETE /api/customers/:id`:** ése hace borrado *lógico* —pone
`deleted_at` y la fila conserva nombre, teléfono y cédula—. Sirve para sacar a
alguien del listado, **no para cumplir la ley**. El que suprime de verdad es
`anonimizar`.

#### Tres decisiones que importan

**Palabras reservadas, no una intención de la IA.** Estas frases se
interceptan antes que cualquier otra cosa y se comparan literalmente. Un
derecho que la ley obliga a atender no puede depender de que un modelo acierte:
si Claude está caído o sin crédito, el titular tiene que poder ejercerlo igual.
Mismo criterio que el `0` que cancela el agendamiento. Ver
[ADR-0006](adr/0006-ia-solo-para-clasificar.md).

**Coincidencia exacta contra la frase completa, no por subcadena.** Quien
escribe «no quiero que borren mis datos» no está pidiendo el borrado.
Confundirlo destruiría datos de alguien que pidió justo lo contrario.

**Confirmación en dos pasos.** Pedirlo no borra. Se avisa de lo que se pierde
—incluido que un turno agendado sigue en pie pero deja de poder avisarse— y se
espera un `CONFIRMO` explícito. Ante cualquier otra respuesta se repregunta:
con algo irreversible de por medio, interpretar no es una opción.

`anonimizarCliente(tenantId, customerId)` lleva el `tenant_id` en el `WHERE`,
así que el borrado alcanza sólo al cliente de ese lavadero. En WhatsApp la
identidad es el LID —o el teléfono— desde el que se escribe: es la cuenta del
titular, y en este canal no hay prueba más fuerte disponible.

> **Ninguna de las dos tareas toca datos de facturación.** `payments`,
> `billing_sync` e `invoice_archive` responden a la obligación de la DIAN de
> conservar 5 años (§6), que es más larga y de otra naturaleza. Un plazo de
> retención de datos personales no la sobreescribe: son obligaciones distintas
> sobre tablas distintas, y confundirlas haría incumplir una para cumplir la otra.
>
> Vale decirlo explícitamente para `invoice_archive`, que es la más incómoda: una
> factura **contiene datos personales** del cliente —nombre, documento— y aun así
> no se purga ni se anonimiza. La obligación tributaria gana sobre el plazo de
> retención, y anonimizar a un cliente no puede alterar una factura ya emitida:
> eso sería falsificar un documento fiscal.

### El rastro de acciones

`action_log` registra quién cambió qué desde el panel. Antes sólo existía
`appointment_status_log`, que cubre los cambios de estado de un turno y nada
más: quién desactivó un usuario, quién cambió un precio o quién tocó las
credenciales de facturación no quedaba en ningún lado.

Lo escribe un middleware global (`shared/middleware/auditoria.ts`), no una
llamada en cada controller. La razón es la misma que ya se pagó dos veces en
este proyecto: `validateId` existía desde el principio y estaba puesto en **una**
de veinte rutas, y el cifrado tenía la función de descifrar y ninguna de cifrar.
**Lo que hay que acordarse de poner, no se pone.** El precio es que registra a
nivel HTTP —método, ruta, campos— en vez de en términos del negocio.

**Guarda nombres de campos, nunca valores.** Es una decisión de esta sección, no
una comodidad:

- Guardar los valores convertiría la bitácora en una **segunda copia de los datos
  personales**, con su propia obligación de retención y su propio riesgo si se
  filtra. Una bitácora de cumplimiento que crea un problema de cumplimiento es un
  mal negocio.
- Y arrastraría secretos de paso: contraseñas, tokens, la credencial de Alegra.
  Redactar caso por caso es una lista que se olvida de uno.

Para las preguntas que se hacen de verdad —quién, qué, cuándo, sobre qué
registro— los nombres alcanzan. Si algún día hace falta el antes/después de algo
puntual, se agrega para ese caso con los valores filtrados a mano.

Tiene su propio plazo de retención, `DATA_RETENTION_AUDIT_MONTHS`, más largo que
el de las conversaciones (24 meses por defecto): el valor de una bitácora está en
poder mirar atrás cuando alguien por fin nota algo raro, y eso rara vez pasa la
misma semana. Que tenga plazo y no sea para siempre es porque **qué hizo cada
empleado es dato personal del empleado**, aunque no lo sea del cliente.

Se lee en `GET /api/audit`, sólo `admin`, con filtros por usuario, por registro,
por fecha y por intentos rechazados. Los rechazados se registran a propósito: un
403 es justamente lo que interesa mirar después.

**Lo que no cubre:** la autenticación. Iniciar sesión no es un cambio, el refresh
ocurre cada 15 minutos por usuario, y esas filas no tendrían `tenant_id` —se
conoce después de autenticar—, así que quedarían invisibles en el único lector que
hay. Auditar autenticación es otro problema, que se mira por IP y cruza tenants.
Hoy lo que existe es el limitador por `email|IP` del login (§2).

### Pago automático: la tarjeta no pasa por Qlarity

El pago automático (`suscripcion/pagoAutomatico.ts`) guarda la tarjeta del
lavadero en ePayco y cobra cada mes con el token:

- **El número y el CVV no tocan el servidor de Qlarity.** Los campos de la
  tarjeta no tienen `name` ni pasan por el estado de React. Los lee una
  **copia revisada** de `epayco.min.js` (`frontend/public/vendor`), que los
  cifra y los manda a `api.secure.payco.co`. La copia es la versión limpia
  que ePayco publicó el 30 de noviembre de 2026, después del incidente del
  29. `__tests__/tokenizador-revisado.test.ts` falla si cambia un byte o si
  aparece otro dominio, `sendBeacon`, `fetch`, `eval` o cookies. Una versión
  nueva se revisa entera antes de reemplazarla.
- **La CSP** solo deja enviar a `api.secure.payco.co`, además de los dominios
  que ya tenía.
- **Lo que se guarda:** el token, cifrado con `ENCRYPTION_KEY`; el
  `customerId`; la franquicia y la máscara (`************4242`); y los datos
  del titular, cifrados, porque ePayco los pide en cada cobro. Además, quién
  autorizó el cobro automático, cuándo y desde qué IP. La tabla
  `tarjetas_suscripcion` tiene RLS por lavadero.
- **Autorización explícita:** sin la casilla marcada, el servidor no guarda
  nada (400). Quitar la tarjeta la borra de Qlarity y de ePayco, y se puede
  hacer aunque la cuenta esté vencida.
- **Sólo el plan elegido:** `plan_elegido` guarda el plan que el administrador
  escogió. Si está vacío, o no es el plan que se renueva, no se cobra. El plan
  de la prueba (Estudio Pro) no cuenta como elegido.
- **Sin cobros dobles:** el pago se registra antes de llamar a ePayco y con la
  tarjeta bloqueada (`FOR UPDATE SKIP LOCKED`). Mientras haya un cobro
  automático pendiente, no se intenta otro.

### Los logs no guardan datos personales de la URL

ePayco manda la confirmación del pago con todo en la URL: nombre, cédula,
correo, teléfono, dirección, IP y parte de la tarjeta del cliente. El log de
peticiones guardaba la URL entera, y el 9 de diciembre de 2026 esos datos
quedaron en los logs de Render. Desde entonces, `urlParaLog`
(`shared/utils/logger.ts`) guarda la ruta y, de la consulta, solo los valores
de una lista de parámetros inofensivos (página, fechas, estado, referencias
del pago). Los demás quedan como `clave=…`. Un parámetro nuevo queda tapado
hasta que alguien decida que es inofensivo.

### Restablecer una contraseña olvidada

Ver `modules/auth/restablecer.ts`. Un enlace lleva un token aleatorio de 32
bytes:

- En la base solo queda su hash SHA-256 (`restablecimientos_clave`, con RLS
  que deja entrar solo a la aplicación).
- Sirve una vez y vence: 30 minutos si llegó por correo, 24 horas si lo generó
  el superadministrador.
- Uno nuevo anula los anteriores del mismo usuario.
- Al usarlo se cierran todas las sesiones de ese usuario.

Quién lo pide:

- **El usuario**, desde «¿Olvidaste tu contraseña?», si hay correo
  (`RESEND_API_KEY` y `CORREO_REMITENTE`). La respuesta es la misma exista o no
  la cuenta. Tiene captcha, un tope por IP y uno de 5 minutos por usuario.
- **El superadministrador**, desde el detalle del lavadero: genera el enlace y
  se lo manda a la persona por WhatsApp. Es el camino mientras no haya dominio
  para enviar correos.
- **Un operario** no lo necesita: se lo cambia el administrador de su lavadero.

**Contraseñas nuevas** (`shared/utils/claveSegura.ts`): siguen la guía del NIST
(SP 800-63B). Mínimo 8 caracteres, sin reglas de composición, pero se rechazan
las de las listas más usadas (`12345678`, `colombia123`, `admin123`,
`qlarity123`…), las secuencias, las de un solo carácter repetido y la que es
igual al correo o al nombre. Aplica al registro, al crear un usuario, al
cambiarla y al restablecerla.

### Verificación en dos pasos

Ver `modules/auth/dosPasos.ts`. Además de la contraseña, un código de 6 dígitos
que genera una app autenticadora (Google Authenticator, Microsoft
Authenticator, 1Password…) y cambia cada 30 segundos (TOTP, RFC 6238).

- **Cualquier usuario** la puede activar en «Mi cuenta». Para el
  **superadministrador es obligatoria**: nada de `/api/superadmin` responde
  hasta que la active (`403`, `details.codigo = '2FA_REQUERIDA'`), y el panel
  lo manda a «Mi cuenta». Se consulta la base en cada petición, no el token.
- **Activar** pide la contraseña (con un access token robado no se puede atar
  la cuenta a otro teléfono), muestra el QR —dibujado en el navegador, la
  semilla no pasa por ningún servicio de QR— y se confirma con el primer código.
  Entrega **10 códigos de respaldo** que se ven una sola vez y **cierra todas las
  sesiones**: una abierta antes con la contraseña sola no queda viva.
- **Entrar**: con la verificación activa, `/auth/login` no abre sesión; devuelve
  un desafío firmado que vale 5 minutos, y la sesión se abre en
  `/auth/2fa/verificar` con el código o uno de respaldo. El desafío se firma con
  una llave derivada del `JWT_SECRET`, distinta de la de las sesiones (no sirve
  como access token), y deja de servir si la contraseña cambia.
- **Desactivar** pide la contraseña y un código.

Defensas: la semilla se guarda cifrada con `ENCRYPTION_KEY`; de los códigos de
respaldo solo queda el hash. Un código **no sirve dos veces** aunque siga
vigente (`totp_ultimo_paso`, actualizado de forma atómica), y cada código de
respaldo sirve una vez. **Cinco códigos equivocados bloquean el segundo paso de
esa cuenta 15 minutos**, vengan de donde vengan, además del tope por IP.
Restablecer la contraseña **no** la desactiva.

`SUPERADMIN_2FA=opcional` existe solo para las pruebas automáticas; el servidor
no arranca con ese valor en producción.

**Si alguien pierde el teléfono y los códigos de respaldo**, se desactiva a mano
en Supabase (SQL Editor), después de confirmar por otro medio que es esa persona:

```sql
UPDATE users
   SET totp_activo = false, totp_secreto = NULL, totp_respaldo = NULL,
       totp_ultimo_paso = NULL, totp_activado_at = NULL,
       totp_fallos = 0, totp_bloqueado_hasta = NULL
 WHERE email = 'correo@de.la.persona';
```

Si es el superadministrador, al entrar tendrá que activarla de nuevo antes de
usar el panel de administración.

### La página pública del lavadero

Ver `modules/pagina/pagina.ts`. Es pública a propósito, así que lo que muestra
se eligió para que nada privado salga por ahí:

- **Imágenes en otro bucket, público** (`pagina-publica`, `PAGINA_BUCKET`),
  separado del de las fotos de recepción, que sigue privado. La API lo crea
  sola la primera vez si no existe. Sólo acepta JPEG, PNG o WebP de hasta
  1,5 MB, comprobados por sus primeros bytes. El panel las achica y las
  re-codifica antes de subirlas, lo que les quita los metadatos (EXIF: la
  ubicación GPS, el teléfono). El editor pide no subir fotos donde se vean
  placas o caras de clientes sin su permiso.
- **Reseñas:** sólo el promedio y la cantidad, y sólo con 3 respuestas o más.
  Los comentarios no se publican: los clientes los escribieron en una
  encuesta privada, no para que salieran en internet (Ley 1581).
- **Lo que el lavadero escribe** (eslogan, «sobre nosotros») se muestra como
  texto, nunca como HTML. En la vista previa al compartir
  (`frontend/middleware.ts`) va dentro de atributos HTML y se escapa.
- **La vista previa al compartir** sólo se arma para los lectores de redes
  sociales (WhatsApp, Facebook, Instagram…); a cualquier otro visitante el
  middleware lo deja pasar sin tocar nada.
- **Estilo Lujo:**
  - **Video de portada:** MP4 o WebM de hasta 15 MB, comprobado por su firma.
    Un MOV de iPhone se rechaza, porque no se ve en todos los teléfonos. El
    bucket público acepta video desde este cambio: la API le actualiza la
    configuración sola si ya existía.
  - **CSP:** `media-src 'self' https://*.supabase.co`. Sin ella, el video caía
    en `default-src 'self'` y no se veía.
  - **Opiniones:** sólo las que el cliente autorizó en la encuesta, con una
    casilla que viene desmarcada (la autorización tiene que ser expresa), y
    con 4 o 5 estrellas y comentario. Sale su nombre de pila con la inicial
    del apellido y su carro. Si el cliente pide borrar sus datos, la
    autorización se revoca y la página deja de mostrar sus opiniones.

## 6. Facturación electrónica (DIAN)

La emisión se delega en **Alegra**, que es el proveedor tecnológico autorizado.
Eso traslada a Alegra la mayor parte de las obligaciones formales —numeración
autorizada, firma digital, transmisión a la DIAN— pero no todas.

**Lo que sigue siendo responsabilidad del sistema:**

| Obligación | Estado |
|---|---|
| Custodia de la credencial de Alegra | ⚠️ Cifrado disponible pero no forzado (§4) |
| Trazabilidad de lo emitido | ✅ `billing_sync` y `billing_errors` |
| Reintento ante fallo | ✅ `POST /api/billing/retry/:paymentId` |
| Conservación de documentos | ⚠️ Se guarda la referencia, no el documento |
| Contingencia si Alegra no responde | ⚠️ Se registra el error; no hay procedimiento definido |

La DIAN exige conservar las facturas por **5 años**. Hoy se guarda el ID de la
factura en Alegra, no el documento. Si la cuenta de Alegra se cerrara, la
trazabilidad se perdería. Vale evaluar si conviene guardar una copia.

### Producción con `carwash_app`

Hasta diciembre de 2026 producción se conectaba a Supabase como `postgres`, que
se salta RLS: el aislamiento dependía sólo de que cada consulta llevara
`tenant_id`. Así se escapó el historial de pagos de #85 (arreglado en #86).
Con `carwash_app` el motor vuelve a ser la segunda barrera.

1. Copiar el `DATABASE_URL` actual de Render a un lugar seguro (para volver atrás).
2. Comprobar que sea el **Session pooler** (`…pooler.supabase.com:5432`). Con el
   *Transaction pooler* (`:6543`) el contexto del lavadero, que se fija por
   conexión, no sobrevive entre consultas y con RLS activo el panel se vería vacío.
3. Supabase → SQL Editor: correr `scripts/rls-supabase.sql` (lo mismo que
   `db:migrate-rls`; se puede repetir). Debe terminar con `carwash_app | f | f | t`
   y ninguna tabla en `sin_politica`.
4. Ponerle contraseña (larga, sólo letras y números para no tener que escaparla en
   la URL): `ALTER ROLE carwash_app WITH LOGIN PASSWORD '…';`. No guardar esa
   consulta en el editor.
5. En Render, `DATABASE_URL` = la misma URL cambiando el usuario
   `postgres.<ref>` por `carwash_app.<ref>` y la contraseña. Guardar y desplegar.
6. En los logs de Render debe salir *«Row Level Security activo»* con
   `rol: carwash_app`. Entrar al panel y probar tablero, un turno y la página de
   reservas.

**Volver atrás:** poner el `DATABASE_URL` anterior en Render y desplegar.

El respaldo (`RESPALDO_DATABASE_URL`) **sigue con `postgres`**: necesita leer
todos los lavaderos. Las migraciones y el SQL del editor también corren como
`postgres`; `scripts/rls-supabase.sql` deja los permisos por omisión para que
las tablas nuevas también le sirvan a `carwash_app`.

Validado: una base con todas las migraciones menos la de RLS, preparada sólo con
ese SQL, queda con las mismas 27 políticas que deja `db:migrate-rls`, y la suite
completa pasa conectada como `carwash_app`.

### Pagos de la mensualidad (ePayco)

Qlarity no ve ni guarda datos de tarjetas: el cobro pasa en el checkout de
ePayco. Lo que hay que proteger es **la confirmación**, porque es lo que activa
un plan: `POST|GET /api/epayco/confirmacion` es pública (la llama el servidor de
ePayco) y cualquiera puede llamarla.

| Control | Cómo |
|---|---|
| Nadie fabrica una confirmación | Firma `sha256(P_CUST_ID_CLIENT^P_KEY^x_ref_payco^x_transaction_id^x_amount^x_currency_code)`, comparada en tiempo constante. `P_KEY` sólo vive en Render |
| No se paga menos de lo debido | El monto lo fija el servidor al crear el pago; la confirmación tiene que traer ese monto exacto y `COP` |
| Un pago de prueba no activa nada en producción | Con `EPAYCO_PRUEBAS=false`, `x_test_request=TRUE` se rechaza |
| El pago de verificación no abarata a nadie más | `EPAYCO_VERIFICACION_TENANT` aplica sólo al lavadero con ese id; la confirmación debe traer el monto guardado en el pago |
| Repeticiones | El pago se bloquea (`FOR UPDATE`) y el mes se suma sólo al pasar a aceptado |
| Aislamiento | La confirmación encuentra el lavadero por la referencia del pago (como las páginas públicas por su slug) y sigue con RLS; `pagos_suscripcion` tiene su política |
| La vuelta del checkout | `GET /api/suscripcion/verificar` consulta a ePayco y aplica **las mismas** reglas, firma incluida |

Ver `src/modules/suscripcion/` y `__tests__/pagos-epayco.test.ts`.

## 7. Brechas abiertas

Ordenadas por relación entre riesgo y esfuerzo.

> **Corrección (2026-09).** Las tres primeras entradas de la versión anterior
> de esta tabla estaban mal descritas, y conviene dejar constancia:
>
> - *"Login sin rate limit propio"* era **falso**. El limitador existía desde
>   la migración a TypeScript. El error fue de inferencia: se verificó que
>   `STRICT_RATE_LIMIT_MAX` no se usaba —cierto— y se concluyó que el login
>   estaba desprotegido, sin abrir `auth.routes.ts`.
> - *"Sin política de contraseñas"* era **impreciso**. El mínimo de 8
>   caracteres existía en los esquemas; lo que faltaba era aplicarlo en la ruta
>   de cambio de contraseña, que no llamaba a `validate`.
> - *"bcrypt con 10 rondas"* era correcto.
>
> Las tres quedaron resueltas. La lección quedó anotada en la
> [metodología §2](07-metodologia.md): verificar antes de concluir.

> **Cerradas después (2026-09).** *"Sin autorización de tratamiento"*, *"Sin
> política de retención"* y *"Derecho de supresión no expuesto"* se resolvieron
> en la §5. Queda de esa tanda el pasivo de clientes creados antes de que
> existiera la autorización, que es proceso y no código: hoy es la brecha 6.

> **Cerrada (2026-09).** *"Cifrado de credenciales no forzado"* era la #1 y se
> resolvió en la §4: la lectura exige cifrado y hay un endpoint que cifra al
> guardar. Lo que queda de esa tanda es que el resto de los datos sigue sin
> cifrar, que es decisión consciente y está dicho en la §4, no una brecha.

> **Cerrada (2026-09).** *"Validación Zod ausente en `whatsapp`"* era lo último
> que quedaba de la #2, y al medirla resultó **mal descrita otra vez**: la
> validación a mano de ese módulo es buena — da mensajes más útiles que un schema
> genérico, y rechaza entrada por entrada en los lotes de auditoría. No se
> reemplazó.
>
> Lo que apareció sondeándola era otra cosa y peor: **las seis rutas no tenían
> `asyncHandler`**. En Express 4 un `async` que rechaza no llega al
> `errorHandler`; se va como unhandled rejection, y con Node 22 eso **termina el
> proceso**. Un hipo de la base en cualquiera de ellas tumbaba el backend, y el
> síntoma —el bot deja de responder— no habría señalado nunca a ese archivo.
> Comprobado antes de arreglarlo.

> **Cerrada (2026-09).** *"Tokens en `localStorage`"* era la #3, y estaba
> estimada como la más cara. Resultó mucho menos: la §1 explica por qué dejar el
> access token en un header evita tener que poner un token CSRF en las 80 rutas.
> La estimación original asumía mover los dos tokens a cookies.
>
> Pero costó más de lo que este párrafo decía cuando se escribió. El cambio se
> dio por terminado con once pruebas verdes de `supertest`, y `supertest` no es
> un navegador: dos fallas visibles —un mensaje de error equivocado y cierres de
> sesión al entrar a ciertas pantallas— sobrevivieron hasta que hubo pruebas de
> Playwright. Están contadas en la §1.

> **Cerrada (2026-09).** *"Sin RLS en PostgreSQL"* era la #5, y era la de mayor
> esfuerzo. Está en la §3. El paso que la activa —apuntar `DATABASE_URL` al rol
> `carwash_app`— es operativo y va aparte del despliegue: la suite pasa con los
> dos roles, y el servidor avisa al arrancar mientras las políticas estén
> inertes.
>
> Este párrafo decía *"la suite pasa con los dos roles"* como si eso alcanzara
> para activarlo. No alcanzaba: la suite entra por HTTP y **nada cubría lo que
> corre fuera de una petición**. Activarlo habría roto los seeds con un error, y
> —peor— habría dejado la limpieza de `billing_errors` borrando cero filas en
> silencio. Está contado en la §3. Ahora sí.

> **Cerrada (2026-09).** *"Sin auditoría de acciones"* era la #4. Existe
> `action_log`, que escribe un middleware global —no una llamada por controller,
> que es lo que se olvida— y se lee en `GET /api/audit`. Guarda **nombres de
> campos, nunca valores**: ver la §5. Lo que no cubre es la autenticación, que es
> otro problema y tiene otra forma; queda anotado ahí.

| # | Brecha | Riesgo | Esfuerzo |
|---|---|---|---|
| 6 | **Clientes sin autorización que no han vuelto** — a los que vuelven ya se les pide (§5) | Pasivo decreciente | Bajo (decisión del responsable) |
| 7 | **Desde el panel, `req.ip` es la de Vercel.** Cerrada a medias (diciembre de 2026, `shared/http/ipCliente.ts`): se confía en la red interna de Render y en los rangos de Cloudflare, así que quien llega directo a Render —un script contra la API, ePayco— tiene su IP real y no la puede inventar. Quien llega por el panel pasa por Vercel, cuya dirección de salida no es fija: el límite del login para esas peticiones es por `email + IP de Vercel`. Cerrarla del todo pide un middleware en Vercel que firme la IP del visitante con un secreto compartido | Bajo: bloquear una cuenta exige ir por el panel y compartir salida de Vercel con la víctima | Medio (middleware de Vercel + secreto en los dos lados) |

**Brecha #7: por qué no se cerró junto con el límite global.** `trust proxy`
pide decir cuántos proxies hay delante, y equivocarse para arriba deja a
cualquiera elegir su IP escribiendo `X-Forwarded-For` —que es peor que lo que
hay ahora—. Con el panel reenviando `/api` por Vercel hay un salto más que con
Render solo, y ese número hay que **medirlo** en el despliegue, no suponerlo:
registrar `X-Forwarded-For` de una petición conocida y contar.

**Brecha #6: el número, que antes no se podía ver.** Estaba clasificada como
*"decisión del responsable"*, y la decisión no se podía tomar: `clientesSinAutorizacion()`
existía desde hacía meses, con pruebas, y **no la llamaba nadie fuera de las
pruebas**. Ninguna ruta, ningún script. RF-DAT-5 era cierto sobre el código y
falso sobre lo que alguien podía hacer.

```bash
npm run db:consentimiento          # cuántos hay, por lavadero
npm run db:consentimiento 12       # y a cuántos alcanzaría anonimizar a los 12 meses
```

No modifica nada: anonimizar tiene consecuencias legales y lo decide el
responsable del tratamiento, no un script corrido sin querer. El informe usa el
**mismo criterio de inactividad** que `anonimizarClientesInactivos`
—`COALESCE(last_visit_at, created_at)`— para que no diga un número y pase otro.

Las tres salidas siguen siendo las mismas, y la elección depende del tamaño:

| Salida | Cuándo tiene sentido |
|---|---|
| Pedirles autorización | Casi nunca: escribirle a quien no volvió es usar sus datos para contactarlo **sin** tenerla |
| Anonimizarlos | Con `DATA_RETENTION_CUSTOMERS_MONTHS`. Los turnos quedan como historial del negocio |
| Dejarlo correr | Si son pocos: cada cliente que vuelve sale de la lista solo |

### Notas sobre algunas

> **Corrección (2026-09).** La entrada describía esto como "Zod ausente en seis
> módulos", y al medirlo resultó impreciso en las dos direcciones:
>
> - **Más grave de lo escrito.** Se sondearon las rutas con entrada basura y
>   **29 devolvían 500**, incluidos módulos que la tabla daba por validados
>   —`customers`, `vehicles`, `services`, `payments`, `users`—. Tenían Zod en el
>   `POST` de alta y nada en los `:id` ni en el query.
> - **Y el diagnóstico estaba errado.** `validateId` y `validate(…, 'query')`
>   existían desde siempre, puestos en **una** ruta. No faltaba validación:
>   faltaba conectarla. Eso es peor que ausente, porque leyendo el código parece
>   resuelta.
>
> Las tres clases de 500 —ids que no son UUID, query malformado, cuerpos que no
> calzan con la columna— están cerradas, y hay una prueba que recorre las rutas
> con basura y falla si alguna vuelve a contestar 5xx.
>
> **Segunda medición (2026-09).** Al sondear los cuerpos de `PATCH` aparecieron
> nueve 500 más y, peor, cosas que se guardaban con un 200: un email que no es
> email —en `users` es con lo que se inicia sesión— y un `vehicle_type`
> inventado. Ese último no era cosmético: `getServicePrice` cae a `price_sedan`
> cuando el tipo no está en el mapa, así que **una camioneta mal tipeada se
> cobraba como sedán**, sin error y sin aviso.
>
> Los cinco `PATCH` validan ahora con schema, `vehicle_type` tiene `CHECK` en la
> base —de ese campo depende cuánta plata se cobra, y eso no debería apoyarse en
> que todas las rutas se acuerden de validar— y los códigos de PostgreSQL que
> significan "entrada inválida" se traducen a 400 en el `errorHandler`, que cubre
> también las rutas que se agreguen después.
>
> Lo que queda es el módulo `whatsapp`, que sigue validando a mano. Es la brecha
> #2 de abajo, ya sin los demás módulos.
>
> La lección, otra vez la de la [metodología §2](07-metodologia.md): medir antes
> de describir. La tabla llevaba meses afirmando algo que una sonda de veinte
> minutos contradecía.



## 8. Gestión de secretos

| Secreto | Para qué | Si se filtra |
|---|---|---|
| `JWT_SECRET` | Firma los access tokens | Se pueden forjar sesiones de cualquier usuario |
| `ENCRYPTION_KEY` | Cifra credenciales de facturación | Quedan expuestas; **si se pierde, son irrecuperables** |
| `ANTHROPIC_API_KEY` | Clasificación de intención | Consumo a cargo de la cuenta |
| `N8N_API_KEY` | n8n → backend | Acceso a datos de clientes vía `wa-bridge` |
| `BOT_WA_SEND_TOKEN` | backend → bot-wa | Envío de mensajes desde el número del negocio |
| `SUPABASE_SERVICE_ROLE_KEY` | Backend → Supabase Storage (fotos de recepción) | Acceso total al proyecto de Supabase por su API, incluidas las fotos y la base. Sólo en Render, nunca en el panel; si se filtra, se rota en Supabase y se actualiza en Render |
| `P_KEY` (ePayco) | Verifica la firma de las confirmaciones de pago | Se pueden fabricar confirmaciones y activar planes sin pagar. Se rota en el panel de ePayco y se actualiza en Render |
| `PRIVATE_KEY` (ePayco) | API de ePayco (fase 2: cobro automático) | Operar la cuenta de ePayco por API. Rotarla en ePayco |

Reglas:

- Ninguno va al repositorio. `.env` está en `.gitignore`; `.env.example` lleva
  placeholders, nunca valores reales.
- `config.ts` **rechaza el arranque** si `JWT_SECRET` conserva el valor de
  ejemplo. Fallar temprano evita producción con un secreto público.
- Al rotar `ENCRYPTION_KEY` se usa `npm run db:rotate-key`. Cambiarla a mano
  vuelve ilegibles las credenciales existentes.

## 9. Al escribir código

Cinco preguntas antes de abrir un PR que toque datos:

1. ¿La consulta filtra por `tenant_id`?
2. ¿La entrada está validada con Zod?
3. ¿La ruta tiene `authenticate` y el `authorize` correcto?
4. ¿Algún log imprime datos personales o secretos?
5. Si guarda datos personales nuevos, ¿está en la tabla de la §5?

Los logs merecen atención especial: `pino` registra las peticiones, y un
parámetro con cédula o teléfono en la URL queda escrito en disco. Los datos
personales van en el cuerpo, no en la query string.


## Revisión contra los ataques más comunes (diciembre de 2026)

| # | Ataque | Estado en Qlarity |
|---|---|---|
| 1 | API key expuesta | Las llaves viven en variables de Render, no en el código. Ninguna llave ni `.env` en el repositorio (revisado con patrones de llaves conocidas). Al panel solo llegan llaves públicas (`VITE_*`, la pública de ePayco y la de Turnstile). |
| 2 | Phishing | Contra los lavaderos: el captcha y los límites de intentos no lo evitan; depende de cada persona. Contra la operación: **2FA en GitHub, Render, Supabase, Vercel, Cloudflare, el correo y DaviPay** (tarea del dueño). |
| 3 | Caballo de Troya | Ver 19. El script de ePayco comprometido el 29 de noviembre de 2026: CSP y copia revisada del tokenizador. |
| 4 | Inyección SQL | Todas las consultas usan parámetros (`$1`). Lo dinámico (`WHERE` armados, columnas) sale de texto fijo del código, nunca de la petición. Revisado con grep. |
| 5 | Prompt injection | El bot de WhatsApp con IA solo clasifica la intención y extrae datos. Las acciones las hace el backend con la identidad del remitente que manda WhatsApp, no con lo que diga el mensaje. **Arreglado:** el estado de un turno por placa ya no responde por vehículos ajenos (`getAppointmentStatus`). |
| 6 | DDoS | Cloudflare delante de la API; límites por IP y por usuario (`limiteGlobal.ts`); `limit` de paginación con tope de 200; cuerpo JSON de máximo 1 MB. |
| 7 | Fuerza bruta | Login: 5 intentos fallidos cada 15 minutos por correo e IP. Segundo paso: 5 códigos equivocados bloquean la cuenta 15 minutos. Restablecer: 10 cada 15 minutos por IP. Captcha en reservas, registro y «olvidé». |
| 8 | Backdoor | No hay usuarios ni rutas escondidas. **Arreglado:** los seeds de demostración (`admin123`) se niegan a correr en producción. El diagnóstico de proxy está apagado por defecto. |
| 9 | Bucket público | Las fotos se sirven con URL firmada y temporal. El bucket de Supabase debe ser privado (revisarlo con el SQL de abajo). |
| 10 | Fuga de datos | RLS forzado con `carwash_app` y `tenant_id` explícito en cada consulta; logs sin datos de la URL (`urlParaLog`); exportación solo para el administrador; datos de tarjeta cifrados. |
| 11 | Robo de cookies | La sesión larga va en cookie `HttpOnly` + `Secure` + `SameSite`; la corta, en memoria; la CSP impide sacar datos a otros dominios. |
| 12 | Bug | ~630 pruebas de backend (también con RLS) y ~160 de navegador en cinco navegadores sobre el build de producción, en cada PR. |
| 13 | Contraseña débil | **Arreglado:** política de contraseñas (arriba). |
| 14 | Secuestro de sesión | Sesión corta de 15 minutos; refresh rotativo con margen de 30 segundos; cambiar o restablecer la contraseña cierra todas las sesiones. |
| 15 | Ransomware | Respaldo cifrado diario de la base (GitHub Actions), con verificación de restauración. Las fotos viven en Supabase Storage. |
| 16 | Man in the middle | HTTPS en todo; HSTS (helmet en la API, Vercel en el panel). |
| 17 | Clickjacking | `frame-ancestors 'none'` y `X-Frame-Options: DENY` en el panel; helmet en la API. |
| 18 | Bots | Turnstile en reservas y, **desde ahora**, en el registro y en «olvidé mi contraseña»; límites por teléfono en reservas. |
| 19 | Paquete infectado | Lockfiles con `npm ci`; copia revisada de `epayco.min.js` con huella; **Dependabot** semanal; `npm audit fix` aplicado. Pendientes con cambios grandes: zod 4 y react-router 7. |
| 20 | Admin sin contraseña | No hay cuentas sin contraseña. El superadministrador se crea con `SUPER_ADMIN_PASSWORD` y **no usa el panel de administración sin verificación en dos pasos** (ver «Verificación en dos pasos»); cualquier usuario la puede activar. |
| 21 | Base de datos sin RLS | `FORCE ROW LEVEL SECURITY` en todas las tablas con `tenant_id`, y en las globales; el servidor avisa al arrancar si RLS no se aplica; `anon`/`authenticated` sin permisos. |
| 22 | Suplantación | Una prueba por número de celular; el correo del registro no se verifica todavía (pendiente cuando haya correo). |
| 23 | Zero-day | Dependabot y actualizaciones; CSP; RLS como segunda barrera aunque falle una consulta; Sentry y logs para notarlo. |
