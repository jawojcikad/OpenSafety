import { createMiddleware } from 'hono/factory'
import { getCookie } from 'hono/cookie'
import { and, eq } from 'drizzle-orm'
import { db } from '../db/client'
import { sessions, users } from '../db/schema'
import { env } from '../env'
import { ApiError, forbidden, unauthorized } from '../lib/errors'
import { verifyJwt } from '../lib/jwt'
import {
  DEFAULT_ORG_SLUG,
  findOrgBySlug,
  listMemberships,
  membershipFor,
  slugFromHost,
  type TenantContext,
} from '../lib/tenancy'
import { ACCESS_COOKIE } from '../lib/auth-service'
import { mfaExempt, mfaRequiredFor } from '../lib/mfa'
import type { AppEnv, AuthUser } from '../types'
import type { MembershipRole } from '../db/schema'
import type { Permission } from '../lib/permissions'

/* ------------------------------------------------------------------ *
 * Tenant resolution
 * ------------------------------------------------------------------ */

const TENANT_HEADER = 'x-org-slug'

type Resolution = { org: TenantContext; source: AppEnv['Variables']['orgSource']; membershipId: string | null }

/**
 * Picks the instance for this request. Explicit wins over implicit:
 *
 *   1. `X-Org-Slug` header      — set by the web client when switching instance
 *   2. hostname                — acme.opensafety.app in a cloud deployment
 *   3. the session's instance  — sticky, so a refresh stays put
 *   4. the user's only/primary membership
 */
async function resolveTenant(
  userId: string,
  isPlatformAdmin: boolean,
  sessionOrgId: string | null | undefined,
  headerSlug: string | null | undefined,
  hostname: string | null | undefined,
): Promise<Resolution> {
  const explicitSlug: string | null = headerSlug?.trim().toLowerCase() || slugFromHost(hostname)

  if (explicitSlug) {
    const org = await findOrgBySlug(explicitSlug)
    if (!org) throw forbidden(`Unknown instance "${explicitSlug}"`)

    const membership = await membershipFor(userId, org.id)
    if (!membership && !isPlatformAdmin) {
      throw forbidden('You do not have access to this instance')
    }
    return { org, source: headerSlug ? 'header' : 'hostname', membershipId: membership?.membershipId ?? null }
  }

  if (sessionOrgId) {
    const [session] = await db
      .select({ orgId: sessions.orgId })
      .from(sessions)
      .where(and(eq(sessions.userId, userId), eq(sessions.id, sessionOrgId)))
      .limit(1)
    const boundOrgId = session?.orgId
    if (boundOrgId) {
      const membership = await membershipFor(userId, boundOrgId)
      if (membership || isPlatformAdmin) {
        const slug = await orgSlugFor(boundOrgId)
        const org = slug ? await findOrgBySlug(slug) : null
        if (org) return { org, source: 'session', membershipId: membership?.membershipId ?? null }
      }
    }
  }

  const memberships = await listMemberships(userId)
  const first = memberships[0]
  if (first) {
    const org = await findOrgBySlug(first.orgSlug)
    if (org) return { org, source: 'membership', membershipId: first.membershipId }
  }

  // Platform operators without any membership fall back to the default instance.
  if (isPlatformAdmin) {
    const org = await findOrgBySlug(DEFAULT_ORG_SLUG)
    if (org) return { org, source: 'default', membershipId: null }
  }

  throw forbidden('You are not a member of any instance')
}

async function orgSlugFor(orgId: string): Promise<string | null> {
  const { organizations } = await import('../db/schema')
  const [row] = await db
    .select({ slug: organizations.slug })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1)
  return row?.slug ?? null
}

/* ------------------------------------------------------------------ *
 * Middleware
 * ------------------------------------------------------------------ */

/**
 * Authenticates the caller and binds the request to exactly one instance.
 * Everything downstream reads `c.get('org')` and must scope queries to it.
 */
export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  // An API token is a complete authentication on its own: its scopes already
  // bound the request, so re-deriving a session here would widen it.
  if (c.get('tokenAuth')) return next()

  const token = getCookie(c, ACCESS_COOKIE)
  if (!token) throw unauthorized()

  const claims = verifyJwt(token, env.jwtSecret)
  if (!claims) throw unauthorized('Session expired')

  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, claims.sub), eq(users.isActive, true)))
    .limit(1)
  if (!user) throw unauthorized('Account is no longer active')

  const resolution = await resolveTenant(
    user.id,
    user.isPlatformAdmin,
    claims.orgId ?? null,
    c.req.header(TENANT_HEADER),
    c.req.header('x-forwarded-host') ?? c.req.header('host'),
  )

  // Suspended instances reject everything except the platform control plane.
  if (resolution.org.status !== 'active' && !user.isPlatformAdmin) {
    throw forbidden(`This instance is ${resolution.org.status}`)
  }

  // Instance policy: a second factor is owed. The claim travels in the access
  // token, so this costs nothing per request.
  if (claims.mfa === false && mfaRequiredFor(resolution.org) && !mfaExempt(c.req.path)) {
    throw new ApiError(403, 'Multi-factor authentication is required for this instance', 'mfa_required')
  }

  const source = resolution.source
  let role: MembershipRole = user.role === 'admin' ? 'admin' : user.role
  let permissions: string[] = []
  let membershipId = ''

  if (resolution.membershipId) {
    const memberships = await listMemberships(user.id)
    const active = memberships.find((entry) => entry.membershipId === resolution.membershipId)
    if (active) {
      role = active.role
      permissions = active.permissions
      membershipId = active.membershipId
    }
  }

  if (permissions.length === 0) {
    // Platform operator viewing an instance they do not belong to.
    permissions = user.isPlatformAdmin ? ['*'] : []
  }
  if (!membershipId) membershipId = 'platform'

  const principal: AuthUser = {
    id: user.id,
    email: user.email,
    name: user.name,
    role,
    avatarHue: user.avatarHue,
    jobTitle: user.jobTitle,
    permissions,
    membershipId,
    isPlatformAdmin: user.isPlatformAdmin,
    locale: user.locale || resolution.org.locale,
    timezone: user.timezone || resolution.org.timezone,
  }

  c.set('user', principal)
  c.set('org', resolution.org)
  c.set('orgSource', source)

  // Platform operators keep full access so they can inspect any instance,
  // including suspended ones, from the control plane.
  await next()
})

/* ------------------------------------------------------------------ *
 * Permission guards
 * ------------------------------------------------------------------ */

/**
 * Permission-based guard. `requirePermission('issue:verify')` replaces the old
 * role checks; custom roles granted the same permission pass identically.
 */
export const requirePermission = (...required: Permission[]) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user')
    if (!user) throw unauthorized()
    if (user.permissions.includes('*')) return next()

    const granted = user.permissions
    const missing = required.filter((permission) => !granted.includes(permission))
    if (missing.length > 0) {
      throw forbidden(`Missing permission: ${missing.join(', ')}`)
    }
    await next()
  })

/** Control-plane route: platform operators only. */
export const requirePlatformAdmin = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user')
  if (!user) throw unauthorized()
  if (!user.isPlatformAdmin) throw forbidden('Platform administrator access required')
  await next()
})

/** Feature gate driven by the instance's plan/entitlements. */
export const requireFeature = (feature: keyof TenantContext['features']) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const org = c.get('org')
    const user = c.get('user')
    if (!user?.isPlatformAdmin && !org.features[feature]) {
      throw forbidden(`This feature requires a higher plan (${org.plan})`)
    }
    await next()
  })
