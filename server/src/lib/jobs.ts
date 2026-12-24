import { createHmac } from 'node:crypto'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { and, eq, inArray, isNotNull, lt, or } from 'drizzle-orm'
import { db } from '../db/client'
import { assertUsableUrl } from './url-guard'
import { decryptSecret } from './secrets'
import {
  answers,
  apiTokens,
  auditLog,
  comments,
  inspections,
  issues,
  memberships,
  mfaFactors,
  organizations,
  roles,
  schedules,
  sessions,
  sites,
  ssoConnections,
  templates,
  uploads,
  users,
  webhookDeliveries,
  webhooks,
} from '../db/schema'
import { env } from '../env'
import { CHAIN_SEED, CHAIN_VERSION, chainHash, reanchorChain, recordSync } from './audit'
import { extensionForMime } from '../routes/uploads'
import { failJob, type JobRow } from './queue'
import { loadTemplateSnapshot } from '../routes/templates'
import { nextInspectionCode } from './codes'
import { newId } from './ids'
import { computeScore, judgeItem } from './score'
import { queueEmail } from './queue'

export const EXPORT_DIR = join(env.uploadDir, '..', 'exports')

/* ------------------------------------------------------------------ *
 * Instance export
 * ------------------------------------------------------------------ */

async function exportInstance(job: JobRow): Promise<Record<string, unknown>> {
  const orgId = job.orgId!
  const include = (job.payload.include as string[]) ?? ['sites', 'templates', 'inspections', 'issues', 'audit']
  const format = (job.payload.format as string) ?? 'json'

  const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1)
  const orgMembers = await db
    .select({ membership: memberships, user: users })
    .from(memberships)
    .innerJoin(users, eq(memberships.userId, users.id))
    .where(eq(memberships.orgId, orgId))

  const bundle: Record<string, unknown> = {
    exportedAt: new Date().toISOString(),
    generator: 'OpenSafety 1.0',
    instance: org
      ? {
          id: org.id,
          name: org.name,
          slug: org.slug,
          plan: org.plan,
          dataRegion: org.dataRegion,
          locale: org.defaultLocale,
          timezone: org.defaultTimezone,
          settings: org.settings,
          branding: org.branding,
        }
      : null,
    members: orgMembers.map((entry) => ({
      email: entry.user.email,
      name: entry.user.name,
      role: entry.membership.role,
      status: entry.membership.status,
      createdAt: entry.membership.createdAt.toISOString(),
    })),
  }

  if (include.includes('sites')) {
    bundle.sites = await db.select().from(sites).where(eq(sites.orgId, orgId))
  }
  if (include.includes('templates')) {
    bundle.templates = await db.select().from(templates).where(eq(templates.orgId, orgId))
  }
  if (include.includes('inspections')) {
    bundle.inspections = await db
      .select()
      .from(inspections)
      .where(eq(inspections.orgId, orgId))
      .orderBy(inspections.startedAt)
    const ids = (bundle.inspections as { id: string }[]).map((row) => row.id)
    bundle.answers = ids.length
      ? await db.select().from(answers).where(inArray(answers.inspectionId, ids))
      : []
  }
  if (include.includes('issues')) {
    bundle.issues = await db.select().from(issues).where(eq(issues.orgId, orgId))
    const issueIds = (bundle.issues as { id: string }[]).map((row) => row.id)
    bundle.comments = issueIds.length
      ? await db.select().from(comments).where(inArray(comments.issueId, issueIds))
      : []
  }
  if (include.includes('audit')) {
    bundle.audit = await db.select().from(auditLog).where(eq(auditLog.orgId, orgId))
  }
  if (include.includes('attachments')) {
    const files = await db.select().from(uploads).where(eq(uploads.orgId, orgId))
    bundle.attachments = files.map((file) => ({
      id: file.id,
      filename: file.filename,
      mime: file.mime,
      size: file.size,
      createdAt: file.createdAt.toISOString(),
    }))
  }

  await mkdir(EXPORT_DIR, { recursive: true })
  const target = join(EXPORT_DIR, `${orgId}-${job.id}.${format === 'ndjson' ? 'ndjson' : 'json'}`)

  if (format === 'ndjson') {
    const lines = Object.entries(bundle).flatMap(([collection, value]) =>
      Array.isArray(value)
        ? value.map((entry) => JSON.stringify({ collection, entry }))
        : [JSON.stringify({ collection, entry: value })],
    )
    await writeFile(target, lines.join('\n'), 'utf8')
  } else {
    await writeFile(target, JSON.stringify(bundle, null, 2), 'utf8')
  }

  const auditEntries = Array.isArray(bundle.audit) ? bundle.audit.length : 0
  return {
    path: target,
    bytes: (await readFile(target)).byteLength,
    counts: {
      sites: Array.isArray(bundle.sites) ? bundle.sites.length : 0,
      templates: Array.isArray(bundle.templates) ? bundle.templates.length : 0,
      inspections: Array.isArray(bundle.inspections) ? bundle.inspections.length : 0,
      answers: Array.isArray(bundle.answers) ? bundle.answers.length : 0,
      issues: Array.isArray(bundle.issues) ? bundle.issues.length : 0,
      comments: Array.isArray(bundle.comments) ? bundle.comments.length : 0,
      audit: auditEntries,
    },
  }
}

