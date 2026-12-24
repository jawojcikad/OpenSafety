import { Hono } from 'hono'
import { z } from 'zod'
import { and, asc, count, desc, eq, gte, inArray, sql } from 'drizzle-orm'
import { db } from '../db/client'
import { containsInsensitive } from '../db/dialect'
import {
  ISOLATION_MODES,
  ORG_MEMBERSHIP_ROLES,
  PLANS,
  inspections,
  issues,
  jobs,
  memberships,
  organizations,
  sites,
  uploads,
  users,
  type Plan,
} from '../db/schema'
import { PLAN_FEATURES, PLAN_LIMITS } from '../db/schema'
import { badRequest, conflict, notFound, validate } from '../lib/errors'
import { recordSync } from '../lib/audit'
import { intParam } from '../lib/request'
import { canonicalHost, createOrganization, upsertMembership } from '../lib/tenancy'
import { requireAuth, requirePlatformAdmin } from '../middleware/tenancy'
import { queuePurgeOrg, queueExportJob, queueDepth, recentJobs } from '../lib/queue'
import { subscriberCount } from '../lib/sse'
import { env } from '../env'
import type { AppEnv } from '../types'

/**
 * Control plane.
 *
 * Everything here is for the platform operator running the SaaS, not for a
 * customer. Guarded by `isPlatformAdmin` on the user record, so a normal
 * instance admin can never reach it even if they guess the path.
 */
const routes = new Hono<AppEnv>()

routes.use('*', requireAuth, requirePlatformAdmin)

/* ------------------------------------------------------------------ *
 * Fleet overview
 * ------------------------------------------------------------------ */

routes.get('/', async (c) => {
  const page = Math.max(1, intParam(c.req.query('page'), 1))
  const pageSize = Math.min(100, intParam(c.req.query('pageSize'), 25))
  const status = c.req.query('status')
  const search = c.req.query('q')?.trim()

  const filters = []
  if (status) filters.push(eq(organizations.status, status as never))
  if (search) filters.push(containsInsensitive(organizations.name, search))

  const where = filters.length ? and(...filters) : undefined

  const [rows, totals, planBreakdown, jobQueue] = await Promise.all([
    db
      .select()
      .from(organizations)
      .where(where)
      .orderBy(desc(organizations.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ value: count() }).from(organizations).where(where),
    db.select({ plan: organizations.plan, total: count() }).from(organizations).groupBy(organizations.plan),
    queueDepth(),
  ])

  const ids = rows.map((row) => row.id)
  const [memberCounts, siteCounts, inspectionCounts, openIssueCounts] = ids.length
    ? await Promise.all([
        db
          .select({ orgId: memberships.orgId, total: count() })
          .from(memberships)
          .where(and(inArray(memberships.orgId, ids), eq(memberships.status, 'active')))
          .groupBy(memberships.orgId),
        db.select({ orgId: sites.orgId, total: count() }).from(sites).where(inArray(sites.orgId, ids)).groupBy(sites.orgId),
        db
          .select({ orgId: inspections.orgId, total: count() })
          .from(inspections)
          .where(inArray(inspections.orgId, ids))
          .groupBy(inspections.orgId),
        db
          .select({ orgId: issues.orgId, total: count() })
          .from(issues)
          .where(and(inArray(issues.orgId, ids), inArray(issues.status, ['open', 'in_progress', 'blocked'])))
          .groupBy(issues.orgId),
      ])
    : [[], [], [], []]

  const map = (rows: { orgId: string; total: number }[]) => new Map(rows.map((row) => [row.orgId, row.total]))
  const memberMap = map(memberCounts as never)
  const siteMap = map(siteCounts as never)
  const inspectionMap = map(inspectionCounts as never)
  const issueMap = map(openIssueCounts as never)

  const monthStart = new Date()
  monthStart.setDate(1)
  monthStart.setHours(0, 0, 0, 0)

  return c.json({
    instances: rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      plan: row.plan,
      status: row.status,
      isolationMode: row.isolationMode,
      dataRegion: row.dataRegion,
      locale: row.defaultLocale,
      host: canonicalHost(row.slug),
      trialEndsAt: row.trialEndsAt?.toISOString() ?? null,
      suspendedAt: row.suspendedAt?.toISOString() ?? null,
      purgeScheduledAt: row.purgeScheduledAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      usage: {
        members: memberMap.get(row.id) ?? 0,
        sites: siteMap.get(row.id) ?? 0,
        inspections: inspectionMap.get(row.id) ?? 0,
        openIssues: issueMap.get(row.id) ?? 0,
      },
      limits: { ...PLAN_LIMITS[row.plan], ...(row.limits ?? {}) },
    })),
    page,
    pageSize,
    total: totals[0]?.value ?? 0,
    plans: planBreakdown,
    platform: {
      jobs: jobQueue,
      liveConnections: subscriberCount(),
      driver: env.dbDriver,
      region: env.nodeEnv,
      uptimeSeconds: Math.round(process.uptime()),
    },
  })
})

