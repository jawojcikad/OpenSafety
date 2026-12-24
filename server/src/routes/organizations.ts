import { Hono } from 'hono'
import { z } from 'zod'
import { and, asc, count, eq, gte, sql } from 'drizzle-orm'
import { db } from '../db/client'
import {
  ORG_MEMBERSHIP_ROLES,
  inspections,
  sites,
  memberships,
  organizations,
  roles as rolesTable,
  uploads,
  users,
  webhooks,
} from '../db/schema'
import { badRequest, conflict, notFound, validate } from '../lib/errors'
import { revokeUserSessions } from '../lib/auth-service'
import { recordSync, verifyChain } from '../lib/audit'
import { newId, randomToken } from '../lib/ids'
import {
  BASE_DOMAIN,
  canonicalHost,
  listMemberships,
  normaliseSlug,
  requireOrgById,
  upsertMembership,
} from '../lib/tenancy'
import { canGrant, RESERVED_PERMISSIONS, ROLE_PERMISSIONS, sanitisePermissions } from '../lib/permissions'
import { emitWebhookEvent } from '../lib/webhooks'
import { requireAuth, requirePermission } from '../middleware/tenancy'
import { hashPassword, passwordProblems } from '../lib/password'
import { hueFromString } from '../lib/ids'
import { queueExportJob } from '../lib/queue'
import type { AppEnv } from '../types'

const routes = new Hono<AppEnv>()
routes.use('*', requireAuth)

/* ================================================================== *
 * The instance the caller is currently working in
 * ================================================================== */

routes.get('/current', requirePermission('org:read'), (c) => {
  const org = c.get('org')
  const user = c.get('user')
  return c.json({
    org: {
      id: org.id,
      name: org.name,
      slug: org.slug,
      plan: org.plan,
      status: org.status,
      isolationMode: org.isolationMode,
      dataRegion: org.dataRegion,
      locale: org.locale,
      timezone: org.timezone,
      limits: org.limits,
      features: org.features,
      settings: org.settings,
      branding: org.branding,
      host: canonicalHost(org.slug),
    },
    role: user.role,
    permissions: user.permissions,
    resolvedBy: c.get('orgSource'),
    baseDomain: BASE_DOMAIN,
  })
})

/** Every instance the caller belongs to — powers the instance switcher. */
routes.get('/mine', async (c) => {
  const user = c.get('user')
  const currentOrg = c.get('org')
  // An org-scoped API token must not enumerate other instances its owner belongs to.
  if (c.get('tokenAuth')) {
    return c.json({
      instances: [
        {
          membershipId: user.membershipId,
          id: currentOrg.id,
          name: currentOrg.name,
          slug: currentOrg.slug,
          plan: currentOrg.plan,
          status: currentOrg.status,
          role: user.role,
          isCustomRole: false,
          host: canonicalHost(currentOrg.slug),
        },
      ],
      current: currentOrg.id,
    })
  }
  const rows = await listMemberships(user.id)
  return c.json({
    instances: rows.map((row) => ({
      membershipId: row.membershipId,
      id: row.orgId,
      name: row.orgName,
      slug: row.orgSlug,
      plan: row.orgPlan,
      status: row.orgStatus,
      role: row.role,
      isCustomRole: row.isCustomRole,
      host: canonicalHost(row.orgSlug),
    })),
    current: currentOrg.id,
  })
})

/* ================================================================== *
 * Instance settings (admin)
 * ================================================================== */

const settingsSchema = z.object({
  escalationDays: z.number().int().min(0).max(365).optional(),
  requireVerification: z.boolean().optional(),
  autoCloseDays: z.number().int().min(0).max(365).optional(),
  retentionDays: z.number().int().min(0).max(3650).optional(),
  purgeAttachments: z.boolean().optional(),
  scheduleTimezone: z.string().min(1).max(64).optional(),
})

const httpUrlSchema = z
  .string()
  .url()
  .refine(
    (value) => {
      try {
        const protocol = new URL(value).protocol
        return protocol === 'https:' || protocol === 'http:'
      } catch {
        return false
      }
    },
    { message: 'Support URL must use http:// or https://' },
  )

