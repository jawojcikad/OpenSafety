# AGENTS.md — Fieldward Autonomous Agent Runbook

This file gives coding and operations agents exact instructions for **deploying**, **provisioning**, and **modifying** Fieldward without guesswork.

## 1. Autonomous Production Deployment

### Option A — Single Container (SQLite, fastest for 1–500 users)

1. Generate strong 64-hex secrets (`JWT_SECRET`, `ENCRYPTION_KEY`) and persist them in the target host's secret store or `.env` (never regenerate `ENCRYPTION_KEY` after data exists—it encrypts MFA seeds, SSO client secrets, and webhook signing secrets).
2. Start the prebuilt multi-arch container (`linux/amd64`, `linux/arm64`):

```bash
docker run -d --name fieldward --restart unless-stopped -p 8787:8787 \
  -e JWT_SECRET="<64-hex>" \
  -e ENCRYPTION_KEY="<64-hex>" \
  -e PUBLIC_ORIGIN="https://<your-domain>" \
  -e TRUST_PROXY=1 \
  -v fieldward_data:/data \
  ghcr.io/jawojcikad/fieldward:latest
```

3. Verify readiness:

```bash
curl -fsS http://127.0.0.1:8787/api/ready
```

Expect HTTP `200` and `"ready": true`.

### Option B — Multi-Node / Multi-Tenant Stack (PostgreSQL 16 + Redis 7 + Worker)

Use [`docker-compose.yml`](docker-compose.yml). Set `JWT_SECRET`, `ENCRYPTION_KEY`, `POSTGRES_PASSWORD`, and `PUBLIC_ORIGIN` in `.env`, then run:

```bash
docker compose up -d
```

## 2. Headless Post-Deploy Provisioning (Zero UI Clicks)

After `GET /api/ready` returns `200`, an agent can bootstrap and configure a fresh instance purely over HTTP:

```bash
BASE="http://127.0.0.1:8787"

# 1. Create the initial platform administrator (only allowed when 0 users exist)
curl -fsS -c /tmp/fw.cookies -X POST "$BASE/api/auth/bootstrap" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Site Admin","email":"admin@example.com","password":"<strong-password>"}'

# 2. Install built-in compliance checklists (iso-45001, osha-1910, forklift-daily,
#    loto-audit, fire-safety, warehouse-racking, scaffolding-height, haccp-hygiene,
#    electrical-pat, bhp-workplace-pl)
curl -fsS -b /tmp/fw.cookies -X POST "$BASE/api/templates/library/iso-45001/install"
curl -fsS -b /tmp/fw.cookies -X POST "$BASE/api/templates/library/osha-1910/install"

# 3. Create an initial site
curl -fsS -b /tmp/fw.cookies -X POST "$BASE/api/sites" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Main Warehouse","code":"WH-01"}'

# 4. Verify audit hash chain integrity
curl -fsS -b /tmp/fw.cookies "$BASE/api/organizations/current/audit/verify"

rm -f /tmp/fw.cookies
```

Full API schema is always available at `GET /api/openapi.json` (and machine summary at `GET /llms.txt`).

## 3. Modifying the Codebase (Development Invariants)

If you are editing Fieldward source code, preserve these invariants:

1. **Dual-database parity**: Every schema change must be applied to **both** `server/src/db/schema.sqlite.ts` and `server/src/db/schema.pg.ts`, with migrations generated for both (`bun run db:generate` and `bun run db:generate:pg`). Avoid raw SQLite-only or Postgres-only idioms outside `server/src/db/dialect.ts`.
2. **Tenant isolation**: Every org-scoped query must filter by `c.get('org').id`. Never rely solely on primary-key lookups without `eq(table.orgId, orgId)`.
3. **Permission guards**: Guard every route with explicit `requirePermission(...)` (or `requirePlatformAdmin` for `/api/platform/*`). Never trust client-supplied `orgId`, `item.id`, or `status: 'submitted'`/`'closed'` shortcuts.
4. **5-locale parity**: Any new `t('...')` call in `web/src/` must be added to all five locale files (`web/src/lib/locales/{en,pl,de,es,ar}.ts`).
5. **Audit chain**: Never mutate `audit_log` rows; `canonicalJson` in `server/src/lib/audit.ts` guarantees SQLite/PostgreSQL `jsonb` hash parity.

## 4. Required Verification Commands

Before considering any code change done, run:

```bash
bun run typecheck
bun run check:docs
bun run check:i18n
bun run check:url-guard
bun run check:totp
bun run db:reset
bun run check:audit-chain
bun run db:matrix
bun run build
```
