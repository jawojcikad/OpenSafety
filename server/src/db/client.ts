/**
 * Database client.
 *
 * One import surface (`db`, `sqlite`) regardless of engine. SQLite is the
 * embedded default; PostgreSQL is selected with DB_DRIVER=postgres and is what
 * a multi-instance cloud deployment runs on. Both are exercised by
 * `scripts/db-matrix-check.ts`.
 */
import { Database as SqliteDatabase } from 'bun:sqlite'
import { drizzle as drizzleSqlite } from 'drizzle-orm/bun-sqlite'
import { drizzle as drizzlePostgres } from 'drizzle-orm/node-postgres'
import { Pool, types } from 'pg'
import { ensureRuntimeDirs, env } from '../env'
import { assertDialect, describeEngine, setDialect, supports } from './dialect'
import * as sqliteSchema from './schema.sqlite'
import * as pgSchema from './schema.pg'

if (env.dbDriver === 'sqlite') {
  ensureRuntimeDirs()
}
setDialect(assertDialect(env.dbDriver))

/**
 * PostgreSQL types `count(*)` and `sum()` as `bigint`/`numeric`, and `pg` hands
 * those back as *strings* so 64-bit precision survives. SQLite returns plain
 * numbers for the same aggregates, so leaving the default in place would make
 * every KPI, quota and usage figure a string on one engine and a number on the
 * other — `Number(x) > 0` and `x === 0` would then disagree by engine.
 *
 * Counts, sums and money in this product stay far below 2^53, so parsing them
 * as numbers is safe and makes the two engines behave identically.
 */
types.setTypeParser(types.builtins.INT8, (value) => Number(value))
types.setTypeParser(types.builtins.NUMERIC, (value) => Number(value))

/* ------------------------------------------------------------------ *
 * SQLite — embedded, zero-ops, ideal for a single site or on-premise
 * ------------------------------------------------------------------ */

export const sqlite: SqliteDatabase | null =
  env.dbDriver === 'sqlite' ? new SqliteDatabase(env.databasePath, { create: true }) : null

if (sqlite) {
  sqlite.exec('PRAGMA journal_mode = WAL;')
  sqlite.exec('PRAGMA foreign_keys = ON;')
  sqlite.exec('PRAGMA busy_timeout = 5000;')
  sqlite.exec('PRAGMA synchronous = NORMAL;')
}

/** `LOG_SQL=1` prints every statement with its bound parameters. */
const sqlLogger = env.logSql
  ? {
      logQuery: (query: string, params: unknown[]) =>
        console.log(JSON.stringify({ sql: query, params: params.map(String) })),
    }
  : undefined

const sqliteDb = sqlite
  ? drizzleSqlite(sqlite, { schema: sqliteSchema, logger: sqlLogger })
  : (null as unknown as ReturnType<typeof drizzleSqlite>)

/* ------------------------------------------------------------------ *
 * PostgreSQL — pooled, replica-aware, what cloud deployments use
 * ------------------------------------------------------------------ */

let pool: Pool | null = null
let replicaPool: Pool | null = null

function makePool(connectionString: string): Pool {
  return new Pool({
    connectionString,
    max: env.postgresPoolMax,
    // Fail fast instead of hanging a request when the database is unreachable.
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    application_name: 'opensafety',
  })
}

if (env.dbDriver === 'postgres') {
  if (!env.postgresUrl) {
    throw new Error('DB_DRIVER=postgres requires POSTGRES_URL')
  }
  pool = makePool(env.postgresUrl)
  if (env.postgresReadReplicaUrl) replicaPool = makePool(env.postgresReadReplicaUrl)
}

const pgDb = pool
  ? drizzlePostgres(pool, {
      schema: pgSchema,
      logger: sqlLogger,
    })
  : (null as unknown as ReturnType<typeof drizzlePostgres>)

/**
 * The application's single database handle.
 *
 * Typed as the SQLite variant because both schemas expose the same table and
 * column names, and the app only ever uses the portable subset of the query
 * builder. Dialect-specific SQL goes through `db/dialect.ts`.
 */
export const db = (env.dbDriver === 'postgres' ? pgDb : sqliteDb) as unknown as typeof sqliteDb

/** Read replica when one is configured, primary otherwise. */
export const readDb = (env.dbDriver === 'postgres' && replicaPool ? drizzlePostgres(replicaPool, { schema: pgSchema }) : db) as unknown as typeof sqliteDb

export const driver = env.dbDriver
export const engineDescription = describeEngine(env.dbDriver, env.dbDriver === 'postgres' ? env.postgresUrl : env.databasePath)

/** True when the driver supports the features the enterprise layer relies on. */
export const capabilities = {
  ...supports[assertDialect(env.dbDriver)],
  hasReplica: env.dbDriver === 'postgres' && Boolean(env.postgresReadReplicaUrl),
  hasQueueSkipLock: supports[assertDialect(env.dbDriver)].supportsSkipLocked,
}

export async function closeDatabase(): Promise<void> {
  sqlite?.close()
  await pool?.end().catch(() => {})
  await replicaPool?.end().catch(() => {})
}

/** Cheap liveness probe used by `/api/ready`. */
export async function pingDatabase(): Promise<void> {
  if (env.dbDriver === 'postgres') {
    const client = await pool!.connect()
    try {
      await client.query('select 1')
    } finally {
      client.release()
    }
    return
  }
  sqlite!.query('select 1').get()
}

/** WAL checkpoint (SQLite only); a no-op on PostgreSQL where WAL is managed by the server. */
export function checkpoint(): void {
  if (env.dbDriver !== 'sqlite' || !sqlite) return
  try {
    sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  } catch {
    /* best effort */
  }
}
