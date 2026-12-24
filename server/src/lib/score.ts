import type { AnswerValue, InspectionSnapshot, SnapshotItem } from '../db/schema'

export interface ScoredAnswer {
  itemId: string
  sectionId: string
  sectionTitle: string
  item: SnapshotItem
  value: AnswerValue
  compliant: boolean | null
  na: boolean
  note: string | null
  photoIds: string[] | null
  clientUpdatedAt: Date
  updatedAt: Date
  /** auto | manual — manual answers are not judged. */
  judged: boolean
}

export interface ScoreResult {
  score: number
  maxScore: number
  compliancePct: number
  answeredCount: number
  itemCount: number
  requiredMissing: number
  progress: number
  hasCriticalFail: boolean
  nonCompliantItemIds: string[]
}

/**
 * Determines pass/fail for a single item. Descriptive types (text, date, photo,
 * signature) are never auto-judged — the inspector sets compliance manually.
 */
export function judgeItem(item: SnapshotItem, value: AnswerValue, na: boolean): boolean | null {
  if (na) return null

  switch (item.type) {
    case 'yesno':
      return typeof value === 'boolean' ? value : null
    case 'rating': {
      if (typeof value !== 'number') return null
      return value >= (item.minPass ?? 4)
    }
    case 'choice': {
      if (typeof value !== 'string' || !item.options?.length) return null
      const passOptions = item.passOptions ?? []
      if (passOptions.length === 0) return null
      return passOptions.includes(value)
    }
    case 'number': {
      if (typeof value !== 'number') return null
      if (item.maxValue == null) return null
      return value <= item.maxValue
    }
    default:
      return null
  }
}

export function isAnswered(item: SnapshotItem, answer: ScoredAnswer | undefined): boolean {
  if (!answer) return false
  if (answer.na) return item.allowNa
  if (answer.value === null || answer.value === undefined) return false
  if (Array.isArray(answer.value)) return answer.value.length > 0
  if (item.type === 'text' && String(answer.value).trim() === '') return false
  return true
}

export function computeScore(
  snapshot: InspectionSnapshot,
  answerRows: ScoredAnswer[],
): ScoreResult {
  const byItem = new Map(answerRows.map((answer) => [answer.itemId, answer]))

  let itemCount = 0
  let answeredCount = 0
  let requiredMissing = 0
  let score = 0
  let maxScore = 0
  let hasCriticalFail = false
  const nonCompliantItemIds: string[] = []

  for (const section of snapshot.sections) {
    for (const item of section.items) {
      itemCount += 1
      const answer = byItem.get(item.id)
      const answered = isAnswered(item, answer)
      if (answered) answeredCount += 1
      else if (item.required) requiredMissing += 1

      if (!answered || !answer || answer.na) continue

      const compliant = answer.compliant
      if (compliant === false) {
        nonCompliantItemIds.push(item.id)
        if (item.critical) hasCriticalFail = true
      }

      // Only judged answers (compliant === true | false) contribute to the
      // weighted compliance denominator; descriptive fields (text, date, photo,
      // signature) with compliant === null must not penalize the score.
      if (item.weight > 0 && compliant !== null) {
        maxScore += item.weight
        if (compliant === true) score += item.weight
      }
    }
  }

  const compliancePct =
    maxScore === 0 ? (hasCriticalFail ? 0 : 100) : Math.round((score / maxScore) * 1000) / 10

  return {
    score,
    maxScore,
    compliancePct,
    answeredCount,
    itemCount,
    requiredMissing,
    progress: itemCount === 0 ? 0 : Math.round((answeredCount / itemCount) * 100),
    hasCriticalFail,
    nonCompliantItemIds,
  }
}

/** Severity hint for auto-raised corrective actions. */
export function severityForItem(item: SnapshotItem, compliancePct: number) {
  if (item.critical) return 'critical' as const
  if (compliancePct < 50) return 'high' as const
  if (compliancePct < 80) return 'medium' as const
  return 'low' as const
}
