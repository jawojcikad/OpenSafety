import { Hono } from 'hono'
import { z } from 'zod'
import { and, asc, count, desc, eq, gte, inArray, isNotNull, lte, ne, or, sql, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import { db } from '../db/client'
import { containsInsensitive } from '../db/dialect'
import {
  ISSUE_STATUSES,
  SEVERITIES,
  comments,
  inspections,
  issues,
  memberships,
  sites,
  users,
  type IssueStatus,
  type Severity,
} from '../db/schema'
import { badRequest, conflict, forbidden, notFound, validate } from '../lib/errors'
import { record } from '../lib/audit'
import { newId } from '../lib/ids'
import { nextIssueCode } from '../lib/codes'
import { boolParam, dateParam, intParam, requestOrigin } from '../lib/request'
import { serializeComment, serializeIssue } from '../lib/serialize'
import { requireAuth, requirePermission } from '../middleware/auth'
import { broadcast } from '../lib/sse'
import { emitWebhookEvent } from '../lib/webhooks'
import { toCsv } from '../lib/csv'
import { exportLocale, translate } from '../lib/i18n'
import type { AppEnv } from '../types'

const routes = new Hono<AppEnv>()
routes.use('*', requireAuth)

const assigneeUser = alias(users, 'assignee_user')
const authorUser = alias(users, 'author_user')

/** Critical first, then high, medium, low — used for the default queue order. */
const severityRank = sql<number>`case ${issues.severity}
  when 'critical' then 0
  when 'high' then 1
  when 'medium' then 2
  else 3 end`

const createSchema = z.object({
  title: z.string().trim().min(3, 'Describe the issue').max(200),
  description: z.string().trim().max(4000).nullish(),
  severity: z.enum(SEVERITIES).default('medium'),
  status: z.enum(['open', 'in_progress', 'blocked']).default('open'),
  category: z.string().trim().max(80).nullish(),
  siteId: z.string().min(1),
  inspectionId: z.string().nullish(),
  answerId: z.string().nullish(),
  itemId: z.string().nullish(),
  prompt: z.string().trim().max(600).nullish(),
  photoIds: z.array(z.string().max(40)).max(12).nullish(),
  assigneeId: z.string().nullish(),
  dueDate: z.string().datetime().nullish(),
  immediateAction: z.string().trim().max(2000).nullish(),
  clientId: z.string().trim().max(80).nullish(),
})

const patchSchema = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  description: z.string().trim().max(4000).nullish(),
  severity: z.enum(SEVERITIES).optional(),
  status: z.enum(ISSUE_STATUSES).optional(),
  category: z.string().trim().max(80).nullish(),
  photoIds: z.array(z.string().max(40)).max(12).nullish(),
  assigneeId: z.string().nullish(),
  dueDate: z.string().datetime().nullish(),
  rootCause: z.string().trim().max(4000).nullish(),
  immediateAction: z.string().trim().max(2000).nullish(),
  resolutionNote: z.string().trim().max(4000).nullish(),
})

const commentSchema = z.object({
  body: z.string().trim().min(1, 'Write something first').max(4000),
  kind: z.enum(['comment', 'status_change', 'assignment']).default('comment'),
})

/** Assignees must be people of *this* instance, not any account in the system. */
async function isMemberOf(userId: string, orgId: string, bypassMembershipCheck: boolean): Promise<boolean> {
  if (bypassMembershipCheck) return true
  const [row] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId), eq(memberships.status, 'active')))
    .limit(1)
  return Boolean(row)
}

async function requireAssignee(assigneeId: string | null | undefined, orgId: string, bypass: boolean): Promise<void> {
  if (!assigneeId) return
  if (!(await isMemberOf(assigneeId, orgId, bypass))) throw notFound('Assignee not found')
}

/* ------------------------------------------------------------------ */

