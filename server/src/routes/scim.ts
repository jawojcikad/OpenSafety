import { Hono } from 'hono'
import type { Context } from 'hono'
import { createMiddleware } from 'hono/factory'
import { z } from 'zod'
import { and, count, eq, ne } from 'drizzle-orm'
import { db } from '../db/client'
import { memberships, users, type MembershipRole } from '../db/schema'
import { conflict, validate } from '../lib/errors'
import { hashPassword } from '../lib/password'
import { hueFromString, newId, randomToken } from '../lib/ids'
import { intParam, requestOrigin } from '../lib/request'
import { upsertMembership, type TenantContext } from '../lib/tenancy'
import { ROLE_PERMISSIONS } from '../lib/permissions'
import { recordSync } from '../lib/audit'
import { revokeUserSessions } from '../lib/auth-service'
import { authenticateApiToken, bearerSecret } from './tokens'
import type { AppEnv } from '../types'
import type { UserRow } from '../lib/serialize'

/**
 * SCIM 2.0 provisioning subset (RFC 7643/7644).
 *
 * Directory clients (Entra ID, Okta, Google Workspace) are not browsers: they
 * hold no cookie, so the only accepted credential is a service-account API
 * token. Users are never hard-deleted — deactivation is the contract, because
 * the audit trail has to keep naming the person who did the work.
 */
const routes = new Hono<AppEnv>()

/** Must match the mount point so `meta.location` resolves. */
const SCIM_BASE = '/scim/v2'

const USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User'
const GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group'
const LIST_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:ListResponse'
const ERROR_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:Error'
const SPC_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'
const SCHEMA_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Schema'

const MAX_RESULTS = 200
const DEFAULT_COUNT = 100
const ROLES = Object.keys(ROLE_PERMISSIONS) as MembershipRole[]
const isRole = (value: string): value is MembershipRole => (ROLES as string[]).includes(value)

/* ------------------------------------------------------------------ *
 * SCIM envelopes
 * ------------------------------------------------------------------ */

interface ScimErrorBody {
  schemas: string[]
  status: string
  detail: string
  scimType?: string
}

const errorBody = (status: number, detail: string, scimType?: string): ScimErrorBody => ({
  schemas: [ERROR_SCHEMA],
  status: String(status),
  detail,
  ...(scimType ? { scimType } : {}),
})

const scimBadRequest = (c: Context<AppEnv>, detail: string, scimType?: string) =>
  c.json(errorBody(400, detail, scimType), 400)
const scimUnauthorized = (c: Context<AppEnv>, detail: string) => c.json(errorBody(401, detail), 401)
const scimForbidden = (c: Context<AppEnv>, detail: string) => c.json(errorBody(403, detail), 403)
const scimNotFound = (c: Context<AppEnv>, detail: string) => c.json(errorBody(404, detail), 404)
const scimConflict = (c: Context<AppEnv>, detail: string, scimType?: string) =>
  c.json(errorBody(409, detail, scimType), 409)

function listResponse(resources: unknown[], total: number, startIndex: number, count: number) {
  return {
    schemas: [LIST_SCHEMA],
    totalResults: total,
    startIndex,
    itemsPerPage: resources.length,
    Resources: resources,
  }
}

/* ------------------------------------------------------------------ *
 * Authentication
 * ------------------------------------------------------------------ */

/**
 * Bearer-token only. A service-account token is required because a personal
 * token must not be able to bulk-provision users of the whole instance.
 */
const scimAuth = createMiddleware<AppEnv>(async (c, next) => {
  const secret = bearerSecret(c.req.header('authorization'))
  if (!secret) {
    return scimUnauthorized(c, 'A service account API token is required: Authorization: Bearer os_pat_…')
  }

  let principal
  try {
    principal = await authenticateApiToken(secret)
  } catch (error) {
    return scimUnauthorized(c, error instanceof Error ? error.message : 'Invalid API token')
  }

  if (!principal.token.serviceAccount) {
    return scimForbidden(c, 'This API token is not a service account token')
  }

  c.set('user', {
    id: principal.user.id,
    email: principal.user.email,
    name: principal.user.name,
    role: principal.user.role,
    avatarHue: principal.user.avatarHue,
    jobTitle: principal.user.jobTitle,
    permissions: [...principal.token.scopes],
    membershipId: 'scim',
    isPlatformAdmin: false,
    locale: principal.user.locale,
    timezone: principal.user.timezone,
  })
  c.set('org', principal.org)
  c.set('orgSource', 'header')

  // Entitlement: directory sync is a paid capability, and a token issued before
  // the plan downgraded must stop working the moment the flag goes off.
  if (principal.org.features?.scim !== true) {
    return scimForbidden(c, 'SCIM is not enabled on this instance')
  }

  await next()
})

