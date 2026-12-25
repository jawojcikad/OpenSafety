import { Hono } from 'hono'
import { z } from 'zod'
import { and, asc, count, desc, eq, gte, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { db } from '../db/client'
import { containsInsensitive } from '../db/dialect'
import {
  answers,
  auditLog,
  inspections,
  issues,
  memberships,
  sites,
  templates,
  users,
  type AnswerValue,
  type InspectionStatus,
} from '../db/schema'
import { badRequest, conflict, forbidden, notFound, validate } from '../lib/errors'
import { record } from '../lib/audit'
import { newId, sha256 } from '../lib/ids'
import { nextInspectionCode } from '../lib/codes'
import { boolParam, dateParam, intParam } from '../lib/request'
import {
  serializeAnswer,
  serializeInspection,
  serializeIssue,
  type InspectionRow,
} from '../lib/serialize'
import { requireAuth, requirePermission } from '../middleware/auth'
import { autoRaiseIssues, findItem, recalculate, valueAsText } from '../lib/inspections'
import { judgeItem } from '../lib/score'
import { loadTemplateSnapshot } from './templates'
import { broadcast } from '../lib/sse'
import { emitWebhookEvent } from '../lib/webhooks'
import { toCsv } from '../lib/csv'
import { exportLocale, translate } from '../lib/i18n'
import type { AppEnv } from '../types'

const routes = new Hono<AppEnv>()
routes.use('*', requireAuth)

const assigneeUser = alias(users, 'assignee_user')
const inspectorUser = alias(users, 'inspector_user')
const templateTable = alias(templates, 'template_table')

const createSchema = z.object({
  templateId: z.string().min(1),
  siteId: z.string().min(1),
  title: z.string().trim().max(160).optional(),
  assigneeId: z.string().nullish(),
  scheduledFor: z.string().datetime().nullish(),
  /** Offline idempotency key — replaying the same clientId returns the same row. */
  clientId: z.string().trim().max(80).nullish(),
  startNow: z.boolean().default(true),
})

const patchSchema = z.object({
  title: z.string().trim().min(3).max(160).optional(),
  assigneeId: z.string().nullish(),
  notes: z.string().max(4000).nullish(),
  scheduledFor: z.string().datetime().nullish(),
  status: z.enum(['draft', 'in_progress', 'submitted', 'closed']).optional(),
})

const answerSchema = z.object({
  value: z.union([z.boolean(), z.number(), z.string(), z.array(z.string()), z.null()]).optional(),
  compliant: z.boolean().nullish(),
  na: z.boolean().default(false),
  note: z.string().trim().max(2000).nullish(),
  photoIds: z.array(z.string().max(40)).max(12).nullish(),
  clientUpdatedAt: z.string().datetime().optional(),
})

/**
 * Tenant-scoped inspection lookup. An inspection belonging to another instance
 * is indistinguishable from one that does not exist.
 */
async function inspectionOrThrow(id: string, orgId: string): Promise<InspectionRow> {
  const [row] = await db
    .select()
    .from(inspections)
    .where(and(eq(inspections.id, id), eq(inspections.orgId, orgId)))
    .limit(1)
  if (!row) throw notFound('Inspection not found')
  return row
}

/** Assignees must be people of *this* instance, not any account in the system. */
async function isMemberOf(userId: string, orgId: string, bypassMembershipCheck: boolean): Promise<boolean> {
  if (bypassMembershipCheck) return true
  const [row] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(eq(memberships.orgId, orgId), eq(memberships.userId, userId), eq(memberships.status, 'active')),
    )
    .limit(1)
  return Boolean(row)
}

async function requireAssignee(assigneeId: string | null | undefined, orgId: string, bypass: boolean): Promise<void> {
  if (!assigneeId) return
  if (!(await isMemberOf(assigneeId, orgId, bypass))) throw notFound('Assignee not found')
}

/* ------------------------------------------------------------------ *
 * List & create
 * ------------------------------------------------------------------ */