routes.get('/', requirePermission('issue:read'), async (c) => {
  const orgId = c.get('org').id
  const filters: SQL[] = [eq(issues.orgId, orgId)]
  const status = c.req.query('status')
  const severity = c.req.query('severity')

  if (status) {
    if (status === 'open_group') {
      filters.push(inArray(issues.status, ['open', 'in_progress', 'blocked']))
    } else {
      filters.push(eq(issues.status, status as IssueStatus))
    }
  }
  if (severity) filters.push(eq(issues.severity, severity as Severity))
  if (c.req.query('siteId')) filters.push(eq(issues.siteId, c.req.query('siteId')!))
  if (c.req.query('inspectionId')) filters.push(eq(issues.inspectionId, c.req.query('inspectionId')!))
  if (c.req.query('assigneeId')) filters.push(eq(issues.assigneeId, c.req.query('assigneeId')!))
  if (boolParam(c.req.query('overdue'))) {
    filters.push(
      and(
        isNotNull(issues.dueDate),
        lte(issues.dueDate, new Date()),
        inArray(issues.status, ['open', 'in_progress', 'blocked']),
      )!,
    )
  }
  if (c.req.query('from')) {
    const fromDate = dateParam(c.req.query('from'))
    if (!fromDate) throw badRequest('Invalid "from" date')
    filters.push(gte(issues.createdAt, fromDate))
  }
  if (c.req.query('to')) {
    const toDate = dateParam(c.req.query('to'))
    if (!toDate) throw badRequest('Invalid "to" date')
    filters.push(lte(issues.createdAt, toDate))
  }

  const search = c.req.query('q')?.trim()
  if (search) {
    filters.push(
      or(
        containsInsensitive(issues.title, search),
        containsInsensitive(issues.code, search),
        containsInsensitive(issues.description, search),
      )!,
    )
  }

  const pageSize = Math.min(100, intParam(c.req.query('pageSize'), 25))
  const page = Math.max(1, intParam(c.req.query('page'), 1))
  const where = and(...filters)

  const [rows, totals] = await Promise.all([
    db
      .select({ issue: issues, site: sites, assignee: assigneeUser, author: authorUser })
      .from(issues)
      .innerJoin(sites, eq(issues.siteId, sites.id))
      .leftJoin(assigneeUser, eq(issues.assigneeId, assigneeUser.id))
      .leftJoin(authorUser, eq(issues.createdBy, authorUser.id))
      .where(where)
      .orderBy(asc(severityRank), asc(issues.dueDate), desc(issues.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db
      .select({ value: count(issues.id) })
      .from(issues)
      .innerJoin(sites, eq(issues.siteId, sites.id))
      .where(where),
  ])

  const inspectionIds = rows.map((row) => row.issue.inspectionId).filter((id): id is string => Boolean(id))
  const inspectionRows = inspectionIds.length
    ? await db
        .select({ id: inspections.id, code: inspections.code })
        .from(inspections)
        .where(and(eq(inspections.orgId, orgId), inArray(inspections.id, inspectionIds)))
    : []
  const codeById = new Map(inspectionRows.map((row) => [row.id, row.code]))

  const issueIds = rows.map((row) => row.issue.id)
  const commentCounts = issueIds.length
    ? await db
        .select({ issueId: comments.issueId, total: count(comments.id) })
        .from(comments)
        .where(and(eq(comments.orgId, orgId), inArray(comments.issueId, issueIds)))
        .groupBy(comments.issueId)
    : []
  const commentsByIssue = new Map(commentCounts.map((row) => [row.issueId, row.total]))

  const total = totals[0]?.value ?? 0

  return c.json({
    issues: rows.map((row) =>
      serializeIssue(row.issue, {
        siteName: row.site.name,
        assigneeName: row.assignee?.name ?? null,
        createdByName: row.author?.name ?? null,
        inspectionCode: row.issue.inspectionId ? codeById.get(row.issue.inspectionId) ?? null : null,
        commentCount: commentsByIssue.get(row.issue.id) ?? 0,
      }),
    ),
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  })
})

routes.get('/summary', requirePermission('issue:read'), async (c) => {
  const orgId = c.get('org').id
  const bySeverity = await db
    .select({ severity: issues.severity, total: count(issues.id) })
    .from(issues)
    .where(and(eq(issues.orgId, orgId), inArray(issues.status, ['open', 'in_progress', 'blocked'])))
    .groupBy(issues.severity)

  const byStatus = await db
    .select({ status: issues.status, total: count(issues.id) })
    .from(issues)
    .where(eq(issues.orgId, orgId))
    .groupBy(issues.status)

  return c.json({ bySeverity, byStatus })
})

routes.get('/export.csv', requirePermission('issue:read'), async (c) => {
  const orgId = c.get('org').id
  const rows = await db
    .select({ issue: issues, site: sites, assignee: assigneeUser })
    .from(issues)
    .innerJoin(sites, eq(issues.siteId, sites.id))
    .leftJoin(assigneeUser, eq(issues.assigneeId, assigneeUser.id))
    .where(eq(issues.orgId, orgId))
    .orderBy(desc(issues.createdAt))
    .limit(5000)

  // Exported files are read by whoever downloads them, so the browser's
  // requested language wins over the signed-in user's.
  const locale = exportLocale(c.req.header('accept-language'), c.get('org').locale)
  const label = (key: string): string => translate(locale, key)

  const csv = toCsv(
    rows.map((row) => ({
      reference: row.issue.code,
      title: row.issue.title,
      severity: row.issue.severity,
      status: row.issue.status,
      site: row.site.name,
      assignee: row.assignee?.name ?? '',
      dueDate: row.issue.dueDate?.toISOString().slice(0, 10) ?? '',
      createdAt: row.issue.createdAt.toISOString().slice(0, 10),
      closedAt: row.issue.closedAt?.toISOString().slice(0, 10) ?? '',
      daysOpen: Math.max(
        0,
        Math.floor(
          ((row.issue.closedAt ?? new Date()).getTime() - row.issue.createdAt.getTime()) / 86_400_000,
        ),
      ),
      rootCause: row.issue.rootCause ?? '',
      resolution: row.issue.resolutionNote ?? '',
    })),
    [
      { key: 'reference', label: label('csv.reference') },
      { key: 'title', label: label('csv.title') },
      { key: 'severity', label: label('csv.severity') },
      { key: 'status', label: label('csv.status') },
      { key: 'site', label: label('csv.site') },
      { key: 'assignee', label: label('csv.assignee') },
      { key: 'dueDate', label: label('csv.dueDate') },
      { key: 'createdAt', label: label('csv.createdAt') },
      { key: 'closedAt', label: label('csv.closedAt') },
      { key: 'daysOpen', label: label('csv.daysOpen') },
      { key: 'rootCause', label: label('csv.rootCause') },
      { key: 'resolution', label: label('csv.resolution') },
    ],
  )

  c.header('Content-Type', 'text/csv; charset=utf-8')
  c.header('Content-Disposition', 'attachment; filename="corrective-actions.csv"')
  return c.body(csv)
})

routes.post('/', requirePermission('issue:create'), async (c) => {
  const body = validate(createSchema, await c.req.json())
  const actor = c.get('user')
  const orgId = c.get('org').id

  if (body.clientId) {
    const [existing] = await db
      .select()
      .from(issues)
      .where(and(eq(issues.clientId, body.clientId), eq(issues.orgId, orgId)))
      .limit(1)
    if (existing) return c.json({ issue: serializeIssue(existing), idempotent: true }, 200)
  }

  // 404 for a site or inspection owned by another instance.
  const [site] = await db
    .select()
    .from(sites)
    .where(and(eq(sites.id, body.siteId), eq(sites.orgId, orgId)))
    .limit(1)
  if (!site) throw notFound('Site not found')

  let inspection: typeof inspections.$inferSelect | null = null
  if (body.inspectionId) {
    const [found] = await db
      .select()
      .from(inspections)
      .where(and(eq(inspections.id, body.inspectionId), eq(inspections.orgId, orgId)))
      .limit(1)
    if (!found) throw notFound('Inspection not found')
    inspection = found
  }

  await requireAssignee(body.assigneeId, orgId, actor.isPlatformAdmin)

  const now = new Date()
  const row: typeof issues.$inferSelect = {
    id: newId('iss'),
    code: await nextIssueCode(),
    title: body.title,
    description: body.description ?? null,
    severity: body.severity,
    status: body.status,
    category: body.category ?? null,
    orgId,
    siteId: body.siteId,
    inspectionId: body.inspectionId ?? null,
    answerId: body.answerId ?? null,
    itemId: body.itemId ?? null,
    prompt: body.prompt ?? null,
    photoIds: body.photoIds ?? null,
    assigneeId: body.assigneeId ?? null,
    dueDate: body.dueDate ? new Date(body.dueDate) : null,
    rootCause: null,
    immediateAction: body.immediateAction ?? null,
    resolutionNote: null,
    resolvedAt: null,
    verifiedAt: null,
    verifiedBy: null,
    closedAt: null,
    clientId: body.clientId ?? null,
    createdBy: actor.id,
    createdAt: now,
    updatedAt: now,
  }
  await db.insert(issues).values(row)

  if (inspection && !inspection.assigneeId && body.assigneeId) {
    await db
      .update(inspections)
      .set({ assigneeId: body.assigneeId })
      .where(and(eq(inspections.id, inspection.id), eq(inspections.orgId, orgId)))
  }

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'issue.created',
    entity: 'issue',
    entityId: row.id,
    summary: `${actor.name} raised ${row.code} (${row.severity}) — ${row.title.slice(0, 70)}`,
    meta: { severity: row.severity, site: site.name, inspectionId: row.inspectionId },
  })
  broadcast('issue.created', { orgId, id: row.id, code: row.code, severity: row.severity, title: row.title })
  emitWebhookEvent(orgId, 'issue.created', {
    id: row.id,
    code: row.code,
    title: row.title,
    severity: row.severity,
    siteId: row.siteId,
    assigneeId: row.assigneeId,
  })

  return c.json({ issue: serializeIssue(row) }, 201)
})

