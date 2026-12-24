/**
 * Client-side mirror of server/src/lib/score.ts.
 *
 * The server stays the source of truth, but the field UI needs the same rules to
 * render optimistic pass/fail state and progress while offline. Keep the two in
 * sync — they encode the same contract.
 */
import type { Answer, AnswerValue, InspectionSnapshot, SnapshotItem } from './types'
import { translate } from './i18n'

export function judgeItem(item: SnapshotItem, value: AnswerValue, na: boolean): boolean | null {
  if (na) return null

  switch (item.type) {
    case 'yesno':
      return typeof value === 'boolean' ? value : null
    case 'rating':
      return typeof value === 'number' ? value >= (item.minPass ?? 4) : null
    case 'choice':
      if (typeof value !== 'string' || !item.options?.length) return null
      const pass = item.passOptions ?? []
      return pass.length === 0 ? null : pass.includes(value)
    case 'number':
      if (typeof value !== 'number' || item.maxValue == null) return null
      return value <= item.maxValue
    default:
      return null
  }
}

export function isAnswered(item: SnapshotItem, draft: AnswerDraft | undefined): boolean {
  if (!draft) return false
  if (draft.na) return item.allowNa
  const { value } = draft
  if (value === null || value === undefined) return false
  if (Array.isArray(value)) return value.length > 0
  if (item.type === 'text' && String(value).trim() === '') return false
  if (item.type === 'signature' && String(value).trim() === '') return false
  if (item.type === 'date' && String(value).trim() === '') return false
  if (item.type === 'number' && typeof value === 'number' && Number.isNaN(value)) return false
  return true
}

/** The in-memory shape of one answer while the inspector is working. */
export interface AnswerDraft {
  value: AnswerValue
  compliant: boolean | null
  na: boolean
  note: string
  photoIds: string[]
  clientUpdatedAt: string
  saved: boolean
  saving: boolean
  error?: string
  /** Local-only: the server rejected our last write and kept an older value. */
  conflict?: boolean
}

export const emptyDraft = (): AnswerDraft => ({
  value: null,
  compliant: null,
  na: false,
  note: '',
  photoIds: [],
  clientUpdatedAt: new Date().toISOString(),
  saved: true,
  saving: false,
})

export const draftFromAnswer = (answer: Answer): AnswerDraft => ({
  value: answer.value,
  compliant: answer.compliant,
  na: answer.na,
  note: answer.note ?? '',
  photoIds: answer.photoIds ?? [],
  clientUpdatedAt: answer.clientUpdatedAt,
  saved: true,
  saving: false,
})

export interface ChecklistProgress {
  answered: number
  total: number
  requiredMissing: number
  failures: number
  criticalFailures: number
  progress: number
  compliancePct: number | null
}

export function computeProgress(
  snapshot: InspectionSnapshot,
  drafts: Record<string, AnswerDraft>,
): ChecklistProgress {
  let total = 0
  let answered = 0
  let requiredMissing = 0
  let failures = 0
  let criticalFailures = 0
  let score = 0
  let maxScore = 0

  for (const section of snapshot.sections) {
    for (const item of section.items) {
      total += 1
      const draft = drafts[item.id]
      const isAnsweredValue = isAnswered(item, draft)
      if (isAnsweredValue) answered += 1
      else if (item.required) requiredMissing += 1

      if (!isAnsweredValue || !draft || draft.na) continue

      if (draft.compliant === false) {
        failures += 1
        if (item.critical) criticalFailures += 1
      }
      if (item.weight > 0 && draft.compliant !== null) {
        maxScore += item.weight
        if (draft.compliant === true) score += item.weight
      }
    }
  }

  return {
    answered,
    total,
    requiredMissing,
    failures,
    criticalFailures,
    progress: total === 0 ? 0 : Math.round((answered / total) * 100),
    compliancePct: maxScore === 0 ? null : Math.round((score / maxScore) * 1000) / 10,
  }
}

export interface FlatItem {
  item: SnapshotItem
  sectionId: string
  sectionTitle: string
  sectionIndex: number
  indexInSection: number
  index: number
}

export function flatten(snapshot: InspectionSnapshot): FlatItem[] {
  const rows: FlatItem[] = []
  let index = 0
  snapshot.sections.forEach((section, sectionIndex) => {
    section.items.forEach((item, indexInSection) => {
      rows.push({ item, sectionId: section.id, sectionTitle: section.title, sectionIndex, indexInSection, index })
      index += 1
    })
  })
  return rows
}

/** Builds the label a report / corrective action uses for an answer. */
export function answerText(draft: AnswerDraft | undefined, item: SnapshotItem): string {
  if (!draft) return '—'
  if (draft.na) return 'N/A'
  const { value } = draft
  if (value === null || value === undefined) return '—'
  if (Array.isArray(value)) return value.join(', ')
  if (item.type === 'number') return String(value)
  if (item.type === 'yesno') return translate(value ? 'question.yes' : 'question.no')
  if (item.type === 'signature') return translate('format.signedBy', { name: String(value) })
  return String(value)
}