routes.get('/', requirePermission('inspection:read'), async (c) => {
  const orgId = c.get('org').id
  const filters: SQL[] = [eq(inspections.orgId, orgId)]
  const status = c.req.query('status')
  if (status) filters.push(eq(inspections.status, status as InspectionStatus))
  if (c.req.query('siteId')) filters.push(eq(inspections.siteId, c.req.query('siteId')!))
  if (c.req.query('templateId')) filters.push(eq(inspections.templateId, c.req.query('templateId')!))
  if (c.req.query('assigneeId')) filters.push(eq(inspections.assigneeId, c.req.query('assigneeId')!))
  if (c.req.query('inspectorId')) filters.push(eq(inspections.inspectorId, c.req.query('inspectorId')!))
  if (boolParam(c.req.query('failed'))) filters.push(eq(inspections.hasCriticalFail, true))
  if (c.req.query('from')) {
    const fromDate = dateParam(c.req.query('from'))
    if (!fromDate) throw badRequest('Invalid "from" date')
    filters.push(gte(inspections.startedAt, fromDate))
  }
  if (c.req.query('to')) {
    const toDate = dateParam(c.req.query('to'))
    if (!toDate) throw badRequest('Invalid "to" date')
    filters.push(lte(inspections.startedAt, toDate))
  }

  const search = c.req.query('q')?.trim()
  if (search) {
    filters.push(
      or(
        containsInsensitive(inspections.title, search),
        containsInsensitive(inspections.code, search),
        containsInsensitive(inspections.notes, search),
        containsInsensitive(sites.name, search),
      )!,
    )
  }

  const pageSize = Math.min(100, intParam(c.req.query('pageSize'), 25))
  const page = Math.max(1, intParam(c.req.query('page'), 1))
  const where = and(...filters)

  const [rows, totals] = await Promise.all([
    db
      .select({
        inspection: inspections,
        site: sites,
        inspector: inspectorUser,
        assignee: assigneeUser,
        templateName: templateTable.name,
      })
      .from(inspections)
      .innerJoin(sites, eq(inspections.siteId, sites.id))
      .innerJoin(inspectorUser, eq(inspections.inspectorId, inspectorUser.id))
      .innerJoin(templateTable, eq(inspections.templateId, templateTable.id))
      .leftJoin(assigneeUser, eq(inspections.assigneeId, assigneeUser.id))
      .where(where)
      .orderBy(desc(inspections.startedAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ value: count(inspections.id) })
      .from(inspections)
      .innerJoin(sites, eq(inspections.siteId, sites.id))
      .where(where),
  ])

  const ids = rows.map((row) => row.inspection.id)
  const issueCounts = ids.length
    ? await db
        .select({ inspectionId: issues.inspectionId, total: count(issues.id) })
        .from(issues)
        .where(and(eq(issues.orgId, orgId), inArray(issues.inspectionId, ids)))
        .groupBy(issues.inspectionId)
    : []
  const issueCountById = new Map(issueCounts.map((row) => [row.inspectionId, row.total]))

  const total = totals[0]?.value ?? 0

  return c.json({
    inspections: rows.map((row) =>
      serializeInspection(row.inspection, {
        siteName: row.site.name,
        siteCode: row.site.code,
        templateName: row.templateName,
        inspectorName: row.inspector.name,
        assigneeName: row.assignee?.name ?? null,
        issueCount: issueCountById.get(row.inspection.id) ?? 0,
      }),
    ),
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  })
})