const brandingSchema = z.object({
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  logoUploadId: z.string().nullish(),
  emailSenderName: z.string().max(80).nullish(),
  supportUrl: httpUrlSchema.nullish(),
})

routes.patch('/current', requirePermission('org:manage'), async (c) => {
  const org = c.get('org')
  const body = validate(
    z.object({
      name: z.string().trim().min(2).max(140).optional(),
      defaultLocale: z.enum(['en', 'pl', 'de', 'es', 'ar']).optional(),
      defaultTimezone: z.string().min(1).max(64).optional(),
      dataRegion: z.string().min(2).max(40).optional(),
      settings: settingsSchema.optional(),
      branding: brandingSchema.optional(),
    }),
    await c.req.json(),
  )

  const patch: Record<string, unknown> = { updatedAt: new Date() }
  if (body.name !== undefined) patch.name = body.name
  if (body.defaultLocale !== undefined) patch.defaultLocale = body.defaultLocale
  if (body.defaultTimezone !== undefined) patch.defaultTimezone = body.defaultTimezone
  if (body.dataRegion !== undefined) patch.dataRegion = body.dataRegion
  if (body.settings) patch.settings = { ...org.settings, ...body.settings }
  if (body.branding) {
    if (body.branding.logoUploadId) {
      const [logo] = await db
        .select({ id: uploads.id })
        .from(uploads)
        .where(and(eq(uploads.id, body.branding.logoUploadId), eq(uploads.orgId, org.id)))
        .limit(1)
      if (!logo) throw notFound('Logo upload not found in this instance')
    }
    patch.branding = { ...org.branding, ...body.branding }
  }

  await db.update(organizations).set(patch).where(eq(organizations.id, org.id))
  const updated = await requireOrgById(org.id)

  await recordSync({
    userId: c.get('user').id,
    actorName: c.get('user').name,
    orgId: org.id,
    action: 'org.updated',
    entity: 'organization',
    entityId: org.id,
    summary: `${c.get('user').name} updated instance settings`,
    meta: { fields: Object.keys(patch).filter((key) => key !== 'updatedAt') },
  })
  emitWebhookEvent(org.id, 'org.updated', {
    id: org.id,
    slug: updated.slug,
    fields: Object.keys(patch).filter((key) => key !== 'updatedAt'),
  })

  return c.json({ org: updated })
})

/* ================================================================== *
 * Usage & entitlements
 * ================================================================== */

routes.get('/current/usage', requirePermission('org:read'), async (c) => {
  const org = c.get('org')
  const monthStart = new Date()
  monthStart.setDate(1)
  monthStart.setHours(0, 0, 0, 0)

  const [memberCount, siteCount, inspectionCount, storage, webhookCount] = await Promise.all([
    db.select({ value: count() }).from(memberships).where(and(eq(memberships.orgId, org.id), eq(memberships.status, 'active'))),
    db.select({ value: count() }).from(sites).where(eq(sites.orgId, org.id)),
    db.select({ value: count() }).from(inspections).where(and(eq(inspections.orgId, org.id), gte(inspections.createdAt, monthStart))),
    db.select({ value: sql<number>`coalesce(sum(${uploads.size}), 0)` }).from(uploads).where(eq(uploads.orgId, org.id)),
    db.select({ value: count() }).from(webhooks).where(eq(webhooks.orgId, org.id)),
  ])

  const usage = {
    members: memberCount[0]?.value ?? 0,
    sites: siteCount[0]?.value ?? 0,
    inspectionsThisMonth: inspectionCount[0]?.value ?? 0,
    storageMb: Math.round(((storage[0]?.value ?? 0) as number) / 1024 / 1024),
    webhooks: webhookCount[0]?.value ?? 0,
  }

  return c.json({
    plan: org.plan,
    limits: org.limits,
    features: org.features,
    usage,
    atLimit: {
      members: org.limits.seats > 0 && usage.members >= org.limits.seats,
      sites: org.limits.sites > 0 && usage.sites >= org.limits.sites,
      inspectionsThisMonth:
        org.limits.inspectionsPerMonth > 0 && usage.inspectionsThisMonth >= org.limits.inspectionsPerMonth,
      storage: org.limits.storageMb > 0 && usage.storageMb >= org.limits.storageMb,
      webhooks: org.limits.webhooks > 0 && usage.webhooks >= org.limits.webhooks,
    },
  })
})

