import { Hono } from 'hono'
import type { Context } from 'hono'
import { z } from 'zod'
import { and, asc, count, eq } from 'drizzle-orm'
import { db } from '../db/client'
import { inspections, schedules, sites, templates } from '../db/schema'
import { badRequest, conflict, notFound, validate } from '../lib/errors'
import { recordSync } from '../lib/audit'
import { newId } from '../lib/ids'
import { intParam } from '../lib/request'
import { nextInspectionCode } from '../lib/codes'
import { membershipFor } from '../lib/tenancy'
import { loadTemplateSnapshot } from './templates'
import { requireAuth, requirePermission } from '../middleware/tenancy'
import type { AppEnv } from '../types'
import type { InspectionSnapshot } from '../db/schema'

/**
 * Recurring inspections. A schedule is only a rule; the `schedules.materialise`
 * worker turns it into real inspections, and `run-now` does the same inline.
 */
const routes = new Hono<AppEnv>()
routes.use('*', requireAuth)

type ScheduleRow = typeof schedules.$inferSelect

/* ------------------------------------------------------------------ *
 * RRULE subset — FREQ, INTERVAL, BYDAY, in that (canonical) order
 * ------------------------------------------------------------------ */

const RRULE_RE = /^FREQ=(DAILY|WEEKLY|MONTHLY)(;INTERVAL=\d{1,3})?(;BYDAY=(MO|TU|WE|TH|FR|SA|SU)(,(MO|TU|WE|TH|FR|SA|SU))*)?$/i

interface RRule {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY'
  interval: number
  byDay: string[]
}

function parseRrule(value: string): RRule | null {
  const normalised = value.trim().replace(/^RRULE:/i, '')
  if (!RRULE_RE.test(normalised)) return null

  const parts: Record<string, string> = {}
  for (const chunk of normalised.split(';')) {
    const [key, raw] = chunk.split('=')
    if (key && raw) parts[key.trim().toUpperCase()] = raw.trim()
  }

  return {
    freq: (parts.FREQ ?? 'WEEKLY').toUpperCase() as RRule['freq'],
    interval: Math.max(1, Number(parts.INTERVAL ?? 1) || 1),
    byDay: (parts.BYDAY ?? '').split(',').filter(Boolean).map((day) => day.toUpperCase()),
  }
}

/**
 * Next firing strictly after `from`, keeping the anchor's time of day so a
 * 07:00 daily inspection does not drift by an hour across a DST change.
 *
 * Mirrors `nextOccurrence` in lib/jobs.ts, which is not exported; the two must
 * agree or a schedule would move on every materialisation.
 */
function computeNextRun(rrule: string, from: Date, anchor: Date = from): Date {
  const rule = parseRrule(rrule)
  if (!rule) return new Date(from.getTime() + 86_400_000)

  const next = new Date(from)
  if (rule.freq === 'DAILY') {
    next.setDate(next.getDate() + rule.interval)
  } else if (rule.freq === 'MONTHLY') {
    next.setMonth(next.getMonth() + rule.interval)
  } else {
    const dayMap: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }
    const days = (rule.byDay.length ? rule.byDay : ['MO']).map((day) => dayMap[day] ?? 1)
    let hops = 0
    do {
      next.setDate(next.getDate() + 1)
      hops += 1
      if (hops > 14) break // a rule naming only impossible weekdays
    } while (!days.includes(next.getDay()))
    if (rule.interval > 1) next.setDate(next.getDate() + 7 * (rule.interval - 1))
  }

  next.setHours(anchor.getHours(), anchor.getMinutes(), 0, 0)
  return next > from ? next : new Date(from.getTime() + 86_400_000)
}

/** The first firing: `startAt` itself when it is still ahead of us. */
function firstRun(startAt: Date, rrule: string, now = new Date()): Date {
  return startAt.getTime() > now.getTime() ? startAt : computeNextRun(rrule, now, startAt)
}

/* ------------------------------------------------------------------ *
 * Ownership checks
 * ------------------------------------------------------------------ */

async function scheduleInOrg(c: Context<AppEnv>, id: string): Promise<ScheduleRow> {
  const [row] = await db
    .select()
    .from(schedules)
    .where(and(eq(schedules.id, id), eq(schedules.orgId, c.get('org').id)))
    .limit(1)
  if (!row) throw notFound('Schedule not found in this instance')
  return row
}

async function assertTemplateInOrg(templateId: string, orgId: string): Promise<void> {
  const [row] = await db
    .select({ id: templates.id })
    .from(templates)
    .where(and(eq(templates.id, templateId), eq(templates.orgId, orgId)))
    .limit(1)
  if (!row) throw notFound('Template not found in this instance')
}

async function assertSiteInOrg(siteId: string, orgId: string): Promise<void> {
  const [row] = await db
    .select({ id: sites.id })
    .from(sites)
    .where(and(eq(sites.id, siteId), eq(sites.orgId, orgId)))
    .limit(1)
  if (!row) throw notFound('Site not found in this instance')
}

