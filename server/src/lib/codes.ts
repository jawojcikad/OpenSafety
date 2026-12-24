import { like, sql } from 'drizzle-orm'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import { db } from '../db/client'
import { inspections, issues } from '../db/schema'

type CodeTable = SQLiteTable & { code: SQLiteColumn }

/**
 * Human-readable references such as INS-2026-0042 / ACT-2026-0007.
 * Parses everything after `PREFIX-YYYY-` so sequences above 9999 keep
 * incrementing cleanly instead of wrapping at 4 digits.
 */
async function nextCode(table: CodeTable, prefix: string): Promise<string> {
  const year = new Date().getFullYear()
  const lead = `${prefix}-${year}-`
  const startPos = lead.length + 1
  const [row] = await db
    .select({
      maxSeq: sql<number | null>`max(cast(substr(${table.code}, ${sql.raw(String(startPos))}) as integer))`,
    })
    .from(table)
    .where(like(table.code, `${lead}%`))

  return `${lead}${String((row?.maxSeq ?? 0) + 1).padStart(4, '0')}`
}

export const nextInspectionCode = (): Promise<string> => nextCode(inspections, 'INS')
export const nextIssueCode = (): Promise<string> => nextCode(issues, 'ACT')
