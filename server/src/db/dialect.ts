/**
 * Database dialect abstraction.
 *
 * The application talks to Drizzle's query builder, which is already portable,
 * so this module only holds the handful of places where SQL genuinely differs:
 * timestamp storage, date bucketing, upserts, JSON access and case-insensitive
 * matching.
 *
 * Adding MySQL means implementing this interface and adding a schema file — no
 * route changes.
 */
import { Param, sql, type SQL, type SQLWrapper } from 'drizzle-orm'

export type Dialect = 'sqlite' | 'postgres'

export interface DialectSupport {
  readonly dialect: Dialect
  /** Two engines that can serve read traffic. */
  readonly supportsReadReplica: boolean
  /** Whether a table-scoped advisory lock is available for claim serialisation. */
  readonly supportsSkipLocked: boolean
  /** Full-text search operator for `filter=` style queries. */
  readonly searchOperator: string
}

export const supports: Record<Dialect, DialectSupport> = {
  sqlite: {
    dialect: 'sqlite',
    supportsReadReplica: false,
    supportsSkipLocked: false,
    searchOperator: 'LIKE',
  },
  postgres: {
    dialect: 'postgres',
    supportsReadReplica: true,
    supportsSkipLocked: true,
    searchOperator: 'ILIKE',
  },
}

export function assertDialect(value: string): Dialect {
  if (value === 'sqlite' || value === 'postgres') return value
  throw new Error(`Unsupported DB_DRIVER "${value}" — use sqlite or postgres`)
}

/**
 * Truncates a timestamp column to `day` / `month` / `year`.
 *
 * The two engines do not even store timestamps the same way: SQLite holds an
 * integer count of seconds, PostgreSQL a native `timestamptz`. Bucketing
 * therefore needs the `'unixepoch'` modifier on one side and nothing on the
 * other — getting this wrong silently collapses a trend into a single day.
 */
export function dateTrunc(unit: 'day' | 'month' | 'year', column: SQLWrapper = sql`now`): SQL {
  if (supportsPostgres) {
    // `to_char` keeps the value a plain `YYYY-MM-DD` string: `date_trunc` alone
    // returns a timestamp that serialises as `2026-09-18 00:00:00+00`, so the
    // two engines would label the same bucket differently.
    const pattern = unit === 'day' ? 'YYYY-MM-DD' : unit === 'month' ? 'YYYY-MM' : 'YYYY'
    // `unit` and `pattern` come from closed sets, never from a request, so
    // inlining is safe. It must be inlined: a bound parameter here is repeated
    // once per occurrence, and SQLite counts bind slots against the SQL text.
    return sql`to_char(date_trunc(${sql.raw(`'${unit}'`)}, ${column}), ${sql.raw(`'${pattern}'`)})`
  }
  const format = unit === 'day' ? '%Y-%m-%d' : unit === 'month' ? '%Y-%m' : '%Y'
  return sql`strftime(${sql.raw(`'${format}'`)}, ${column}, 'unixepoch')`
}

/**
 * Last `length` characters of a text column.
 *
 * `substr(x, -4)` counts backwards from the end in SQLite; PostgreSQL rejects a
 * negative start outright, so the two need different spellings.
 */
export function rightOf(column: SQLWrapper, length: number): SQL {
  return supportsPostgres
    ? sql`right(${column}, ${sql.raw(String(length))})`
    : sql`substr(${column}, ${sql.raw(`-${length}`)})`
}

let supportsPostgres = false
export function setDialect(dialect: Dialect): void {
  supportsPostgres = dialect === 'postgres'
}

/**
 * Comparison against a boolean column.
 *
 * SQLite has no boolean type — Drizzle stores `boolean` as an integer 0/1 — while
 * PostgreSQL has a real one and rejects `boolean = integer`. This keeps callers
 * from having to know which.
 */
export function boolEq(column: SQLWrapper, value: boolean): SQL {
  if (supportsPostgres) return sql`${column} = ${sql.raw(value ? 'true' : 'false')}`
  return sql`${column} = ${sql.raw(value ? '1' : '0')}`
}

/**
 * Counts rows where a boolean column is set. Used by the "critical fails" KPIs,
 * where SQLite's `sum(case when … then 1 else 0 end)` and PostgreSQL's boolean
 * aggregate have to be spelled differently.
 */
export function countWhereTrue(column: SQLWrapper): SQL {
  if (supportsPostgres) return sql`count(*) filter (where ${column})`
  return sql`sum(case when ${column} = 1 then 1 else 0 end)`
}

/** JSON field extraction, used by the notification/export filters. */
export function jsonValue(column: SQLWrapper, path: string): SQL {
  if (supportsPostgres) return sql`${column}->>'${path}'`
  return sql`json_extract(${column}, '$.${path}')`
}

/** Upsert conflict target clause for the few raw upserts we still write. */
export function onConflictUpdate(columns: string[]): string {
  if (!supportsPostgres) {
    return `on conflict(${columns.join(', ')}) do update set ${columns
      .map((column) => `${column}=excluded.${column}`)
      .join(', ')}`
  }
  return `on conflict (${columns.join(', ')}) do update set ${columns
    .map((column) => `${column}=excluded.${column}`)
    .join(', ')}`
}

/**
 * Builds the `IN (...)` predicate the tenant filters need. Written as raw SQL
 * because the Drizzle `inArray` helper expands to a different placeholder
 * syntax per driver when the list is dynamic.
 */
export function inList(column: SQLWrapper, values: string[]): SQL {
  if (values.length === 0) return sql`false`
  return sql`${column} in ${values}`
}

/**
 * Case-insensitive containment, for search boxes.
 *
 * The needle is bound as a parameter rather than interpolated: a search term
 * containing `'` would otherwise be a syntax error at best and an injection at
 * worst. `LIKE` wildcards inside the term are escaped so a literal `%` searches
 * for a percent sign.
 */
export function containsInsensitive(column: SQLWrapper, needle: string): SQL {
  const operator = supportsPostgres ? 'ILIKE' : 'LIKE'
  // Escape the LIKE metacharacters so a literal `%` searches for a percent sign.
  const escaped = needle.toLowerCase().replace(/[\\%_]/g, (char) => `\\${char}`)
  // A plain string interpolated into a template becomes an inline literal, so
  // the pattern is bound explicitly as a parameter.
  return sql`lower(${column}) ${sql.raw(operator)} ${new Param(`%${escaped}%`)}`
}

/**
 * Row-level lock hint for claim-style updates. SQLite serialises the whole
 * database anyway, so it degrades to a plain statement there.
 */
export function forUpdateSkipLocked(): SQL | null {
  if (!supportsPostgres) return null
  return sql`FOR UPDATE SKIP LOCKED`
}

/** Human-readable target for migrations and health output. */
export function describeEngine(dialect: Dialect, url: string): string {
  if (dialect === 'sqlite') return `sqlite file (${url.split('/').pop()})`
  try {
    const parsed = new URL(url)
    return `postgres ${parsed.hostname}:${parsed.port || 5432}/${parsed.pathname.slice(1)}`
  } catch {
    return 'postgres'
  }
}