routes.use('*', scimAuth)

/**
 * Scope guards.
 *
 * SCIM is the most powerful surface in the product: `POST /Groups/:id` can make
 * anyone an instance administrator. It is reachable only by a service-account
 * token, but a token is not automatically all-powerful — without these checks a
 * leaked read-only CI token with `org:read` could take over the tenant, which
 * would contradict the invariant stated in `routes/tokens.ts`.
 */
const requireScope = (...required: string[]) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const granted = c.get('user')?.permissions ?? []
    if (granted.includes('*')) return next()
    const missing = required.filter((scope) => !granted.includes(scope))
    if (missing.length > 0) return scimForbidden(c, `This token is missing the scope: ${missing.join(', ')}`)
    await next()
  })

const canRead = requireScope('scim:read')
const canProvision = requireScope('scim:provision')

function actor(c: Context<AppEnv>): { name: string; userId: string; org: TenantContext } {
  const user = c.get('user')
  return { name: `${user.name} (SCIM)`, userId: user.id, org: c.get('org') }
}

/* ------------------------------------------------------------------ *
 * Resource projection
 * ------------------------------------------------------------------ */

type MemberRow = { user: UserRow; membership: typeof memberships.$inferSelect }

/**
 * The model stores a single display name, so the SCIM `name` sub-attributes
 * are derived: the first token is givenName, the rest is familyName.
 */
function splitName(name: string): { givenName: string; familyName: string } {
  const parts = name.trim().split(/\s+/)
  if (parts.length <= 1) return { givenName: parts[0] ?? '', familyName: '' }
  return { givenName: parts.slice(0, -1).join(' '), familyName: parts[parts.length - 1]! }
}

function scimUser(c: Context<AppEnv>, row: MemberRow) {
  const { givenName, familyName } = splitName(row.user.name)
  return {
    schemas: [USER_SCHEMA],
    id: row.user.id,
    externalId: row.user.externalId,
    userName: row.user.email,
    name: { formatted: row.user.name, givenName, familyName },
    displayName: row.user.name,
    title: row.user.jobTitle,
    emails: [{ value: row.user.email, type: 'work', primary: true }],
    active: row.user.isActive && row.membership.status === 'active',
    meta: {
      resourceType: 'User',
      created: row.user.createdAt.toISOString(),
      lastModified: (row.membership.lastActiveAt ?? row.user.lastLoginAt ?? row.user.createdAt).toISOString(),
      location: `${requestOrigin(c)}${SCIM_BASE}/Users/${row.user.id}`,
    },
  }
}

function scimGroup(c: Context<AppEnv>, role: string, members: MemberRow[]) {
  const origin = requestOrigin(c)
  const created = members.reduce<Date | null>(
    (earliest, row) => (!earliest || row.membership.createdAt < earliest ? row.membership.createdAt : earliest),
    null,
  )
  const modified = members.reduce<Date | null>(
    (latest, row) => (!latest || row.membership.createdAt > latest ? row.membership.createdAt : latest),
    null,
  )
  return {
    schemas: [GROUP_SCHEMA],
    id: role,
    displayName: `${role.charAt(0).toUpperCase()}${role.slice(1)}s`,
    // `members` is the canonical attribute; the list is sent alongside it
    // because several clients read only one of the two.
    members: members.map((row) => ({
      value: row.user.id,
      display: row.user.name,
      $ref: `${origin}${SCIM_BASE}/Users/${row.user.id}`,
      type: 'User',
    })),
    meta: {
      resourceType: 'Group',
      created: (created ?? new Date()).toISOString(),
      lastModified: (modified ?? created ?? new Date()).toISOString(),
      location: `${origin}${SCIM_BASE}/Groups/${role}`,
    },
  }
}

/**
 * Members of this instance. Only active memberships are returned: a group must
 * not list somebody who was removed from it, even though the user itself stays
 * visible in /Users with `active: false`.
 */
async function membersOfOrg(orgId: string, role?: MembershipRole) {
  const filters = [eq(memberships.orgId, orgId), eq(memberships.status, 'active')]
  if (role) filters.push(eq(memberships.role, role))
  return db
    .select({ user: users, membership: memberships })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(...filters))
}