routes.post('/', requirePermission('inspection:create'), async (c) => {
  const body = validate(createSchema, await c.req.json())
  const actor = c.get('user')
  const org = c.get('org')
  const orgId = org.id

  if (body.clientId) {
    const [existing] = await db
      .select()
      .from(inspections)
      .where(and(eq(inspections.clientId, body.clientId), eq(inspections.orgId, orgId)))
      .limit(1)
    if (existing) {
      return c.json({ inspection: serializeInspection(existing), idempotent: true }, 200)
    }
  }

  if (org.limits.inspectionsPerMonth > 0 && !actor.isPlatformAdmin) {
    const monthStart = new Date()
    monthStart.setDate(1)
    monthStart.setHours(0, 0, 0, 0)
    const [{ value: monthlyCount } = { value: 0 }] = await db
      .select({ value: count() })
      .from(inspections)
      .where(and(eq(inspections.orgId, orgId), gte(inspections.createdAt, monthStart)))
    if ((monthlyCount ?? 0) >= org.limits.inspectionsPerMonth) {
      throw conflict(`Monthly inspection limit reached (${org.limits.inspectionsPerMonth}) — upgrade the plan to start more`)
    }
  }

  // 404 for a template or site owned by another instance.
  const snapshot = await loadTemplateSnapshot(body.templateId, orgId)
  const itemCount = snapshot.sections.reduce((total, section) => total + section.items.length, 0)
  if (itemCount === 0) throw badRequest('This template has no items yet')

  const [site] = await db
    .select()
    .from(sites)
    .where(and(eq(sites.id, body.siteId), eq(sites.orgId, orgId)))
    .limit(1)
  if (!site) throw notFound('Site not found')
  if (!site.isActive) throw badRequest('This site is archived')

  await requireAssignee(body.assigneeId, orgId, actor.isPlatformAdmin)

  const now = new Date()
  const row: typeof inspections.$inferSelect = {
    id: newId('ins'),
    code: await nextInspectionCode(),
    title: body.title?.trim() || `${snapshot.templateName} — ${site.name}`,
    templateId: snapshot.templateId,
    templateVersion: snapshot.templateVersion,
    siteId: site.id,
    inspectorId: actor.id,
    assigneeId: body.assigneeId ?? null,
    status: (body.startNow ? 'in_progress' : 'draft') as InspectionStatus,
    snapshot,
    orgId,
    progress: 0,
    answeredCount: 0,
    itemCount,
    score: null,
    maxScore: null,
    compliancePct: null,
    hasCriticalFail: false,
    notes: null,
    scheduledFor: body.scheduledFor ? new Date(body.scheduledFor) : null,
    startedAt: now,
    submittedAt: null,
    closedAt: null,
    durationSec: null,
    clientId: body.clientId ?? null,
    createdAt: now,
    updatedAt: now,
  }
  await db.insert(inspections).values(row)

  await db
    .update(templates)
    .set({ timesUsed: sql`${templates.timesUsed} + 1` })
    .where(and(eq(templates.id, snapshot.templateId), eq(templates.orgId, orgId)))

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'inspection.started',
    entity: 'inspection',
    entityId: row.id,
    summary: `${actor.name} started ${row.code} at ${site.name}`,
    meta: { template: snapshot.templateName, items: itemCount },
  })
  broadcast('inspection.created', {
    orgId,
    id: row.id,
    code: row.code,
    siteId: site.id,
    siteName: site.name,
  })
  emitWebhookEvent(orgId, 'inspection.started', {
    id: row.id,
    code: row.code,
    title: row.title,
    siteId: site.id,
    siteName: site.name,
    inspectorId: actor.id,
  })

  return c.json({ inspection: serializeInspection(row) }, 201)
})

/* ------------------------------------------------------------------ *
 * Detail & mutation
 * ------------------------------------------------------------------ */