/** Fleet-wide counters for the ops dashboard. */
routes.get('/stats', async (c) => {
  const [instanceCount, userCount, inspectionCount, issueCount, storage, queue] = await Promise.all([
    db.select({ value: count() }).from(organizations),
    db.select({ value: count() }).from(users),
    db.select({ value: count() }).from(inspections),
    db.select({ value: count() }).from(issues),
    db.select({ value: sql<number>`coalesce(sum(${uploads.size}), 0)` }).from(uploads),
    queueDepth(),
  ])

  const last24h = await db
    .select({ value: count() })
    .from(inspections)
    .where(gte(inspections.createdAt, new Date(Date.now() - 86_400_000)))

  return c.json({
    instances: instanceCount[0]?.value ?? 0,
    users: userCount[0]?.value ?? 0,
    inspections: inspectionCount[0]?.value ?? 0,
    inspectionsLast24h: last24h[0]?.value ?? 0,
    issues: issueCount[0]?.value ?? 0,
    storageMb: Math.round(((storage[0]?.value ?? 0) as number) / 1024 / 1024),
    queue,
    jobs: await recentJobs(10),
  })
})

/* ------------------------------------------------------------------ *
 * Provisioning
 * ------------------------------------------------------------------ */

routes.post('/', async (c) => {
  const actor = c.get('user')
  const body = validate(
    z.object({
      name: z.string().trim().min(2).max(140),
      slug: z.string().trim().max(48).optional(),
      plan: z.enum(PLANS).default('starter'),
      isolationMode: z.enum(ISOLATION_MODES).default('shared'),
      locale: z.string().min(2).max(10).default('en'),
      timezone: z.string().min(1).max(64).default('UTC'),
      dataRegion: z.string().min(2).max(40).default('eu-central-1'),
      contactEmail: z.string().email().nullish(),
      ownerEmail: z
        .string()
        .email()
        .nullish()
        .describe('Creates the instance and makes this address its first administrator'),
      /** Dedicated Postgres schema/database names when isolating physically. */
      instanceSchema: z.string().trim().max(63).nullish(),
      instanceDatabase: z.string().trim().max(63).nullish(),
    }),
    await c.req.json(),
  )

  let org
  try {
    org = await createOrganization({
      name: body.name,
      slug: body.slug,
      plan: body.plan,
      isolationMode: body.isolationMode,
      locale: body.locale,
      timezone: body.timezone,
      dataRegion: body.dataRegion,
      createdBy: actor.id,
      contactEmail: body.contactEmail ?? null,
    })
  } catch (error) {
    throw conflict(error instanceof Error ? error.message : 'Could not create the instance')
  }

  if (body.isolationMode !== 'shared') {
    const schemaName = body.instanceSchema ?? `os_${org.slug.replace(/-/g, '_')}`
    const databaseName = body.instanceDatabase ?? `os_${org.slug.replace(/-/g, '_')}`
    await db
      .update(organizations)
      .set({
        instanceSchema: body.isolationMode === 'schema' ? schemaName : null,
        instanceDatabase: body.isolationMode === 'database' ? databaseName : null,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, org.id))
  }

  let ownerCreated = false
  if (body.ownerEmail) {
    const [owner] = await db.select().from(users).where(eq(users.email, body.ownerEmail.toLowerCase())).limit(1)
    if (owner) {
      await upsertMembership({ orgId: org.id, userId: owner.id, role: 'admin', invitedBy: actor.id })
      ownerCreated = true
    } else {
      throw badRequest(
        `No user exists for ${body.ownerEmail}. Create the user first, then re-run with ownerEmail to grant access.`,
      )
    }
  }

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    action: 'platform.instance_created',
    entity: 'organization',
    entityId: org.id,
    summary: `${actor.name} provisioned instance ${org.name} (${org.slug}, ${org.plan})`,
    meta: { isolationMode: body.isolationMode, dataRegion: body.dataRegion, ownerCreated },
  })

  return c.json(
    {
      instance: { id: org.id, name: org.name, slug: org.slug, host: canonicalHost(org.slug) },
      plan: org.plan,
      limits: org.limits,
      features: org.features,
      ownerCreated,
    },
    201,
  )
})

