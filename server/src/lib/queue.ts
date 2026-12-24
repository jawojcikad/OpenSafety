import { and, eq, inArray, lte, sql } from 'drizzle-orm'
import { db, driver } from '../db/client'
import { jobs, type JobKind } from '../db/schema'
import { newId } from './ids'

export interface JobRow {
  id: string
  orgId: string | null
  kind: string
  payload: Record<string, unknown>
  status: string
  attempts: number
  maxAttempts: number
  result: Record<string, unknown> | null
  lastError: string | null
}

/**
 * One queue for every deferred concern: webhook delivery, email, exports,
 * retention purges, recurring inspections, session pruning.
 *
 * Claiming is a single UPDATE ... WHERE id = (SELECT ... LIMIT 1) with a
 * RETURNING clause, which is atomic on both SQLite and PostgreSQL. That is
 * what lets several workers share a queue without handing out the same job.
 */
export async function enqueueJob(input: {
  kind: JobKind
  orgId?: string | null
  payload?: Record<string, unknown>
  runAt?: Date
  priority?: number
  maxAttempts?: number
  /** Collapses repeats of the same logical job within a window. */
  dedupeKey?: string | null
}): Promise<string> {
  if (input.dedupeKey) {
    const [existing] = await db
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          eq(jobs.dedupeKey, input.dedupeKey),
          inArray(jobs.status, ['pending', 'running']),
        ),
      )
      .limit(1)
    if (existing) return existing.id
  }

  const id = newId('job')
  await db.insert(jobs).values({
    id,
    orgId: input.orgId ?? null,
    kind: input.kind,
    payload: input.payload ?? {},
    status: 'pending',
    priority: input.priority ?? 100,
    runAt: input.runAt ?? new Date(),
    attempts: 0,
    maxAttempts: input.maxAttempts ?? 5,
    dedupeKey: input.dedupeKey ?? null,
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  return id
}

/**
 * Atomically takes the next due job, or null when the queue is empty.
 *
 * Uses `FOR UPDATE SKIP LOCKED` on PostgreSQL so concurrent workers never block
 * each other, and an atomic `UPDATE ... WHERE id = (SELECT ... LIMIT 1) RETURNING *`
 * on SQLite. Uses Drizzle's typed `lte(jobs.runAt, now)` so timestamp units
 * (seconds on SQLite, timestamptz on PostgreSQL) match on both engines.
 */
export async function claimJob(workerId: string): Promise<JobRow | null> {
  const now = new Date()
  const staleBefore = new Date(now.getTime() - 10 * 60_000)

  // Recover jobs whose worker crashed *before* claiming so a lone stale job
  // does not sit stuck forever when no new jobs arrive.
  await db
    .update(jobs)
    .set({ status: 'pending', lockedBy: null, lockedAt: null, updatedAt: now })
    .where(and(eq(jobs.status, 'running'), lte(jobs.lockedAt, staleBefore)))

  const lockClause = driver === 'postgres' ? sql` for update skip locked` : sql``
  const dueThreshold = driver === 'postgres' ? now : Math.floor(now.getTime() / 1000)

  const rows = await db
    .update(jobs)
    .set({ status: 'running', lockedBy: workerId, lockedAt: now, updatedAt: now })
    .where(
      sql`${jobs.id} = (
        select id from jobs
        where status = 'pending' and run_at <= ${dueThreshold}
        order by priority asc, run_at asc
        limit 1${lockClause}
      )`,
    )
    .returning()

  return (rows[0] as JobRow | undefined) ?? null
}

export async function completeJob(id: string, result?: Record<string, unknown>): Promise<void> {
  await db
    .update(jobs)
    .set({ status: 'done', result: result ?? null, lastError: null, updatedAt: new Date() })
    .where(eq(jobs.id, id))
}

/** Exponential backoff; the job dies after `maxAttempts`. */
export async function failJob(id: string, error: unknown, attempts: number, maxAttempts: number): Promise<void> {
  const message = error instanceof Error ? error.message : String(error)
  const dead = attempts >= maxAttempts
  await db
    .update(jobs)
    .set({
      status: dead ? 'failed' : 'pending',
      attempts,
      lastError: message.slice(0, 1000),
      runAt: dead ? new Date() : new Date(Date.now() + Math.min(300, 2 ** attempts) * 1000),
      lockedBy: null,
      lockedAt: null,
      updatedAt: new Date(),
    })
    .where(eq(jobs.id, id))
}

export async function queueDepth(): Promise<{ pending: number; running: number; failed: number }> {
  const rows = await db
    .select({ status: jobs.status, total: sql<number>`count(*)` })
    .from(jobs)
    .groupBy(jobs.status)
  const byStatus = new Map(rows.map((row) => [row.status, row.total]))
  return {
    pending: byStatus.get('pending') ?? 0,
    running: byStatus.get('running') ?? 0,
    failed: byStatus.get('failed') ?? 0,
  }
}

export async function recentJobs(limit = 20, orgId?: string): Promise<JobRow[]> {
  return db
    .select()
    .from(jobs)
    .where(orgId ? eq(jobs.orgId, orgId) : undefined)
    .orderBy(sql`${jobs.createdAt} desc`)
    .limit(limit)
}

/* ------------------------------------------------------------------ *
 * Typed enqueue helpers used across the app
 * ------------------------------------------------------------------ */

export const queueExportJob = (input: {
  orgId: string
  requestedBy: string
  include: string[]
  format: string
}): Promise<string> =>
  enqueueJob({
    kind: 'export.instance',
    orgId: input.orgId,
    payload: { ...input, include: input.include, format: input.format },
    priority: 50,
    maxAttempts: 2,
  })

export const queueWebhookDelivery = (input: {
  orgId: string
  webhookId: string
  deliveryId: string
}): Promise<string> =>
  enqueueJob({
    kind: 'webhook.deliver',
    orgId: input.orgId,
    payload: input,
    priority: 20,
    maxAttempts: 6,
    dedupeKey: `webhook:${input.deliveryId}`,
  })

export const queueEmail = (input: {
  orgId: string
  to: string
  template: string
  variables: Record<string, unknown>
}): Promise<string> =>
  enqueueJob({
    kind: 'email.send',
    orgId: input.orgId,
    payload: input,
    priority: 30,
  })

export const queueScheduleTick = (orgId: string | null = null): Promise<string> =>
  enqueueJob({
    kind: 'schedules.materialise',
    orgId,
    payload: {},
    priority: 10,
    maxAttempts: 3,
    dedupeKey: `schedules:${orgId ?? 'all'}:${Math.floor(Date.now() / 60_000)}`,
  })

export const queueRetentionSweep = (): Promise<string> =>
  enqueueJob({
    kind: 'retention.sweep',
    orgId: null,
    payload: {},
    priority: 90,
    dedupeKey: `retention:${new Date().toISOString().slice(0, 13)}`,
  })

export const queuePurgeOrg = (orgId: string, runAt?: Date): Promise<string> =>
  enqueueJob({ kind: 'org.purge', orgId, payload: {}, priority: 1, maxAttempts: 1, runAt })