/* ================================================================== *
 * Members
 * ================================================================== */

routes.get('/current/members', requirePermission('member:read'), async (c) => {
  const org = c.get('org')
  const rows = await db
    .select({ membership: memberships, user: users })
    .from(memberships)
    .innerJoin(users, eq(memberships.userId, users.id))
    .where(eq(memberships.orgId, org.id))
    .orderBy(asc(users.name))

  return c.json({
    members: rows.map((row) => ({
      membershipId: row.membership.id,
      role: row.membership.role,
      roleId: row.membership.roleId,
      status: row.membership.status,
      notifications: row.membership.notifications,
      createdAt: row.membership.createdAt.toISOString(),
      lastActiveAt: row.membership.lastActiveAt?.toISOString() ?? null,
      user: {
        id: row.user.id,
        name: row.user.name,
        email: row.user.email,
        jobTitle: row.user.jobTitle,
        avatarHue: row.user.avatarHue,
        isActive: row.user.isActive,
        isPlatformAdmin: row.user.isPlatformAdmin,
        locale: row.user.locale,
        lastLoginAt: row.user.lastLoginAt?.toISOString() ?? null,
      },
    })),
    roles: Object.keys(ROLE_PERMISSIONS),
  })
})

routes.post('/current/members', requirePermission('member:invite'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const body = validate(
    z.object({
      email: z.string().trim().toLowerCase().email(),
      name: z.string().trim().min(2).max(80).optional(),
      role: z.enum(ORG_MEMBERSHIP_ROLES).default('inspector'),
      roleId: z.string().nullish(),
      password: z.string().min(8).max(200).optional(),
    }),
    await c.req.json(),
  )

  if (body.roleId) {
    const [customRole] = await db
      .select({ id: rolesTable.id })
      .from(rolesTable)
      .where(and(eq(rolesTable.id, body.roleId), eq(rolesTable.orgId, org.id)))
      .limit(1)
    if (!customRole) throw notFound('Custom role not found in this instance')
  }

  const [existingUser] = await db.select().from(users).where(eq(users.email, body.email)).limit(1)
  let userId = existingUser?.id

  // Check seat limit whenever this adds a new active seat (for either new or existing users).
  const alreadyActiveMember = userId
    ? (
        await db
          .select({ id: memberships.id })
          .from(memberships)
          .where(and(eq(memberships.orgId, org.id), eq(memberships.userId, userId), eq(memberships.status, 'active')))
          .limit(1)
      ).length > 0
    : false

  if (!alreadyActiveMember && org.limits.seats > 0) {
    const [{ value: seats }] = await db
      .select({ value: count() })
      .from(memberships)
      .where(and(eq(memberships.orgId, org.id), eq(memberships.status, 'active')))
    if ((seats ?? 0) >= org.limits.seats) {
      throw conflict(`Seat limit reached (${org.limits.seats}) — upgrade the plan to invite more people`)
    }
  }

  if (!userId) {
    const problems = body.password ? passwordProblems(body.password) : ['a temporary password']
    if (body.password && problems.length > 0) throw badRequest(`Password needs ${problems.join(', ')}`)

    userId = newId('usr')
    await db.insert(users).values({
      id: userId,
      email: body.email,
      name: body.name ?? body.email.split('@')[0]!,
      passwordHash: await hashPassword(body.password ?? randomToken(18)),
      role: body.role === 'admin' ? 'admin' : body.role === 'manager' ? 'manager' : 'inspector',
      jobTitle: null,
      phone: null,
      avatarHue: hueFromString(body.email),
      isActive: true,
      locale: org.locale,
      timezone: org.timezone,
      prefs: null,
      isPlatformAdmin: false,
      externalId: null,
      failedLogins: 0,
      lockedUntil: null,
      lastLoginIp: null,
      lastLoginAt: null,
      createdAt: new Date(),
    })
  }

  const membershipId = await upsertMembership({
    orgId: org.id,
    userId,
    role: body.role,
    roleId: body.roleId ?? null,
    invitedBy: actor.id,
    status: 'active',
  })

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    action: 'member.added',
    entity: 'membership',
    entityId: membershipId,
    summary: `${actor.name} added ${body.email} to the instance as ${body.role}`,
  })
  emitWebhookEvent(org.id, 'member.added', { membershipId, userId, email: body.email, role: body.role })

  return c.json({ membershipId, userId }, 201)
})

