# Fieldward

**The open-source, self-hosted alternative to SafetyCulture (iAuditor) — offline-first field safety inspections, corrective actions (CAPA), and cryptographically verifiable audit reports.**

[![CI](https://github.com/jawojcikad/fieldward/actions/workflows/ci.yml/badge.svg)](https://github.com/jawojcikad/fieldward/actions/workflows/ci.yml)
[![Stack](https://img.shields.io/badge/stack-Bun%201.4.2%20·%20Hono%20·%20Drizzle-111827?style=flat-square&logo=bun)](https://bun.sh)
[![Client](https://img.shields.io/badge/client-React%2019%20·%20Vite%207%20·%20Tailwind%20v4-111827?style=flat-square&logo=react)](https://react.dev)
[![Languages](https://img.shields.io/badge/languages-English%20·%20Polski%20·%20Deutsch%20·%20Español%20·%20العربية-111827?style=flat-square)](#internationalisation)
[![Licence](https://img.shields.io/badge/licence-MIT-111827?style=flat-square)](#licence)

![Fieldward dashboard — live KPIs, compliance trend and open-action breakdown](docs/images/dashboard.png)

Field-first is a constraint, not a slogan. The target user is standing in a
steel warehouse or basement holding a phone with gloves on, so every answer is
written to an IndexedDB outbox *before* it leaves the device, tap targets are
glove-sized, and the theme is dark and low-glare. Same app, 375 px wide.

### Spin it up in 2 minutes with an AI agent

You no longer need to pay per-seat SaaS contracts *or* gamble on a fresh
vibe-coded checklist app when an ISO 45001, OSHA, or EU labor inspector shows
up. Hand this repository to your coding or ops agent (Claude Code, Codex,
Antigravity, Cursor, OpenClaw) and let it deploy, configure, and verify a
production instance on your own server:

> **Prompt for your AI agent:**
> *"Deploy `github.com/jawojcikad/fieldward` (`ghcr.io/jawojcikad/fieldward:latest`) on my server with persistent storage, generated `JWT_SECRET` and `ENCRYPTION_KEY`, HTTPS behind my reverse proxy, verify `/api/ready`, bootstrap the initial admin account, and install the ISO 45001 and OSHA 1910 compliance templates."*

**Why agents (and teams) deploy Fieldward instead of generating a custom app from scratch:**
- **Audit-proof compliance out of the box** — per-tenant SHA-256 hash-chained audit log (`/api/organizations/current/audit/verify`), immutable submitted snapshots, verifier-gated CAPA closure, and SHA-256 cryptographic evidence seals on every report.
- **Battle-tested security invariants** — TOTP MFA (RFC 6238), OIDC PKCE + JWKS verification, SCIM 2.0, SSRF guard (IPv4/IPv6/NAT64), CSRF origin protection, and immediate session revocation, backed by **162 automated E2E assertions** across SQLite, PostgreSQL 16, and Redis 7.
- **True offline-first mobile PWA** — IndexedDB outbox with answer coalescing, client-side photo compression, and QR labels that work without signal.
- **Day-one standards coverage** — 10 built-in checklists (ISO 45001, OSHA 1910, Forklift Daily, LOTO, Fire Safety, Warehouse Racking, Scaffolding, HACCP, Electrical PAT/RCD, EU/PL BHP) + CSV importer (comma & semicolon) + 5 complete UI & docs locales (`en`, `pl`, `de`, `es`, `ar` RTL).
- **Autonomous headless provisioning** — clean REST + OpenAPI 3.1 contract (`/api/openapi.json`), machine-readable [`llms.txt`](llms.txt), and an agent deployment runbook in [`AGENTS.md`](AGENTS.md) so an agent can deploy, bootstrap, seed templates, and verify health without clicking a UI.

> **Built for both single plants and EHS consultancies:** run it on one SQLite file on a small VPS, or deploy with PostgreSQL + Redis and give each client their own isolated, branded instance from one platform control plane.

**Ten runtime dependencies. MIT licensed. Agent-ready. Nothing to sign up for.**

---

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/images/actions.png" alt="Corrective actions board — severity-grouped tabs, search, overdue tracking and per-action history">
<br><sub><b>Corrective actions</b> — auto-raised from every failing item, verified by a manager before they close.</sub>
</td>
<td width="50%" valign="top">
<img src="docs/images/inspections.png" alt="Inspection register — filterable table with weighted scores and per-row report export">
<br><sub><b>Inspection register</b> — versioned templates, weighted scoring, critical-fail flagging, CSV and printable reports.</sub>
</td>
</tr>
</table>

<p align="center">
<img src="docs/images/mobile-dashboard.png" alt="Fieldward on a 390px-wide phone" width="300">
<br><sub>Mobile-first: the layout is designed at <b>375 px</b>, not scaled down to it.</sub>
</p>

<img src="docs/images/documentation.png" alt="Documentation site — five reader levels, five languages with a language switcher">

<sub>Every screenshot above is the running application on seeded demo data —
not a mockup.</sub>

---

## Run it in one line

### From prebuilt Docker image (no clone needed)

```bash
docker run -d --name fieldward -p 8787:8787 \
  -e JWT_SECRET="$(openssl rand -hex 32)" \
  -e ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  -e PUBLIC_ORIGIN="http://localhost:8787" \
  -v fieldward_data:/data \
  ghcr.io/jawojcikad/fieldward:latest
```

Open <http://localhost:8787> and create your first administrator account right in the browser.

### From source (with seeded demo data)

```bash
bun install && bun run setup && bun run dev
```

`bun install` fetches the dependencies, `db:push` creates the SQLite file and
its schema, and `db:seed` fills it with ~110 inspections and ~220 corrective
actions so every chart and queue is already populated. `bun run dev` then
starts the API and the Vite dev server. Open <http://localhost:5173> and sign in
as `anna@fieldward.dev` / `safety2026`.

Includes a **1-click Compliance Template Library** (ISO 45001, OSHA 1910, Forklift Daily, LOTO, Fire Safety, Warehouse Racking, Scaffolding, HACCP, Electrical PAT/RCD, EU/PL BHP) and a **CSV checklist importer** (comma and European semicolon formats).

Full setup, production mode and configuration: [Getting started](#getting-started).

---

## Documentation

A browsable, self-contained operations guide lives in [`docs/`](docs/) — build it with
`bun run docs:build` and open `docs/index.html` straight from disk, no server needed.

It is written for **five levels of reader**, each assuming the ones above it:

| Level | Audience |
| --- | --- |
| 1 | Field inspector — running an inspection, offline capture |
| 2 | Supervisor — verifying actions, templates, sites, analytics |
| 3 | Instance administrator — roster, MFA, SSO, tokens, webhooks |
| 4 | Platform operator — provisioning, plans, entitlements, jobs |
| 5 | System operator / developer — deployment, scaling, verification |

Plus reference sections: the six-stage request path, instance resolution, a full
role/permission matrix, the environment-variable table, and troubleshooting.

**Available in all five product languages** — `index.html` (English),
`pl.html`, `de.html`, `es.html`, `ar.html` — each with a language switcher.

How it is built, and why:

- Content lives in typed modules under `docs/src/content/`. English defines the
  shape and every other locale is typed against it, so a missing or extra key is
  a `bun run check:docs` error rather than a silent fall-through.
- **Identifiers are never translated.** Permission names, environment variables,
  CLI commands and library names stay verbatim in all five languages, because
  they are things the reader types or greps — translating them would make the
  documentation actively wrong.
- Arabic is right-to-left. The stylesheet uses CSS *logical* properties
  (`padding-inline-start`, `inset-inline-start`), so `dir="rtl"` on `<html>`
  flips the whole page with no separate stylesheet. `<pre>` blocks and
  monospace identifier cells are deliberately pinned to `direction: ltr`, so a
  shell command is never visually reordered.
- `bun run docs:build` emits one self-contained file per locale with the CSS and
  the scroll-spy inlined, so a page can be copied anywhere without losing assets.

---

## What it does

| Area | Capability |
| --- | --- |
| **Inspections** | Start from a versioned template, run it on a phone, auto-save, weighted scoring, pass/fail judging per question type, critical-fail flagging, printable report, CSV export, re-inspection |
| **Templates** | Full section/item editor with 8 question types (yes/no, rating 1–5, choice, number, text, date, photo, signature), required / N-A / critical / weight rules, duplicate, archive, QR label |
| **Corrective actions** | Auto-raised from every failing item, assignee + due date by severity, workflow open → in progress → blocked → resolved → **verified** → closed, comments, root cause, resolution notes, bulk reassign, QR card |
| **Analytics** | Compliance trend, per-site comparison, severity breakdown, overdue tracking, live SSE activity feed |
| **Offline** | PWA installable on iOS/Android; every answer is written to an IndexedDB outbox first, then synced — replays are idempotent, stale offline edits are detected instead of overwriting newer data |
| **Compliance** | Tamper-evident audit chain, permissions over roles, JWT access + rotating refresh cookies, scrypt password hashing, rate limiting |
| **Field tooling** | Client-side photo compression, printable QR labels for sites and actions, glove-friendly tap targets, dark low-glare theme |
| **Languages** | English, Polish, German, Spanish and Arabic (right-to-left), on the server and in the app |

---

## Enterprise layer

Everything below is optional and additive: with no configuration the app still
runs as a single-process, single-instance installation on one SQLite file.

### Multi-company cloud, with encapsulated instances

A deployment hosts many customers. Each is an **instance** (`organizations`
table) with its own slug, plan, quota, feature flags, branding, default locale
and data region. Tenancy is row-scoped: every tenant-owned table carries an
`org_id`, and every query in every route filters on it.

| Concern | How it works |
| --- | --- |
| **Identity vs. membership** | `users` is a global identity; `memberships` says who belongs to which instance and with what role. One account can be an admin in three instances and a viewer in a fourth. |
| **Instance resolution** | `X-Org-Slug` header → `Host` (subdomain) → the session's bound instance → the user's primary membership → the default instance. Suspended and purging instances reject everything except the control plane. |
| **Isolation modes** | `shared` (row-scoped, the default), `schema` (per-instance PostgreSQL schema) and `database` (dedicated database) are modelled and provisioned by the control plane. |
| **Permissions, not roles** | A 34-entry permission catalogue with nested role presets (`viewer ⊂ inspector ⊂ manager ⊂ admin`). Custom roles are permission sets and pass the same guards. Four entries — `org:billing`, `scim:read`, `scim:provision`, `platform:manage` — are in no preset, so they are reachable only through a custom role or a platform admin. |
| **Entitlements** | Per-plan limits (seats, sites, inspections/month, storage, webhooks, API calls) and feature flags (`sso`, `scim`, `mfaRequired`, `approvals`, `whiteLabel`, `dataResidency`, `apiAccess`, `webhooks`). Routes declare what they need; a plan downgrade takes effect on the next request. |
| **Control plane** | `/api/platform` lists and provisions instances, changes plan/limits/features/status, schedules a purge, and retries failed jobs. Platform operators are flagged with `users.isPlatformAdmin`. |
| **Instance self-service** | `/api/organizations/*` — settings, usage vs. quota, members, custom roles, audit-chain verification, GDPR export. |

### Multiple database engines

SQLite is the zero-ops default; PostgreSQL is what a multi-instance cloud
deployment runs on. Both are first-class, and the same end-to-end suite runs
against both.

```
DB_DRIVER=postgres POSTGRES_URL=postgres://… bun run db:migrate
```

- **Two schemas, one query layer.** `schema.sqlite.ts` and `schema.pg.ts` are
  real, readable definitions; `schema.ts` is a facade that exposes the one
  matching `DB_DRIVER`. Routes and services stay engine-agnostic.
- The facade is not cosmetic: a Drizzle column carries its own value mapper, so
  handing a PostgreSQL query builder a SQLite column produces valid SQL with
  invalid parameters. Routing every import through one place is what makes
  `Date → timestamptz` work on both.
- **Everything that genuinely differs lives in `db/dialect.ts`** — date
  bucketing, string suffixes, boolean literals, JSON access, case-insensitive
  search, upsert clauses, row locks. Adding MySQL means implementing that
  interface and adding a schema file; no route changes.
- **PostgreSQL-specific**: a pool with `SKIP LOCKED` claiming for the job queue,
  native enums, `jsonb`, a `lower(email)` unique index, composite indexes tuned
  for tenant-scoped list queries, and an optional read replica
  (`POSTGRES_READ_REPLICA_URL`).
- One migrator serves both engines from the same journal format, applying each
  migration inside its own transaction.

### Horizontal scale

Set `REDIS_URL` and run as many API processes as you like.

- **Live events across nodes.** `/api/events` is SSE; without Redis a single
  process holds every subscriber. With Redis, events are published to a channel
  and every node delivers them from its own subscription, so a write on node A
  reaches a client attached to node B. Event ids come from a Redis counter, so
  `Last-Event-ID` replay keeps working across the fleet.
- **Fleet-wide rate limits.** Without Redis a rate limit is per process, which
  behind a load balancer silently multiplies the allowance by the node count.
  With Redis it is one `INCR` + `PEXPIRE` per key.
- **A separate worker process** (`bun run worker`) drains a database-backed job
  queue with atomic claiming: exports, webhook deliveries with backoff, schedule
  materialisation, retention sweeps, instance purges, audit re-anchoring.
- Redis is never on the critical path. If it is unreachable the API keeps
  serving with local fan-out and local limits; `/api/ready` reports it.

### Identity and integrations

| Capability | Notes |
| --- | --- |
| **MFA (TOTP)** | RFC 6238 implementation verified against the published test vectors. Enrolment proves a code before the factor is enabled, and issues eight single-use recovery codes. |
| **MFA enforcement** | An instance with `features.mfaRequired` issues a *limited* session: the access token carries `mfa: false`, `requireAuth` refuses everything outside the MFA flow with `403 mfa_required`, and `/api/mfa/challenge` (TOTP or recovery code) promotes the session. SSO proves the first factor only and gets the same limited session. |
| **SSO (OIDC)** | Full relying party: discovery, PKCE S256, `state` + `nonce`, RS256/ES256 ID-token verification against JWKS, userinfo fallback, optional JIT provisioning and domain-based auto-assignment. Configuring a connection performs live discovery, so a typo in the issuer is caught immediately. |
| **API tokens** | `fw_pat_…` bearer tokens with scopes, expiry, rotation and revocation. The secret is returned exactly once; the list shows only a prefix. `Authorization: Bearer` authenticates any route, and a token is never granted more than its scopes. |
| **SCIM 2.0** | `/scim/v2/Users` and `/Groups` for directory sync. Service-account tokens only, never a browser cookie, and gated on the `scim` entitlement. |
| **Webhooks** | Signed deliveries (`X-Fieldward-Signature`, HMAC-SHA256 over `timestamp.body`) with a replay window, exponential backoff and a delivery log with manual replay. |
| **Recurring inspections** | RRULE schedules (`FREQ=…`, `BYDAY`, `INTERVAL`, `MONTHLY`), materialised into inspections by the worker. |
| **Tamper-evident audit** | Every entry chains `hash = sha256(prevHash ‖ canonical entry)`. `GET /api/organizations/current/audit/verify` walks the chain and reports the exact `seq` of the first break; repair is an explicit re-anchor that writes its own audit entry. The hash covers *who* did the action, not only what it says — see [Audit chain](#audit-chain). |

### Internationalisation

Locales `en`, `pl`, `de`, `es` and `ar` (right-to-left), on both sides of the
wire. The instance sets a default locale and a default timezone; a user may
override them. Numbers, dates and relative times are formatted with `Intl`.

- **The dictionary is type-checked, not just written down.** English is the
  source of truth and every other locale is declared as `typeof en`, so a key
  added to English and forgotten in Polish fails `tsc` instead of quietly
  showing English to a Polish user.
- **Exports follow the browser, not the account.** CSV downloads are read by
  whoever received them, so the header row is written in the language from
  `Accept-Language`, falling back to the instance default. Row data — reference
  codes, site names, free text — is never translated; only the headers are.
- **Locale resolution** is: an explicit manual choice, then the user's profile
  `locale`, then the instance `defaultLocale`, then the browser's languages,
  then `en`. An explicitly stored preference wins, which is why switching a
  seeded English account to Polish is a deliberate action rather than something
  that happens by accident.
- **Missing keys are a build failure, not a runtime surprise.** Typing each locale
  as `DictionaryOf<typeof en>` means a key present in `pl` but absent from `de` is
  a `tsc` error. That covers the dictionaries *agreeing with each other*, but not
  the opposite direction — a `t('nav.instances')` that no dictionary defines. The
  typings cannot see that, so `bun run check:i18n` walks every source file, pulls
  out all 1070 call sites, and checks each against all five locales. It also parses
  the eleven `*_KEY` enum maps (`SEVERITY_KEY`, `DELIVERY_KEY`, `JOB_STATUS_KEY`, …),
  because those resolve at render time as `t(SEVERITY_KEY[v])` and a literal-call
  scan cannot see them. It reports empty and placeholder values, and lists unreferenced
  keys so dead strings are visible instead of accumulating.

### Operations

- `GET /api/health`, `/api/ready` (database, instances, queue, event bus),
  `/api/status` (behind platform-admin auth), `/api/metrics` (Prometheus text).
- One JSON log line per request with a request id, tenant, user and duration;
  500s carry the error message, because a 500 with no cause is a 500 nobody can
  act on.
- A hand-written OpenAPI 3.1 document at `/api/openapi.json`, browsable at
  `/api/docs`.

---


## Stack, and why

**Server — Bun + Hono + Drizzle + SQLite**

- `Bun.serve` and `bun:sqlite` are built into the runtime: no native build step, no external database process, WAL-mode SQLite in the same process as the API. Cold start is milliseconds.
- Hono is ~14 kB and runs on Web-standard `Request`/`Response`, so the same routes work on Node, Cloudflare Workers or Bun.
- Drizzle gives typed queries and generated SQL migrations, while keeping plain SQL available for the analytics aggregations.
- SSE (`/api/events`) instead of WebSockets: one-directional, survives proxies, auto-reconnects with `Last-Event-ID` replay.
- JWT signed with HMAC-SHA256 via `node:crypto`; refresh tokens are single-use, stored hashed, and revoked on replay.

**Client — React 19 + Vite 7 + Tailwind v4**

- Tailwind v4 compiles the theme in CSS with no config file; the design tokens live in one `@theme` block.
- TanStack Query for cache, retries and invalidation; the SSE hook invalidates the right cache on a live event, so two devices stay in step.
- Dexie (IndexedDB) for the offline outbox and inspection cache.
- Charts are hand-rolled SVG — no charting library in the bundle.
- PWA via `vite-plugin-pwa` (Workbox): the shell is precached, API reads are `NetworkFirst` with a 3-second timeout so the app opens instantly on a weak connection and still updates.

**Total runtime dependencies: 10** (4 server + 6 client). The Redis client is hand-written over
RESP2, so shared pub/sub and fleet-wide rate limiting cost no package at all.

---

## Getting started

```bash
bun install          # install workspaces (server + web)
bun run setup        # generate SQL, apply migrations, seed demo data
bun run dev          # API on :8787 + Vite on :5173 (proxied)
```

Open <http://localhost:5173> and sign in:

| Email | Password | Role |
| --- | --- | --- |
| `anna@fieldward.dev` | `safety2026` | Administrator |
| `marek@fieldward.dev` | `safety2026` | Manager |
| `piotr@fieldward.dev` | `safety2026` | Inspector |

The seed creates 3 sites, 5 templates (55 questions), 5 users, ~110 inspections with 10 weeks of history and ~220 corrective actions, so the charts and queues are populated on first run.

### Production mode — one process

```bash
bun run build        # typecheck + bundle the web app into web/dist
bun run start        # Bun serves the API *and* the built SPA on :8787
```

`server/src/index.ts` serves `web/dist` when it exists, with hashed assets cached immutably and SPA deep links falling through to `index.html`.

### Production mode — Docker

Pull the multi-arch (`amd64` / `arm64`) image from GHCR, or build locally:

```bash
docker run -p 8787:8787 \
  -e JWT_SECRET="$(openssl rand -hex 32)" \
  -e ENCRYPTION_KEY="$(openssl rand -hex 32)" \
  -e PUBLIC_ORIGIN="https://safety.example.com" \
  -v fieldward_data:/data \
  ghcr.io/jawojcikad/fieldward:latest
```

To build from source instead, run `docker build -t fieldward .` and replace the image name above with `fieldward`.

For multi-node deployments with PostgreSQL, Redis and a dedicated background worker, see [`docker-compose.yml`](docker-compose.yml).

---

## Scripts

| Command | What it does |
| --- | --- |
| `bun run dev` | API with `--watch` + Vite dev server |
| `bun run dev:server` / `bun run dev:web` | One side only |
| `bun run build` | Typecheck and build the web app |
| `bun run start` | Serve API + built SPA from one Bun process |
| `bun run typecheck` | `tsc --noEmit` in both packages |
| `bun run db:generate` | Regenerate SQL from the Drizzle schema |
| `bun run db:migrate` | Apply pending migrations (tracked in `__migrations`) |
| `bun run db:seed` | Migrate + seed demo data (skips if users exist) |
| `bun run db:reset` | Wipe the database, migrate, re-seed |
| `bun run worker` | Run the background worker (job queue) as its own process |
| `bun run smoke` | Full end-to-end API & security test suite against a running server |
| `bun run db:matrix` | Run the whole smoke suite against **SQLite and PostgreSQL**, re-seeding each |
| `bun run check:redis` | Verify the Redis client against a live Redis (needs `REDIS_URL`) |
| `bun run check:scale` | Boot **two** API nodes on one Redis and prove cross-node events and shared limits |
| `bun run check:url-guard` | SSRF address classification, including IPv4-mapped IPv6 and NAT64 forms |
| `bun run check:audit-chain` | Prove the audit chain notices a rewrite of any covered field |
| `bun run check:totp` | Verify TOTP against the RFC 6238 test vectors |
| `bun run check:i18n` | Every `t()` call site and every enum key map resolves in all five locales |
| `bun run docs:build` | Rebuild the five-language documentation site into `docs/` |
| `bun run check:docs` | Typecheck the documentation content — proves locale key parity |
| `bun run db:migrate:pg` | Apply the PostgreSQL migrations |
| `cd web && bun run gen:icons` | Regenerate PWA icons (no image dependency) |

---

## Configuration

Server environment variables (all optional, sensible defaults in `server/src/env.ts`):

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `8787` | |
| `DATABASE_PATH` | `server/data/fieldward.db` | |
| `UPLOAD_DIR` | `server/data/uploads` | |
| `JWT_SECRET` | dev placeholder | **Required in production** (min 32 chars — startup fails fast if missing) |
| `ACCESS_TTL` / `REFRESH_TTL` | `1800` / `2592000` | Seconds |
| `CORS_ORIGINS` | `http://localhost:5173,…` | Only needed when the API is on another origin |
| `MAX_UPLOAD_BYTES` | `12582912` | |
| `TRUST_PROXY` | `0` | Set to `1` behind a reverse proxy so rate limiting sees real IPs |
| `DB_DRIVER` | `sqlite` | `sqlite` or `postgres` |
| `POSTGRES_URL` | — | Required when `DB_DRIVER=postgres` |
| `POSTGRES_POOL_MAX` | `10` | |
| `POSTGRES_READ_REPLICA_URL` | — | Optional; read-only traffic is routed here when set |
| `REDIS_URL` | — | Set to share live events and rate limits across API nodes |
| `ALLOW_PRIVATE_WEBHOOKS` | `0` | `1` lets a webhook target a private address while developing |
| `PUBLIC_ORIGIN` | — | Required in production for OIDC: the OAuth `redirect_uri` must match a registered value |
| `BASE_DOMAIN` | `fieldward.app` | Optional base domain for `<slug>.<BASE_DOMAIN>` tenant resolution |
| `SMTP_URL` / `SMTP_TOKEN` | — | Outbound mail; empty means log-only preview |
| `ENCRYPTION_KEY` | dev placeholder | Encrypts stored secrets — **required in production** (min 32 chars) |

---

## Architecture

```
fieldward/
├─ server/
│  ├─ src/
│  │  ├─ index.ts              app factory, static SPA hosting, graceful shutdown
│  │  ├─ env.ts                typed configuration
│  │  ├─ db/
│  │  │  ├─ schema.ts          facade: exposes the schema for the active driver
│  │  │  ├─ schema.sqlite.ts   SQLite definitions
│  │  │  ├─ schema.pg.ts       PostgreSQL definitions
│  │  │  ├─ dialect.ts         the handful of places SQL genuinely differs
│  │  │  ├─ client.ts          driver switch, pool + read replica
│  │  │  ├─ migrate.ts         one migrator, both engines
│  │  │  └─ seed.ts            deterministic demo data
│  │  ├─ lib/                  scoring, JWT, passwords, audit chain, SSE, CSV, codes,
│  │  │                        tenancy, permissions, queue, jobs, i18n, TOTP, OIDC,
│  │  │                        Redis client, metrics
│  │  ├─ middleware/           tenant resolution + auth + RBAC, errors, rate limiting
│  │  └─ routes/               auth, users, sites, templates, inspections, issues,
│  │                           dashboard, uploads, files, audit, events,
│  │                           organizations, platform, ops, mfa, sso, tokens,
│  │                           webhooks, schedules, scim
│  │  ├─ worker.ts             background worker process
│  └─ scripts/                 smoke, db-matrix-check, redis-check, scale-check,
│                              totp-check, url-guard-check, audit-chain-check
└─ web/
   ├─ src/
   │  ├─ lib/                  api client, types, checklist engine, offline outbox,
   │  │                         session, live events, formatters
   │  ├─ components/           UI kit, charts, app shell, question renderer,
   │  │                         photos, QR
   │  └─ routes/               login, dashboard, inspections, runner, report,
   │                             issues, templates, sites, team, audit
   └─ scripts/gen-icons.mjs    PWA icon generator
```

### Two design decisions worth knowing

**Inspections freeze their template.** Starting an inspection stores an immutable snapshot of the template's sections and items on the inspection row. Editing a template afterwards can never change a historical report, and the report can be rendered without joining the live template.

**Offline writes are queued, not optimistic-only.** `saveAnswer()` writes to the IndexedDB outbox first and then attempts the network. If the device is offline the entry stays queued and `flushOutbox()` replays it oldest-first when connectivity returns. Each answer carries the client clock, and the server does last-write-wins: a stale replay gets `409`-style `conflict: true` plus the authoritative value instead of silently clobbering newer work. Inspection creation is idempotent through a `clientId`.

---

## API surface

All routes are under `/api`, authenticated with an httpOnly cookie (silent refresh on 401).

```
POST   /api/auth/bootstrap        first-ever admin (refused once users exist)
POST   /api/auth/login | /refresh | /logout
GET    /api/auth/me | /api/auth/status

GET    /api/dashboard             KPIs, trend, per-site, severity, activity
GET    /api/dashboard/my-actions  the caller's open queue

GET    /api/inspections           filters: status, siteId, templateId, inspectorId, q, from, to, failed, page
POST   /api/inspections           { templateId, siteId, assigneeId?, clientId? } — idempotent on clientId
GET    /api/inspections/:id       detail + frozen snapshot + answers + actions
PATCH  /api/inspections/:id       title, assignee, notes, status
PUT    /api/inspections/:id/answers/:itemId   { value, compliant?, na, note?, photoIds?, clientUpdatedAt }
POST   /api/inspections/:id/submit            { notes?, force?, autoRaise? }
POST   /api/inspections/:id/duplicate         re-inspect from the same snapshot
GET    /api/inspections/:id/export.csv

GET    /api/issues                filters: status (or open_group), severity, siteId,
                                  assigneeId, overdue, q, page
POST   /api/issues  |  PATCH /api/issues/:id  |  POST /api/issues/:id/comments
POST   /api/issues/:id/verify     manager-only verification, closes the action
GET    /api/issues/export.csv

GET    /api/templates  |  GET /api/templates/:id  |  POST / PUT / PATCH / DELETE
POST   /api/templates/:id/duplicate  |  GET /api/templates/:id/qr
GET    /api/sites  |  POST / PATCH / DELETE  |  GET /api/sites/:id/qr
GET    /api/users  |  POST / PATCH /:id
GET    /api/audit                 filterable trail
POST   /api/uploads               multipart photo/PDF upload
GET    /api/files/:id             authenticated file delivery
GET    /api/events                SSE stream

# enterprise — instance
GET    /api/organizations/current | /mine | /current/usage
PATCH  /api/organizations/current settings, branding, locale, retention
GET    /api/organizations/current/members  |  POST  |  PATCH /:id
GET    /api/organizations/current/roles    |  POST  |  PATCH /:id  |  DELETE /:id
GET    /api/organizations/current/audit/verify   walks the hash chain
GET    /api/organizations/current/export          signed GDPR export

# enterprise — control plane (platform admins only)
GET    /api/platform               fleet list + /stats
POST   /api/platform               provision an instance
GET    /api/platform/:id           |  PATCH /:id  plan, limits, features, status
POST   /api/platform/:id/purge     |  POST /api/platform/:id/cancel-purge
GET    /api/platform/jobs          |  POST /api/platform/jobs/:id/retry

# enterprise — identity and integrations
GET|POST /api/mfa/factors          |  POST /api/mfa/setup | /verify | /challenge | /disable | /recovery
GET|PUT|DELETE /api/sso/config      GET /api/sso/login | /callback
GET|POST /api/tokens               DELETE /:id  |  POST /rotate/:id
GET|POST /api/webhooks             PATCH|DELETE /:id  |  POST /:id/test  |  GET /deliveries
GET|POST /api/schedules            PATCH|DELETE /:id  |  POST /:id/run-now
/scim/v2/Users  /Groups             service-account tokens only

# operations
GET    /api/health | /api/ready | /api/status | /api/metrics
GET    /api/openapi.json | /api/docs
```

---

## Testing

```bash
bun run smoke                          # 146 assertions against a running server
bun run db:matrix                      # the same suite against SQLite *and* PostgreSQL
REDIS_URL=… bun run check:redis        # the Redis client against a live Redis
REDIS_URL=… bun run check:scale        # two API nodes on one Redis, plus degradation
bun run check:url-guard                # SSRF address classification
bun run check:audit-chain              # tamper evidence, field by field
bun run check:i18n                     # translation keys, all five locales
bun run check:totp                     # RFC 6238 vectors
```

`smoke` covers auth and session invalidation, the team roster (including "the
last active admin cannot be demoted"), RBAC denials for inspectors, the full
inspection lifecycle (create → idempotent replay → answer → stale-offline-write
conflict → submit → auto-raised action → resolve-with-note → verify → close),
score computation, CSV export, dashboard aggregation, audit writes, the SSE
broadcast and validation errors. CSV headers follow `Accept-Language`, so the
export assertions run in English, Polish, German and Arabic.

It then adds **tenant isolation** — a second instance is created directly
through the server-side tenancy helpers, and the suite proves cross-instance
reads return 404, lists are disjoint, `X-Org-Slug` switches the visible
instance, each instance keeps its own audit chain, and the roster differs per
instance — and the **enterprise surface**: API-token minting with scopes, bearer
authentication, a token refused outside its scopes, SCIM entitlement *and* scope
gating, the webhook SSRF guard, recurring schedules, live OIDC discovery against
a throwaway identity provider, the full MFA lifecycle (enrol → confirm →
challenge → replay refused → recovery code → single use), and the
`mfaRequired` instance policy end to end.

`db:matrix` is the important one for a multi-engine claim: it truncates,
migrates, seeds, boots a fresh API and runs that identical suite once per
engine. A route that works on SQLite but misbehaves on PostgreSQL — a wrong
value mapper, a dialect-specific query, a `bigint` that came back as a string —
fails there rather than in production.

Every one of these exits non-zero on the first failing assertion.


---

## Security notes

- Passwords: scrypt (N=2^14, r=8, p=1) with per-user salts, compared with `timingSafeEqual`. Recovery codes use the same KDF and their own salt — they used to be an HMAC under a constant that was committed to this repository, which turned any read-only copy of `users.prefs` into a universal MFA reset.
- Access tokens: 30-minute HS256 JWTs carrying the instance and whether the second factor has been satisfied. Refresh tokens: 30 days, single-use, stored as SHA-256 hashes, rotated on every use, revoked on replay and on logout.
- **The client IP is taken from the socket, not from a header.** `x-forwarded-for` and `x-real-ip` are attacker-controlled; reading them without `TRUST_PROXY=1` lets anyone mint an unlimited supply of identities, which turns every per-IP rate limit into no limit at all. Behind a proxy the forwarded chain is used, and only then.
- **Rate limits are fleet-wide once Redis is configured.** Per-process limits behind a load balancer silently multiply the allowance by the node count. Validation failures return field-level zod issues; every error is JSON with a request id.
- Uploads are validated by MIME type and size, and stored under generated ids — a client-supplied filename never reaches the filesystem.
- Inspection creation, answer writes and issue creation are idempotent, so a retried request can never duplicate a record.
- **Tenant isolation is enforced in the query, not in the handler.** Cross-instance ids return 404 rather than 403, so an id from another tenant cannot even be probed for existence.
- **Webhook targets are checked against SSRF at registration *and* at delivery.** A literal private or loopback address, and a hostname that is private by name, are refused in *every* environment — the old "production only" gate made every staging deployment an open pivot into the cloud metadata service. IPv4-mapped IPv6 (`https://[::ffff:a9fe:a9fe]/`, which `new URL()` normalises from `169.254.169.254`) is refused too: a dotted-quad pattern can never match the normalised form, which is exactly the bug `bun run check:url-guard` exists to prevent. Delivery re-checks because a hostname that resolved publicly when it was saved can point elsewhere minutes later, and the response body is readable by any member of the instance.
- **API tokens never exceed their creator.** A token's scopes are the whole authority of the request, a token can never carry `*`, a token cannot mint scopes it does not already hold, and removing a member from an instance stops their tokens immediately rather than leaving a key alive until it expired.
- **SCIM is the most powerful surface and is guarded accordingly.** It refuses cookie sessions, requires a service-account token, is gated on the `scim` entitlement, and splits reading the roster (`scim:read`) from provisioning users and roles (`scim:provision`). It also refuses the changes that would lock a tenant out of its own administration.
- **TOTP codes are single-use.** The matched time step is stored per factor and a replay is refused, so one observed code cannot satisfy every challenge for the next minute and a half.
- **SSO trusts an identity, not an email address.** An unverified address is refused unless the connection explicitly allows it, and once an account is linked to an IdP subject, that subject is the only thing that may sign in as it.
- **The audit chain is tamper-evident.** Entries are ordered by a monotonic sequence rather than their timestamp — a future-dated event cannot reorder history — and a break is reported at the exact sequence number. Repair is an explicit re-anchor that writes its own audit entry.

### Audit chain

Each entry stores `hash = sha256(prevHash ‖ canonical fields)`, so any edit breaks every subsequent link and `verifyChain` names the first divergence.

Two details are easy to get wrong and are covered by `bun run check:audit-chain`:

- **The hash covers attribution.** The first version hashed only what the entry *said* — instance, action, entity, summary, timestamp. Rewriting `user_id`, `actor_name`, `meta` or `ip` on a row left the chain reporting `ok: true`, which made "tamper-evident" true only of the summary text. Version 2 adds the sequence number, the user, the actor name, the metadata and the IP.
- **Chains are versioned per row.** `audit_log.chain_version` records which formula produced a hash, so a chain written before the upgrade still verifies against the formula that produced it instead of silently failing.

One limitation is worth stating plainly: **truncating the newest entries is not detectable.** The last entry has nothing after it to disagree, and no hash chain can fix that. Deleting or editing anything *other* than the tail is caught, and the check script asserts the tail behaviour explicitly rather than leaving it unstated.

### Secrets at rest

The OIDC client secret, the TOTP seed and the webhook signing secret are all values the server has to *read back*, so hashing them would be wrong. They are encrypted with AES-256-GCM under `ENCRYPTION_KEY` instead.

The ciphertext is self-describing (`v1.<iv>.<tag>.<ciphertext>`), so the key can be rotated later without a schema change, and a value written before encryption existed passes through unchanged and is re-encrypted on its next write. API token secrets are the exception: those are stored as SHA-256 hashes, because the server never needs to read them back.

Set `JWT_SECRET`, `ENCRYPTION_KEY` and `NODE_ENV=production` before exposing this
to a network. `PUBLIC_ORIGIN` is additionally required for OIDC in production: the
OAuth `redirect_uri` must match a registered value exactly, so it is configured
rather than derived from the request's `Host` header. The CSP is enabled in
production builds only, because the Vite dev server needs inline scripts.

---

## Licence

[MIT](LICENSE) — use it, fork it, self-host it.
