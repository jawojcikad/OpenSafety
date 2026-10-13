import { and, eq } from 'drizzle-orm'
import { db } from '../db/client'
import { answers, inspections, issues, type AnswerValue, type InspectionSnapshot, type SnapshotItem } from '../db/schema'
import type { InspectionRow } from './serialize'
import { notFound } from './errors'
import { newId } from './ids'
import { computeScore, judgeItem, type ScoreResult, type ScoredAnswer } from './score'
import { nextIssueCode } from './codes'

export async function getInspectionOrThrow(id: string): Promise<InspectionRow> {
  const [row] = await db.select().from(inspections).where(eq(inspections.id, id)).limit(1)
  if (!row) throw notFound('Inspection not found')
  return row
}

export function flattenItems(snapshot: InspectionSnapshot): { item: SnapshotItem; sectionId: string; sectionTitle: string }[] {
  return snapshot.sections.flatMap((section) =>
    section.items.map((item) => ({ item, sectionId: section.id, sectionTitle: section.title })),
  )
}

export function findItem(snapshot: InspectionSnapshot, itemId: string) {
  for (const section of snapshot.sections) {
    const item = section.items.find((candidate) => candidate.id === itemId)
    if (item) return { item, section }
  }
  return null
}

/** Recomputes score/progress and persists them on the inspection row. */
export async function recalculate(inspection: InspectionRow): Promise<ScoreResult> {
  const rows = await db.select().from(answers).where(eq(answers.inspectionId, inspection.id))
  const answerMap = new Map(rows.map((row) => [row.itemId, row]))

  const scored: ScoredAnswer[] = []
  for (const { item, sectionId, sectionTitle } of flattenItems(inspection.snapshot)) {
    const row = answerMap.get(item.id)
    if (!row) continue
    scored.push({
      itemId: item.id,
      sectionId,
      sectionTitle,
      item,
      value: row.value,
      compliant: row.compliant,
      na: row.na,
      note: row.note,
      photoIds: row.photoIds ?? null,
      clientUpdatedAt: row.clientUpdatedAt,
      updatedAt: row.updatedAt,
      judged: row.compliant !== null,
    })
  }

  const result = computeScore(inspection.snapshot, scored)

  await db
    .update(inspections)
    .set({
      score: result.maxScore === 0 ? null : result.score,
      maxScore: result.maxScore === 0 ? null : result.maxScore,
      compliancePct: result.compliancePct,
      progress: result.progress,
      answeredCount: result.answeredCount,
      itemCount: result.itemCount,
      hasCriticalFail: result.hasCriticalFail,
      updatedAt: new Date(),
    })
    .where(eq(inspections.id, inspection.id))

  return result
}

const DUE_DAYS: Record<string, number> = { critical: 1, high: 3, medium: 7, low: 14 }

/**
 * Turning a submitted inspection into work: every non-compliant answer becomes
 * a corrective action, deduplicated per (inspection, item).
 */
export async function autoRaiseIssues(
  inspection: InspectionRow,
  actor: { id: string; name: string },
  result: ScoreResult,
): Promise<string[]> {
  const rows = await db.select().from(answers).where(eq(answers.inspectionId, inspection.id))
  const answerMap = new Map(rows.map((row) => [row.itemId, row]))

  const failures = flattenItems(inspection.snapshot).filter(({ item }) => {
    const row = answerMap.get(item.id)
    if (!row || row.na) return false
    return row.compliant === false
  })

  const created: string[] = []
  for (const { item } of failures) {
    const answer = answerMap.get(item.id)!
    const [existing] = await db
      .select({ id: issues.id })
      .from(issues)
      .where(and(eq(issues.inspectionId, inspection.id), eq(issues.itemId, item.id)))
      .limit(1)
    if (existing) continue

    const severity = item.critical ? 'critical' : result.compliancePct < 50 ? 'high' : result.compliancePct < 80 ? 'medium' : 'low'
    const id = newId('iss')
    const now = new Date()

    await db.insert(issues).values({
      id,
      code: await nextIssueCode(),
      title: item.prompt.slice(0, 180),
      description: `Raised automatically from ${inspection.code} — “${item.prompt}”.`,
      severity,
      status: 'open',
      category: inspection.snapshot.category,
      orgId: inspection.orgId,
      siteId: inspection.siteId,
      inspectionId: inspection.id,
      answerId: answer.id,
      itemId: item.id,
      prompt: item.prompt,
      photoIds: answer.photoIds ?? [],
      assigneeId: inspection.assigneeId,
      dueDate: new Date(now.getTime() + (DUE_DAYS[severity] ?? 7) * 86_400_000),
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    })

    created.push(id)
  }

  return created
}

export const valueAsText = (value: AnswerValue): string => {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.join(', ')
  return String(value)
}

export { judgeItem }