/* ------------------------------------------------------------------ *
 * Webhook delivery (signed, with retry)
 * ------------------------------------------------------------------ */

const WEBHOOK_EVENTS = [
  'inspection.submitted',
  'inspection.started',
  'issue.created',
  'issue.updated',
  'issue.verified',
  'issue.overdue',
  'action.assigned',
  'user.invited',
  'member.added',
  'org.updated',
] as const

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]
export { WEBHOOK_EVENTS }

function sign(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')
}

async function deliverWebhook(job: JobRow): Promise<Record<string, unknown>> {
  const deliveryId = job.payload.deliveryId as string
  const webhookId = job.payload.webhookId as string

  const { webhookDeliveries, webhooks } = await import('../db/schema')
  const [delivery] = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, deliveryId)).limit(1)
  if (!delivery) return { skipped: 'delivery missing' }
  const [hook] = await db.select().from(webhooks).where(eq(webhooks.id, webhookId)).limit(1)
  if (!hook || !hook.enabled) return { skipped: 'endpoint disabled' }

  const body = JSON.stringify({
    id: delivery.id,
    event: delivery.event,
    orgId: delivery.orgId,
    occurredAt: delivery.createdAt.toISOString(),
    attempt: delivery.attempts + 1,
    data: delivery.payload,
  })
  const timestamp = Math.floor(Date.now() / 1000)
  const signature = sign(decryptSecret(hook.secret), timestamp, body)

  // Re-checked at delivery, not just at registration. A hostname that resolved
  // publicly when the endpoint was saved can point somewhere else minutes later,
  // and the response body is readable by any member of the instance — so this is
  // a read primitive, not a blind one.
  try {
    await assertUsableUrl(hook.url)
  } catch {
    await db
      .update(webhookDeliveries)
      .set({ status: 'dead', responseBody: 'refused by the SSRF guard: not a public address' })
      .where(eq(webhookDeliveries.id, delivery.id))
    return { skipped: 'endpoint refused by the SSRF guard' }
  }

  const backoff = hook.backoffSeconds ?? [30, 120, 600, 3600]
  const attempts = delivery.attempts + 1

  let response: Response
  try {
    response = await fetch(hook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'OpenSafety-Webhook/1.0',
        'X-OpenSafety-Event': delivery.event,
        'X-OpenSafety-Delivery': delivery.id,
        'X-OpenSafety-Timestamp': String(timestamp),
        'X-OpenSafety-Signature': `sha256=${signature}`,
      },
      body,
      // Do not follow 3xx redirects: a public host redirecting to 169.254.169.254
      // would bypass the SSRF check above.
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'network error'
    await db
      .update(webhookDeliveries)
      .set({
        status: attempts >= backoff.length + 1 ? 'dead' : 'pending',
        attempts,
        responseStatus: null,
        responseBody: message.slice(0, 2000),
        nextAttemptAt: attempts >= backoff.length + 1 ? null : new Date(Date.now() + (backoff[attempts - 1] ?? 3600) * 1000),
      })
      .where(eq(webhookDeliveries.id, deliveryId))
    await db
      .update(webhooks)
      .set({ lastDeliveryAt: new Date(), lastStatus: 0 })
      .where(eq(webhooks.id, webhookId))
    throw error
  }

  const responseBody = (await response.text().catch(() => '')).slice(0, 2000)
  const success = response.ok

  await db
    .update(webhookDeliveries)
    .set({
      status: success ? 'delivered' : attempts >= backoff.length + 1 ? 'dead' : 'pending',
      attempts,
      responseStatus: response.status,
      responseBody,
      deliveredAt: success ? new Date() : null,
      nextAttemptAt: success ? null : new Date(Date.now() + (backoff[attempts - 1] ?? 3600) * 1000),
    })
    .where(eq(webhookDeliveries.id, deliveryId))

  await db
    .update(webhooks)
    .set({ lastDeliveryAt: new Date(), lastStatus: response.status })
    .where(eq(webhooks.id, webhookId))

  if (!success) throw new Error(`HTTP ${response.status}: ${responseBody.slice(0, 200)}`)

  return { status: response.status, attempts }
}

