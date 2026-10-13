import { Hono } from 'hono'
import { z } from 'zod'
import { and, asc, count, eq, like, ne, or, sql, type SQL } from 'drizzle-orm'
import { db } from '../db/client'
import { inspections, issues, sites } from '../db/schema'
import { badRequest, conflict, notFound, validate } from '../lib/errors'
import { record } from '../lib/audit'
import { newId, randomToken } from '../lib/ids'
import { boolParam } from '../lib/request'
import { serializeSite } from '../lib/serialize'
import { requireAuth, requireRole } from '../middleware/auth'
import type { AppEnv } from '../types'

const routes = new Hono<AppEnv>()
routes.use('*', requireAuth)

const siteSchema = z.object({
  name: z.string().trim().min(2, 'Site name is required').max(120),
  code: z
    .string()
    .trim()
    .min(2)
    .max(20)
    .regex(/^[A-Za-z0-9-_]+$/, 'Code may only contain letters, numbers, - and _')
    .transform((value) => value.toUpperCase()),
  address: z.string().trim().max(240).nullish(),
  region: z.string().trim().max(80).nullish(),
  contactName: z.string().trim().max(120).nullish(),
  notes: z.string().trim().max(2000).nullish(),
})

const patchSchema = siteSchema.partial().extend({ isActive: z.boolean().optional() })

routes.get('/', async (c) => {
  const orgId = c.get('org').id
  const search = c.req.query('q')?.trim()
  const includeArchived = boolParam(c.req.query('includeArchived'))

  const filters: SQL[] = [eq(sites.orgId, orgId)]
  if (!includeArchived) filters.push(eq(sites.isActive, true))
  if (search) {
    const pattern = `%${search}%`
    filters.push(or(like(sites.name, pattern), like(sites.code, pattern))!)
  }

  const rows = await db
    .select()
    .from(sites)
    .where(and(...filters))
    .orderBy(asc(sites.name))

  // One grouped query instead of N+1 lookups.
  const stats = await db
    .select({
      siteId: inspections.siteId,
      inspections: count(inspections.id),
      avgCompliance: sql<number | null>`avg(${inspections.compliancePct})`,
    })
    .from(inspections)
    .where(and(eq(inspections.orgId, orgId), ne(inspections.status, 'draft')))
    .groupBy(inspections.siteId)

  const openIssues = await db
    .select({ siteId: issues.siteId, total: count(issues.id) })
    .from(issues)
    .where(and(eq(issues.orgId, orgId), sql`${issues.status} in ('open','in_progress','blocked')`))
    .groupBy(issues.siteId)

  const bySite = new Map(stats.map((row) => [row.siteId, row]))
  const issuesBySite = new Map(openIssues.map((row) => [row.siteId, row.total]))

  return c.json({
    sites: rows.map((row) =>
      serializeSite(row, {
        inspections: bySite.get(row.id)?.inspections ?? 0,
        openIssues: issuesBySite.get(row.id) ?? 0,
        compliance:
          bySite.get(row.id)?.avgCompliance === null || bySite.get(row.id)?.avgCompliance === undefined
            ? null
            : Math.round((bySite.get(row.id)!.avgCompliance as number) * 10) / 10,
      }),
    ),
  })
})

routes.get('/:id', async (c) => {
  const orgId = c.get('org').id
  const [row] = await db
    .select()
    .from(sites)
    .where(and(eq(sites.id, c.req.param('id')), eq(sites.orgId, orgId)))
    .limit(1)
  if (!row) throw notFound('Site not found')
  return c.json({ site: serializeSite(row) })
})