/**
 * Refuses a change that would leave the instance with no way back in.
 *
 * The interactive roster in `routes/users.ts` already enforces both rules; SCIM
 * has to as well, because directory sync is exactly the thing that will
 * deactivate a whole group at once when a group mapping is wrong — and locking
 * a tenant out of its own administration has no undo button.
 */
async function assertNotLastAdmin(orgId: string, userId: string): Promise<void> {
  const [membership] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)))
    .limit(1)
  if (membership?.role !== 'admin') return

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
  if ((admins?.value ?? 0) <= 1) throw conflict('At least one active administrator is required')
}

async function memberInOrg(orgId: string, userId: string): Promise<MemberRow | null> {
  const [row] = await db
    .select({ user: users, membership: memberships })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)))
    .limit(1)
  return row ?? null
}

/** `userName eq "a@b.c"` / `externalId eq "…"`; anything else is a 400. */
function parseFilter(filter: string | undefined): { attribute: 'userName' | 'externalId'; value: string } | null {
  if (!filter) return null
  const match = /^\s*"?([A-Za-z]+)"?\s+eq\s+"([^"]*)"\s*$/i.exec(filter)
  if (!match) throw new Error('unsupported')
  const attribute = match[1]!.toLowerCase()
  if (attribute !== 'username' && attribute !== 'externalid') throw new Error('unsupported')
  return { attribute: attribute === 'username' ? 'userName' : 'externalId', value: match[2]! }
}

/* ------------------------------------------------------------------ *
 * Users
 * ------------------------------------------------------------------ */

routes.get('/Users', canRead, async (c) => {
  const orgId = c.get('org').id
  const startIndex = Math.max(1, intParam(c.req.query('startIndex'), 1))
  const count = Math.min(MAX_RESULTS, Math.max(1, intParam(c.req.query('count'), DEFAULT_COUNT)))

  let filters = [eq(memberships.orgId, orgId)]
  try {
    const filter = parseFilter(c.req.query('filter'))
    if (filter?.attribute === 'userName') filters.push(eq(users.email, filter.value.toLowerCase()))
    if (filter?.attribute === 'externalId') filters.push(eq(users.externalId, filter.value))
  } catch {
    return scimBadRequest(c, 'Only "userName eq …" and "externalId eq …" filters are supported', 'invalidFilter')
  }

  const rows = await db
    .select({ user: users, membership: memberships })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(...filters))

  const page = rows.slice(startIndex - 1, startIndex - 1 + count)
  return c.json(listResponse(page.map((row) => scimUser(c, row)), rows.length, startIndex, count))
})

routes.get('/Users/:id', canRead, async (c) => {
  const row = await memberInOrg(c.get('org').id, c.req.param('id'))
  if (!row) return scimNotFound(c, 'User not found in this instance')
  return c.json(scimUser(c, row))
})

const createUserSchema = z.object({
  userName: z.string().trim().toLowerCase().email('userName must be an email address'),
  name: z
    .object({
      formatted: z.string().trim().max(120).nullish(),
      givenName: z.string().trim().max(60).nullish(),
      familyName: z.string().trim().max(60).nullish(),
    })
    .nullish(),
  displayName: z.string().trim().max(120).nullish(),
  externalId: z.string().trim().max(200).nullish(),
  active: z.boolean().default(true),
  title: z.string().trim().max(80).nullish(),
})

