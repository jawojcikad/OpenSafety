/**
 * Migrations for both engines from one implementation.
 *
 * The generated SQL differs per dialect, but the bookkeeping does not: each
 * migration runs in its own transaction and is recorded in a `__migrations`
 * table, so re-running is a no-op and a failed migration leaves no half-applied
 * state.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Database as SqliteDatabase } from 'bun:sqlite'
import { Client as PostgresClient } from 'pg'
import { ensureRuntimeDirs, env } from '../env'

/** …/server (this file lives in server/src/db) */
const serverDir = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..')

export interface MigrationResult {
  applied: string[]
  skipped: string[]
  target: string
}

interface JournalEntry {
  idx: number
  when: number
  tag: string
}

/** One engine's connection: `exec` runs DDL, `inTx` gives all-or-nothing. */
interface Engine {
  label: string
  migrationsDir: string
  ensureTable(): Promise<void>
  readApplied(): Promise<Set<string>>
  record(tag: string, checksum: string): Promise<void>
  inTx(statements: string[], tag: string, checksum: string): Promise<void>
  close(): Promise<void>
}

function sqliteEngine(): Engine {
  const database = new SqliteDatabase(env.databasePath, { create: true })
  database.exec('PRAGMA journal_mode = WAL;')
  database.exec('PRAGMA foreign_keys = ON;')

  return {
    label: `sqlite (${env.databasePath})`,
    migrationsDir: resolve(serverDir, 'drizzle'),
    async ensureTable() {
      database.exec(
        `CREATE TABLE IF NOT EXISTS __migrations (
           tag TEXT PRIMARY KEY,
           checksum TEXT NOT NULL,
           applied_at INTEGER NOT NULL
         );`,
      )
    },
    async readApplied() {
      const rows = database.query('SELECT tag FROM __migrations').all() as { tag: string }[]
      return new Set(rows.map((row) => row.tag))
    },
    async record(tag, checksum) {
      database
        .query('INSERT OR REPLACE INTO __migrations (tag, checksum, applied_at) VALUES (?, ?, ?)')
        .run(tag, checksum, Date.now())
    },
    async inTx(statements, tag, checksum) {
      database.transaction(() => {
        for (const statement of statements) database.exec(statement)
        database
          .query('INSERT OR REPLACE INTO __migrations (tag, checksum, applied_at) VALUES (?, ?, ?)')
          .run(tag, checksum, Date.now())
      })()
    },
    async close() {
      database.close()
    },
  }
}

async function postgresEngine(): Promise<Engine> {
  if (!env.postgresUrl) throw new Error('DB_DRIVER=postgres requires POSTGRES_URL')
  const client = new PostgresClient({ connectionString: env.postgresUrl })
  await client.connect()

  return {
    label: `postgres (${env.postgresUrl.replace(/:[^:@/]*@/, ':***@')})`,
    migrationsDir: resolve(serverDir, 'drizzle-pg'),
    async ensureTable() {
      await client.query(
        `CREATE TABLE IF NOT EXISTS __migrations (
           tag TEXT PRIMARY KEY,
           checksum TEXT NOT NULL,
           applied_at BIGINT NOT NULL
         );`,
      )
    },
    async readApplied() {
      const result = await client.query<{ tag: string }>('SELECT tag FROM __migrations')
      return new Set(result.rows.map((row) => row.tag))
    },
    async record(tag, checksum) {
      await client.query(
        'INSERT INTO __migrations (tag, checksum, applied_at) VALUES ($1, $2, $3) ON CONFLICT (tag) DO UPDATE SET checksum = $2, applied_at = $3',
        [tag, checksum, Date.now()],
      )
    },
    async inTx(statements, tag, checksum) {
      await client.query('BEGIN')
      try {
        for (const statement of statements) await client.query(statement)
        await client.query(
          'INSERT INTO __migrations (tag, checksum, applied_at) VALUES ($1, $2, $3) ON CONFLICT (tag) DO UPDATE SET checksum = $2, applied_at = $3',
          [tag, checksum, Date.now()],
        )
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
    },
    async close() {
      await client.end()
    },
  }
}

export const createEngine = async (): Promise<Engine> =>
  env.dbDriver === 'postgres' ? postgresEngine() : sqliteEngine()

/** Splits a generated file into individual statements. */
function splitStatements(sql: string): string[] {
  return sql
    .split(/--> statement-breakpoint\s*/)
    .map((statement) =>
      statement
        .split('\n')
        .filter((line) => !line.trim().startsWith('-->'))
        .join('\n')
        .trim(),
    )
    .filter((statement) => statement.length > 0 && !/^--[^-\n]*$/.test(statement))
}

export async function migrate(options: { quiet?: boolean } = {}): Promise<MigrationResult> {
  const log = options.quiet ? () => {} : (message: string) => console.log(message)
  if (env.dbDriver === 'sqlite') ensureRuntimeDirs()

  const engine = await createEngine()
  const journalPath = resolve(engine.migrationsDir, 'meta/_journal.json')

  try {
    if (!existsSync(journalPath)) {
      throw new Error(
        `No migration journal at ${journalPath} — run \`bun run db:generate${env.dbDriver === 'postgres' ? ':pg' : ''}\` first.`,
      )
    }

    await engine.ensureTable()
    const applied = await engine.readApplied()

    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as { entries: JournalEntry[] }
    const newlyApplied: string[] = []
    const skipped: string[] = []

    for (const entry of [...journal.entries].sort((a, b) => a.idx - b.idx)) {
      if (applied.has(entry.tag)) {
        skipped.push(entry.tag)
        continue
      }

      const sqlPath = resolve(engine.migrationsDir, `${entry.tag}.sql`)
      if (!existsSync(sqlPath)) throw new Error(`Migration file missing: ${sqlPath}`)

      const sql = readFileSync(sqlPath, 'utf8')
      const checksum = createHash('sha256').update(sql).digest('hex').slice(0, 16)
      const statements = splitStatements(sql)

      await engine.inTx(statements, entry.tag, checksum)
      newlyApplied.push(entry.tag)
      log(`  applied ${entry.tag} (${statements.length} statements)`)
    }

    if (newlyApplied.length === 0) log(`  schema up to date (${skipped.length} migration(s) already applied)`)

    return { applied: newlyApplied, skipped, target: engine.label }
  } finally {
    await engine.close()
  }
}

if (import.meta.main) {
  console.log(`Migrating ${env.dbDriver} → ${env.dbDriver === 'postgres' ? env.postgresUrl : env.databasePath}`)
  const result = await migrate()
  console.log(`Done — ${result.applied.length} applied, ${result.skipped.length} skipped\n`)
  process.exit(0)
}