routes.get('/:id', requirePermission('inspection:read'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const row = await db
    .select({ inspection: inspections, site: sites, inspector: users, assignee: assigneeUser })
    .from(inspections)
    .innerJoin(sites, eq(inspections.siteId, sites.id))
    .innerJoin(users, eq(inspections.inspectorId, users.id))
    .leftJoin(assigneeUser, eq(inspections.assigneeId, assigneeUser.id))
    .where(and(eq(inspections.id, id), eq(inspections.orgId, orgId)))
    .limit(1)

  const found = row[0]
  if (!found) throw notFound('Inspection not found')

  const [answerRows, issueRows, auditRows] = await Promise.all([
    db.select().from(answers).where(eq(answers.inspectionId, id)).orderBy(asc(answers.updatedAt)),
    db
      .select({ issue: issues, site: sites, assignee: assigneeUser, author: users })
      .from(issues)
      .leftJoin(sites, eq(issues.siteId, sites.id))
      .leftJoin(assigneeUser, eq(issues.assigneeId, assigneeUser.id))
      .leftJoin(users, eq(issues.createdBy, users.id))
      .where(and(eq(issues.inspectionId, id), eq(issues.orgId, orgId)))
      .orderBy(desc(issues.createdAt)),
    db
      .select({
        seq: auditLog.seq,
        action: auditLog.action,
        hash: auditLog.hash,
        prevHash: auditLog.prevHash,
        at: auditLog.at,
      })
      .from(auditLog)
      .where(and(eq(auditLog.orgId, orgId), eq(auditLog.entity, 'inspection'), eq(auditLog.entityId, id)))
      .orderBy(desc(auditLog.seq))
      .limit(1),
  ])

  const serializedAnswers = answerRows.map(serializeAnswer)
  const reportDigest = sha256(
    JSON.stringify({
      id: found.inspection.id,
      code: found.inspection.code,
      orgId,
      status: found.inspection.status,
      submittedAt: found.inspection.submittedAt?.toISOString() ?? null,
      score: found.inspection.score,
      maxScore: found.inspection.maxScore,
      compliancePct: found.inspection.compliancePct,
      snapshot: found.inspection.snapshot,
      answers: serializedAnswers.map((a) => ({
        itemId: a.itemId,
        value: a.value,
        compliant: a.compliant,
        na: a.na,
        note: a.note,
        photoIds: a.photoIds,
      })),
    }),
  )
  const latestAudit = auditRows[0] ?? null

  return c.json({
    inspection: {
      ...serializeInspection(found.inspection, {
        siteName: found.site.name,
        siteCode: found.site.code,
        inspectorName: found.inspector.name,
        assigneeName: found.assignee?.name ?? null,
        issueCount: issueRows.length,
      }),
      snapshot: found.inspection.snapshot,
    },
    answers: serializedAnswers,
    issues: issueRows.map((row) =>
      serializeIssue(row.issue, {
        siteName: row.site?.name ?? null,
        assigneeName: row.assignee?.name ?? null,
        createdByName: row.author?.name ?? null,
        inspectionCode: found.inspection.code,
      }),
    ),
    evidence: {
      reportDigest,
      auditSeq: latestAudit?.seq ?? null,
      auditAction: latestAudit?.action ?? null,
      auditHash: latestAudit?.hash ?? null,
      auditAt: latestAudit?.at.toISOString() ?? null,
    },
  })
})

routes.patch('/:id', requirePermission('inspection:run'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const body = validate(patchSchema, await c.req.json())
  const actor = c.get('user')
  const existing = await inspectionOrThrow(id, orgId)

  const canManageAll = actor.permissions.includes('*') || actor.permissions.includes('inspection:manage')
  if (existing.inspectorId !== actor.id && !canManageAll) {
    throw forbidden('Only the inspector or a manager can edit this inspection')
  }

  const patch: Record<string, unknown> = { updatedAt: new Date() }
  if (body.title !== undefined) patch.title = body.title
  if (body.notes !== undefined) patch.notes = body.notes
  if (body.assigneeId !== undefined) {
    await requireAssignee(body.assigneeId, orgId, actor.isPlatformAdmin)
    patch.assigneeId = body.assigneeId
  }
  if (body.scheduledFor !== undefined) patch.scheduledFor = body.scheduledFor ? new Date(body.scheduledFor) : null
  if (body.status !== undefined && body.status !== existing.status) {
    if (existing.status === 'closed') {
      throw conflict('A closed inspection cannot change status')
    }
    if (body.status === 'submitted') {
      throw badRequest('Submit inspections through POST /api/inspections/:id/submit')
    }
    if (body.status === 'closed') {
      if (existing.status !== 'submitted') {
        throw conflict('Only a submitted inspection can be closed')
      }
      if (!canManageAll) {
        throw forbidden('Only a manager or administrator can close an inspection')
      }
      patch.closedAt = new Date()
    } else if (existing.status === 'submitted') {
      throw conflict('A submitted inspection can only move to closed')
    }
    patch.status = body.status
  }

  await db.update(inspections).set(patch).where(and(eq(inspections.id, id), eq(inspections.orgId, orgId)))
  const [updated] = await db
    .select()
    .from(inspections)
    .where(and(eq(inspections.id, id), eq(inspections.orgId, orgId)))
    .limit(1)

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'inspection.updated',
    entity: 'inspection',
    entityId: id,
    summary: `${actor.name} updated ${existing.code}`,
    meta: { fields: Object.keys(patch).filter((key) => key !== 'updatedAt') },
  })
  broadcast('inspection.updated', { orgId, id, code: existing.code })

  return c.json({ inspection: serializeInspection(updated!) })
})