routes.get('/:id', requirePermission('issue:read'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const [row] = await db
    .select({ issue: issues, site: sites, assignee: assigneeUser, author: authorUser })
    .from(issues)
    .innerJoin(sites, eq(issues.siteId, sites.id))
    .leftJoin(assigneeUser, eq(issues.assigneeId, assigneeUser.id))
    .leftJoin(authorUser, eq(issues.createdBy, authorUser.id))
    .where(and(eq(issues.id, id), eq(issues.orgId, orgId)))
    .limit(1)

  if (!row) throw notFound('Issue not found')

  const [commentRows, authorRows, inspectionRow] = await Promise.all([
    db
      .select()
      .from(comments)
      .where(and(eq(comments.issueId, id), eq(comments.orgId, orgId)))
      .orderBy(asc(comments.createdAt)),
    // Only people of this instance can author a comment here.
    db
      .select({ user: users })
      .from(memberships)
      .innerJoin(users, eq(memberships.userId, users.id))
      .where(eq(memberships.orgId, orgId)),
    row.issue.inspectionId
      ? db
          .select({ code: inspections.code, title: inspections.title, id: inspections.id })
          .from(inspections)
          .where(and(eq(inspections.id, row.issue.inspectionId), eq(inspections.orgId, orgId)))
          .limit(1)
      : Promise.resolve([]),
  ])
  const usersById = new Map(authorRows.map((entry) => [entry.user.id, entry.user]))

  return c.json({
    issue: serializeIssue(row.issue, {
      siteName: row.site.name,
      assigneeName: row.assignee?.name ?? null,
      createdByName: row.author?.name ?? null,
      inspectionCode: inspectionRow[0]?.code ?? null,
      commentCount: commentRows.length,
    }),
    comments: commentRows.map((comment) =>
      serializeComment(comment, usersById.get(comment.userId) ?? null),
    ),
    inspection: inspectionRow[0] ?? null,
  })
})

