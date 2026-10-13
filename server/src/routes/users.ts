import { Hono } from 'hono'
import { z } from 'zod'
import { and, asc, count, eq, like, or, type SQL } from 'drizzle-orm'
import { db } from '../db/client'
import { ORG_MEMBERSHIP_ROLES, memberships, users, type MembershipRole, type Role } from '../db/schema'
import { hashPassword, passwordProblems } from '../lib/password'
import { badRequest, conflict, notFound, validate } from '../lib/errors'
import { record } from '../lib/audit'
import { hueFromString, newId } from '../lib/ids'
import { serializeUser } from '../lib/serialize'
import { upsertMembership } from '../lib/tenancy'
import { requireAuth, requireRole } from '../middleware/auth'
import type { AppEnv } from '../types'

const routes = new Hono<AppEnv>()

const createSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(200),
  role: z.enum(ORG_MEMBERSHIP_ROLES).default('inspector'),
  jobTitle: z.string().trim().max(80).nullish(),
  phone: z.string().trim().max(40).nullish(),
})

const patchSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  role: z.enum(ORG_MEMBERSHIP_ROLES).optional(),
  jobTitle: z.string().trim().max(80).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(8).max(200).optional(),
})

/**
 * `/api/users` is the roster of *this instance*, not the global account table:
 * accounts are reached through their membership here, and the role shown is the
 * membership role — the one that actually decides what they may do.
 *
 * `users` stays global on purpose (one identity can belong to many instances),
 * so authorisation always reads the membership, never `users.role`.
 */
routes.use('*', requireAuth, requireRole('admin', 'manager'))

interface RosterRow {
  membership: typeof memberships.$inferSelect
  user: typeof users.$inferSelect
}

async function rosterRows(orgId: string, extra: SQL[] = []): Promise<RosterRow[]> {
  return db
    .select({ membership: memberships, user: users })
    .from(memberships)
    .innerJoin(users, eq(memberships.userId, users.id))
    .where(and(eq(memberships.orgId, orgId), ...extra))
    .orderBy(asc(users.name))
}

/** The identity fields the web roster consumes, with the instance role. */
function serializeRosterRow(row: RosterRow) {
  const base = serializeUser(row.user)
  return {
    ...base,
    // Authorisation lives on the membership, so that is what the UI must show.
    role: row.membership.role,
    roleId: row.membership.roleId,
    isCustomRole: Boolean(row.membership.roleId),
    membershipId: row.membership.id,
    membershipStatus: row.membership.status,
    orgId: row.membership.orgId,
    // A disabled membership is not an active member of this instance.
    isActive: row.user.isActive && row.membership.status === 'active',
    userRole: row.user.role,
    joinedAt: row.membership.createdAt.toISOString(),
  }
}

routes.get('/', async (c) => {
  const orgId = c.get('org').id
  const search = c.req.query('q')?.trim()
  const role = c.req.query('role')

  const filters: SQL[] = []
  if (search) {
    const pattern = `%${search}%`
    filters.push(or(like(users.name, pattern), like(users.email, pattern))!)
  }
  if (role && (ORG_MEMBERSHIP_ROLES as readonly string[]).includes(role)) {
    filters.push(eq(memberships.role, role as MembershipRole))
  }

  const rows = await rosterRows(orgId, filters)
  return c.json({ users: rows.map(serializeRosterRow) })
})