/** Upsert a single answer. Idempotent + last-write-wins on the client clock. */
routes.put('/:id/answers/:itemId', requirePermission('inspection:run'), async (c) => {
  const id = c.req.param('id')
  const itemId = c.req.param('itemId')
  const orgId = c.get('org').id
  const body = validate(answerSchema, await c.req.json())
  const actor = c.get('user')

  const inspection = await inspectionOrThrow(id, orgId)
  if (inspection.status === 'submitted' || inspection.status === 'closed') {
    throw conflict('Submitted or closed inspections cannot be modified')
  }
  const canManageAll = actor.permissions.includes('*') || actor.permissions.includes('inspection:manage')
  if (inspection.inspectorId !== actor.id && !canManageAll) {
    throw forbidden('Only the inspector can answer this checklist')
  }

  const located = findItem(inspection.snapshot, itemId)
  if (!located) throw notFound('That question is not part of this inspection')
  const { item } = located

  const clientUpdatedAt = body.clientUpdatedAt ? new Date(body.clientUpdatedAt) : new Date()
  const [existing] = await db
    .select()
    .from(answers)
    .where(and(eq(answers.inspectionId, id), eq(answers.itemId, itemId)))
    .limit(1)

  // Offline replay of a stale edit: keep the newer device state, tell the client.
  if (existing && existing.clientUpdatedAt.getTime() > clientUpdatedAt.getTime()) {
    return c.json(
      { answer: serializeAnswer(existing), conflict: true, message: 'A newer answer already exists' },
      200,
    )
  }

  const value = body.value === undefined ? (existing?.value ?? null) : body.value
  const na = body.na && item.allowNa
  const compliant = na ? null : (body.compliant ?? judgeItem(item, value, na))

  const now = new Date()
  const row: typeof answers.$inferSelect = {
    id: existing?.id ?? newId('ans'),
    inspectionId: id,
    itemId,
    value: value as AnswerValue | null,
    compliant: compliant ?? null,
    na,
    note: body.note !== undefined ? body.note : (existing?.note ?? null),
    photoIds: body.photoIds ?? existing?.photoIds ?? null,
    clientUpdatedAt,
    updatedBy: actor.id,
    updatedAt: now,
  }

  if (existing) {
    await db.update(answers).set(row).where(eq(answers.id, existing.id))
  } else {
    await db.insert(answers).values(row)
  }

  if (inspection.status === 'draft') {
    await db.update(inspections).set({ status: 'in_progress' }).where(eq(inspections.id, id))
  }

  const result = await recalculate({ ...inspection, status: 'draft' })

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: compliant === false ? 'inspection.failed_item' : 'inspection.answered',
    entity: 'inspection',
    entityId: id,
    summary: `${actor.name} answered “${item.prompt.slice(0, 60)}”${compliant === false ? ' — failed' : ''}`,
    meta: { itemId, na, compliant },
  })

  return c.json({
    answer: serializeAnswer({ ...row, updatedAt: now }),
    progress: result.progress,
    answeredCount: result.answeredCount,
    itemCount: result.itemCount,
    compliancePct: result.compliancePct,
  })
})