routes.patch('/:id', requirePermission('issue:create'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const body = validate(patchSchema, await c.req.json())
  const actor = c.get('user')

  const [existing] = await db
    .select()
    .from(issues)
    .where(and(eq(issues.id, id), eq(issues.orgId, orgId)))
    .limit(1)
  if (!existing) throw notFound('Issue not found')

  const canManageAll = actor.permissions.includes('*') || actor.permissions.includes('issue:manage')
  const canVerify = actor.permissions.includes('*') || actor.permissions.includes('issue:verify')
  const isOwner = existing.createdBy === actor.id
  const isAssignee = existing.assigneeId === actor.id
  if (!canManageAll && !isOwner && !isAssignee) {
    throw forbidden('You can only update issues you raised or own')
  }
  if (body.severity && !canManageAll && !isOwner) {
    throw forbidden('Only the reporter can change severity')
  }

  const now = new Date()
  const patch: Record<string, unknown> = { updatedAt: now }
  for (const key of [
    'title',
    'description',
    'severity',
    'category',
    'photoIds',
    'rootCause',
    'immediateAction',
  ] as const) {
    if (body[key] !== undefined) patch[key] = body[key] ?? null
  }
  if (body.assigneeId !== undefined) {
    await requireAssignee(body.assigneeId, orgId, actor.isPlatformAdmin)
    patch.assigneeId = body.assigneeId
  }
  if (body.dueDate !== undefined) patch.dueDate = body.dueDate ? new Date(body.dueDate) : null

  if (body.status !== undefined && body.status !== existing.status) {
    if (existing.status === 'closed' && body.status !== 'open') {
      throw conflict('A closed action can only be re-opened')
    }
    if (body.status === 'closed') {
      const requireVerification = c.get('org').settings.requireVerification !== false
      if (requireVerification ? !canVerify : !canVerify && !canManageAll) {
        throw forbidden('Only a verifier can close this corrective action')
      }
    }
    if (body.status === 'not_required' && !canManageAll && !canVerify) {
      throw forbidden('Only a manager or verifier can mark an action not required')
    }
    patch.status = body.status
    if (body.status === 'resolved') {
      patch.resolvedAt = now
      patch.resolutionNote = body.resolutionNote ?? existing.resolutionNote
      if (!patch.resolutionNote && !body.resolutionNote) {
        throw badRequest('Describe how it was fixed before resolving')
      }
    }
    if (body.status === 'closed') {
      patch.closedAt = now
      // Closing without a prior verification is allowed for verifiers, and recorded.
      if (!existing.verifiedAt) patch.verifiedBy = actor.id
    }
    if (body.status === 'open') {
      patch.resolvedAt = null
      patch.closedAt = null
    }
  } else if (body.resolutionNote !== undefined) {
    patch.resolutionNote = body.resolutionNote
  }

  await db.update(issues).set(patch).where(and(eq(issues.id, id), eq(issues.orgId, orgId)))
  const [updated] = await db
    .select()
    .from(issues)
    .where(and(eq(issues.id, id), eq(issues.orgId, orgId)))
    .limit(1)

  const statusChanged = body.status !== undefined && body.status !== existing.status
  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: statusChanged ? `issue.${body.status}` : 'issue.updated',
    entity: 'issue',
    entityId: id,
    summary: statusChanged
      ? `${actor.name} moved ${existing.code} to ${body.status}`
      : `${actor.name} updated ${existing.code}`,
    meta: { fields: Object.keys(patch).filter((key) => key !== 'updatedAt') },
  })
  broadcast('issue.updated', { orgId, id, code: existing.code, status: updated!.status })
  emitWebhookEvent(orgId, 'issue.updated', {
    id,
    code: existing.code,
    status: updated!.status,
    assigneeId: updated!.assigneeId,
    fields: Object.keys(patch).filter((key) => key !== 'updatedAt'),
  })

  if (statusChanged) {
    await db.insert(comments).values({
      id: newId('cmt'),
      issueId: id,
      userId: actor.id,
      orgId,
      body: body.resolutionNote ?? `Status changed to ${body.status}`,
      kind: 'status_change',
      createdAt: now,
    })
  }

  return c.json({ issue: serializeIssue(updated!) })
})

