import { Hono } from 'hono'
import type { Context } from 'hono'
import { createMiddleware } from 'hono/factory'
import { z } from 'zod'
import { and, desc, eq } from 'drizzle-orm'
import { db } from '../db/client'
import { apiTokens, users } from '../db/schema'
import { badRequest, forbidden, notFound, unauthorized, validate } from '../lib/errors'
import { recordSync } from '../lib/audit'
import { newId, randomToken, sha256 } from '../lib/ids'
import { findOrgById, membershipFor, type MembershipWithOrg, type TenantContext } from '../lib/tenancy'
import { RESERVED_PERMISSIONS, sanitisePermissions, type Permission } from '../lib/permissions'
import { requireAuth, requireFeature, requirePermission } from '../middleware/tenancy'
import type { AppEnv, AuthUser } from '../types'
import type { UserRow } from '../lib/serialize'

/**
 * Machine identities.
 *
 * A token is a bearer credential for the whole API, so the plaintext exists
 * only in the response of the call that minted it: the row keeps a short
 * display prefix and the SHA-256 of the secret.
 */
const routes = new Hono<AppEnv>()
routes.use('*', requireAuth)

/** Literal that makes a token recognisable in logs and secret scanners. */
export const TOKEN_SCHEME = 'fw_pat_'
/** Number of leading characters kept in `prefix` to narrow the lookup. */
const PREFIX_LENGTH = 12
const MAX_TTL_DAYS = 3650

/** 24 random bytes encode to exactly 32 base64url characters. */
function mintSecret(): string {
  return `${TOKEN_SCHEME}${randomToken(24)}`
}

type TokenRow = typeof apiTokens.$inferSelect

/** Never includes `hash` — the projection is the only thing that leaves the server. */
function serializeToken(row: TokenRow) {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes,
    serviceAccount: row.serviceAccount,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  }
}

/* ------------------------------------------------------------------ *
 * Token authentication (shared with SCIM)
 * ------------------------------------------------------------------ */

export function bearerSecret(header: string | undefined): string | null {
  if (!header) return null
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim())
  return match?.[1] ?? null
}

export interface ApiTokenPrincipal {
  token: TokenRow
  user: UserRow
  org: TenantContext
  /** Proven membership of the token's instance — see `authenticateApiToken`. */
  membership: MembershipWithOrg
}

/**
 * Resolves a plaintext token to its owner, instance and scopes. Throws 401 on
 * anything suspicious: unknown, revoked, expired, or owned by a user or
 * instance that is no longer usable.
 */
export async function authenticateApiToken(secret: string): Promise<ApiTokenPrincipal> {
  if (!secret.startsWith(TOKEN_SCHEME)) throw unauthorized('Malformed API token')

  const [row] = await db
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.prefix, secret.slice(0, PREFIX_LENGTH)), eq(apiTokens.hash, sha256(secret))))
    .limit(1)
  if (!row) throw unauthorized('Invalid API token')

  if (row.revokedAt) throw unauthorized('This API token has been revoked')
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) throw unauthorized('This API token has expired')

  const org = await findOrgById(row.orgId)
  if (!org) throw unauthorized('The instance for this API token no longer exists')

  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, row.createdBy), eq(users.isActive, true)))
    .limit(1)
  if (!user) throw unauthorized('The owner of this API token is no longer active')
  if (org.status !== 'active' && !user.isPlatformAdmin) throw forbidden(`This instance is ${org.status}`)

  // Offboarding has to close the door, not just turn it off for the UI. A
  // membership is what authorises the token; without it, a removed member's
  // key would keep working until it expired, which may be never.
  // `membershipFor` already refuses a suspended or removed membership.
  const membership = await membershipFor(user.id, row.orgId)
  if (!membership) throw unauthorized('The owner of this API token is no longer a member of this instance')

  return { token: row, user, org, membership }
}

/**
 * Alternative to the session cookie for `/api/v1`: authenticates a request
 * from `Authorization: Bearer fw_pat_…` and binds it to the token's instance.
 *
 * Mount it *before* `requireAuth` — a request without an Authorization header
 * is passed through so cookie sessions keep working, but a request that
 * presents a bad token fails loudly instead of silently degrading.
 */