routes.post('/Users', canProvision, async (c) => {
  const org = c.get('org')
  const who = actor(c)
  const body = validate(createUserSchema, await c.req.json())

  const [existing] = await db.select().from(users).where(eq(users.email, body.userName)).limit(1)
  if (existing && (await memberInOrg(org.id, existing.id))) {
    return scimConflict(c, `A user with userName "${body.userName}" already exists in this instance`, 'uniqueness')
  }
  if (org.limits.seats > 0) {
    const [{ value }] = await db
      .select({ value: count() })
      .from(memberships)
      .where(and(eq(memberships.orgId, org.id), eq(memberships.status, 'active')))
    if ((value ?? 0) >= org.limits.seats) {
      return scimConflict(c, `Seat limit reached (${org.limits.seats}) — upgrade the plan to provision more users`)
    }
  }

  const name =
    body.name?.formatted?.trim() ||
    [body.name?.givenName, body.name?.familyName].filter(Boolean).join(' ') ||
    body.displayName ||
    body.userName.split('@')[0]!

  let user = existing
  if (!user) {
    const id = newId('usr')
    const created: UserRow = {
      id,
      email: body.userName,
      name,
      // No password is provisioned over SCIM: a random one keeps the column
      // valid while leaving the account reachable only through SSO.
      passwordHash: await hashPassword(randomToken(32)),
      role: 'inspector',
      jobTitle: body.title ?? null,
      phone: null,
      avatarHue: hueFromString(body.userName),
      isActive: body.active,
      locale: org.locale,
      timezone: org.timezone,
      prefs: null,
      isPlatformAdmin: false,
      externalId: body.externalId ?? null,
      failedLogins: 0,
      lockedUntil: null,
      lastLoginIp: null,
      lastLoginAt: null,
      createdAt: new Date(),
    }
    await db.insert(users).values(created)
    user = created
  } else {
    await db
      .update(users)
      .set({
        name,
        externalId: body.externalId ?? user.externalId,
        jobTitle: body.title ?? user.jobTitle,
        isActive: body.active,
      })
      .where(eq(users.id, user.id))
  }

  await upsertMembership({
    orgId: org.id,
    userId: user.id,
    role: 'inspector',
    status: body.active ? 'active' : 'disabled',
  })

  await recordSync({
    userId: who.userId,
    actorName: who.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'user.scim_created',
    entity: 'user',
    entityId: user.id,
    summary: `${who.name} provisioned ${user.email}`,
    meta: { source: 'scim', active: body.active },
  })

  const row = await memberInOrg(org.id, user.id)
  const resource = scimUser(c, row!)
  c.header('Location', `${requestOrigin(c)}${SCIM_BASE}/Users/${user.id}`)
  return c.json(resource, 201)
})

const patchSchema = z.object({
  Operations: z
    .array(
      z.object({
        op: z.enum(['add', 'replace', 'remove']),
        path: z.string().max(120).nullish(),
        value: z.unknown().optional(),
      }),
    )
    .nullish(),
  /** Flat form, accepted because several clients send it. */
  active: z.boolean().optional(),
  userName: z.string().trim().toLowerCase().email().optional(),
  externalId: z.string().trim().max(200).nullish(),
  displayName: z.string().trim().max(120).optional(),
  name: z
    .object({
      givenName: z.string().trim().max(60).optional(),
      familyName: z.string().trim().max(60).optional(),
      formatted: z.string().trim().max(120).optional(),
    })
    .optional(),
  title: z.string().trim().max(80).nullish(),
})

/** Only the attributes this model can actually store are honoured. */
function flattenOperations(
  operations: NonNullable<z.infer<typeof patchSchema>['Operations']>,
): { active?: boolean; name?: string; userName?: string; externalId?: string | null; title?: string | null } {
  const patch: { active?: boolean; name?: string; userName?: string; externalId?: string | null; title?: string | null } = {}

  const read = (value: unknown): Record<string, unknown> =>
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

  for (const operation of operations) {
    const path = (operation.path ?? '').toLowerCase()
    const value = operation.value

    if (path === 'active') {
      if (typeof value === 'boolean') patch.active = value
      else if (operation.op !== 'remove') patch.active = true
      continue
    }
    if (path === 'username' && typeof value === 'string') {
      patch.userName = value.trim().toLowerCase()
      continue
    }
    if (path === 'externalid') {
      patch.externalId = operation.op === 'remove' ? null : String(read(value).value ?? value ?? '')
      continue
    }
    if (path === 'title' || path === 'title.value') {
      patch.title = operation.op === 'remove' ? null : String(read(value).value ?? value ?? '')
      continue
    }
    if (path === 'displayname' || path === 'name' || path.startsWith('name.')) {
      if (operation.op === 'remove') {
        patch.name = ''
        continue
      }
      const parts = read(value)
      const given = (parts.givenName ?? read(parts.givenName).value) as string | undefined
      const family = (parts.familyName ?? read(parts.familyName).value) as string | undefined
      const formatted = (parts.formatted ?? read(parts.formatted).value) as string | undefined
      if (path === 'name.givenname' && typeof value === 'string') patch.name = [value, family].filter(Boolean).join(' ')
      else if (path === 'name.familyname' && typeof value === 'string') patch.name = [given, value].filter(Boolean).join(' ')
      else patch.name = formatted ?? [given, family].filter(Boolean).join(' ') ?? ''
      continue
    }
    // Unaddressable attribute: ignore rather than fail the whole PATCH, which
    // is what the specification asks for ("attributes not defined … ignored").
  }

  return patch
}

