/**
 * Offline-first data layer.
 *
 * Field devices lose signal constantly, so every checklist answer goes through
 * a local IndexedDB outbox first:
 *
 *   answer → Dexie (durable) → try server → on success mark synced
 *                                  └─ on failure: stays queued, retried later
 *
 * Replays are safe because the API is idempotent (clientId on creation,
 * last-write-wins on answers with the client clock as the tiebreaker).
 */
import Dexie, { type EntityTable } from 'dexie'
import { api, ApiError } from './api'
import { translate } from './i18n'
import { getTenantSlug } from './tenant'
import type { Answer, AnswerValue, Inspection, InspectionSnapshot } from './types'

export interface OutboxEntry {
  /** `${kind}:${url}` — makes a retry of the same logical write idempotent. */
  id: string
  kind: 'create-inspection' | 'answer' | 'submit' | 'create-issue' | 'patch-issue' | 'comment'
  url: string
  method: 'POST' | 'PUT' | 'PATCH'
  body: Record<string, unknown>
  label: string
  createdAt: number
  attempts: number
  lastError?: string
  /** Instance active when the write was queued so replay targets the right org. */
  tenantSlug?: string | null
  /** Local-only entity id, so the UI can show a row before the server has it. */
  entityId?: string
}

export interface CachedInspection {
  id: string
  payload: {
    inspection: Inspection & { snapshot: InspectionSnapshot }
    answers: Answer[]
  }
  cachedAt: number
}

class SafetyDatabase extends Dexie {
  outbox!: EntityTable<OutboxEntry, 'id'>
  inspections!: EntityTable<CachedInspection, 'id'>

  constructor() {
    super('opensafety')
    this.version(1).stores({
      outbox: 'id, kind, createdAt, entityId',
      inspections: 'id, cachedAt',
    })
  }
}

export const db = new SafetyDatabase()

/* ------------------------------------------------------------------ *
 * connectivity
 * ------------------------------------------------------------------ */

type SyncListener = (state: SyncState) => void

export interface SyncState {
  online: boolean
  pending: number
  syncing: boolean
  lastSyncedAt: number | null
  lastError: string | null
}

const listeners = new Set<SyncListener>()
let state: SyncState = { online: navigator.onLine, pending: 0, syncing: false, lastSyncedAt: null, lastError: null }

function setState(patch: Partial<SyncState>): void {
  state = { ...state, ...patch }
  for (const listener of listeners) listener(state)
}

export function subscribeSync(listener: SyncListener): () => void {
  listeners.add(listener)
  void refreshPending()
  return () => listeners.delete(listener)
}

async function refreshPending(): Promise<number> {
  const count = await db.outbox.count()
  setState({ pending: count })
  return count
}

window.addEventListener('online', () => {
  setState({ online: true })
  void flushOutbox()
})
window.addEventListener('offline', () => setState({ online: false }))

/* ------------------------------------------------------------------ *
 * outbox
 * ------------------------------------------------------------------ */

async function enqueue(entry: Omit<OutboxEntry, 'id' | 'createdAt' | 'attempts'> & { id?: string }): Promise<void> {
  // Answer upserts coalesce per question URL so editing the same item offline
  // updates the single queued entry instead of replaying obsolete edits.
  const id =
    entry.id ??
    (entry.kind === 'answer'
      ? `${entry.kind}:${entry.url}`
      : `${entry.kind}:${entry.url}:${JSON.stringify(entry.body).slice(0, 180)}`)
  const tenantSlug = entry.tenantSlug !== undefined ? entry.tenantSlug : getTenantSlug()
  const existing = await db.outbox.get(id)
  if (existing) {
    // Newer local intent wins; the id stays the same so we do not grow the queue.
    await db.outbox.put({ ...existing, ...entry, id, tenantSlug, createdAt: Date.now(), attempts: existing.attempts })
  } else {
    await db.outbox.add({ ...entry, id, tenantSlug, createdAt: Date.now(), attempts: 0 })
  }
  await refreshPending()
  if (navigator.onLine) void flushOutbox()
}

/**
 * Drains the outbox oldest-first. Stops on the first network failure so that
 * ordering is preserved (a submit must not overtake its answers).
 */
let flushing = false
export async function flushOutbox(): Promise<{ sent: number; failed: number }> {
  if (flushing) return { sent: 0, failed: 0 }
  flushing = true
  setState({ syncing: true })

  let sent = 0
  let failed = 0

  try {
    const entries = await db.outbox.orderBy('createdAt').toArray()
    for (const entry of entries) {
      try {
        const headers = entry.tenantSlug ? { 'X-Org-Slug': entry.tenantSlug } : undefined
        await api.send(entry.method, entry.url, entry.body, headers)
      } catch (error) {
        if (error instanceof ApiError && (error.isOffline || error.isAuth)) {
          failed += 1
          setState({ lastError: translate('offline.queued') })
          break
        }
        if (error instanceof ApiError && (error.status === 400 || error.status === 403 || error.status === 404 || error.status === 409)) {
          // Permanent client/conflict failure: drop so it does not wedge the outbox forever.
          await db.outbox.delete(entry.id)
          failed += 1
          continue
        }
        const message = error instanceof Error ? error.message : translate('offline.syncFailed')
        await db.outbox.update(entry.id, { attempts: entry.attempts + 1, lastError: message })
        setState({ lastError: message })
        failed += 1
        continue
      }
      await db.outbox.delete(entry.id)
      sent += 1
      setState({ lastSyncedAt: Date.now(), lastError: null })
    }
  } finally {
    flushing = false
    await refreshPending()
    setState({ syncing: false })
  }

  return { sent, failed }
}