/** Explicit verification step by a manager before an action can close. */
routes.post('/:id/verify', requirePermission('issue:verify'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const actor = c.get('user')
  const [existing] = await db
    .select()
    .from(issues)
    .where(and(eq(issues.id, id), eq(issues.orgId, orgId)))
    .limit(1)
  if (!existing) throw notFound('Issue not found')
  if (existing.status !== 'resolved' && existing.status !== 'closed') {
    throw conflict('Only a resolved action can be verified')
  }

  const now = new Date()
  await db
    .update(issues)
    .set({ status: 'closed', verifiedAt: now, verifiedBy: actor.id, closedAt: now, updatedAt: now })
    .where(and(eq(issues.id, id), eq(issues.orgId, orgId)))

  await db.insert(comments).values({
    id: newId('cmt'),
    issueId: id,
    userId: actor.id,
    orgId,
    body: 'Verified and closed',
    kind: 'status_change',
    createdAt: now,
  })

  const [updated] = await db
    .select()
    .from(issues)
    .where(and(eq(issues.id, id), eq(issues.orgId, orgId)))
    .limit(1)
  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'issue.verified',
    entity: 'issue',
    entityId: id,
    summary: `${actor.name} verified and closed ${existing.code}`,
  })
  broadcast('issue.updated', { orgId, id, code: existing.code, status: 'closed' })
  emitWebhookEvent(orgId, 'issue.verified', {
    id,
    code: existing.code,
    verifiedBy: actor.id,
    verifiedAt: now.toISOString(),
  })

  return c.json({ issue: serializeIssue(updated!) })
})