routes.patch('/Users/:id', canProvision, async (c) => {
  const org = c.get('org')
  const who = actor(c)
  const id = c.req.param('id')
  const body = validate(patchSchema, await c.req.json())

  const row = await memberInOrg(org.id, id)
  if (!row) return scimNotFound(c, 'User not found in this instance')

  const fromOperations = body.Operations?.length ? flattenOperations(body.Operations) : {}
  const patch: { name?: string; active?: boolean; externalId?: string | null; jobTitle?: string | null } = {}

  if (body.Operations?.length) {
    if (fromOperations.name !== undefined) patch.name = fromOperations.name
    if (fromOperations.active !== undefined) patch.active = fromOperations.active
    if (fromOperations.externalId !== undefined) patch.externalId = fromOperations.externalId
    if (fromOperations.title !== undefined) patch.jobTitle = fromOperations.title
  } else {
    if (body.displayName !== undefined) patch.name = body.displayName
    if (body.active !== undefined) patch.active = body.active
    if (body.externalId !== undefined) patch.externalId = body.externalId
    if (body.title !== undefined) patch.jobTitle = body.title
    const given = body.name?.givenName
    const family = body.name?.familyName
    if (body.name) {
      patch.name = body.name.formatted ?? [given, family].filter(Boolean).join(' ')
    }
  }

  // Renaming the email changes the SCIM userName and must stay unique across other accounts.
  let newEmail: string | null = null
  if (fromOperations.userName || body.userName) {
    const nextEmail = fromOperations.userName ?? body.userName!
    if (nextEmail !== row.user.email) {
      const [clash] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.email, nextEmail), ne(users.id, id)))
        .limit(1)
      if (clash) return scimConflict(c, `userName "${nextEmail}" is already taken`, 'uniqueness')
      newEmail = nextEmail
    }
  }

  // Enforce last-admin protection *before* mutating the database.
  if (patch.active === false) {
    if (who.userId === id) return scimForbidden(c, 'A service account cannot deactivate its own account')
    await assertNotLastAdmin(org.id, id)
  }

  // Only mutate global account active state if this person belongs solely to
  // this instance and is not a platform operator; otherwise scope to membership.
  const [{ value: otherOrgs } = { value: 0 }] = await db
    .select({ value: count() })
    .from(memberships)
    .where(and(eq(memberships.userId, id), ne(memberships.orgId, org.id), eq(memberships.status, 'active')))
  const singleOrgAccount = (otherOrgs ?? 0) === 0 && !row.user.isPlatformAdmin

  const userUpdates: Record<string, unknown> = {}
  if (singleOrgAccount) {
    if (patch.name !== undefined) userUpdates.name = patch.name
    if (patch.active !== undefined) userUpdates.isActive = patch.active
    if (patch.externalId !== undefined) userUpdates.externalId = patch.externalId
    if (patch.jobTitle !== undefined) userUpdates.jobTitle = patch.jobTitle
    if (newEmail) userUpdates.email = newEmail
  }
  if (Object.keys(userUpdates).length > 0) {
    await db.update(users).set(userUpdates).where(eq(users.id, id))
  }

  if (patch.active !== undefined) {
    await db
      .update(memberships)
      .set({ status: patch.active ? 'active' : 'disabled', lastActiveAt: new Date() })
      .where(and(eq(memberships.orgId, org.id), eq(memberships.userId, id)))
    if (patch.active === false) {
      await revokeUserSessions(id, singleOrgAccount ? undefined : org.id)
    }
  }

  await recordSync({
    userId: who.userId,
    actorName: who.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'user.scim_updated',
    entity: 'user',
    entityId: id,
    summary: `${who.name} updated ${newEmail ?? row.user.email} through SCIM`,
    meta: { fields: Object.keys(patch), deactivated: patch.active === false },
  })

  const updated = await memberInOrg(org.id, id)
  return c.json(scimUser(c, updated!))
})