routes.get('/:id', async (c) => {
  const id = c.req.param('id')
  const [row] = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1)
  if (!row) throw notFound('Instance not found')

  const [memberRows, siteCount, inspectionCount, openIssues, storage, jobRows] = await Promise.all([
    db
      .select({ membership: memberships, user: users })
      .from(memberships)
      .innerJoin(users, eq(memberships.userId, users.id))
      .where(eq(memberships.orgId, id))
      .orderBy(asc(users.name)),
    db.select({ value: count() }).from(sites).where(eq(sites.orgId, id)),
    db.select({ value: count() }).from(inspections).where(eq(inspections.orgId, id)),
    db
      .select({ value: count() })
      .from(issues)
      .where(and(eq(issues.orgId, id), sql`${issues.status} in ('open','in_progress','blocked')`)),
    db.select({ value: sql<number>`coalesce(sum(${uploads.size}), 0)` }).from(uploads).where(eq(uploads.orgId, id)),
    recentJobs(10, id),
  ])

  return c.json({
    instance: {
      id: row.id,
      name: row.name,
      slug: row.slug,
      plan: row.plan,
      status: row.status,
      isolationMode: row.isolationMode,
      instanceSchema: row.instanceSchema,
      instanceDatabase: row.instanceDatabase,
      dataRegion: row.dataRegion,
      locale: row.defaultLocale,
      timezone: row.defaultTimezone,
      contactName: row.contactName,
      contactEmail: row.contactEmail,
      branding: row.branding,
      settings: row.settings,
      features: row.features,
      limits: row.limits,
      trialEndsAt: row.trialEndsAt?.toISOString() ?? null,
      suspendedAt: row.suspendedAt?.toISOString() ?? null,
      purgeScheduledAt: row.purgeScheduledAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    },
    usage: {
      members: memberRows.length,
      sites: siteCount[0]?.value ?? 0,
      inspections: inspectionCount[0]?.value ?? 0,
      openIssues: openIssues[0]?.value ?? 0,
      storageMb: Math.round(((storage[0]?.value ?? 0) as number) / 1024 / 1024),
    },
    members: memberRows.map((entry) => ({
      id: entry.user.id,
      name: entry.user.name,
      email: entry.user.email,
      role: entry.membership.role,
      status: entry.membership.status,
      lastLoginAt: entry.user.lastLoginAt?.toISOString() ?? null,
    })),
    jobs: jobRows,
    presets: { plans: PLANS, isolationModes: ISOLATION_MODES, roles: ORG_MEMBERSHIP_ROLES },
    planCatalog: { limits: PLAN_LIMITS, features: PLAN_FEATURES },
  })
})

routes.patch('/:id', async (c) => {
  const id = c.req.param('id')
  const actor = c.get('user')
  const body = validate(
    z.object({
      name: z.string().trim().min(2).max(140).optional(),
      plan: z.enum(PLANS).optional(),
      status: z.enum(['active', 'suspended', 'closed']).optional(),
      dataRegion: z.string().min(2).max(40).optional(),
      defaultLocale: z.string().min(2).max(10).optional(),
      defaultTimezone: z.string().min(1).max(64).optional(),
      limits: z
        .object({
          seats: z.number().int().min(0).optional(),
          sites: z.number().int().min(0).optional(),
          inspectionsPerMonth: z.number().int().min(0).optional(),
          storageMb: z.number().int().min(0).optional(),
          webhooks: z.number().int().min(0).optional(),
          apiCallsPerDay: z.number().int().min(0).optional(),
        })
        .optional(),
      features: z.record(z.string(), z.boolean()).optional(),
      /** Extend a trial by N days. */
      extendTrialDays: z.number().int().min(0).max(365).optional(),
    }),
    await c.req.json(),
  )

  const [row] = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1)
  if (!row) throw notFound('Instance not found')

  const patch: Record<string, unknown> = { updatedAt: new Date() }
  if (body.name !== undefined) patch.name = body.name
  if (body.plan !== undefined) {
    patch.plan = body.plan
    // Re-apply the new plan's defaults cleanly so downgrades actually revoke
    // higher-tier limits and features; only explicit overrides in this request win.
    patch.limits = { ...PLAN_LIMITS[body.plan as Plan], ...(body.limits ?? {}) }
    patch.features = { ...PLAN_FEATURES[body.plan as Plan], ...(body.features ?? {}) }
  } else if (body.limits || body.features) {
    if (body.limits) patch.limits = { ...(row.limits ?? PLAN_LIMITS[row.plan]), ...body.limits }
    if (body.features) patch.features = { ...(row.features ?? PLAN_FEATURES[row.plan]), ...body.features }
  }
  if (body.dataRegion !== undefined) patch.dataRegion = body.dataRegion
  if (body.defaultLocale !== undefined) patch.defaultLocale = body.defaultLocale
  if (body.defaultTimezone !== undefined) patch.defaultTimezone = body.defaultTimezone
  if (body.status !== undefined) {
    patch.status = body.status
    patch.suspendedAt = body.status === 'suspended' ? new Date() : null
  }
  if (body.extendTrialDays !== undefined) {
    patch.trialEndsAt = new Date((row.trialEndsAt ?? new Date()).getTime() + body.extendTrialDays * 86_400_000)
  }

  await db.update(organizations).set(patch).where(eq(organizations.id, id))

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: id,
    action: 'platform.instance_updated',
    entity: 'organization',
    entityId: id,
    summary: `${actor.name} updated instance ${row.name}`,
    meta: { fields: Object.keys(patch).filter((key) => key !== 'updatedAt') },
  })

  const [updated] = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1)
  return c.json({ instance: { id: updated!.id, name: updated!.name, plan: updated!.plan, status: updated!.status } })
})

