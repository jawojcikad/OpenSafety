import { like, sql } from 'drizzle-orm'
import { rightOf } from '../db/dialect'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import { db } from '../db/client'
import { inspections, issues } from '../db/schema'

type CodeTable = SQLiteTable & { code: SQLiteColumn }

/**
 * Human-readable references such as INS-2026-0042 / ACT-2026-0007.
 * Reads the highest suffix already used for the current year, so deleting a
 * row never causes a collision. The unique index remains the final guard.
 */
async function nextCode(table: CodeTable, prefix: string): Promise<string> {
  const year = new Date().getFullYear()
  const [row] = await db
    .select({
      maxSeq: sql<number | null>`max(cast(${rightOf(table.code, 4)} as integer))`,
    })
    .from(table)
    .where(like(table.code, `${prefix}-${year}-%`))

  return `${prefix}-${year}-${String((row?.maxSeq ?? 0) + 1).padStart(4, '0')}`
}

export const nextInspectionCode = (): Promise<string> => nextCode(inspections, 'INS')
export const nextIssueCode = (): Promise<string> => nextCode(issues, 'ACT')