export const apiTokenAuth = createMiddleware<AppEnv>(async (c, next) => {
  const secret = bearerSecret(c.req.header('authorization'))
  if (!secret) return next()

  // `authenticateApiToken` already proved the membership; reuse it rather than
  // asking the database the same question twice on every request.
  const { token, user, org, membership } = await authenticateApiToken(secret)

  const principal: AuthUser = {
    id: user.id,
    email: user.email,
    name: user.name,
    role: membership.role,
    avatarHue: user.avatarHue,
    jobTitle: user.jobTitle,
    // The token's scopes are the whole authority of the request: a token must
    // never inherit more than its creator could do, never grant '*', and never
    // carry platform-operator authority (which is reserved for interactive
    // platform-admin sessions).
    permissions: [...token.scopes],
    membershipId: membership.membershipId,
    isPlatformAdmin: false,
    locale: user.locale || org.locale,
    timezone: user.timezone || org.timezone,
  }

  c.set('user', principal)
  c.set('org', org)
  // AppEnv has no 'token' tenant source; a token *is* an explicit instance
  // selector, which is exactly what 'header' means.
  c.set('orgSource', 'header')
  // Tells `requireAuth` that this request is already authenticated, so it must
  // not demand a session cookie and overwrite the token's narrower authority.
  c.set('tokenAuth', true)
  c.set('mfaVerified', true)

  // Usage stamping is bookkeeping: never let it fail the request.
  void (async () => {
    try {
      await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, token.id))
    } catch (error) {
      console.error('[tokens] could not stamp lastUsedAt', error)
    }
  })()

  await next()
})

/* ------------------------------------------------------------------ *
 * CRUD
 * ------------------------------------------------------------------ */

/** Catalogue offered to the UI so clients do not have to hard-code it. */
const GRANTABLE_SCOPES = [
  'org:read',
  'member:read',
  'site:read',
  'template:read',
  'inspection:read',
  'inspection:create',
  'inspection:export',
  'issue:read',
  'issue:create',
  'report:read',
  'report:export',
  'audit:read',
  'schedule:manage',
  'webhook:manage',
  // Directory sync. Split deliberately: a token that may *read* the roster is
  // not thereby allowed to provision users or change instance roles.
  'scim:read',
  'scim:provision',
] as const

routes.get('/', requirePermission('apikey:read'), async (c) => {
  const org = c.get('org')
  const rows = await db
    .select()
    .from(apiTokens)
    .where(eq(apiTokens.orgId, org.id))
    .orderBy(desc(apiTokens.createdAt))
  return c.json({ tokens: rows.map(serializeToken), availableScopes: sanitisePermissions(GRANTABLE_SCOPES) })
})

const createSchema = z.object({
  name: z.string().trim().min(2, 'Give the token a recognisable name').max(80),
  scopes: z.array(z.string()).min(1, 'A token without scopes would be an unlimited key'),
  expiresInDays: z.number().int().min(1).max(MAX_TTL_DAYS).optional(),
  serviceAccount: z.boolean().default(false),
})

interface MintInput {
  orgId: string
  createdBy: string
  name: string
  scopes: Permission[]
  expiresAt: Date | null
  serviceAccount: boolean
}

async function mint(input: MintInput): Promise<{ row: TokenRow; secret: string }> {
  const secret = mintSecret()
  const row: TokenRow = {
    id: newId('tok'),
    orgId: input.orgId,
    name: input.name,
    prefix: secret.slice(0, PREFIX_LENGTH),
    hash: sha256(secret),
    scopes: input.scopes,
    serviceAccount: input.serviceAccount,
    createdBy: input.createdBy,
    createdAt: new Date(),
    expiresAt: input.expiresAt,
    revokedAt: null,
    lastUsedAt: null,
  }
  await db.insert(apiTokens).values(row)
  return { row, secret }
}

