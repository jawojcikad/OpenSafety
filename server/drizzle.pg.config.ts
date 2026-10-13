import { defineConfig } from 'drizzle-kit'

/**
 * Two migration sets, one per engine. `drizzle.config.ts` (SQLite) stays the
 * default; pass `--config drizzle.pg.config.ts` for PostgreSQL.
 */
export default defineConfig({
  schema: './src/db/schema.pg.ts',
  out: './drizzle-pg',
  dialect: 'postgresql',
  dbCredentials: {
    // Falls back to the throwaway credential used by the local dev container
    // (localhost only, port 55432). It is a development convenience with no
    // security value — always set POSTGRES_URL for anything real.
    url: process.env.POSTGRES_URL ?? 'postgres://opensafety:opensafety@localhost:55432/opensafety',
  },
  strict: true,
  verbose: true,
})
