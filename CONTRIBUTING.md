# Contributing to OpenSafety

Thank you for contributing to OpenSafety!

## Prerequisites

- [Bun](https://bun.sh) `>= 1.1.0`
- Optional: Docker (for running PostgreSQL and Redis verification checks locally)

## Local Setup

```bash
bun install
bun run setup
bun run dev
```

This starts the API on `http://localhost:8787` and the Vite dev server on `http://localhost:5173`.
Demo accounts are seeded for local development (`anna@opensafety.dev` / `safety2026`).

## Verification Before Opening a PR

Run all relevant checks before pushing:

```bash
bun run typecheck           # TypeScript checks for server and web
bun run check:docs          # Typecheck documentation content parity across all 5 locales
bun run check:i18n          # Audit translation keys across en, pl, de, es, ar
bun run check:url-guard     # SSRF IP/hostname classification tests
bun run check:totp          # RFC 6238 TOTP test vectors
bun run db:reset            # Clean SQLite migration + seed
bun run check:audit-chain   # Tamper-evident audit chain verification
bun run db:matrix           # Full end-to-end API suite (SQLite + PostgreSQL if running)
bun run build               # Production frontend build + PWA precache
bun run docs:build          # Build self-contained documentation pages
```

## Coding Guidelines

- **Tenant isolation**: Every query on a tenant-owned table must filter by `orgId` (`c.get('org').id`). Never return 403 for cross-tenant resource IDs; return 404 so IDs cannot be probed.
- **Permissions**: Protect every route with explicit `requirePermission(...)` guards rather than ad-hoc role checks so custom roles and scoped API tokens behave consistently.
- **Cross-engine SQL**: Keep queries compatible with both SQLite and PostgreSQL. Place dialect differences in `server/src/db/dialect.ts` and keep `schema.sqlite.ts` and `schema.pg.ts` in lockstep.
- **Internationalisation**: Add new UI strings to all five dictionaries under `web/src/lib/locales/` and verify with `bun run check:i18n`.
- **Documentation**: Update `docs/src/content/*.ts` for user- or operator-facing changes and verify with `bun run check:docs`.