routes.post('/', requirePermission('apitoken:manage'), requireFeature('apiAccess'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const body = validate(createSchema, await c.req.json())

  const scopes = sanitisePermissions(body.scopes).filter(
    (permission) => !RESERVED_PERMISSIONS.includes(permission),
  )
  if (scopes.length === 0) {
    throw badRequest('None of those scopes can be granted to a token', {
      allowed: GRANTABLE_SCOPES,
      reserved: RESERVED_PERMISSIONS,
    })
  }

  // `availableScopes` is a catalogue for the UI, not the rule. Without this a
  // caller could mint a token with `apitoken:manage` — which `GRANTABLE_SCOPES`
  // deliberately omits — and then rotate itself forever.
  const outsideCatalogue = scopes.filter(
    (permission) => !(GRANTABLE_SCOPES as readonly string[]).includes(permission),
  )
  if (outsideCatalogue.length > 0) {
    throw badRequest('Those scopes cannot be granted to an API token', {
      unknown: outsideCatalogue,
      allowed: GRANTABLE_SCOPES,
    })
  }

  // Neither an API token nor a non-admin custom role may mint scopes it does
  // not hold itself (org admins with `org:manage` and platform admins may mint
  // any grantable scope, including SCIM service-account scopes).
  const isOrgAdmin =
    !c.get('tokenAuth') &&
    (actor.isPlatformAdmin || actor.permissions.includes('*') || actor.permissions.includes('org:manage'))
  if (!isOrgAdmin) {
    const held = new Set(actor.permissions)
    const beyond = scopes.filter((permission) => !held.has(permission))
    if (beyond.length > 0) {
      throw forbidden(`Cannot mint scopes you do not hold: ${beyond.join(', ')}`)
    }
  }

  const { row, secret } = await mint({
    orgId: org.id,
    createdBy: actor.id,
    name: body.name,
    scopes,
    expiresAt: body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 86_400_000) : null,
    serviceAccount: body.serviceAccount,
  })

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'apitoken.created',
    entity: 'api_token',
    entityId: row.id,
    summary: `${actor.name} created API token “${body.name}”`,
    meta: { scopes, serviceAccount: body.serviceAccount, expiresAt: row.expiresAt?.toISOString() ?? null },
  })

  // The only moment the plaintext exists outside the caller's browser.
  return c.json({ token: secret, ...serializeToken(row) }, 201)
})

async function tokenInOrg(c: Context<AppEnv>): Promise<TokenRow> {
  const id = c.req.param('id') ?? ''
  const [row] = await db
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.id, id), eq(apiTokens.orgId, c.get('org').id)))
    .limit(1)
  if (!row) throw notFound('API token not found in this instance')
  return row
}

routes.delete('/:id', requirePermission('apitoken:manage'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const row = await tokenInOrg(c)

  // Revocation is soft and idempotent: the row stays so audit history and any
  // in-flight request that still holds the hash can be explained later.
  if (!row.revokedAt) {
    await db.update(apiTokens).set({ revokedAt: new Date() }).where(eq(apiTokens.id, row.id))
    await recordSync({
      userId: actor.id,
      actorName: actor.name,
      orgId: org.id,
      requestId: c.get('requestId'),
      action: 'apitoken.revoked',
      entity: 'api_token',
      entityId: row.id,
      summary: `${actor.name} revoked API token “${row.name}”`,
    })
  }

  return c.json({ ok: true, token: serializeToken({ ...row, revokedAt: row.revokedAt ?? new Date() }) })
})

routes.post('/rotate/:id', requirePermission('apitoken:manage'), requireFeature('apiAccess'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const previous = await tokenInOrg(c)
  if (previous.revokedAt) throw badRequest('This token has already been revoked — mint a new one instead')

  const now = new Date()
  await db.update(apiTokens).set({ revokedAt: now }).where(eq(apiTokens.id, previous.id))

  // Same scopes and the same absolute expiry: rotation replaces the secret,
  // it does not silently extend the credential's life.
  const { row, secret } = await mint({
    orgId: org.id,
    createdBy: previous.createdBy,
    name: previous.name,
    scopes: sanitisePermissions(previous.scopes),
    expiresAt: previous.expiresAt,
    serviceAccount: previous.serviceAccount,
  })

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'apitoken.rotated',
    entity: 'api_token',
    entityId: row.id,
    summary: `${actor.name} rotated API token “${previous.name}”`,
    meta: { previousId: previous.id, scopes: row.scopes },
  })

  return c.json({ token: secret, rotatedFrom: previous.id, ...serializeToken(row) }, 201)
})

export default routes