/* ------------------------------------------------------------------ *
 * Email (pluggable transport; logs by default)
 * ------------------------------------------------------------------ */

async function sendEmail(job: JobRow): Promise<Record<string, unknown>> {
  const to = job.payload.to as string
  const template = job.payload.template as string
  const variables = (job.payload.variables as Record<string, unknown>) ?? {}

  // A real deployment plugs in SMTP/SES/Postmark here; the interface is the
  // queue payload, so swapping transports does not touch the callers.
  if (env.smtpUrl) {
    const response = await fetch(env.smtpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.smtpToken ?? ''}` },
      body: JSON.stringify({ to, template, variables }),
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error(`SMTP gateway returned ${response.status}`)
    return { delivered: true, transport: 'smtp' }
  }

  console.log(`[email:preview] → ${to} · ${template}`, variables)
  return { delivered: true, transport: 'preview' }
}

/* ------------------------------------------------------------------ *
 * Recurring inspections
 * ------------------------------------------------------------------ */

function nextOccurrence(schedule: typeof schedules.$inferSelect, from: Date): Date {
  // Small RFC 5545 subset: FREQ=DAILY|WEEKLY|MONTHLY, INTERVAL, BYDAY.
  const parts: Record<string, string> = {}
  for (const part of schedule.rrule.split(';')) {
    const [key, value] = part.split('=')
    if (key && value) parts[key.trim().toUpperCase()] = value
  }
  const interval = Number(parts.INTERVAL ?? 1) || 1
  const freq = (parts.FREQ ?? 'WEEKLY').toUpperCase()
  const byDay = parts.BYDAY?.split(',') ?? []
  const next = new Date(from)

  if (freq === 'DAILY') {
    next.setDate(next.getDate() + interval)
  } else if (freq === 'MONTHLY') {
    next.setMonth(next.getMonth() + interval)
  } else {
    // Weekly, honouring BYDAY when present.
    const dayMap: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }
    const days = (byDay.length ? byDay : ['MO']).map((day) => dayMap[day.trim().toUpperCase()] ?? 1)
    let added = 0
    do {
      next.setDate(next.getDate() + 1)
      added += 1
      if (added > 14) break
    } while (!days.includes(next.getDay()))
    if (interval > 1) next.setDate(next.getDate() + 7 * (interval - 1))
  }

  // Keep the original time of day.
  const anchor = new Date(schedule.startAt)
  next.setHours(anchor.getHours(), anchor.getMinutes(), 0, 0)
  return next > from ? next : new Date(from.getTime() + 86_400_000)
}

async function materialiseSchedules(job: JobRow): Promise<Record<string, unknown>> {
  const now = new Date()
  const due = await db
    .select({ schedule: schedules })
    .from(schedules)
    .innerJoin(organizations, eq(schedules.orgId, organizations.id))
    .where(
      and(
        eq(schedules.active, true),
        eq(organizations.status, 'active'),
        job.orgId ? eq(schedules.orgId, job.orgId) : undefined,
      ),
    )

  const ready = due.map((row) => row.schedule).filter((schedule) => schedule.nextRunAt.getTime() <= now.getTime())
  const created: string[] = []

  for (const schedule of ready) {
    try {
      // Scoped: the schedule's own instance is the last line of defence, so a
      // corrupted schedule row can never pull another tenant's template.
      const snapshot = await loadTemplateSnapshot(schedule.templateId, schedule.orgId)
      const inspectorId = schedule.assigneeId ?? schedule.createdBy
      if (!inspectorId) {
        throw new Error(`Schedule "${schedule.name}" has neither an assignee nor a creator`)
      }
      const id = newId('ins')
      const code = await nextInspectionCode()
      await db.insert(inspections).values({
        id,
        code,
        title: `${snapshot.templateName} — scheduled`,
        templateId: snapshot.templateId,
        templateVersion: snapshot.templateVersion,
        siteId: schedule.siteId,
        inspectorId,
        assigneeId: schedule.assigneeId,
        status: 'draft',
        snapshot,
        progress: 0,
        answeredCount: 0,
        itemCount: snapshot.sections.reduce((total, section) => total + section.items.length, 0),
        score: null,
        maxScore: null,
        compliancePct: null,
        hasCriticalFail: false,
        notes: `Materialised by schedule “${schedule.name}”.`,
        scheduledFor: schedule.nextRunAt,
        startedAt: now,
        submittedAt: null,
        closedAt: null,
        durationSec: null,
        clientId: null,
        orgId: schedule.orgId,
        createdAt: now,
        updatedAt: now,
      })

      await db
        .update(schedules)
        .set({
          lastRunAt: now,
          lastInspectionId: id,
          nextRunAt: nextOccurrence(schedule, now),
          updatedAt: now,
        })
        .where(eq(schedules.id, schedule.id))

      await recordSync({
        actorName: 'Scheduler',
        orgId: schedule.orgId,
        action: 'inspection.scheduled',
        entity: 'inspection',
        entityId: id,
        summary: `Schedule “${schedule.name}” created ${code}`,
        meta: { scheduleId: schedule.id },
      })

      created.push(code)
    } catch (error) {
      // Advance `nextRunAt` without permanently disabling the schedule so a
      // transient database hiccup does not silently silence recurring checks.
      await db
        .update(schedules)
        .set({ nextRunAt: nextOccurrence(schedule, now), updatedAt: now })
        .where(eq(schedules.id, schedule.id))
      console.error(`[schedule] ${schedule.name} failed:`, error)
    }
  }

  return { due: ready.length, created }
}

/* ------------------------------------------------------------------ *
 * Retention & housekeeping
 * ------------------------------------------------------------------ */

async function retentionSweep(): Promise<Record<string, unknown>> {
  const orgs = await db.select().from(organizations)
  let purged = 0
  const skipped: string[] = []

  for (const org of orgs) {
    const retentionDays = (org.settings as { retentionDays?: number } | null)?.retentionDays ?? 0
    if (!retentionDays || org.status !== 'active') {
      if (!retentionDays) skipped.push(org.slug)
      continue
    }
    const cutoff = new Date(Date.now() - retentionDays * 86_400_000)
    const removed = await db
      .delete(inspections)
      .where(and(eq(inspections.orgId, org.id), lt(inspections.submittedAt, cutoff)))
      .returning({ id: inspections.id })
    purged += removed.length
    if (removed.length > 0) {
      await recordSync({
        actorName: 'Retention',
        orgId: org.id,
        action: 'retention.purged',
        entity: 'inspection',
        entityId: org.id,
        summary: `Retention removed ${removed.length} inspection(s) older than ${retentionDays} days`,
      })
    }
  }

  return { purged, skipped }
}

async function purgeOrg(job: JobRow): Promise<Record<string, unknown>> {
  const orgId = job.orgId!
  const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId)).limit(1)
  if (!org) return { skipped: 'instance missing' }
  if (org.status !== 'purging' || !org.purgeScheduledAt) {
    return { skipped: 'purge cancelled or instance not purging', status: org.status }
  }

  const purgeAt = org.purgeScheduledAt
  if (purgeAt.getTime() > Date.now()) {
    return { deferred: true, purgeAt: purgeAt.toISOString() }
  }

  const counts: Record<string, number> = {}
  // Capture upload paths before deleting rows so orphaned blobs are removed too.
  const uploadRows = await db
    .select({ id: uploads.id, mime: uploads.mime })
    .from(uploads)
    .where(eq(uploads.orgId, orgId))

  // Order matters: children before parents, since FKs are enforced.
  counts.comments = (await db.delete(comments).where(eq(comments.orgId, orgId)).returning({ id: comments.id })).length
  counts.issues = (await db.delete(issues).where(eq(issues.orgId, orgId)).returning({ id: issues.id })).length
  counts.answers = (
    await db
      .delete(answers)
      .where(inArray(answers.inspectionId, db.select({ id: inspections.id }).from(inspections).where(eq(inspections.orgId, orgId))))
      .returning({ id: answers.id })
  ).length
  counts.inspections = (await db.delete(inspections).where(eq(inspections.orgId, orgId)).returning({ id: inspections.id })).length
  counts.schedules = (await db.delete(schedules).where(eq(schedules.orgId, orgId)).returning({ id: schedules.id })).length
  counts.templates = (await db.delete(templates).where(eq(templates.orgId, orgId)).returning({ id: templates.id })).length
  counts.sites = (await db.delete(sites).where(eq(sites.orgId, orgId)).returning({ id: sites.id })).length
  counts.uploads = (await db.delete(uploads).where(eq(uploads.orgId, orgId)).returning({ id: uploads.id })).length
  counts.webhookDeliveries = (await db.delete(webhookDeliveries).where(eq(webhookDeliveries.orgId, orgId)).returning({ id: webhookDeliveries.id })).length
  counts.webhooks = (await db.delete(webhooks).where(eq(webhooks.orgId, orgId)).returning({ id: webhooks.id })).length
  counts.apiTokens = (await db.delete(apiTokens).where(eq(apiTokens.orgId, orgId)).returning({ id: apiTokens.id })).length
  counts.ssoConnections = (await db.delete(ssoConnections).where(eq(ssoConnections.orgId, orgId)).returning({ id: ssoConnections.id })).length
  counts.mfaFactors = (await db.delete(mfaFactors).where(eq(mfaFactors.orgId, orgId)).returning({ id: mfaFactors.id })).length
  counts.memberships = (await db.delete(memberships).where(eq(memberships.orgId, orgId)).returning({ id: memberships.id })).length
  counts.roles = (await db.delete(roles).where(eq(roles.orgId, orgId)).returning({ id: roles.id })).length
  counts.sessions = (await db.delete(sessions).where(eq(sessions.orgId, orgId)).returning({ id: sessions.id })).length

  for (const file of uploadRows) {
    const ext = extensionForMime(file.mime)
    const path = join(env.uploadDir, file.id.slice(4, 8), `${file.id}${ext ? `.${ext}` : ''}`)
    await unlink(path).catch(() => undefined)
  }

  await db.update(organizations).set({ status: 'closed', purgedAt: new Date(), updatedAt: new Date() }).where(eq(organizations.id, orgId))

  return { purged: true, counts, slug: org.slug }
}

async function backfillAuditChain(job: JobRow): Promise<Record<string, unknown>> {
  const orgId = job.orgId ?? null
  const { asc } = await import('drizzle-orm')

  if (job.payload.force === true) {
    return { reanchored: await reanchorChain(orgId) }
  }

  const rows = await db.select().from(auditLog).orderBy(asc(auditLog.seq)).limit(50_000)
  const lastByOrg = new Map<string, string>()

  for (const row of rows) {
    if (row.hash) {
      lastByOrg.set(row.orgId ?? '', row.hash)
      continue
    }
    const prev = lastByOrg.get(row.orgId ?? '') ?? CHAIN_SEED
    const hash = chainHash(row, prev, CHAIN_VERSION)
    await db
      .update(auditLog)
      .set({ prevHash: prev, hash, chainVersion: CHAIN_VERSION })
      .where(eq(auditLog.id, row.id))
    lastByOrg.set(row.orgId ?? '', hash)
  }

  return { processed: rows.length, chains: lastByOrg.size }
}

/* ------------------------------------------------------------------ *
 * Dispatcher
 * ------------------------------------------------------------------ */

const HANDLERS: Record<string, (job: JobRow) => Promise<Record<string, unknown>>> = {
  'export.instance': exportInstance,
  'webhook.deliver': deliverWebhook,
  'email.send': sendEmail,
  'schedules.materialise': materialiseSchedules,
  'retention.sweep': retentionSweep,
  'org.purge': purgeOrg,
  'audit.chain_backfill': backfillAuditChain,
  'session.prune': async () => {
    const cutoff = new Date(Date.now() - 7 * 86_400_000)
    const removed = await db
      .delete(sessions)
      .where(and(lt(sessions.expiresAt, cutoff), or(isNotNull(sessions.revokedAt), lt(sessions.createdAt, cutoff))))
      .returning({ id: sessions.id })
    return { removed: removed.length }
  },
}

export { HANDLERS, failJob, computeScore, judgeItem, queueEmail }