async function assertMember(assigneeId: string, orgId: string): Promise<void> {
  if (!(await membershipFor(assigneeId, orgId))) {
    throw badRequest('That person is not a member of this instance')
  }
}

/* ------------------------------------------------------------------ *
 * Serialisation
 * ------------------------------------------------------------------ */

function serializeSchedule(
  row: ScheduleRow,
  names: { siteName?: string | null; templateName?: string | null } = {},
) {
  return {
    id: row.id,
    name: row.name,
    templateId: row.templateId,
    templateName: names.templateName ?? null,
    siteId: row.siteId,
    siteName: names.siteName ?? null,
    assigneeId: row.assigneeId,
    rrule: row.rrule,
    timezone: row.timezone,
    startAt: row.startAt.toISOString(),
    nextRunAt: row.nextRunAt.toISOString(),
    lastRunAt: row.lastRunAt?.toISOString() ?? null,
    lastInspectionId: row.lastInspectionId,
    autoClose: row.autoClose,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/* ------------------------------------------------------------------ *
 * Routes
 * ------------------------------------------------------------------ */

const SCHEDULE_PAGE = 100

routes.get('/', requirePermission('inspection:read'), async (c) => {
  const orgId = c.get('org').id
  // Bounded: every schedule becomes recurring work for the worker, so the list
  // is paged rather than materialised in full on every request.
  const limit = Math.min(500, Math.max(1, intParam(c.req.query('limit'), SCHEDULE_PAGE)))
  const page = Math.max(1, intParam(c.req.query('page'), 1))

  const [rows, [{ value: total } = { value: 0 }]] = await Promise.all([
    db
      .select({ schedule: schedules, siteName: sites.name, templateName: templates.name })
      .from(schedules)
      // The joins are tenant-scoped as well: a schedule that somehow referenced
      // another instance's site would show its name otherwise.
      .leftJoin(sites, and(eq(sites.id, schedules.siteId), eq(sites.orgId, orgId)))
      .leftJoin(templates, and(eq(templates.id, schedules.templateId), eq(templates.orgId, orgId)))
      .where(eq(schedules.orgId, orgId))
      .orderBy(asc(schedules.nextRunAt))
      .limit(limit)
      .offset((page - 1) * limit),
    db.select({ value: count() }).from(schedules).where(eq(schedules.orgId, orgId)),
  ])

  return c.json({
    schedules: rows.map((row) => serializeSchedule(row.schedule, row)),
    total: total ?? 0,
    page,
    limit,
  })
})

const createSchema = z.object({
  name: z.string().trim().min(2).max(120),
  templateId: z.string().min(1),
  siteId: z.string().min(1),
  assigneeId: z.string().nullish(),
  rrule: z.string().trim().min(5).max(120),
  timezone: z.string().trim().min(1).max(64).optional(),
  startAt: z.coerce.date(),
  autoClose: z.boolean().default(false),
})

routes.post('/', requirePermission('schedule:manage'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const body = validate(createSchema, await c.req.json())

  if (!parseRrule(body.rrule)) {
    throw badRequest('Unsupported rule', { expected: 'FREQ=DAILY|WEEKLY|MONTHLY[;INTERVAL=n][;BYDAY=MO,TU,WE,TH,FR,SA,SU]' })
  }
  // Mirrors the webhook cap: without one, a tenant could enqueue an unbounded
  // amount of recurring work for the worker.
  const [{ value: existing } = { value: 0 }] = await db
    .select({ value: count() })
    .from(schedules)
    .where(eq(schedules.orgId, org.id))
  const SCHEDULE_LIMIT = 200
  if ((existing ?? 0) >= SCHEDULE_LIMIT) {
    throw conflict(`Schedule limit reached (${SCHEDULE_LIMIT}) — remove one before adding another`)
  }

  await assertTemplateInOrg(body.templateId, org.id)
  await assertSiteInOrg(body.siteId, org.id)
  if (body.assigneeId) await assertMember(body.assigneeId, org.id)

  const now = new Date()
  const id = newId('sch')
  await db.insert(schedules).values({
    id,
    orgId: org.id,
    name: body.name,
    templateId: body.templateId,
    siteId: body.siteId,
    assigneeId: body.assigneeId ?? null,
    rrule: body.rrule.trim().replace(/^RRULE:/i, ''),
    timezone: body.timezone ?? c.get('org').settings.scheduleTimezone ?? 'UTC',
    startAt: body.startAt,
    nextRunAt: firstRun(body.startAt, body.rrule),
    autoClose: body.autoClose,
    active: true,
    createdBy: actor.id,
    createdAt: now,
    updatedAt: now,
  })

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'schedule.created',
    entity: 'schedule',
    entityId: id,
    summary: `${actor.name} created schedule “${body.name}”`,
    meta: { rrule: body.rrule, templateId: body.templateId, siteId: body.siteId },
  })

  return c.json({ schedule: serializeSchedule(await scheduleInOrg(c, id)) }, 201)
})

const patchSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  templateId: z.string().min(1).optional(),
  siteId: z.string().min(1).optional(),
  assigneeId: z.string().nullish(),
  rrule: z.string().trim().min(5).max(120).optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
  startAt: z.coerce.date().optional(),
  autoClose: z.boolean().optional(),
  active: z.boolean().optional(),
})

routes.patch('/:id', requirePermission('schedule:manage'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const id = c.req.param('id')
  const body = validate(patchSchema, await c.req.json())
  const row = await scheduleInOrg(c, id)

  if (body.rrule !== undefined && !parseRrule(body.rrule)) throw badRequest('Unsupported rule')
  if (body.templateId) await assertTemplateInOrg(body.templateId, org.id)
  if (body.siteId) await assertSiteInOrg(body.siteId, org.id)
  if (body.assigneeId) await assertMember(body.assigneeId, org.id)

  const rrule = body.rrule !== undefined ? body.rrule.trim().replace(/^RRULE:/i, '') : row.rrule
  const startAt = body.startAt ?? row.startAt
  const now = new Date()

  await db
    .update(schedules)
    .set({
      name: body.name ?? row.name,
      templateId: body.templateId ?? row.templateId,
      siteId: body.siteId ?? row.siteId,
      assigneeId: body.assigneeId !== undefined ? body.assigneeId : row.assigneeId,
      rrule,
      timezone: body.timezone ?? row.timezone,
      startAt,
      // Any change to the rule or the anchor re-arms the schedule from scratch.
      nextRunAt: firstRun(startAt, rrule, now),
      autoClose: body.autoClose ?? row.autoClose,
      active: body.active ?? row.active,
      updatedAt: now,
    })
    .where(eq(schedules.id, id))

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'schedule.updated',
    entity: 'schedule',
    entityId: id,
    summary: `${actor.name} updated schedule “${body.name ?? row.name}”`,
    meta: { fields: Object.keys(body) },
  })

  return c.json({ schedule: serializeSchedule(await scheduleInOrg(c, id)) })
})

routes.delete('/:id', requirePermission('schedule:manage'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const id = c.req.param('id')
  const row = await scheduleInOrg(c, id)

  // Inspections already materialised are independent records and stay.
  await db.delete(schedules).where(eq(schedules.id, id))
  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'schedule.deleted',
    entity: 'schedule',
    entityId: id,
    summary: `${actor.name} deleted schedule “${row.name}”`,
  })

  return c.json({ ok: true })
})

/**
 * Materialises one inspection straight away. The insert mirrors
 * `materialiseSchedules` in lib/jobs.ts field for field, so a manual run and
 * a scheduled one are indistinguishable downstream.
 */
routes.post('/:id/run-now', requirePermission('schedule:manage'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const row = await scheduleInOrg(c, c.req.param('id'))

  if (row.assigneeId && !(await membershipFor(row.assigneeId, org.id))) {
    throw conflict('The assignee is no longer a member of this instance')
  }

  const snapshot: InspectionSnapshot = await loadTemplateSnapshot(row.templateId, org.id)
  const now = new Date()
  const id = newId('ins')
  const code = await nextInspectionCode()

  await db.insert(inspections).values({
    id,
    code,
    title: `${snapshot.templateName} — scheduled`,
    templateId: snapshot.templateId,
    templateVersion: snapshot.templateVersion,
    siteId: row.siteId,
    // The caller is a real, active user, so they can stand in for a missing
    // assignee instead of leaving the inspection ownerless.
    inspectorId: row.assigneeId ?? actor.id,
    assigneeId: row.assigneeId,
    status: 'draft',
    snapshot,
    progress: 0,
    answeredCount: 0,
    itemCount: snapshot.sections.reduce((total, section) => total + section.items.length, 0),
    score: null,
    maxScore: null,
    compliancePct: null,
    hasCriticalFail: false,
    notes: `Materialised by schedule “${row.name}”.`,
    scheduledFor: row.nextRunAt,
    startedAt: now,
    submittedAt: null,
    closedAt: null,
    durationSec: null,
    clientId: null,
    orgId: org.id,
    createdAt: now,
    updatedAt: now,
  })

  await db
    .update(schedules)
    .set({
      lastRunAt: now,
      lastInspectionId: id,
      nextRunAt: computeNextRun(row.rrule, now, row.startAt),
      updatedAt: now,
    })
    .where(eq(schedules.id, row.id))

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'inspection.scheduled',
    entity: 'inspection',
    entityId: id,
    summary: `${actor.name} ran schedule “${row.name}” now, creating ${code}`,
    meta: { scheduleId: row.id },
  })

  return c.json({ inspection: { id, code }, schedule: serializeSchedule(await scheduleInOrg(c, row.id)) }, 201)
})

export { computeNextRun, parseRrule }
export default routes