/** Deactivation only: the audit trail must keep resolving the person. */
routes.delete('/Users/:id', canProvision, async (c) => {
  const org = c.get('org')
  const who = actor(c)
  const id = c.req.param('id')

  const row = await memberInOrg(org.id, id)
  if (!row) return scimNotFound(c, 'User not found in this instance')

  if (who.userId === id) return scimForbidden(c, 'A service account cannot deactivate its own account')
  await assertNotLastAdmin(org.id, id)

  await db
    .update(memberships)
    .set({ status: 'disabled', lastActiveAt: new Date() })
    .where(and(eq(memberships.orgId, org.id), eq(memberships.userId, id)))

  const [{ value: otherActive } = { value: 0 }] = await db
    .select({ value: count() })
    .from(memberships)
    .where(and(eq(memberships.userId, id), ne(memberships.orgId, org.id), eq(memberships.status, 'active')))
  if ((otherActive ?? 0) === 0 && !row.user.isPlatformAdmin) {
    await db.update(users).set({ isActive: false }).where(eq(users.id, id))
    await revokeUserSessions(id)
  } else {
    await revokeUserSessions(id, org.id)
  }

  await recordSync({
    userId: who.userId,
    actorName: who.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'user.scim_deactivated',
    entity: 'user',
    entityId: id,
    summary: `${who.name} deactivated ${row.user.email} through SCIM`,
  })

  return c.body(null, 204)
})

/* ------------------------------------------------------------------ *
 * Groups — one per instance role
 * ------------------------------------------------------------------ */

routes.get('/Groups', canRead, async (c) => {
  const orgId = c.get('org').id
  const all = await membersOfOrg(orgId)
  const startIndex = Math.max(1, intParam(c.req.query('startIndex'), 1))
  const count = Math.min(MAX_RESULTS, Math.max(1, intParam(c.req.query('count'), ROLES.length)))

  const groups = ROLES.map((role) => scimGroup(c, role, all.filter((row) => row.membership.role === role)))
  return c.json(listResponse(groups.slice(startIndex - 1, startIndex - 1 + count), groups.length, startIndex, count))
})

routes.get('/Groups/:id', canRead, async (c) => {
  const role = c.req.param('id') ?? ''
  if (!isRole(role)) return scimNotFound(c, `No group "${role}" in this instance`)

  const rows = await membersOfOrg(c.get('org').id, role)
  return c.json(scimGroup(c, role, rows))
})

const groupPatchSchema = z.object({
  Operations: z
    .array(
      z.object({
        op: z.enum(['add', 'remove']),
        path: z.string().max(160).nullish(),
        value: z.unknown().optional(),
      }),
    )
    .nullish(),
  members: z.array(z.string()).nullish(),
  removeMembers: z.array(z.string()).nullish(),
})

/** Accepts `members[value eq "usr_x"]` as well as the plain `members` path. */
function memberIdsFrom(value: unknown): string[] {
  const entries = Array.isArray(value) ? value : [value]
  const ids: string[] = []
  for (const entry of entries) {
    if (typeof entry === 'string') ids.push(entry)
    else if (typeof entry === 'object' && entry !== null) {
      const value = (entry as { value?: unknown }).value
      if (typeof value === 'string') ids.push(value)
    }
  }
  return ids
}

const handleGroupUpdate = async (c: Context<AppEnv>) => {
  const org = c.get('org')
  const who = actor(c)
  const requested = c.req.param('id') ?? ''
  if (!isRole(requested)) return scimNotFound(c, `No group "${requested}" in this instance`)
  const role: MembershipRole = requested

  const body = validate(groupPatchSchema, await c.req.json())
  const add = new Set<string>(body.members ?? [])
  const remove = new Set<string>(body.removeMembers ?? [])

  for (const operation of body.Operations ?? []) {
    const path = operation.path ?? ''
    if (!/^members/i.test(path)) continue
    // `members[value eq "usr_x"]` names exactly one member.
    const inline = /\[value\s+eq\s+"([^"]+)"\]/i.exec(path)?.[1]
    const ids = inline ? [inline] : memberIdsFrom(operation.value)
    for (const id of ids) {
      if (operation.op === 'remove') remove.add(id)
      else add.add(id)
    }
  }
  remove.delete('')
  add.delete('')

  // When an id is in both sets the removal wins: that is the safer of the two.
  const touched: string[] = []
  for (const userId of add) {
    if (remove.has(userId)) continue
    const row = await memberInOrg(org.id, userId)
    if (!row) return scimNotFound(c, `User "${userId}" is not in this instance`)
    await db
      .update(memberships)
      .set({ role, status: 'active', lastActiveAt: new Date() })
      .where(eq(memberships.id, row.membership.id))
    touched.push(row.membership.id)
  }

  for (const userId of remove) {
    const row = await memberInOrg(org.id, userId)
    if (!row) return scimNotFound(c, `User "${userId}" is not in this instance`)
    // Removing the last administrator from the admin group is the SCIM way of
    // locking a tenant out of its own instance.
    await assertNotLastAdmin(org.id, userId)
    // Removed from the group, not from the instance: disabling the membership
    // keeps every inspection and action they touched attributable.
    await db
      .update(memberships)
      .set({ status: 'disabled', lastActiveAt: new Date() })
      .where(eq(memberships.id, row.membership.id))
    touched.push(row.membership.id)
  }

  if (touched.length > 0) {
    await recordSync({
      userId: who.userId,
      actorName: who.name,
      orgId: org.id,
      requestId: c.get('requestId'),
      action: 'member.scim_group',
      entity: 'membership',
      entityId: touched[0] ?? null,
      summary: `${who.name} updated group ${role}: +${add.size}/-${remove.size}`,
      meta: { role, added: [...add], removed: [...remove] },
    })
  }

  const rows = await membersOfOrg(org.id, role)
  return c.json(scimGroup(c, role, rows))
}