routes.post('/', requireRole('admin', 'manager'), async (c) => {
  const body = validate(siteSchema, await c.req.json())
  const orgId = c.get('org').id

  // Site codes are unique per instance, not globally.
  const [existing] = await db
    .select({ id: sites.id })
    .from(sites)
    .where(and(eq(sites.code, body.code), eq(sites.orgId, orgId)))
    .limit(1)
  if (existing) throw conflict(`Site code ${body.code} is already in use`)

  const actor = c.get('user')
  const row: typeof sites.$inferSelect = {
    id: newId('sit'),
    name: body.name,
    code: body.code,
    address: body.address ?? null,
    region: body.region ?? null,
    contactName: body.contactName ?? null,
    notes: body.notes ?? null,
    kind: 'site',
    parentId: null,
    criticality: null,
    orgId,
    qrToken: randomToken(12),
    isActive: true,
    createdBy: actor.id,
    createdAt: new Date(),
  }
  await db.insert(sites).values(row)

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'site.created',
    entity: 'site',
    entityId: row.id,
    summary: `${actor.name} added site ${row.name}`,
  })

  return c.json({ site: serializeSite(row) }, 201)
})

routes.patch('/:id', requireRole('admin', 'manager'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const body = validate(patchSchema, await c.req.json())
  const actor = c.get('user')

  const [existing] = await db
    .select()
    .from(sites)
    .where(and(eq(sites.id, id), eq(sites.orgId, orgId)))
    .limit(1)
  if (!existing) throw notFound('Site not found')

  if (body.code && body.code !== existing.code) {
    const [clash] = await db
      .select({ id: sites.id })
      .from(sites)
      .where(and(eq(sites.code, body.code), eq(sites.orgId, orgId)))
      .limit(1)
    if (clash) throw conflict(`Site code ${body.code} is already in use`)
  }

  const patch: Record<string, unknown> = {}
  for (const key of ['name', 'code', 'address', 'region', 'contactName', 'notes', 'isActive'] as const) {
    if (body[key] !== undefined) patch[key] = body[key]
  }
  await db.update(sites).set(patch).where(and(eq(sites.id, id), eq(sites.orgId, orgId)))

  const [updated] = await db
    .select()
    .from(sites)
    .where(and(eq(sites.id, id), eq(sites.orgId, orgId)))
    .limit(1)
  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'site.updated',
    entity: 'site',
    entityId: id,
    summary: `${actor.name} updated site ${existing.name}`,
    meta: { fields: Object.keys(patch) },
  })

  return c.json({ site: serializeSite(updated!) })
})

/** Soft delete: historical inspections must keep their site. */
routes.delete('/:id', requireRole('admin'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const actor = c.get('user')
  const [existing] = await db
    .select()
    .from(sites)
    .where(and(eq(sites.id, id), eq(sites.orgId, orgId)))
    .limit(1)
  if (!existing) throw notFound('Site not found')

  const [used] = await db
    .select({ value: count(inspections.id) })
    .from(inspections)
    .where(and(eq(inspections.siteId, id), eq(inspections.orgId, orgId)))
  if ((used?.value ?? 0) > 0) {
    await db.update(sites).set({ isActive: false }).where(and(eq(sites.id, id), eq(sites.orgId, orgId)))
    record({
      userId: actor.id,
      actorName: actor.name,
      orgId,
      requestId: c.get('requestId'),
      action: 'site.archived',
      entity: 'site',
      entityId: id,
      summary: `${actor.name} archived site ${existing.name} (history kept)`,
    })
    return c.json({ ok: true, archived: true })
  }

  await db.delete(sites).where(and(eq(sites.id, id), eq(sites.orgId, orgId)))
  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'site.deleted',
    entity: 'site',
    entityId: id,
    summary: `${actor.name} deleted site ${existing.name}`,
  })
  return c.json({ ok: true, archived: false })
})

/** Printable QR label payload — the client renders the actual QR bitmap. */
routes.get('/:id/qr', async (c) => {
  const orgId = c.get('org').id
  const [row] = await db
    .select()
    .from(sites)
    .where(and(eq(sites.id, c.req.param('id')), eq(sites.orgId, orgId)))
    .limit(1)
  if (!row) throw notFound('Site not found')
  if (!row.qrToken) throw badRequest('This site has no QR label yet')

  const origin = new URL(c.req.url).origin
  return c.json({
    token: row.qrToken,
    url: `${origin}/?site=${row.qrToken}`,
    site: { id: row.id, name: row.name, code: row.code },
  })
})

export default routes