routes.patch('/current/members/:userId', requirePermission('member:manage'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const targetUserId = c.req.param('userId')
  const body = validate(
    z.object({
      role: z.enum(ORG_MEMBERSHIP_ROLES).optional(),
      roleId: z.string().nullish(),
      status: z.enum(['active', 'invited', 'disabled']).optional(),
      notifications: z.record(z.string(), z.boolean()).nullish(),
    }),
    await c.req.json(),
  )

  const [row] = await db
    .select()
    .from(memberships)
    .where(and(eq(memberships.orgId, org.id), eq(memberships.userId, targetUserId)))
    .limit(1)
  if (!row) throw notFound('That person is not a member of this instance')

  // Guard against locking the instance out of its own administration.
  if ((body.role && body.role !== 'admin') || body.status === 'disabled') {
    if (row.role === 'admin' && row.userId === actor.id) {
      throw badRequest('You cannot remove your own administrator access')
    }
    if (row.role === 'admin') {
      const [{ value: admins }] = await db
        .select({ value: count() })
        .from(memberships)
        .where(and(eq(memberships.orgId, org.id), eq(memberships.role, 'admin'), eq(memberships.status, 'active')))
      if ((admins ?? 0) <= 1) throw badRequest('At least one active administrator is required')
    }
  }

  if (body.roleId) {
    const [customRole] = await db
      .select({ id: rolesTable.id })
      .from(rolesTable)
      .where(and(eq(rolesTable.id, body.roleId), eq(rolesTable.orgId, org.id)))
      .limit(1)
    if (!customRole) throw notFound('Custom role not found in this instance')
  }

  await db
    .update(memberships)
    .set({
      role: body.role ?? row.role,
      roleId: body.roleId !== undefined ? body.roleId : row.roleId,
      status: body.status ?? row.status,
      notifications: body.notifications !== undefined ? body.notifications : row.notifications,
    })
    .where(eq(memberships.id, row.id))

  if (body.status === 'disabled') {
    await revokeUserSessions(targetUserId, org.id)
  }

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    action: 'member.updated',
    entity: 'membership',
    entityId: row.id,
    summary: `${actor.name} updated a member (${body.role ?? row.role}${body.status ? `, ${body.status}` : ''})`,
  })

  return c.json({ ok: true })
})

/* ================================================================== *
 * Custom roles
 * ================================================================== */

routes.get('/current/roles', requirePermission('member:read'), async (c) => {
  const org = c.get('org')
  const rows = await db
    .select()
    .from(rolesTable)
    .where(sql`${rolesTable.orgId} is null or ${rolesTable.orgId} = ${org.id}`)
    .orderBy(asc(rolesTable.name))

  return c.json({
    roles: rows.map((row) => ({
      id: row.id,
      orgId: row.orgId,
      name: row.name,
      slug: row.slug,
      description: row.description,
      permissions: row.permissions,
      isSystem: row.isSystem,
    })),
    presets: ROLE_PERMISSIONS,
  })
})

routes.post('/current/roles', requirePermission('role:manage'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const body = validate(
    z.object({
      name: z.string().trim().min(2).max(60),
      description: z.string().trim().max(240).nullish(),
      permissions: z.array(z.string()),
    }),
    await c.req.json(),
  )

  const requested = sanitisePermissions(body.permissions)
  const isOrgAdmin =
    actor.isPlatformAdmin || actor.permissions.includes('*') || actor.permissions.includes('org:manage')
  const held = new Set(actor.permissions)
  const disallowed = requested.filter(
    (permission) =>
      (RESERVED_PERMISSIONS.includes(permission) && !actor.isPlatformAdmin && !canGrant(actor.permissions, permission)) ||
      (!isOrgAdmin && !held.has(permission)),
  )
  if (disallowed.length > 0) {
    throw badRequest(`Permissions cannot be granted to this custom role: ${disallowed.join(', ')}`)
  }
  const permissions = requested
  const slug = normaliseSlug(body.name)
  const id = newId('role')
  await db.insert(rolesTable).values({
    id,
    orgId: org.id,
    name: body.name,
    slug,
    description: body.description ?? null,
    permissions,
    isSystem: false,
    createdAt: new Date(),
  })

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    action: 'role.created',
    entity: 'role',
    entityId: id,
    summary: `${actor.name} created role “${body.name}”`,
  })

  return c.json({ role: { id, name: body.name, slug, permissions } }, 201)
})