routes.post('/Groups/:id', canProvision, handleGroupUpdate)
routes.patch('/Groups/:id', canProvision, handleGroupUpdate)

/* ------------------------------------------------------------------ *
 * Discovery documents
 * ------------------------------------------------------------------ */

routes.get('/ServiceProviderConfig', (c) =>
  c.json({
    schemas: [SPC_SCHEMA],
    documentationUri: `${new URL(c.req.url).origin}/scim`,
    patch: { supported: true },
    bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
    filter: { supported: true, maxResults: MAX_RESULTS },
    changePassword: { supported: false },
    sort: { supported: false },
    etag: { supported: false },
    authenticationSchemes: [
      {
        type: 'oauthbearertoken',
        name: 'OAuth Bearer Token',
        description: 'A service account API token (os_pat_…) issued by OpenSafety',
        specUri: 'https://www.rfc-editor.org/info/rfc6750',
        primary: true,
      },
    ],
    meta: { resourceType: 'ServiceProviderConfig', location: `${new URL(c.req.url).origin}${SCIM_BASE}/ServiceProviderConfig` },
  }),
)

const stringAttribute = (name: string, required = false) => ({
  name,
  type: 'string',
  multiValued: false,
  description: name,
  required,
  caseExact: false,
  mutability: 'readWrite',
  returned: 'default',
  uniqueness: 'none',
})

const booleanAttribute = (name: string) => ({
  name,
  type: 'boolean',
  multiValued: false,
  description: name,
  required: false,
  mutability: 'readWrite',
  returned: 'default',
})

routes.get('/Schemas', (c) => {
  const location = (id: string) => `${new URL(c.req.url).origin}${SCIM_BASE}/Schemas/${id}`
  return c.json(
    listResponse(
      [
        {
          schemas: [SCHEMA_SCHEMA],
          id: 'User',
          name: 'User',
          description: 'OpenSafety user account',
          attributes: [
            stringAttribute('userName', true),
            stringAttribute('externalId'),
            { name: 'name', type: 'complex', multiValued: false, subAttributes: [stringAttribute('givenName'), stringAttribute('familyName'), stringAttribute('formatted')], required: false, mutability: 'readWrite', returned: 'default' },
            stringAttribute('displayName'),
            { name: 'emails', type: 'complex', multiValued: true, subAttributes: [stringAttribute('value'), booleanAttribute('primary')], required: false, mutability: 'readWrite', returned: 'default' },
            booleanAttribute('active'),
          ],
          meta: { resourceType: 'Schema', location: location('User') },
        },
        {
          schemas: [SCHEMA_SCHEMA],
          id: 'Group',
          name: 'Group',
          description: 'Instance role and its members',
          attributes: [
            stringAttribute('displayName'),
            { name: 'members', type: 'complex', multiValued: true, subAttributes: [stringAttribute('value'), stringAttribute('display'), stringAttribute('$ref'), stringAttribute('type')], required: false, mutability: 'readWrite', returned: 'default' },
          ],
          meta: { resourceType: 'Schema', location: location('Group') },
        },
      ],
      2,
      1,
      2,
    ),
  )
})

export default routes