routes.post('/:id/submit', requirePermission('inspection:run'), async (c) => {
  const id = c.req.param('id')
  const body = validate(
    z.object({
      notes: z.string().max(4000).nullish(),
      /** Skip the "answer everything required" guard (used for partial audits). */
      force: z.boolean().default(false),
      autoRaise: z.boolean().default(true),
    }),
    await c.req.json().catch(() => ({})),
  )
  const actor = c.get('user')
  const orgId = c.get('org').id

  const inspection = await inspectionOrThrow(id, orgId)
  if (inspection.status === 'submitted' || inspection.status === 'closed') {
    throw conflict('This inspection has already been submitted')
  }
  const canManageAll = actor.permissions.includes('*') || actor.permissions.includes('inspection:manage')
  if (inspection.inspectorId !== actor.id && !canManageAll) {
    throw forbidden('Only the inspector can submit this inspection')
  }

  const result = await recalculate(inspection)
  if (result.requiredMissing > 0 && !body.force) {
    throw badRequest(`${result.requiredMissing} required question(s) still need an answer`, {
      requiredMissing: result.requiredMissing,
    })
  }

  const now = new Date()
  const durationSec = Math.max(0, Math.round((now.getTime() - inspection.startedAt.getTime()) / 1000))

  await db
    .update(inspections)
    .set({
      status: 'submitted',
      submittedAt: now,
      durationSec,
      notes: body.notes ?? inspection.notes,
      score: result.maxScore === 0 ? null : result.score,
      maxScore: result.maxScore === 0 ? null : result.maxScore,
      compliancePct: result.compliancePct,
      updatedAt: now,
    })
    .where(and(eq(inspections.id, id), eq(inspections.orgId, orgId)))

  const raised = body.autoRaise ? await autoRaiseIssues(inspection, actor, result) : []

  // autoRaiseIssues() works from the inspection's own snapshot; stamp the
  // instance here so the new actions can never land in an unowned bucket.
  if (raised.length > 0) {
    await db.update(issues).set({ orgId }).where(and(inArray(issues.id, raised), isNull(issues.orgId)))
  }

  const [updated] = await db
    .select()
    .from(inspections)
    .where(and(eq(inspections.id, id), eq(inspections.orgId, orgId)))
    .limit(1)

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'inspection.submitted',
    entity: 'inspection',
    entityId: id,
    summary: `${actor.name} submitted ${inspection.code} — ${result.compliancePct}% compliant${
      result.hasCriticalFail ? ' (critical fail)' : ''
    }`,
    meta: { score: result.score, maxScore: result.maxScore, raised: raised.length },
  })
  broadcast('inspection.submitted', {
    orgId,
    id,
    code: inspection.code,
    compliancePct: result.compliancePct,
    hasCriticalFail: result.hasCriticalFail,
    issuesRaised: raised.length,
  })
  emitWebhookEvent(orgId, 'inspection.submitted', {
    id,
    code: inspection.code,
    siteId: inspection.siteId,
    compliancePct: result.compliancePct,
    hasCriticalFail: result.hasCriticalFail,
    issuesRaised: raised.length,
    submittedBy: actor.id,
  })

  return c.json({
    inspection: serializeInspection(updated!),
    score: result,
    issuesRaised: raised.length,
  })
})

/** Re-inspect: fresh inspection from the same frozen snapshot. */
routes.post('/:id/duplicate', requirePermission('inspection:create'), async (c) => {
  const org = c.get('org')
  const orgId = org.id
  const source = await inspectionOrThrow(c.req.param('id'), orgId)
  const actor = c.get('user')

  const [site] = await db
    .select({ id: sites.id })
    .from(sites)
    .where(and(eq(sites.id, source.siteId), eq(sites.orgId, orgId), eq(sites.isActive, true)))
    .limit(1)
  if (!site) throw badRequest('This inspection’s site is archived and cannot be re-inspected')

  if (org.limits.inspectionsPerMonth > 0 && !actor.isPlatformAdmin) {
    const monthStart = new Date()
    monthStart.setDate(1)
    monthStart.setHours(0, 0, 0, 0)
    const [{ value: monthly } = { value: 0 }] = await db
      .select({ value: count() })
      .from(inspections)
      .where(and(eq(inspections.orgId, orgId), gte(inspections.createdAt, monthStart)))
    if ((monthly ?? 0) >= org.limits.inspectionsPerMonth) {
      throw conflict(
        `Monthly inspection limit reached (${org.limits.inspectionsPerMonth}) — upgrade the plan to start more`,
      )
    }
  }

  const now = new Date()

  const itemCount = source.snapshot.sections.reduce((total, section) => total + section.items.length, 0)
  const row: typeof inspections.$inferSelect = {
    id: newId('ins'),
    code: await nextInspectionCode(),
    title: source.title,
    templateId: source.templateId,
    templateVersion: source.templateVersion,
    siteId: source.siteId,
    inspectorId: actor.id,
    assigneeId: source.assigneeId,
    status: 'in_progress' as InspectionStatus,
    snapshot: source.snapshot,
    orgId,
    progress: 0,
    answeredCount: 0,
    itemCount,
    score: null,
    maxScore: null,
    compliancePct: null,
    hasCriticalFail: false,
    notes: null,
    scheduledFor: null,
    startedAt: now,
    submittedAt: null,
    closedAt: null,
    durationSec: null,
    clientId: null,
    createdAt: now,
    updatedAt: now,
  }
  await db.insert(inspections).values(row)

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'inspection.started',
    entity: 'inspection',
    entityId: row.id,
    summary: `${actor.name} re-inspected from ${source.code}`,
  })

  return c.json({ inspection: serializeInspection(row) }, 201)
})

