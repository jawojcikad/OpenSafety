/**
 * Contenido en español de la guía de operaciones de OpenSafety.
 *
 * Marcado en línea conservado literalmente: `backticks` → <code>,
 * **doble asterisco** → <strong>, *asterisco simple* → <em>.
 *
 * Los nombres de permisos, las variables de entorno, los comandos de CLI y
 * los nombres de librerías no se traducen: son identificadores literales
 * que el lector escribe o busca.
 */

import type { LocaleDoc } from './en'

export const es: LocaleDoc = {
  meta: {
    title: 'OpenSafety — Guía de operaciones',
    description:
      'Documentación para todos los niveles de OpenSafety: inspector de campo, supervisor, administrador de instancia, operador de plataforma y operador de sistema.',
  },

  brand: {
    name: 'OpenSafety',
    sub: 'Guía de operaciones',
  },

  langSwitcherLabel: 'Idioma',

  nav: {
    groups: [
      {
        label: 'Inicio',
        items: [
          { href: '#overview', text: 'Descripción general' },
          { href: '#levels', text: 'Elija su nivel' },
        ],
      },
      {
        label: 'Por rol',
        items: [
          { href: '#inspector', text: 'Inspector', level: '1' },
          { href: '#supervisor', text: 'Supervisor', level: '2' },
          { href: '#admin', text: 'Admin. de instancia', level: '3' },
          { href: '#platform', text: 'Operador de plataforma', level: '4' },
          { href: '#operator', text: 'Operador de sistema', level: '5' },
        ],
      },
      {
        label: 'Referencia',
        items: [
          { href: '#request-path', text: 'Ruta de la solicitud' },
          { href: '#tenancy', text: 'Multiempresa' },
          { href: '#troubleshooting', text: 'Solución de problemas' },
          { href: '#roles-matrix', text: 'Roles' },
          { href: '#config', text: 'Configuración' },
          { href: '#scripts', text: 'Scripts' },
        ],
      },
    ],
  },

  hero: {
    eyebrow: 'OpenSafety',
    h1: 'Una plataforma, cinco niveles de responsabilidad.',
    lede: 'OpenSafety es un sistema de operaciones de seguridad pensado para el trabajo de campo: inspecciones, acciones correctivas e informes de cumplimiento. El mismo código se ejecuta como una instalación única sobre un archivo SQLite o como una nube multiempresa donde cada cliente recibe una instancia encapsulada.',
    lede2:
      'Como el lector va desde una mano con guantes que sostiene un teléfono hasta un ingeniero que restaura una flota, esta guía se divide por niveles. Busque su nivel más abajo y lea solo esa parte — los niveles más profundos dan por sabido lo que hay por encima.',
    facts: [
      'Bun + Hono + Drizzle',
      'SQLite or PostgreSQL',
      'React 19 PWA, offline-capable',
      'English · Polski · Deutsch · Español · العربية',
    ],
    noteTitle: '¿Nuevo aquí?',
    noteBody:
      'Ejecute `bun install && bun run setup && bun run dev` y abra `http://localhost:5173`. Inicie sesión como `anna@opensafety.dev` / `safety2026`. La carga inicial crea 3 sedes, 5 plantillas, ~110 inspecciones y ~220 acciones correctivas, así que todos los gráficos y colas ya tienen datos.',
  },

  levels: {
    eyebrow: 'Elija su nivel',
    h2: '¿En qué nivel encaja usted?',
    note:
      'En OpenSafety el acceso lo deciden los **permisos**, no el cargo. Un rol es solo un conjunto de permisos con nombre, y los roles personalizados son conjuntos de permisos corrientes. Si tiene dudas, empiece un nivel por debajo del que cree necesitar.',
    items: [
      {
        n: '1',
        title: 'Inspector de campo',
        desc: 'Realiza inspecciones en la sede, responde preguntas, fotografía evidencias y genera acciones correctivas. Funciona sin conexión. 11 permisos.',
      },
      {
        n: '2',
        title: 'Supervisor / responsable',
        desc: 'Todo lo que puede hacer un inspector, además de verificar acciones cerradas, editar plantillas, gestionar sedes y leer la pista de auditoría. 21 permisos.',
      },
      {
        n: '3',
        title: 'Administrador de instancia',
        desc: 'Responsable de la instancia de un cliente: el censo de personas, los roles personalizados, la política de MFA, las conexiones SSO, los tokens de API, los webhooks y las programaciones periódicas. 30 permisos.',
      },
      {
        n: '4',
        title: 'Operador de plataforma',
        desc: 'Opera la nube multiempresa: aprovisiona instancias, define planes y cuotas, activa o desactiva derechos sobre funciones, purga inquilinos y reintenta trabajos fallidos.',
      },
      {
        n: '5',
        title: 'Operador de sistema / desarrollador',
        desc: 'Despliega y opera la plataforma: motores de base de datos, migraciones, escalado con Redis, procesos en segundo plano, configuración y la suite de verificación.',
      },
    ],
  },

  inspector: {
    eyebrow: 'Nivel 1 · Inspector de campo',
    h2: 'Realizar una inspección',
    note: 'El rol de inspector tiene 11 permisos: lectura de sedes, plantillas, inspecciones, incidencias e informes, además de poder ejecutar una inspección, exportarla y generar una acción.',
    cards: [
      {
        title: 'Qué puede hacer',
        body: 'Inicie una inspección desde una plantilla, responda a cualquier tipo de pregunta, adjunte fotos, envíela para puntuar, lea su propio informe y genere acciones correctivas a partir de lo que haya fallado.',
      },
      {
        title: 'Trabajar sin conexión',
        body: 'Cada respuesta se escribe *primero* en una bandeja local y se sincroniza después. Si el dispositivo pierde la señal a media inspección, continúe: no se pierde nada y las repeticiones son idempotentes.',
      },
    ],
    lifecycleTitle: 'El ciclo de vida de la inspección',
    lifecycle: [
      {
        h: 'Empezar desde una plantilla',
        p: 'La plantilla se **congela sobre la inspección** como una instantánea inmutable. Editar la plantilla después nunca puede alterar un informe histórico.',
      },
      {
        h: 'Responder sobre la marcha',
        p: 'Ocho tipos de pregunta: sí/no, valoración 1–5, elección, número, texto, fecha, foto y firma. Las reglas de obligatoriedad, «no aplica», criticidad y peso las impone el motor, no la convención.',
      },
      {
        h: 'Guardar primero sin conexión',
        p: 'Cada respuesta lleva la hora de su dispositivo. El servidor aplica «la última escritura gana» y devuelve `conflict: true` con el valor válido si su copia está obsoleta — su trabajo nunca se sobrescribe en silencio.',
      },
      {
        h: 'Enviar y puntuar',
        p: 'La puntuación ponderada calcula aprobado/fallido por pregunta y marca cualquier fallo crítico. Los elementos fallidos pueden generar acciones correctivas automáticas, asignadas y fechadas según la gravedad.',
      },
      {
        h: 'Entregar a un superior',
        p: 'Una acción resuelta pasa a un supervisor para su **verificación** — los inspectores no pueden verificar sus propias soluciones.',
      },
    ],
    noteTitle: 'Crear una inspección se puede reintentar sin riesgo',
    noteBody:
      'Cada inspección lleva un `clientId` generado en su dispositivo. Si la conexión se cae tras pulsar Iniciar y vuelve a pulsarlo, obtendrá la misma inspección, no un duplicado.',
  },

  supervisor: {
    eyebrow: 'Nivel 2 · Supervisor / responsable',
    h2: 'Responda del resultado, no solo de los datos',
    note: 'El rol de responsable añade 10 permisos al de inspector: gestión de sedes y plantillas, gestión de acciones y **verificación**, lectura y exportación de auditoría, exportación de informes, programaciones periódicas y lectura de las claves de API.',
    verifyTitle: 'La verificación es el control que importa',
    verifyBody:
      'Una acción recorre `open → in progress → blocked → resolved → verified → closed`. Cualquiera puede resolver una acción, pero solo un responsable puede **verificarla** — un par de ojos independiente que confirma que la solución ocurrió de verdad. Sin eso, todo el ciclo de acciones correctivas es teatro.',
    moreTitle: 'Qué gestionan también los responsables',
    cards: [
      {
        title: 'Plantillas y sedes',
        body: 'Cree y versione listas de comprobación, defina pesos y elementos críticos, duplique una plantilla que ya funciona, archive las antiguas e imprima etiquetas QR para pegar en equipos y ubicaciones.',
      },
      {
        title: 'Analítica',
        body: 'Evolución del cumplimiento en el tiempo, comparación por sede, desglose por gravedad, control de vencimientos y un flujo de actividad en vivo que se actualiza por SSE a medida que avanza el trabajo.',
      },
      {
        title: 'Inspecciones periódicas',
        body: 'Defina programaciones RRULE (`FREQ`, `BYDAY`, `INTERVAL`, `MONTHLY`). Un proceso en segundo plano las materializa en inspecciones reales en el momento debido.',
      },
      {
        title: 'Auditoría y exportación',
        body: 'Consulte la pista a prueba de manipulaciones, exporte inspecciones y acciones a CSV y verifique la cadena de hash para demostrar que nada se reescribió a sus espaldas.',
      },
    ],
    ladderTitle: 'La escalera de roles',
    ladderNote:
      'Los roles están estrictamente anidados — cada uno es el anterior más permisos. La barra muestra cuántos de los 34 permisos del catálogo concede cada preajuste.',
    ladder: [
      { label: 'Lector', n: 7 },
      { label: 'Inspector', n: 11 },
      { label: 'Responsable', n: 21 },
      { label: 'Administrador', n: 30 },
    ],
    ladderFootnote:
      'Las barras están escaladas a los 30 permisos de un administrador. Cuatro entradas del catálogo — `org:billing`, `scim:read`, `scim:provision`, `platform:manage` — no están en ningún preajuste, así que solo se alcanzan con un rol personalizado o un administrador de plataforma.',
  },

  admin: {
    eyebrow: 'Nivel 3 · Administrador de instancia',
    h2: 'Operar la instancia de un cliente',
    note: 'Una instancia es el mundo encapsulado de un cliente: sus propios usuarios, sedes, plantillas, inspecciones, cadena de auditoría, cuota y marca. Los administradores añaden 9 permisos sobre personas, integraciones y ajustes de la instancia.',
    cards: [
      {
        title: 'Personas y roles',
        body: 'Invite y elimine miembros, cambie roles y cree roles personalizados como conjuntos arbitrarios de permisos. El último administrador activo no puede ser degradado ni eliminado — esa protección es lo que evita que un inquilino se cierre el paso a sí mismo.',
      },
      {
        title: 'Autenticación multifactor',
        body: 'El alta de TOTP exige demostrar un código válido antes de activar el factor y después emite ocho códigos de recuperación de un solo uso. Active `mfaRequired` para imponer el segundo factor a todo el mundo.',
      },
      {
        title: 'SSO / OIDC',
        body: 'Un «relying party» completo: descubrimiento, PKCE S256, state y nonce, verificación del token de ID contra JWKS, aprovisionamiento just-in-time opcional y asignación automática por dominio. Al guardar una conexión se ejecuta el descubrimiento en vivo, así que una errata en la URL del emisor falla de inmediato.',
      },
      {
        title: 'Tokens de API',
        body: 'Emita tokens bearer `os_pat_…` con ámbitos y caducidad explícitos. El secreto se muestra una sola vez; la lista solo muestra un prefijo. Rote y revoque sin interrupciones.',
      },
      {
        title: 'Webhooks',
        body: 'Envíos salientes firmados con una cabecera `X-OpenSafety-Signature` HMAC-SHA256, una ventana antirepetición, reintento exponencial, un registro de entregas y reenvío manual. Los destinos se comprueban contra SSRF al registrarlos *y* al entregar.',
      },
      {
        title: 'Auditoría y exportación RGPD',
        body: 'Verifique la cadena de hash y consulte el número de secuencia exacto de cualquier ruptura. Exporte un archivo firmado y legible por máquina con todo lo almacenado sobre la instancia.',
      },
    ],
    noteTitle: 'Imponga correctamente la MFA',
    noteBody:
      'Con `mfaRequired` activo, el servidor emite una sesión **limitada**: el token de acceso lleva `mfa: false` y toda ruta fuera del flujo de MFA responde `403 mfa_required`. El usuario la resuelve en `POST /api/mfa/challenge` con un código TOTP o de recuperación, lo que promueve la sesión. Los usuarios de SSO reciben la misma sesión limitada — un proveedor de identidad solo prueba el primer factor.',
  },

  platform: {
    eyebrow: 'Nivel 4 · Operador de plataforma',
    h2: 'Operar la flota',
    note: 'Solo es relevante en despliegues multiempresa. Los operadores de plataforma se marcan con `users.isPlatformAdmin` y actúan mediante `/api/platform`, deliberadamente fuera de los límites de toda instancia.',
    cards: [
      {
        title: 'Aprovisionar instancias',
        body: 'Cree una instancia con su propio slug, plan, cuota, indicadores de función, marca, idioma predeterminado y región de datos. Se modelan tres modos de aislamiento: `shared` por filas, un `schema` PostgreSQL dedicado o una `database` dedicada.',
      },
      {
        title: 'Planes, límites y derechos',
        body: 'Topes por plan de puestos, sedes, inspecciones al mes, almacenamiento, webhooks y llamadas a la API, además de indicadores para SSO, SCIM, MFA obligatoria, aprobaciones, marca blanca, residencia de datos y acceso a la API. Una bajada de plan se aplica en la siguiente solicitud.',
      },
      {
        title: 'Ciclo de vida',
        body: 'Suspenda una instancia para congelarla, ciérrela para terminar la relación o programe una purga. La purga es asíncrona y cancelable hasta que el proceso la recoge.',
      },
      {
        title: 'Trabajos',
        body: 'Cada unidad en segundo plano —exportación, entrega de webhooks, materialización de programaciones, barrido de retención, purga de instancias— es una fila de una cola con reserva atómica. Inspeccione la cola y reintente un trabajo fallido desde la consola.',
      },
    ],
    noteTitle: 'Una instancia suspendida no es una instancia eliminada',
    noteBody:
      'Una instancia suspendida o en purga rechaza toda solicitud salvo el tráfico del plano de control. Los usuarios conservan sus datos y su cadena de auditoría; el operador decide cuándo desaparecen realmente esos datos.',
  },

  operator: {
    eyebrow: 'Nivel 5 · Operador de sistema / desarrollador',
    h2: 'Desplegar, escalar, verificar',
    note: 'Diez dependencias de ejecución en total — cuatro en el servidor y seis en el cliente. El cliente de Redis está escrito a mano sobre RESP2, así que la publicación/suscripción compartida y el límite de tasa en toda la flota no cuestan ningún paquete.',
    shapesTitle: 'Tres formas de despliegue',
    cards: [
      {
        title: 'Proceso único',
        body: '`bun run build && bun run start`. Bun sirve la API y la SPA compilada en un mismo puerto. SQLite en modo WAL y el proceso de trabajos dentro del propio proceso. Es el valor predeterminado y no necesita servicios externos.',
      },
      {
        title: 'Nube PostgreSQL',
        body: '`DB_DRIVER=postgres POSTGRES_URL=… bun run db:migrate:pg`. Agrupamiento con reserva de trabajos mediante `SKIP LOCKED`, enums nativos, `jsonb`, índices compuestos ajustados a listas por inquilino y réplica de lectura opcional.',
      },
      {
        title: 'Flota',
        body: 'Defina `REDIS_URL` y ejecute tantos procesos de API como quiera, además de un `bun run worker` aparte. Los eventos en vivo y los límites de tasa pasan a ser de toda la flota en lugar de por proceso.',
      },
    ],
    noteTitle: 'Redis nunca está en el camino crítico',
    noteBody:
      'Si Redis no es accesible, la API sigue sirviendo con difusión local y límites locales, y `/api/ready` informa de que el bus de eventos no es accesible en lugar de fingir que está bien. Degradado, no caído.',
    checklistTitle: 'Antes de exponer esto a una red',
    checklist: [
      '`JWT_SECRET` — el arranque informa si todavía es el marcador de desarrollo.',
      '`ENCRYPTION_KEY` — cifra en reposo el secreto de cliente de OIDC, las semillas TOTP y los secretos de firma de webhooks.',
      '`NODE_ENV=production` — activa la CSP, que el servidor de desarrollo de Vite no admite.',
      '`PUBLIC_ORIGIN` — además necesaria para OIDC. El `redirect_uri` de OAuth debe coincidir exactamente con un valor registrado, por lo que se configura en lugar de derivarse de la cabecera `Host` de la solicitud.',
      '`TRUST_PROXY=1` — solo detrás de un proxy inverso real. Hace que el limitador de tasa lea las IP reenviadas en lugar de la dirección del socket.',
    ],
  },

  requestPath: {
    eyebrow: 'Referencia',
    h2: 'Qué ocurre con una solicitud',
    note: 'Toda llamada a `/api` atraviesa estas seis etapas en orden. La mayoría de las conductas desconcertantes —un 404 que no esperaba, un 403 que parece no ver con lo que hizo clic— se explican por una de ellas.',
    stages: [
      {
        h: 'Resolver la instancia',
        p: 'La solicitud queda vinculada a exactamente un cliente. Las instancias suspendidas o en purga rechazan todo salvo el tráfico del plano de control.',
      },
      {
        h: 'Autenticar',
        p: 'Sesión con cookie, token de API en `Authorization: Bearer` o un token de cuenta de servicio SCIM. Un token nunca recibe más autoridad que la de sus propios ámbitos y deja de funcionar en cuanto su propietario abandona la instancia.',
      },
      {
        h: 'Autorizar',
        p: 'Una validación de permisos, no una comprobación del nombre del rol. Los roles personalizados superan exactamente las mismas validaciones.',
      },
      {
        h: 'Comprobar derechos',
        p: 'Límites del plan e indicadores de función. Por eso una función puede desaparecer en cuanto cambia el plan, sin que se borre nada.',
      },
      {
        h: 'Procesar',
        p: 'La consulta queda limitada a la propia instancia. El identificador de un registro que pertenece a otro inquilino devuelve **404, no 403**, así que ni siquiera se puede sondear su existencia.',
      },
      {
        h: 'Escribir la entrada de auditoría',
        p: 'Se hashea en la cadena propia de la instancia y cubre *quién* realizó la acción, no solo lo que decía.',
      },
    ],
  },

  tenancy: {
    eyebrow: 'Referencia',
    h2: '¿En qué instancia estoy?',
    note: 'En un despliegue multiempresa, el servidor elige una instancia: la primera de estas que resuelva. Si ha iniciado sesión en varias, este orden decide lo que ve.',
    chain: [
      {
        h: 'Cabecera de solicitud `X-Org-Slug`',
        p: 'Es lo que establece el selector de instancia de la aplicación web. El cliente recuerda la elección, así que al recargar o abrir una segunda pestaña vuelve a la misma instancia.',
      },
      { h: 'Subdominio del host', p: 'Para nombres de host por cliente.' },
      {
        h: 'La instancia vinculada a la sesión',
        p: 'Viaja dentro del JWT, de modo que una sesión no puede reapuntarse cambiando una cabecera.',
      },
      { h: 'Su pertenencia principal', p: 'La primera instancia a la que pertenece.' },
      { h: 'La instancia predeterminada', p: 'El último recurso.' },
    ],
    noteTitle: 'Una cuenta, varias instancias',
    noteBody:
      'La identidad es global; la pertenencia es por instancia. Puede ser administrador en tres clientes y lector en un cuarto, y cada censo, cadena de auditoría y cuota es totalmente independiente.',
  },

  troubleshooting: {
    eyebrow: 'Referencia',
    h2: 'Solución de problemas',
    note: 'Empiece por aquí si algo parece «la aplicación está rota, pero la página se ve bien». La primera entrada es, con diferencia, la causa más habitual.',

    bigTitle: '«NetworkError when attempting to fetch resource» al iniciar sesión',
    bigBody:
      'La página se renderiza bien y el formulario se rellena, pero todos los envíos fallan en la capa de red. El navegador lanza el error antes de que la solicitud llegue al servidor.',
    bigBody2:
      'Esto casi siempre es **un service worker obsoleto sirviendo una copia en caché de la aplicación** mientras la API no es accesible. La aplicación web instala un service worker de PWA que precachea el armazón y recurre a `index.html` en las navegaciones. Eso hace que la aplicación abra al instante y funcione sin conexión, pero también que la interfaz parezca perfectamente sana mientras el servidor no exista. Lea el resto de esta sección como un diagnóstico, no como una conjetura.',

    diag: [
      {
        h: '¿Está realmente en marcha la API?',
        p: 'Esta es la comprobación que resuelve la mayoría de los casos. Una página que carga sin servidor en marcha es el service worker haciendo su trabajo, no prueba de que el servidor esté arriba.',
        code: [
          '# se espera un cuerpo JSON pequeño, no "connection refused"',
          'curl -s http://localhost:8787/api/health',
          '',
          '# si el proceso no está en marcha:',
          'bun run dev          # API :8787 + Vite :5173',
          'bun run start        # proceso único, API + SPA compilada',
        ],
        p2: 'Si devuelve `Connection refused`, esta es la respuesta: arranque el servidor y el error desaparece. No hace falta limpiar la caché.',
      },
      {
        h: '¿Vino la página de una caché?',
        p: 'Abra las herramientas de desarrollo del navegador y mire el panel **Network**. Si la columna *Source* del documento indica `(ServiceWorker)`, o si la solicitud se completó mientras el servidor estaba caído, el armazón que tiene delante está en caché y puede ser anterior a su última compilación.',
      },
      {
        h: 'Limpie el estado obsoleto del cliente',
        p: 'Hágalo solo cuando se haya confirmado que el servidor está en marcha. Elimina el armazón en caché, las lecturas de API cacheadas y el registro antiguo del service worker.',
        code: [
          '# Firefox',
          'about:debugging#/runtime',
          '  → This Firefox → Inspect → desmarca "Enable Service Workers"',
          'luego Ctrl+Shift+R',
          '',
          '# Chrome / Edge',
          'DevTools → Application → Service Workers → Unregister',
          'DevTools → Application → Storage → Clear site data',
        ],
        p2: 'Para una comprobación puntual sin borrar nada, marque *Bypass for network* en la sección Service Workers del panel Application y luego haga una recarga forzada.',
      },
      {
        h: 'Recuerde el alcance',
        p: 'Los registros de service worker son por origen, así que `localhost:8787` y `localhost:5173` mantienen cachés separadas y alternar entre el servidor de desarrollo y la aplicación compilada no arrastra ningún worker obsoleto. Si un problema solo aparece en un puerto, esta es la razón.',
      },
    ],

    whyTitle: 'Por qué existe la caché sin conexión',
    whyBody:
      'Las lecturas de la API usan `NetworkFirst` con un tiempo de espera de tres segundos, así que la aplicación abre al instante con una conexión débil y aun así se actualiza cuando hay una buena. Es un intercambio deliberado para dispositivos de campo que trabajan en salas de máquinas y sótanos — también es la razón por la que un cliente obsoleto puede sobrevivir a un servidor caído sin dar señales evidentes.',

    othersTitle: 'Otros síntomas',
    others: [
      {
        title: '`403 mfa_required`',
        body: 'La instancia exige un segundo factor. La sesión está limitada a propósito hasta que el usuario complete `POST /api/mfa/challenge` con un código TOTP o de recuperación.',
      },
      {
        title: '`404` en un registro que sí existe',
        body: 'Está en la instancia equivocada. Abra el selector de instancia. Es un aislamiento deliberado, no un error: los identificadores de otra instancia devuelven 404 precisamente para que no se puedan sondear.',
      },
      {
        title: 'Una función desapareció tras una actualización',
        body: 'Derechos. El plan o los indicadores de esa instancia ya no lo cubren y una bajada de plan se aplica en la siguiente solicitud. Consulte `/api/organizations/current/usage`.',
      },
      {
        title: 'Un webhook no se guarda',
        body: 'Los destinos se rechazan en cualquier entorno si resuelven a una dirección privada o de bucle local, incluidas las IP de metadatos de nube y las formas IPv4 mapeadas en IPv6. Defina `ALLOW_PRIVATE_WEBHOOKS=1` mientras desarrolla contra un receptor local.',
      },
      {
        title: 'La cadena de auditoría informa de una ruptura',
        body: 'La verificación devuelve el número de secuencia exacto de la primera divergencia. La reparación es una operación explícita de reanclaje que escribe su propia entrada de auditoría, nunca una reescritura silenciosa.',
      },
      {
        title: 'SCIM devuelve 401 o 403',
        body: 'Rechaza las sesiones con cookie por diseño. Use un token bearer de cuenta de servicio, compruebe el derecho `scim` y conceda `scim:read` o `scim:provision` — leer el censo y aprovisionar usuarios están separados a propósito.',
      },
    ],
  },

  rolesMatrix: {
    eyebrow: 'Referencia',
    h2: 'Matriz de roles y permisos',
    note: 'El catálogo de 34 entradas, agrupado. Un rol personalizado es un subconjunto arbitrario de estas cadenas y supera las mismas comprobaciones que un preajuste.',
    columns: ['Permiso', 'Lector', 'Inspector', 'Responsable', 'Administrador'],
    groups: [
      {
        label: 'Instancia',
        perms: [
          { p: 'org:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'org:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'org:billing', v: 0, i: 0, m: 0, a: 0 },
          { p: 'org:branding', v: 0, i: 0, m: 0, a: 1 },
        ],
      },
      {
        label: 'Personas',
        perms: [
          { p: 'member:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'member:invite', v: 0, i: 0, m: 0, a: 1 },
          { p: 'member:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'member:remove', v: 0, i: 0, m: 0, a: 1 },
          { p: 'role:manage', v: 0, i: 0, m: 0, a: 1 },
        ],
      },
      {
        label: 'Flota y contenido',
        perms: [
          { p: 'site:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'site:manage', v: 0, i: 0, m: 1, a: 1 },
          { p: 'template:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'template:manage', v: 0, i: 0, m: 1, a: 1 },
        ],
      },
      {
        label: 'Trabajo de campo',
        perms: [
          { p: 'inspection:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'inspection:create', v: 0, i: 1, m: 1, a: 1 },
          { p: 'inspection:run', v: 0, i: 1, m: 1, a: 1 },
          { p: 'inspection:manage', v: 0, i: 0, m: 1, a: 1 },
          { p: 'inspection:export', v: 0, i: 1, m: 1, a: 1 },
          { p: 'schedule:manage', v: 0, i: 0, m: 1, a: 1 },
        ],
      },
      {
        label: 'Acciones correctivas',
        perms: [
          { p: 'issue:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'issue:create', v: 0, i: 1, m: 1, a: 1 },
          { p: 'issue:manage', v: 0, i: 0, m: 1, a: 1 },
          { p: 'issue:verify', v: 0, i: 0, m: 1, a: 1 },
        ],
      },
      {
        label: 'Gobernanza',
        perms: [
          { p: 'audit:read', v: 0, i: 0, m: 1, a: 1 },
          { p: 'audit:export', v: 0, i: 0, m: 1, a: 1 },
          { p: 'report:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'report:export', v: 0, i: 0, m: 1, a: 1 },
        ],
      },
      {
        label: 'Integraciones e identidad de máquina',
        perms: [
          { p: 'apikey:read', v: 0, i: 0, m: 1, a: 1 },
          { p: 'webhook:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'apitoken:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'sso:manage', v: 0, i: 0, m: 0, a: 1 },
        ],
      },
      {
        label: 'Sincronización de directorios y plano de control: ningún preajuste concede estos',
        perms: [
          { p: 'scim:read', v: 0, i: 0, m: 0, a: 0 },
          { p: 'scim:provision', v: 0, i: 0, m: 0, a: 0 },
          { p: 'platform:manage', v: 0, i: 0, m: 0, a: 0 },
        ],
      },
    ],
  },

  config: {
    eyebrow: 'Referencia',
    h2: 'Configuración',
    note: 'Todas las variables son opcionales y tienen un valor predeterminado funcional. Las cuatro marcadas abajo dejan de ser opcionales en cuanto la plataforma es accesible para alguien distinto de usted.',
    rows: [
      { v: 'JWT_SECRET', d: 'dev placeholder', n: '**Obligatoria en producción.** El arranque informa si sigue siendo el marcador.' },
      { v: 'ENCRYPTION_KEY', d: 'dev placeholder', n: '**Obligatoria en producción.** Cifra en reposo los secretos de cliente de OIDC, las semillas TOTP y los secretos de firma de webhooks.' },
      { v: 'NODE_ENV', d: 'development', n: '**Póngala en production** para activar la CSP: el servidor de desarrollo de Vite necesita scripts en línea.' },
      { v: 'PUBLIC_ORIGIN', d: '—', n: '**Obligatoria para OIDC.** El `redirect_uri` de OAuth debe coincidir exactamente con un valor registrado.' },
      { v: 'PORT', d: '8787', n: 'La API y, en modo de proceso único, la SPA compilada.' },
      { v: 'DATABASE_PATH', d: 'server/data/safeguard.db', n: 'Solo SQLite. Modo WAL.' },
      { v: 'DB_DRIVER', d: 'sqlite', n: '`sqlite` o `postgres`.' },
      { v: 'POSTGRES_URL', d: '—', n: 'Obligatoria cuando `DB_DRIVER=postgres`.' },
      { v: 'POSTGRES_POOL_MAX', d: '10', n: 'Tamaño del agrupamiento por proceso de API.' },
      { v: 'POSTGRES_READ_REPLICA_URL', d: '—', n: 'Opcional; el tráfico de solo lectura se dirige aquí cuando se define.' },
      { v: 'REDIS_URL', d: '—', n: 'Defínala para compartir eventos en vivo y límites de tasa entre nodos. Nunca es obligatoria.' },
      { v: 'ACCESS_TTL / REFRESH_TTL', d: '1800 / 2592000', n: 'Segundos. Acceso 30 min, renovación 30 días.' },
      { v: 'TRUST_PROXY', d: '0', n: '`1` solo detrás de un proxy inverso real: hace que el limitador de tasa confíe en las IP reenviadas.' },
      { v: 'CORS_ORIGINS', d: 'localhost:5173, …', n: 'Solo necesaria cuando la API está en un origen distinto del de la aplicación.' },
      { v: 'ALLOW_PRIVATE_WEBHOOKS', d: '0', n: '`1` permite que un webhook apunte a una dirección privada durante el desarrollo.' },
      { v: 'MAX_UPLOAD_BYTES', d: '12582912', n: '12 MiB.' },
      { v: 'SMTP_URL / SMTP_TOKEN', d: '—', n: 'Correo saliente. Vacío significa vista previa solo en el registro.' },
    ],
  },

  scripts: {
    eyebrow: 'Referencia',
    h2: 'Scripts y verificación',
    note: 'Ejecútelos desde la raíz del repositorio. Cada comprobación termina con un código distinto de cero en la primera aserción que falla, así que se pueden integrar directamente en CI.',
    everydayTitle: 'Uso diario',
    everyday: [
      '`bun install` — instala los dos espacios de trabajo',
      '`bun run setup` — genera el SQL, migra y carga datos',
      '`bun run dev` — API :8787 + Vite :5173',
      '`bun run build && bun run start` — un solo proceso',
      '`bun run worker` — proceso de trabajos en segundo plano',
      '`bun run db:reset` — borra, migra y vuelve a cargar datos',
    ],
    verifyTitle: 'Suite de verificación',
    verify: [
      '`bun run smoke` — 126 aserciones de extremo a extremo',
      '`bun run db:matrix` — la misma suite en SQLite *y* PostgreSQL',
      '`bun run check:url-guard` — clasificación SSRF',
      '`bun run check:audit-chain` — evidencia de manipulación',
      '`bun run check:i18n` — todas las claves en los cinco idiomas',
      '`bun run typecheck` — los dos paquetes',
    ],
    noteTitle: '`db:matrix` es el que importa para afirmar compatibilidad con varios motores',
    noteBody:
      'Trunca, migra, carga datos, arranca una API nueva y ejecuta la misma suite una vez por motor. Una ruta que funciona en SQLite pero se comporta mal en PostgreSQL —un mapeador de valores equivocado, una consulta específica del dialecto, un `bigint` que vuelve como cadena— falla ahí y no en producción. Las comprobaciones de Redis y de escalado requieren `REDIS_URL` definido.',
  },

  footer: {
    left: '**OpenSafety** — con licencia MIT. Aloje su propia instancia, biférquela.',
    right: 'Generado a partir del árbol de trabajo el 1 de octubre de 2026.',
  },
}