/**
 * Erasure: schedules a purge job and marks the instance so nothing new can be
 * written. The worker performs the actual deletion, which keeps a multi-gigabyte
 * delete off the request path.
 */
routes.post('/:id/purge', async (c) => {
  const id = c.req.param('id')
  const actor = c.get('user')
  const body = validate(
    z.object({
      /** Hard delete now, or honour a grace period for an accidental click. */
      graceHours: z.number().int().min(0).max(720).default(72),
      exportFirst: z.boolean().default(true),
    }),
    await c.req.json().catch(() => ({})),
  )

  const [row] = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1)
  if (!row) throw notFound('Instance not found')

  const purgeAt = new Date(Date.now() + body.graceHours * 3_600_000)
  await db
    .update(organizations)
    .set({ status: 'purging', purgeScheduledAt: purgeAt, updatedAt: new Date() })
    .where(eq(organizations.id, id))

  let exportJobId: string | null = null
  if (body.exportFirst) {
    exportJobId = await queueExportJob({
      orgId: id,
      requestedBy: actor.id,
      include: ['sites', 'templates', 'inspections', 'issues', 'audit'],
      format: 'ndjson',
    })
  }

  const purgeJobId = await queuePurgeOrg(id, purgeAt)

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: id,
    action: 'platform.instance_purge_scheduled',
    entity: 'organization',
    entityId: id,
    summary: `${actor.name} scheduled erasure of instance ${row.name}`,
    meta: { purgeAt: purgeAt.toISOString(), exportJobId, purgeJobId },
  })

  return c.json({ purgeAt: purgeAt.toISOString(), purgeJobId, exportJobId, status: 'purging' }, 202)
})

routes.post('/:id/cancel-purge', async (c) => {
  const id = c.req.param('id')
  const actor = c.get('user')
  const [row] = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1)
  if (!row) throw notFound('Instance not found')
  if (row.status !== 'purging') {
    throw conflict('This instance is not scheduled for erasure')
  }

  await db
    .update(organizations)
    .set({ status: 'active', purgeScheduledAt: null, updatedAt: new Date() })
    .where(eq(organizations.id, id))

  // Cancel any pending erasure job so it never runs after cancellation.
  await db
    .update(jobs)
    .set({ status: 'cancelled', updatedAt: new Date() })
    .where(and(eq(jobs.orgId, id), eq(jobs.kind, 'org.purge'), eq(jobs.status, 'pending')))

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: id,
    action: 'platform.instance_purge_cancelled',
    entity: 'organization',
    entityId: id,
    summary: `${actor.name} cancelled the erasure of instance ${row.name}`,
  })
  return c.json({ ok: true })
})

/* ------------------------------------------------------------------ *
 * Job inspection
 * ------------------------------------------------------------------ */

routes.get('/jobs/list', async (c) => {
  return c.json({
    jobs: await recentJobs(Math.min(200, intParam(c.req.query('limit'), 50))),
    depth: await queueDepth(),
  })
})

routes.post('/jobs/:id/retry', async (c) => {
  const id = c.req.param('id')
  const [existing] = await db.select({ id: jobs.id }).from(jobs).where(eq(jobs.id, id)).limit(1)
  if (!existing) throw notFound('Job not found')
  await db
    .update(jobs)
    .set({
      status: 'pending',
      attempts: 0,
      lastError: null,
      runAt: new Date(),
      lockedBy: null,
      lockedAt: null,
      updatedAt: new Date(),
    })
    .where(eq(jobs.id, id))
  return c.json({ ok: true })
})

/* ------------------------------------------------------------------ *
 * Platform operators
 * ------------------------------------------------------------------ */

routes.post('/operators', async (c) => {
  const actor = c.get('user')
  const body = validate(z.object({ email: z.string().email(), name: z.string().min(2).max(80).optional() }), await c.req.json())

  const [user] = await db.select().from(users).where(eq(users.email, body.email.toLowerCase())).limit(1)
  if (!user) throw notFound('No such user — they must sign in once before being made a platform operator')

  await db.update(users).set({ isPlatformAdmin: true }).where(eq(users.id, user.id))
  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: null,
    action: 'platform.operator_granted',
    entity: 'user',
    entityId: user.id,
    summary: `${actor.name} granted platform operator rights to ${user.email}`,
  })
  return c.json({ ok: true, userId: user.id })
})

export default routes
