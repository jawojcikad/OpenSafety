import { Hono } from 'hono'
import { and, count, desc, eq, gte, lte, or, type SQL } from 'drizzle-orm'
import { db } from '../db/client'
import { containsInsensitive } from '../db/dialect'
import { auditLog } from '../db/schema'
import { badRequest } from '../lib/errors'
import { serializeAuditEntry } from '../lib/serialize'
import { dateParam, intParam } from '../lib/request'
import { requireAuth, requirePermission } from '../middleware/auth'
import type { AppEnv } from '../types'

const routes = new Hono<AppEnv>()
routes.use('*', requireAuth, requirePermission('audit:read'))

routes.get('/', async (c) => {
  const orgId = c.get('org').id
  // The trail is per instance: entries of other instances are never readable here.
  const filters: SQL[] = [eq(auditLog.orgId, orgId)]
  if (c.req.query('entity')) filters.push(eq(auditLog.entity, c.req.query('entity')!))
  if (c.req.query('entityId')) filters.push(eq(auditLog.entityId, c.req.query('entityId')!))
  if (c.req.query('userId')) filters.push(eq(auditLog.userId, c.req.query('userId')!))
  if (c.req.query('action')) filters.push(eq(auditLog.action, c.req.query('action')!))
  if (c.req.query('from')) {
    const fromDate = dateParam(c.req.query('from'))
    if (!fromDate) throw badRequest('Invalid "from" date')
    filters.push(gte(auditLog.at, fromDate))
  }
  if (c.req.query('to')) {
    const toDate = dateParam(c.req.query('to'))
    if (!toDate) throw badRequest('Invalid "to" date')
    filters.push(lte(auditLog.at, toDate))
  }

  const search = c.req.query('q')?.trim()
  if (search) {
    filters.push(or(containsInsensitive(auditLog.summary, search), containsInsensitive(auditLog.actorName, search))!)
  }

  const pageSize = Math.min(200, intParam(c.req.query('pageSize'), 50))
  const page = Math.max(1, intParam(c.req.query('page'), 1))
  const where = and(...filters)

  const [rows, totals, actions] = await Promise.all([
    db
      .select()
      .from(auditLog)
      .where(where)
      .orderBy(desc(auditLog.at))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ value: count(auditLog.id) }).from(auditLog).where(where),
    db
      .selectDistinct({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.orgId, orgId))
      .orderBy(auditLog.action),
  ])

  const total = totals[0]?.value ?? 0

  return c.json({
    entries: rows.map(serializeAuditEntry),
    actions: actions.map((row) => row.action),
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  })
})

export default routes