routes.post('/:id/comments', requirePermission('issue:create'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const body = validate(commentSchema, await c.req.json())
  const actor = c.get('user')

  const [existing] = await db
    .select()
    .from(issues)
    .where(and(eq(issues.id, id), eq(issues.orgId, orgId)))
    .limit(1)
  if (!existing) throw notFound('Issue not found')

  const row = {
    id: newId('cmt'),
    issueId: id,
    userId: actor.id,
    orgId,
    body: body.body,
    kind: body.kind,
    createdAt: new Date(),
  }
  await db.insert(comments).values(row)
  await db.update(issues).set({ updatedAt: row.createdAt }).where(and(eq(issues.id, id), eq(issues.orgId, orgId)))

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'issue.commented',
    entity: 'issue',
    entityId: id,
    summary: `${actor.name} commented on ${existing.code}`,
  })

  return c.json({ comment: serializeComment(row, actor) }, 201)
})

/** QR label for a physical action card. */
routes.get('/:id/qr', requirePermission('issue:read'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const [row] = await db
    .select({ issue: issues, site: sites })
    .from(issues)
    .innerJoin(sites, eq(issues.siteId, sites.id))
    .where(and(eq(issues.id, id), eq(issues.orgId, orgId)))
    .limit(1)
  if (!row) throw notFound('Issue not found')

  const origin = requestOrigin(c)
  return c.json({
    url: `${origin}/issues/${row.issue.id}`,
    issue: { id: row.issue.id, code: row.issue.code, title: row.issue.title, site: row.site.name },
  })
})

/** Reassign every open action of an inspector to someone else (bulk operation). */
routes.post('/bulk-assign', requirePermission('issue:manage'), async (c) => {
  const orgId = c.get('org').id
  const body = validate(
    z.object({ issueIds: z.array(z.string()).min(1).max(200), assigneeId: z.string().min(1) }),
    await c.req.json(),
  )
  const actor = c.get('user')

  await requireAssignee(body.assigneeId, orgId, actor.isPlatformAdmin)

  const updatedRows = await db
    .update(issues)
    .set({ assigneeId: body.assigneeId, updatedAt: new Date() })
    .where(
      and(
        eq(issues.orgId, orgId),
        inArray(issues.id, body.issueIds),
        ne(issues.status, 'closed'),
      ),
    )
    .returning({ id: issues.id })

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'issue.reassigned',
    entity: 'issue',
    entityId: null,
    summary: `${actor.name} reassigned ${updatedRows.length} action(s)`,
    meta: { assigneeId: body.assigneeId },
  })

  return c.json({ ok: true, updated: updatedRows.length })
})

export default routes