/** Clears cached tenant data on sign-out (important on shared field tablets). */
export async function clearOfflineData(): Promise<void> {
  await Promise.all([db.inspections.clear(), db.outbox.clear()]).catch(() => undefined)
  if ('caches' in window) {
    await window.caches.delete('opensafety-api').catch(() => undefined)
  }
  setState({ pending: 0, lastError: null })
}

/* ------------------------------------------------------------------ *
 * domain helpers
 * ------------------------------------------------------------------ */

export interface AnswerInput {
  value: AnswerValue
  compliant?: boolean | null
  na?: boolean
  note?: string | null
  photoIds?: string[]
  clientUpdatedAt?: string
}

export interface AnswerResult {
  answer: Answer
  conflict: boolean
  progress?: number
  answeredCount?: number
  itemCount?: number
  compliancePct?: number
}

/**
 * Saves one answer. Writes locally first so the UI never waits on the network,
 * then flushes immediately when online.
 */
export async function saveAnswer(
  inspectionId: string,
  itemId: string,
  input: AnswerInput,
): Promise<AnswerResult> {
  const payload: Record<string, unknown> = {
    value: input.value,
    na: input.na ?? false,
    clientUpdatedAt: input.clientUpdatedAt ?? new Date().toISOString(),
  }
  if (input.compliant !== undefined) payload.compliant = input.compliant
  if (input.note !== undefined) payload.note = input.note
  if (input.photoIds !== undefined) payload.photoIds = input.photoIds

  const url = `/api/inspections/${inspectionId}/answers/${itemId}`

  const localAnswer: Answer = {
    id: `local_${itemId}`,
    itemId,
    value: input.value,
    compliant: input.compliant ?? null,
    na: input.na ?? false,
    note: input.note ?? null,
    photoIds: input.photoIds ?? [],
    clientUpdatedAt: payload.clientUpdatedAt as string,
    updatedAt: payload.clientUpdatedAt as string,
  }

  if (!navigator.onLine) {
    await cacheInspectionAnswers(inspectionId, localAnswer)
    await enqueue({ kind: 'answer', url, method: 'PUT', body: payload, label: translate('offline.answerSaved') })
    return { answer: localAnswer, conflict: false }
  }

  try {
    const result = await api.put<AnswerResult & { message?: string }>(url, payload)
    await cacheInspectionAnswers(inspectionId, result.answer)
    return result
  } catch (error) {
    if (error instanceof ApiError && error.isOffline) {
      await cacheInspectionAnswers(inspectionId, localAnswer)
      await enqueue({ kind: 'answer', url, method: 'PUT', body: payload, label: translate('offline.answerQueued') })
      return { answer: localAnswer, conflict: false }
    }
    throw error
  }
}

export async function submitInspection(
  inspectionId: string,
  body: { notes?: string | null; force?: boolean; autoRaise?: boolean },
): Promise<unknown> {
  return api.post(`/api/inspections/${inspectionId}/submit`, body)
}

/** Keeps the offline copy of a running inspection fresh. */
export async function cacheInspection(payload: CachedInspection['payload'], id = payload.inspection.id): Promise<void> {
  const existing = await db.inspections.get(id)
  await db.inspections.put({
    id,
    payload: {
      inspection: payload.inspection,
      answers: mergeAnswers(existing?.payload.answers ?? [], payload.answers),
    },
    cachedAt: Date.now(),
  })
}

async function cacheInspectionAnswers(inspectionId: string, answer: Answer): Promise<void> {
  const cached = await db.inspections.get(inspectionId)
  if (!cached) return
  cached.payload.answers = mergeAnswers(cached.payload.answers, [answer])
  cached.cachedAt = Date.now()
  await db.inspections.put(cached)
}

/** Newest clientUpdatedAt wins for each itemId. */
function mergeAnswers(base: Answer[], incoming: Answer[]): Answer[] {
  const map = new Map(base.map((answer) => [answer.itemId, answer]))
  for (const answer of incoming) {
    const existing = map.get(answer.itemId)
    if (!existing || new Date(answer.clientUpdatedAt) >= new Date(existing.clientUpdatedAt)) {
      map.set(answer.itemId, answer)
    }
  }
  return [...map.values()]
}

export async function getCachedInspection(id: string): Promise<CachedInspection | undefined> {
  return db.inspections.get(id)
}
