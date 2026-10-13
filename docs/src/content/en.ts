/**
 * Canonical English content for the OpenSafety operations guide.
 *
 * This module is the single source of truth for every translatable string.
 * The other locales are declared as `LocaleDoc = typeof en`, so a missing,
 * extra or misspelled key is a TypeScript error rather than a silent
 * fall-through at runtime — exactly the pattern the product itself uses.
 *
 * Inline markup is written as plain text and rendered by `render.ts`:
 *   `backticks`  → <code>
 *   **double**   → <strong>
 * A line beginning with `#` inside a `code` block is styled as a comment.
 *
 * Permission names, environment variable names and CLI flags are deliberately
 * left untranslated — they are literal identifiers the reader types.
 */

export const en = {
  meta: {
    title: 'OpenSafety — Operations Guide',
    description:
      'Documentation for every level of OpenSafety: field inspector, supervisor, instance administrator, platform operator and system operator.',
  },

  brand: {
    name: 'OpenSafety',
    sub: 'Operations guide',
  },

  langSwitcherLabel: 'Language',

  nav: {
    groups: [
      {
        label: 'Start',
        items: [
          { href: '#overview', text: 'Overview' },
          { href: '#levels', text: 'Choose your level' },
        ],
      },
      {
        label: 'By role',
        items: [
          { href: '#inspector', text: 'Inspector', level: '1' },
          { href: '#supervisor', text: 'Supervisor', level: '2' },
          { href: '#admin', text: 'Instance admin', level: '3' },
          { href: '#platform', text: 'Platform operator', level: '4' },
          { href: '#operator', text: 'System operator', level: '5' },
        ],
      },
      {
        label: 'Reference',
        items: [
          { href: '#request-path', text: 'Request path' },
          { href: '#tenancy', text: 'Tenancy' },
          { href: '#troubleshooting', text: 'Troubleshooting' },
          { href: '#roles-matrix', text: 'Roles' },
          { href: '#config', text: 'Configuration' },
          { href: '#scripts', text: 'Scripts' },
        ],
      },
    ],
  },

  hero: {
    eyebrow: 'OpenSafety',
    h1: 'One platform, five levels of responsibility.',
    lede: 'OpenSafety is a field-first safety operations system: inspections, corrective actions and compliance reporting. The same codebase runs as a single installation on one SQLite file, or as a multi-company cloud where each customer gets an encapsulated instance.',
    lede2:
      'Because the audience ranges from a gloved hand holding a phone to a platform engineer restoring a fleet, this guide is split by level. Find your level below and read only that — the deeper levels assume the ones above them.',
    facts: [
      'Bun + Hono + Drizzle',
      'SQLite or PostgreSQL',
      'React 19 PWA, offline-capable',
      'English · Polski · Deutsch · Español · العربية',
    ],
    noteTitle: 'New here?',
    noteBody:
      '`bun install && bun run setup && bun run dev` then open `http://localhost:5173`. Sign in as `anna@opensafety.dev` / `safety2026`. The seed creates 3 sites, 5 templates, ~110 inspections and ~220 corrective actions, so every chart and queue is already populated.',
  },

  levels: {
    eyebrow: 'Choose your level',
    h2: 'Where do you fit?',
    note:
      'Access in OpenSafety is decided by **permissions**, not by job title. A role is just a named bundle of permissions, and custom roles are ordinary permission sets. If you are unsure, start one level below what you think you need.',
    items: [
      {
        n: '1',
        title: 'Field inspector',
        desc: 'Runs inspections on site, answers questions, photographs evidence and raises corrective actions. Works offline. 11 permissions.',
      },
      {
        n: '2',
        title: 'Supervisor / manager',
        desc: 'Everything an inspector can do, plus verifying closed actions, editing templates, managing sites and reading the audit trail. 21 permissions.',
      },
      {
        n: '3',
        title: 'Instance administrator',
        desc: 'Owns one customer instance: the roster, custom roles, MFA policy, SSO connections, API tokens, webhooks and recurring schedules. 30 permissions.',
      },
      {
        n: '4',
        title: 'Platform operator',
        desc: 'Runs the multi-company cloud: provisions instances, sets plans and quotas, flips feature entitlements, purges tenants and retries failed jobs.',
      },
      {
        n: '5',
        title: 'System operator / developer',
        desc: 'Deploys and runs the platform: database engines, migrations, Redis-backed scale, background workers, configuration and the verification suite.',
      },
    ],
  },

  inspector: {
    eyebrow: 'Level 1 · Field inspector',
    h2: 'Run an inspection',
    note: 'The inspector role carries 11 permissions: read access to sites, templates, inspections, issues and reports, plus the ability to run an inspection, export it and raise an action.',
    cards: [
      {
        title: 'What you can do',
        body: 'Start an inspection from a template, answer every question type, attach photos, submit for scoring, read your own report and raise corrective actions from anything that failed.',
      },
      {
        title: 'Working offline',
        body: 'Every answer is written to a local outbox *first* and synced afterwards. If the device drops signal mid-inspection, keep going — nothing is lost and replays are idempotent.',
      },
    ],
    lifecycleTitle: 'The inspection lifecycle',
    lifecycle: [
      {
        h: 'Start from a template',
        p: 'The template is **frozen onto the inspection** as an immutable snapshot. Editing the template afterwards can never change a historical report.',
      },
      {
        h: 'Answer as you go',
        p: 'Eight question types: yes/no, rating 1–5, choice, number, text, date, photo, signature. Required, N/A, critical and weight rules are enforced by the engine, not by convention.',
      },
      {
        h: 'Save offline-first',
        p: 'Each answer carries your device clock. The server applies last-write-wins and returns `conflict: true` with the authoritative value if your copy is stale — your work is never silently overwritten.',
      },
      {
        h: 'Submit and score',
        p: 'Weighted scoring computes a pass/fail per question and flags any critical failure. Failing items can auto-raise corrective actions, assigned and dated by severity.',
      },
      {
        h: 'Hand off',
        p: 'A resolved action moves to a supervisor for **verification** — inspectors cannot verify their own fixes.',
      },
    ],
    noteTitle: 'Creating an inspection is safe to retry',
    noteBody:
      'Every inspection carries a `clientId` generated on your device. If the connection drops after you tap Start and you tap it again, you get the same inspection rather than a duplicate.',
  },

  supervisor: {
    eyebrow: 'Level 2 · Supervisor / manager',
    h2: 'Own the outcome, not just the data',
    note: 'The manager role adds 10 permissions on top of inspector: site and template management, action management and **verification**, audit reading and export, report export, recurring schedules, and read access to API keys.',
    verifyTitle: 'Verification is the control that matters',
    verifyBody:
      'An action moves `open → in progress → blocked → resolved → verified → closed`. Anyone can resolve an action, but only a manager can **verify** it — an independent pair of eyes confirming the fix actually happened. Without this the whole corrective-action loop is theatre.',
    moreTitle: 'What managers also run',
    cards: [
      {
        title: 'Templates and sites',
        body: 'Build and version checklists, set weights and critical items, duplicate a proven template, archive old ones, and print QR labels to stick on equipment and locations.',
      },
      {
        title: 'Analytics',
        body: 'Compliance trend over time, per-site comparison, severity breakdown, overdue tracking, and a live activity feed that updates over SSE as work happens.',
      },
      {
        title: 'Recurring inspections',
        body: 'Define RRULE schedules (`FREQ`, `BYDAY`, `INTERVAL`, `MONTHLY`). A background worker materialises them into real inspections at the right time.',
      },
      {
        title: 'Audit and export',
        body: 'Read the tamper-evident trail, export inspections and actions to CSV, and verify the hash chain to prove nothing was rewritten behind your back.',
      },
    ],
    ladderTitle: 'The role ladder',
    ladderNote:
      'Roles are strictly nested — each one is the previous plus more. The bar shows how many of the 34 catalogue permissions each preset grants.',
    ladder: [
      { label: 'Viewer', n: 7 },
      { label: 'Inspector', n: 11 },
      { label: 'Manager', n: 21 },
      { label: 'Admin', n: 30 },
    ],
    ladderFootnote:
      'Bars are scaled to the 30 permissions an admin holds. Four catalogue entries — `org:billing`, `scim:read`, `scim:provision`, `platform:manage` — are in no preset, so they are reachable only via a custom role or a platform administrator.',
  },

  admin: {
    eyebrow: 'Level 3 · Instance administrator',
    h2: "Run one customer's instance",
    note: 'An instance is one customer’s encapsulated world: its own users, sites, templates, inspections, audit chain, quota and branding. Administrators add 9 permissions covering people, integrations and instance settings.',
    cards: [
      {
        title: 'People and roles',
        body: 'Invite and remove members, change roles, and create custom roles as arbitrary permission sets. The last active administrator cannot be demoted or removed — that guard is what stops a tenant locking itself out.',
      },
      {
        title: 'Multi-factor authentication',
        body: 'TOTP enrolment proves a working code before the factor is enabled, then issues eight single-use recovery codes. Turn on `mfaRequired` to force the second factor for everyone.',
      },
      {
        title: 'SSO / OIDC',
        body: 'A full relying party: discovery, PKCE S256, state and nonce, ID-token verification against JWKS, optional just-in-time provisioning and domain-based auto-assignment. Saving a connection performs live discovery, so a typo in the issuer URL fails immediately.',
      },
      {
        title: 'API tokens',
        body: 'Issue `os_pat_…` bearer tokens with explicit scopes and expiry. The secret is shown exactly once; the list shows only a prefix. Rotate and revoke without downtime.',
      },
      {
        title: 'Webhooks',
        body: 'Signed outbound deliveries with an `X-OpenSafety-Signature` HMAC-SHA256 header, a replay window, exponential backoff, a delivery log and manual replay. Targets are checked against SSRF at registration *and* at delivery.',
      },
      {
        title: 'Audit and GDPR export',
        body: 'Verify the hash chain and read the exact sequence number of any break. Export a signed, machine-readable archive of everything held about the instance.',
      },
    ],
    noteTitle: 'Enforce MFA properly',
    noteBody:
      'With `mfaRequired` on, the server issues a **limited** session: the access token carries `mfa: false` and every route outside the MFA flow answers `403 mfa_required`. The user clears it at `POST /api/mfa/challenge` with a TOTP code or a recovery code, which promotes the session. SSO users get the same limited session — an identity provider proves the first factor only.',
  },

  platform: {
    eyebrow: 'Level 4 · Platform operator',
    h2: 'Run the fleet',
    note: 'Only relevant on a multi-company deployment. Platform operators are flagged with `users.isPlatformAdmin` and act through `/api/platform`, which is deliberately outside every instance boundary.',
    cards: [
      {
        title: 'Provision instances',
        body: 'Create an instance with its own slug, plan, quota, feature flags, branding, default locale and data region. Three isolation modes are modelled: `shared` row-scoping, a dedicated PostgreSQL `schema`, or a dedicated `database`.',
      },
      {
        title: 'Plans, limits and entitlements',
        body: 'Per-plan ceilings on seats, sites, inspections per month, storage, webhooks and API calls, plus feature flags for SSO, SCIM, mandatory MFA, approvals, white labelling, data residency and API access. A downgrade takes effect on the next request.',
      },
      {
        title: 'Lifecycle',
        body: 'Suspend an instance to freeze it, close it to end the relationship, or schedule a purge. Purge is asynchronous and cancellable until the worker picks it up.',
      },
      {
        title: 'Jobs',
        body: 'Every background unit — export, webhook delivery, schedule materialisation, retention sweep, instance purge — is a row in a queue with atomic claiming. Inspect the queue and retry a failed job from the console.',
      },
    ],
    noteTitle: 'A suspended instance is not a deleted one',
    noteBody:
      'A suspended or purging instance rejects every request except control-plane traffic. Users keep their data and their audit chain; the operator decides when that data actually goes.',
  },

  operator: {
    eyebrow: 'Level 5 · System operator / developer',
    h2: 'Deploy, scale, verify',
    note: 'Ten runtime dependencies in total — four on the server, six on the client. The Redis client is hand-written over RESP2, so shared pub/sub and fleet-wide rate limiting cost no package at all.',
    shapesTitle: 'Three deployment shapes',
    cards: [
      {
        title: 'Single process',
        body: '`bun run build && bun run start`. Bun serves the API and the built SPA on one port. SQLite in WAL mode, worker in-process. This is the default and it needs no external services.',
      },
      {
        title: 'PostgreSQL cloud',
        body: '`DB_DRIVER=postgres POSTGRES_URL=… bun run db:migrate:pg`. Pool with `SKIP LOCKED` job claiming, native enums, `jsonb`, composite indexes tuned for tenant-scoped lists, optional read replica.',
      },
      {
        title: 'Fleet',
        body: 'Set `REDIS_URL` and run as many API processes as you like, plus a separate `bun run worker`. Live events and rate limits become fleet-wide instead of per-process.',
      },
    ],
    noteTitle: 'Redis is never on the critical path',
    noteBody:
      'If Redis is unreachable the API keeps serving with local fan-out and local limits, and `/api/ready` reports the event bus as unreachable rather than pretending it is healthy. Degraded, not down.',
    checklistTitle: 'Before exposing this to a network',
    checklist: [
      '`JWT_SECRET` — startup reports whether it is still the development placeholder.',
      '`ENCRYPTION_KEY` — encrypts the OIDC client secret, TOTP seeds and webhook signing secrets at rest.',
      '`NODE_ENV=production` — enables the CSP, which the Vite dev server cannot tolerate.',
      '`PUBLIC_ORIGIN` — additionally required for OIDC. The OAuth `redirect_uri` must match a registered value exactly, so it is configured rather than derived from the request’s `Host` header.',
      '`TRUST_PROXY=1` — only behind a real reverse proxy. It makes the rate limiter read forwarded IPs instead of the socket address.',
    ],
  },

  requestPath: {
    eyebrow: 'Reference',
    h2: 'What happens to a request',
    note: 'Every `/api` call passes through these six stages in order. Most confusing behaviour — a 404 you did not expect, a 403 that looks unrelated to what you clicked — is explained by one of them.',
    stages: [
      {
        h: 'Resolve the instance',
        p: 'The request is bound to exactly one customer. Suspended and purging instances reject everything except control-plane traffic.',
      },
      {
        h: 'Authenticate',
        p: 'Cookie session, `Authorization: Bearer` API token, or a SCIM service-account token. A token is never granted more authority than its own scopes, and it stops working the moment its owner leaves the instance.',
      },
      {
        h: 'Authorise',
        p: 'A permission guard — not a role name check. Custom roles pass exactly the same guards.',
      },
      {
        h: 'Check entitlement',
        p: 'Plan limits and feature flags. This is why a feature can vanish the moment a plan changes, without anything being deleted.',
      },
      {
        h: 'Handle',
        p: 'Scoped to the instance in the query itself. A record id belonging to another tenant returns **404, not 403**, so it cannot even be probed for existence.',
      },
      {
        h: 'Write the audit entry',
        p: 'Hashed into the instance’s own chain, covering *who* did the action and not only what it said.',
      },
    ],
  },

  tenancy: {
    eyebrow: 'Reference',
    h2: 'Which instance am I in?',
    note: 'On a multi-company deployment, the server picks an instance from the first of these that resolves. If you are signed into several instances, this order decides what you see.',
    chain: [
      {
        h: '`X-Org-Slug` request header',
        p: 'What the instance switcher in the web app sets. The client remembers the choice, so a reload or a second tab lands back in the same instance.',
      },
      { h: 'Host subdomain', p: 'For per-customer hostnames.' },
      {
        h: 'The session’s bound instance',
        p: 'Carried inside the JWT, so a session cannot be re-pointed by changing a header.',
      },
      { h: 'Your primary membership', p: 'The first instance you belong to.' },
      { h: 'The default instance', p: 'The final fallback.' },
    ],
    noteTitle: 'One account, several instances',
    noteBody:
      'Identity is global; membership is per instance. You can be an administrator in three customers and a viewer in a fourth, and each roster, audit chain and quota is completely separate.',
  },

  troubleshooting: {
    eyebrow: 'Reference',
    h2: 'Troubleshooting',
    note: 'Start here for anything that looks like "the app is broken but the page looks fine". The first entry is the most common cause by a wide margin.',

    bigTitle: '“NetworkError when attempting to fetch resource” when signing in',
    bigBody:
      'The page renders correctly, the form fills in, but every submission fails at the network layer. The error is thrown by the browser before the request reaches the server.',
    bigBody2:
      'This is almost always **a stale service worker serving a cached copy of the app** while the API is unreachable. The web app installs a PWA service worker that precaches the shell and falls back to `index.html` for navigations. That is what makes the app open instantly and work offline — but it also means the UI can appear perfectly healthy while the server is not there at all. Read the rest of this section as the diagnostic, not as a guess.',

    diag: [
      {
        h: 'Is the API actually running?',
        p: 'This is the check that resolves most cases. A page that loads with no server running is the service worker doing its job, not evidence that the server is up.',
        code: [
          '# expect a small JSON body, not "connection refused"',
          'curl -s http://localhost:8787/api/health',
          '',
          '# if the process is not running:',
          'bun run dev          # API :8787 + Vite :5173',
          'bun run start        # single process, API + built SPA',
        ],
        p2: 'If that returns `Connection refused`, this is your answer — start the server and the error disappears. No cache clearing is needed.',
      },
      {
        h: 'Did the page come from a cache?',
        p: 'Open the browser’s developer tools and look at the **Network** panel. If the document’s *Source* column says `(ServiceWorker)`, or the request completed while the server was down, the shell you are looking at is cached and may predate your last build.',
      },
      {
        h: 'Clear the stale client state',
        p: 'Do this only once the server is confirmed up. It removes the cached shell, the cached API reads and the old worker registration.',
        code: [
          '# Firefox',
          'about:debugging#/runtime',
          '  → This Firefox → Inspect → uncheck "Enable Service Workers"',
          'then Ctrl+Shift+R',
          '',
          '# Chrome / Edge',
          'DevTools → Application → Service Workers → Unregister',
          'DevTools → Application → Storage → Clear site data',
        ],
        p2: 'For a one-off check without clearing anything, tick *Bypass for network* in the Application panel’s Service Workers section, then hard-reload.',
      },
      {
        h: 'Remember the scope',
        p: 'Service worker registrations are per-origin, so `localhost:8787` and `localhost:5173` keep separate caches, and a switch between the dev server and the built app does not carry a stale worker across. If a problem only appears on one port, that is why.',
      },
    ],

    whyTitle: 'Why the offline cache exists at all',
    whyBody:
      'API reads use `NetworkFirst` with a three-second timeout, so the app opens instantly on a weak connection and still refreshes when there is a good one. That is a deliberate trade for field devices working in plant rooms and basements — it is also why a stale client can survive a dead server convincingly.',

    othersTitle: 'Other symptoms',
    others: [
      {
        title: '`403 mfa_required`',
        body: 'The instance requires a second factor. The session is deliberately limited until the user completes `POST /api/mfa/challenge` with a TOTP code or a recovery code.',
      },
      {
        title: '`404` on a record that exists',
        body: 'You are in the wrong instance. Open the instance switcher. This is deliberate isolation, not a bug — cross-instance ids return 404 precisely so they cannot be probed.',
      },
      {
        title: 'A feature disappeared after an upgrade',
        body: 'Entitlements. The plan or feature flags for that instance no longer cover it, and a downgrade applies on the next request. Check `/api/organizations/current/usage`.',
      },
      {
        title: 'A webhook will not save',
        body: 'Targets are refused in every environment if they resolve to a private or loopback address, including cloud metadata IPs and IPv4-mapped IPv6 forms. Set `ALLOW_PRIVATE_WEBHOOKS=1` while developing against a local listener.',
      },
      {
        title: 'Audit chain reports a break',
        body: 'Verification returns the exact sequence number of the first divergence. Repair is an explicit re-anchor operation that writes its own audit entry — never a silent rewrite.',
      },
      {
        title: 'SCIM returns 401 or 403',
        body: 'It refuses cookie sessions by design. Use a service-account bearer token, check the `scim` entitlement, and grant `scim:read` or `scim:provision` — reading the roster and provisioning users are deliberately separate.',
      },
    ],
  },

  rolesMatrix: {
    eyebrow: 'Reference',
    h2: 'Role and permission matrix',
    note: 'The 34-entry catalogue, grouped. A custom role is an arbitrary subset of these strings and passes the same guards as a preset.',
    columns: ['Permission', 'Viewer', 'Inspector', 'Manager', 'Admin'],
    groups: [
      {
        label: 'Instance',
        perms: [
          { p: 'org:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'org:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'org:billing', v: 0, i: 0, m: 0, a: 0 },
          { p: 'org:branding', v: 0, i: 0, m: 0, a: 1 },
        ],
      },
      {
        label: 'People',
        perms: [
          { p: 'member:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'member:invite', v: 0, i: 0, m: 0, a: 1 },
          { p: 'member:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'member:remove', v: 0, i: 0, m: 0, a: 1 },
          { p: 'role:manage', v: 0, i: 0, m: 0, a: 1 },
        ],
      },
      {
        label: 'Fleet & content',
        perms: [
          { p: 'site:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'site:manage', v: 0, i: 0, m: 1, a: 1 },
          { p: 'template:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'template:manage', v: 0, i: 0, m: 1, a: 1 },
        ],
      },
      {
        label: 'Field work',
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
        label: 'Corrective actions',
        perms: [
          { p: 'issue:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'issue:create', v: 0, i: 1, m: 1, a: 1 },
          { p: 'issue:manage', v: 0, i: 0, m: 1, a: 1 },
          { p: 'issue:verify', v: 0, i: 0, m: 1, a: 1 },
        ],
      },
      {
        label: 'Governance',
        perms: [
          { p: 'audit:read', v: 0, i: 0, m: 1, a: 1 },
          { p: 'audit:export', v: 0, i: 0, m: 1, a: 1 },
          { p: 'report:read', v: 1, i: 1, m: 1, a: 1 },
          { p: 'report:export', v: 0, i: 0, m: 1, a: 1 },
        ],
      },
      {
        label: 'Integrations & machine identity',
        perms: [
          { p: 'apikey:read', v: 0, i: 0, m: 1, a: 1 },
          { p: 'webhook:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'apitoken:manage', v: 0, i: 0, m: 0, a: 1 },
          { p: 'sso:manage', v: 0, i: 0, m: 0, a: 1 },
        ],
      },
      {
        label: 'Directory sync & control plane — no preset grants these',
        perms: [
          { p: 'scim:read', v: 0, i: 0, m: 0, a: 0 },
          { p: 'scim:provision', v: 0, i: 0, m: 0, a: 0 },
          { p: 'platform:manage', v: 0, i: 0, m: 0, a: 0 },
        ],
      },
    ],
  },

  config: {
    eyebrow: 'Reference',
    h2: 'Configuration',
    note: 'Every variable is optional with a working default. The four marked below are the ones that stop being optional the moment the platform is reachable by anyone but you.',
    rows: [
      { v: 'JWT_SECRET', d: 'dev placeholder', n: '**Required in production.** Startup reports whether it is still the placeholder.' },
      { v: 'ENCRYPTION_KEY', d: 'dev placeholder', n: '**Required in production.** Encrypts OIDC client secrets, TOTP seeds and webhook signing secrets at rest.' },
      { v: 'NODE_ENV', d: 'development', n: '**Set to production** to enable CSP — the Vite dev server needs inline scripts.' },
      { v: 'PUBLIC_ORIGIN', d: '—', n: '**Required for OIDC.** The OAuth `redirect_uri` must match a registered value exactly.' },
      { v: 'PORT', d: '8787', n: 'API and, in single-process mode, the built SPA.' },
      { v: 'DATABASE_PATH', d: 'server/data/safeguard.db', n: 'SQLite only. WAL mode.' },
      { v: 'DB_DRIVER', d: 'sqlite', n: '`sqlite` or `postgres`.' },
      { v: 'POSTGRES_URL', d: '—', n: 'Required when `DB_DRIVER=postgres`.' },
      { v: 'POSTGRES_POOL_MAX', d: '10', n: 'Pool size per API process.' },
      { v: 'POSTGRES_READ_REPLICA_URL', d: '—', n: 'Optional; read-only traffic routes here when set.' },
      { v: 'REDIS_URL', d: '—', n: 'Set to share live events and rate limits across nodes. Never required.' },
      { v: 'ACCESS_TTL / REFRESH_TTL', d: '1800 / 2592000', n: 'Seconds. Access 30 min, refresh 30 days.' },
      { v: 'TRUST_PROXY', d: '0', n: '`1` only behind a real reverse proxy — it makes the rate limiter trust forwarded IPs.' },
      { v: 'CORS_ORIGINS', d: 'localhost:5173, …', n: 'Only needed when the API is on a different origin from the app.' },
      { v: 'ALLOW_PRIVATE_WEBHOOKS', d: '0', n: '`1` permits a webhook to target a private address while developing.' },
      { v: 'MAX_UPLOAD_BYTES', d: '12582912', n: '12 MiB.' },
      { v: 'SMTP_URL / SMTP_TOKEN', d: '—', n: 'Outbound mail. Empty means log-only preview.' },
    ],
  },

  scripts: {
    eyebrow: 'Reference',
    h2: 'Scripts and verification',
    note: 'Run from the repository root. Every check exits non-zero on the first failing assertion, so they are safe to wire straight into CI.',
    everydayTitle: 'Everyday',
    everyday: [
      '`bun install` — install both workspaces',
      '`bun run setup` — generate SQL, migrate, seed',
      '`bun run dev` — API :8787 + Vite :5173',
      '`bun run build && bun run start` — one process',
      '`bun run worker` — background job worker',
      '`bun run db:reset` — wipe, migrate, re-seed',
    ],
    verifyTitle: 'Verification suite',
    verify: [
      '`bun run smoke` — 126 end-to-end assertions',
      '`bun run db:matrix` — the same suite on SQLite *and* PostgreSQL',
      '`bun run check:url-guard` — SSRF classification',
      '`bun run check:audit-chain` — tamper evidence',
      '`bun run check:i18n` — every key in all five locales',
      '`bun run typecheck` — both packages',
    ],
    noteTitle: '`db:matrix` is the one that matters for a multi-engine claim',
    noteBody:
      'It truncates, migrates, seeds, boots a fresh API and runs the identical suite once per engine. A route that works on SQLite but misbehaves on PostgreSQL — a wrong value mapper, a dialect-specific query, a `bigint` that came back as a string — fails there rather than in production. The Redis and scale checks need `REDIS_URL` set.',
  },

  footer: {
    left: '**OpenSafety** — MIT licensed. Self-host it, fork it.',
    right: 'Generated against the working tree on 1 October 2026.',
  },
}

/**
 * The shape every locale must satisfy.
 *
 * `en` is deliberately **not** `as const`. With a const assertion its type is
 * frozen into readonly tuples of literal strings, which would make a Polish
 * translation a compile error for not being exactly "Start". Without it,
 * `typeof en` is already the plain mutable structural type we want, and the
 * two properties that matter survive intact: every locale must supply every
 * key with the same shape, and no locale may invent one.
 */
export type LocaleDoc = typeof en