routes.get('/:id/export.csv', requirePermission('inspection:export'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const inspection = await inspectionOrThrow(id, orgId)
  const [[site], [inspectorRow], answerRows] = await Promise.all([
    db
      .select()
      .from(sites)
      .where(and(eq(sites.id, inspection.siteId), eq(sites.orgId, orgId)))
      .limit(1),
    db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, inspection.inspectorId))
      .limit(1),
    db.select().from(answers).where(eq(answers.inspectionId, id)),
  ])
  const answerMap = new Map(answerRows.map((row) => [row.itemId, row]))

  const rows: Record<string, unknown>[] = []
  for (const section of inspection.snapshot.sections) {
    for (const item of section.items) {
      const answer = answerMap.get(item.id)
      rows.push({
        reference: inspection.code,
        site: site?.name ?? '',
        template: inspection.snapshot.templateName,
        version: inspection.snapshot.templateVersion,
        status: inspection.status,
        section: section.title,
        question: item.prompt,
        type: item.type,
        required: item.required ? 'yes' : 'no',
        critical: item.critical ? 'yes' : 'no',
        weight: item.weight,
        answer: answer?.na ? 'N/A' : valueAsText(answer?.value ?? null),
        compliant: answer ? (answer.compliant === true ? 'pass' : answer.compliant === false ? 'fail' : '') : '',
        note: answer?.note ?? '',
        photos: (answer?.photoIds ?? []).length,
        inspector: inspectorRow?.name ?? inspection.inspectorId,
        submittedAt: inspection.submittedAt?.toISOString() ?? '',
      })
    }
  }

  // Exported files are read by whoever downloads them, so the browser's
  // requested language wins over the signed-in user's.
  const locale = exportLocale(c.req.header('accept-language'), c.get('org').locale)
  const label = (key: string): string => translate(locale, key)

  const csv = toCsv(rows, [
    { key: 'reference', label: label('csv.reference') },
    { key: 'site', label: label('csv.site') },
    { key: 'template', label: label('csv.template') },
    { key: 'version', label: label('csv.version') },
    { key: 'status', label: label('csv.status') },
    { key: 'section', label: label('csv.section') },
    { key: 'question', label: label('csv.question') },
    { key: 'type', label: label('csv.type') },
    { key: 'required', label: label('csv.required') },
    { key: 'critical', label: label('csv.critical') },
    { key: 'weight', label: label('csv.weight') },
    { key: 'answer', label: label('csv.answer') },
    { key: 'compliant', label: label('csv.result') },
    { key: 'note', label: label('csv.note') },
    { key: 'photos', label: label('csv.photos') },
    { key: 'inspector', label: label('csv.inspector') },
    { key: 'submittedAt', label: label('csv.submittedAt') },
  ])

  c.header('Content-Type', 'text/csv; charset=utf-8')
  c.header('Content-Disposition', `attachment; filename="${inspection.code}.csv"`)
  return c.body(csv)
})

export default routes