routes.patch('/current/roles/:id', requirePermission('role:manage'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const id = c.req.param('id')
  const body = validate(
    z.object({
      name: z.string().trim().min(2).max(60).optional(),
      description: z.string().trim().max(240).nullish(),
      permissions: z.array(z.string()).optional(),
    }),
    await c.req.json(),
  )

  const [row] = await db
    .select()
    .from(rolesTable)
    .where(and(eq(rolesTable.id, id), eq(rolesTable.orgId, org.id)))
    .limit(1)
  if (!row) throw notFound('Role not found in this instance')

  let nextPermissions = row.permissions
  if (body.permissions) {
    const requested = sanitisePermissions(body.permissions)
    const isOrgAdmin =
      actor.isPlatformAdmin || actor.permissions.includes('*') || actor.permissions.includes('org:manage')
    const held = new Set(actor.permissions)
    const disallowed = requested.filter(
      (permission) =>
        (RESERVED_PERMISSIONS.includes(permission) && !actor.isPlatformAdmin && !canGrant(actor.permissions, permission)) ||
        (!isOrgAdmin && !held.has(permission)),
    )
    if (disallowed.length > 0) {
      throw badRequest(`Permissions cannot be granted to this custom role: ${disallowed.join(', ')}`)
    }
    nextPermissions = requested
  }

  await db
    .update(rolesTable)
    .set({
      name: body.name ?? row.name,
      description: body.description !== undefined ? body.description : row.description,
      permissions: nextPermissions,
    })
    .where(eq(rolesTable.id, id))

  return c.json({ ok: true })
})

routes.delete('/current/roles/:id', requirePermission('role:manage'), async (c) => {
  const org = c.get('org')
  const id = c.req.param('id')
  const [row] = await db
    .select()
    .from(rolesTable)
    .where(and(eq(rolesTable.id, id), eq(rolesTable.orgId, org.id)))
    .limit(1)
  if (!row) throw notFound('Role not found in this instance')

  const [{ value: inUse }] = await db
    .select({ value: count() })
    .from(memberships)
    .where(eq(memberships.roleId, id))
  if ((inUse ?? 0) > 0) throw conflict(`${inUse} member(s) still use this role`)

  await db.delete(rolesTable).where(eq(rolesTable.id, id))
  return c.json({ ok: true })
})

/* ================================================================== *
 * Audit integrity
 * ================================================================== */

routes.get('/current/audit/verify', requirePermission('audit:read'), async (c) => {
  const org = c.get('org')
  const result = await verifyChain(org.id)
  return c.json({
    ...result,
    entries: result.checked,
    checkedAt: new Date().toISOString(),
  })
})

/* ================================================================== *
 * Instance export (queued, returns a job you can poll)
 * ================================================================== */

routes.post('/current/export', requirePermission('audit:export'), async (c) => {
  const org = c.get('org')
  const body = validate(
    z.object({
      include: z.array(z.enum(['sites', 'templates', 'inspections', 'issues', 'audit', 'attachments'])).default([
        'sites',
        'templates',
        'inspections',
        'issues',
        'audit',
      ]),
      format: z.enum(['json', 'ndjson']).default('json'),
    }),
    await c.req.json().catch(() => ({})),
  )

  const jobId = await queueExportJob({
    orgId: org.id,
    requestedBy: c.get('user').id,
    include: body.include,
    format: body.format,
  })

  await recordSync({
    userId: c.get('user').id,
    actorName: c.get('user').name,
    orgId: org.id,
    action: 'org.export_requested',
    entity: 'organization',
    entityId: org.id,
    summary: `${c.get('user').name} requested a full instance export`,
    meta: { jobId, include: body.include },
  })

  return c.json({ jobId, status: 'queued' }, 202)
})

export default routes