routes.post('/', requireRole('admin'), async (c) => {
  const body = validate(createSchema, await c.req.json())
  const orgId = c.get('org').id
  const actor = c.get('user')

  const problems = passwordProblems(body.password)
  if (problems.length > 0) throw badRequest(`Password needs ${problems.join(', ')}`)

  // Identities are global, so the address must be free system-wide.
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, body.email)).limit(1)
  if (existing) throw conflict('That email is already registered')

  // `users.role` is the legacy global column: keep it in step for old readers,
  // but the instance role below is what guards actually check.
  const globalRole: Role = body.role === 'viewer' ? 'inspector' : body.role
  const row: typeof users.$inferSelect = {
    id: newId('usr'),
    email: body.email,
    name: body.name,
    passwordHash: await hashPassword(body.password),
    role: globalRole,
    jobTitle: body.jobTitle ?? null,
    phone: body.phone ?? null,
    avatarHue: hueFromString(body.email),
    isActive: true,
    locale: 'en',
    timezone: 'UTC',
    prefs: null,
    isPlatformAdmin: false,
    externalId: null,
    failedLogins: 0,
    lockedUntil: null,
    lastLoginIp: null,
    lastLoginAt: null,
    createdAt: new Date(),
  }
  await db.insert(users).values(row)

  // Creating an account here means joining *this* instance.
  const membershipId = await upsertMembership({
    orgId,
    userId: row.id,
    role: body.role,
    invitedBy: actor.id,
    status: 'active',
  })

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'user.created',
    entity: 'user',
    entityId: row.id,
    summary: `${actor.name} added ${row.name} as ${body.role}`,
    meta: { membershipId },
  })

  const [membership] = await db.select().from(memberships).where(eq(memberships.id, membershipId)).limit(1)
  return c.json({ user: serializeRosterRow({ membership: membership!, user: row }) }, 201)
})

routes.patch('/:id', requireRole('admin'), async (c) => {
  const id = c.req.param('id')
  const orgId = c.get('org').id
  const body = validate(patchSchema, await c.req.json())
  const actor = c.get('user')

  // Membership is the entry point: a non-member is simply not visible here.
  const [target] = await db
    .select({ membership: memberships, user: users })
    .from(memberships)
    .innerJoin(users, eq(memberships.userId, users.id))
    .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, id)))
    .limit(1)
  if (!target) throw notFound('That person is not a member of this instance')

  if (id === actor.id && body.isActive === false) {
    throw badRequest('You cannot deactivate your own account')
  }

  const demoting = (body.role !== undefined && body.role !== 'admin') || body.isActive === false
  if (target.membership.role === 'admin' && demoting) {
    // Counted over memberships of this instance, not over global accounts.
    const [admins] = await db
      .select({ value: count() })
      .from(memberships)
      .innerJoin(users, eq(memberships.userId, users.id))
      .where(
        and(
          eq(memberships.orgId, orgId),
          eq(memberships.role, 'admin'),
          eq(memberships.status, 'active'),
          eq(users.isActive, true),
        ),
      )
    if ((admins?.value ?? 0) <= 1) throw badRequest('At least one active administrator is required')
  }

  const patch: Record<string, unknown> = {}
  if (body.name !== undefined) patch.name = body.name
  if (body.jobTitle !== undefined) patch.jobTitle = body.jobTitle
  if (body.phone !== undefined) patch.phone = body.phone
  if (body.password !== undefined) {
    const problems = passwordProblems(body.password)
    if (problems.length > 0) throw badRequest(`Password needs ${problems.join(', ')}`)
    patch.passwordHash = await hashPassword(body.password)
  }
  // Sign-in is an identity-level switch; role is an instance-level one.
  if (body.isActive !== undefined) patch.isActive = body.isActive

  if (Object.keys(patch).length > 0) {
    await db.update(users).set(patch).where(eq(users.id, id))
  }

  if (body.role !== undefined && body.role !== target.membership.role) {
    await db.update(memberships).set({ role: body.role }).where(eq(memberships.id, target.membership.id))
  }

  const [updatedMembership] = await db
    .select()
    .from(memberships)
    .where(eq(memberships.id, target.membership.id))
    .limit(1)
  const [updatedUser] = await db.select().from(users).where(eq(users.id, id)).limit(1)

  record({
    userId: actor.id,
    actorName: actor.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'user.updated',
    entity: 'user',
    entityId: id,
    summary: `${actor.name} updated ${target.user.name}`,
    meta: { fields: Object.keys(patch).filter((key) => key !== 'passwordHash') },
  })

  return c.json({ user: serializeRosterRow({ membership: updatedMembership!, user: updatedUser! }) })
})

export default routes
