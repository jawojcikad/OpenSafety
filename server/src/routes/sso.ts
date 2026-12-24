import { Hono } from 'hono'
import type { Context } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { desc, eq } from 'drizzle-orm'
import { db } from '../db/client'
import { ORG_MEMBERSHIP_ROLES, ssoConnections, users } from '../db/schema'
import { badRequest, forbidden, notFound, validate } from '../lib/errors'
import { recordSync } from '../lib/audit'
import {
  buildAuthorizeUrl,
  completeLogin,
  discover,
  emailMatchesDomain,
  type OidcConnectionConfig,
  type OidcDiscovery,
  type OidcProfile,
} from '../lib/oidc'
import { hueFromString, newId, randomToken } from '../lib/ids'
import { hashPassword } from '../lib/password'
import { requestHost, requestMeta } from '../lib/request'
import { issueSession } from '../lib/auth-service'
import { decryptSecret, encryptSecret } from '../lib/secrets'
import { DEFAULT_ORG_SLUG, findOrgById, findOrgBySlug, membershipFor, slugFromHost, upsertMembership, type TenantContext } from '../lib/tenancy'
import { env } from '../env'
import { requireAuth, requireFeature, requirePermission } from '../middleware/tenancy'
import type { AppEnv } from '../types'
import type { UserRow } from '../lib/serialize'

/**
 * OIDC single sign-on (authorization code + PKCE).
 *
 * The handoff between /login and /callback is a signed, 10-minute cookie
 * rather than a database row: the state is single-use, needs no cleanup and
 * cannot outlive the browser session it belongs to.
 */
const routes = new Hono<AppEnv>()

/** Must match the mount point the API is served from (see the cookie path). */
const MOUNT_PATH = '/api/sso'
const STATE_COOKIE = 'os_sso_state'
const STATE_TTL_SECONDS = 600

interface SsoHandoff {
  state: string
  nonce: string
  verifier: string
  redirect: string
  orgId: string
  issuedAt: number
}

type ConnectionRow = typeof ssoConnections.$inferSelect

/* ------------------------------------------------------------------ *
 * Handoff cookie
 * ------------------------------------------------------------------ */

function seal(payload: SsoHandoff): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${body}.${createHmac('sha256', env.jwtSecret).update(body).digest('base64url')}`
}

function unseal(raw: string | undefined): SsoHandoff | null {
  if (!raw) return null
  const [body, signature] = raw.split('.')
  if (!body || !signature) return null

  const expected = createHmac('sha256', env.jwtSecret).update(body).digest('base64url')
  const left = Buffer.from(expected)
  const right = Buffer.from(signature)
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null

  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SsoHandoff
    if (
      typeof payload.state !== 'string' ||
      typeof payload.nonce !== 'string' ||
      typeof payload.verifier !== 'string' ||
      typeof payload.orgId !== 'string'
    ) {
      return null
    }
    // Second expiry check: a stolen cookie must not work after its window.
    if (Date.now() - payload.issuedAt > STATE_TTL_SECONDS * 1000) return null
    return payload
  } catch {
    return null
  }
}

/**
 * Post-login redirects must stay on this origin. Browsers read both `//evil`
 * and `/\evil` as protocol-relative URLs, so both are refused.
 */
function safeRedirect(value: string | undefined): string {
  const target = (value ?? '').trim()
  if (!target.startsWith('/')) return '/'
  if (target.startsWith('//') || target.startsWith('/\\')) return '/'
  if (/[\u0000-\u001f\u007f]/.test(target)) return '/'
  if (target.length > 512) return '/'
  return target
}

/* ------------------------------------------------------------------ *
 * Connection helpers
 * ------------------------------------------------------------------ */

/** One connection per instance: the most recently configured one. */
async function connectionFor(orgId: string): Promise<ConnectionRow | null> {
  const [row] = await db
    .select()
    .from(ssoConnections)
    .where(eq(ssoConnections.orgId, orgId))
    .orderBy(desc(ssoConnections.createdAt))
    .limit(1)
  return row ?? null
}

async function discoverOrThrow(issuer: string): Promise<OidcDiscovery> {
  try {
    return await discover(issuer)
  } catch (error) {
    throw badRequest(`The identity provider could not be verified: ${error instanceof Error ? error.message : 'discovery failed'}`)
  }
}

function configFor(row: ConnectionRow): OidcConnectionConfig {
  return {
    issuer: row.issuer,
    clientId: row.clientId,
    // Stored encrypted; the plaintext never leaves this function.
    clientSecret: decryptSecret(row.clientSecret),
    scopes: row.scopes,
    authorizationEndpoint: row.authorizationEndpoint,
    tokenEndpoint: row.tokenEndpoint,
    userinfoEndpoint: row.userinfoEndpoint,
    jwksUri: row.jwksUri,
  }
}

function publicConfig(row: ConnectionRow | null, origin: string) {
  if (!row) {
    return {
      configured: false,
      provider: 'oidc',
      issuer: null,
      clientId: null,
      scopes: 'openid email profile',
      emailDomain: null,
      jitProvision: true,
      autoAssignByDomain: false,
      allowUnverifiedEmail: false,
      defaultRole: 'inspector' as const,
      enabled: false,
      redirectUri: `${origin}${MOUNT_PATH}/callback`,
    }
  }
  return {
    configured: true,
    provider: row.provider,
    issuer: row.issuer,
    clientId: row.clientId,
    scopes: row.scopes,
    emailDomain: row.emailDomain,
    jitProvision: row.jitProvision,
    autoAssignByDomain: row.autoAssignByDomain,
    allowUnverifiedEmail: row.allowUnverifiedEmail,
    defaultRole: row.defaultRole,
    enabled: row.enabled,
    // The client secret is deliberately absent — it never leaves the server.
    redirectUri: `${origin}${MOUNT_PATH}/callback`,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  }
}

/**
 * Instance for the unauthenticated login routes: an explicit slug, then the
 * hostname, then the default instance. Never creates anything.
 */
async function publicOrg(c: Context<AppEnv>): Promise<TenantContext> {
  const slug = c.req.header('x-org-slug')?.trim().toLowerCase() || slugFromHost(requestHost(c))
  if (slug) {
    const org = await findOrgBySlug(slug)
    if (!org) throw notFound('Unknown instance')
    return org
  }
  const fallback = await findOrgBySlug(DEFAULT_ORG_SLUG)
  if (!fallback) throw notFound('This instance is not set up yet')
  return fallback
}

async function createFederatedUser(input: {
  profile: OidcProfile
  email: string
  defaultRole: (typeof ORG_MEMBERSHIP_ROLES)[number]
  org: TenantContext
}): Promise<UserRow> {
  const name =
    input.profile.name?.trim() ||
    [input.profile.givenName, input.profile.familyName].filter(Boolean).join(' ') ||
    input.email.split('@')[0]!

  const row: UserRow = {
    id: newId('usr'),
    email: input.email,
    name,
    // Federated accounts never log in with a password; the hash exists only
    // because the column is NOT NULL. A random secret cannot be guessed.
    passwordHash: await hashPassword(randomToken(32)),
    role: input.defaultRole === 'admin' ? 'admin' : input.defaultRole === 'manager' ? 'manager' : 'inspector',
    jobTitle: null,
    phone: null,
    avatarHue: hueFromString(input.email),
    isActive: true,
    locale: input.org.locale,
    timezone: input.org.timezone,
    prefs: null,
    isPlatformAdmin: false,
    externalId: input.profile.subject,
    failedLogins: 0,
    lockedUntil: null,
    lastLoginIp: null,
    lastLoginAt: new Date(),
    createdAt: new Date(),
  }
  await db.insert(users).values(row)
  return row
}

/* ------------------------------------------------------------------ *
 * Configuration (admin)
 * ------------------------------------------------------------------ */

const configSchema = z.object({
  issuer: z.string().trim().url('Enter the issuer URL of your identity provider'),
  clientId: z.string().trim().min(1).max(200),
  /** Optional so a settings form can toggle `enabled` without re-keying. */
  clientSecret: z.string().trim().min(1).max(500).optional(),
  scopes: z.string().trim().max(300).optional(),
  emailDomain: z.string().trim().max(160).nullish(),
  jitProvision: z.boolean().optional(),
  autoAssignByDomain: z.boolean().optional(),
  /** Escape hatch for providers that never send `email_verified`. */
  allowUnverifiedEmail: z.boolean().optional(),
  defaultRole: z.enum(ORG_MEMBERSHIP_ROLES).optional(),
  enabled: z.boolean().optional(),
})

/**
 * The origin used for OAuth redirects.
 *
 * `PUBLIC_ORIGIN` wins whenever it is set, which is what a real deployment must
 * do; only a developer running `bun run dev` gets the request's own origin.
 */
function publicOrigin(c: Context<AppEnv>): string {
  if (env.publicOrigin) return env.publicOrigin
  if (env.isProd) throw badRequest('PUBLIC_ORIGIN must be configured before single sign-on can be used')
  return new URL(c.req.url).origin
}

routes.get('/config', requireAuth, requirePermission('sso:manage'), async (c) => {
  const org = c.get('org')
  return c.json(publicConfig(await connectionFor(org.id), publicOrigin(c)))
})

routes.put('/config', requireAuth, requirePermission('sso:manage'), requireFeature('sso'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const body = validate(configSchema, await c.req.json())

  const issuer = body.issuer.replace(/\/+$/, '')
  const existing = (await connectionFor(org.id)) ?? null
  const clientSecret = body.clientSecret ?? existing?.clientSecret
  if (!clientSecret) throw badRequest('A client secret is required to configure single sign-on')

  // Discovery is the validation: it proves the issuer really is an OIDC
  // provider and gives us the endpoints to pin for later logins.
  const discovered = await discoverOrThrow(issuer)

  const values = {
    provider: 'oidc',
    issuer,
    clientId: body.clientId,
    // Re-encrypting on every save also migrates a row written before secrets
    // were encrypted at rest.
    clientSecret: encryptSecret(clientSecret),
    scopes: body.scopes ?? existing?.scopes ?? 'openid email profile',
    authorizationEndpoint: discovered.authorization_endpoint,
    tokenEndpoint: discovered.token_endpoint,
    userinfoEndpoint: discovered.userinfo_endpoint ?? null,
    jwksUri: discovered.jwks_uri,
    emailDomain: body.emailDomain !== undefined ? body.emailDomain : (existing?.emailDomain ?? null),
    jitProvision: body.jitProvision ?? existing?.jitProvision ?? true,
    autoAssignByDomain: body.autoAssignByDomain ?? existing?.autoAssignByDomain ?? false,
    allowUnverifiedEmail: body.allowUnverifiedEmail ?? existing?.allowUnverifiedEmail ?? false,
    defaultRole: body.defaultRole ?? existing?.defaultRole ?? 'inspector',
    enabled: body.enabled ?? existing?.enabled ?? true,
  }

  if (existing && existing.issuer === issuer) {
    await db.update(ssoConnections).set(values).where(eq(ssoConnections.id, existing.id))
  } else {
    // A different issuer is a re-key. The new row is written before the old one
    // is dropped so a failed insert cannot leave the instance without SSO.
    await db.insert(ssoConnections).values({ id: newId('sso'), orgId: org.id, createdAt: new Date(), ...values })
    if (existing) await db.delete(ssoConnections).where(eq(ssoConnections.id, existing.id))
  }

  const saved = await connectionFor(org.id)
  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'sso.configured',
    entity: 'sso_connection',
    entityId: saved?.id ?? null,
    summary: `${actor.name} configured single sign-on for ${values.issuer}`,
    meta: { enabled: values.enabled, jitProvision: values.jitProvision, defaultRole: values.defaultRole },
  })

  return c.json(publicConfig(saved, publicOrigin(c)))
})

routes.delete('/config', requireAuth, requirePermission('sso:manage'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')

  const removed = await db
    .delete(ssoConnections)
    .where(eq(ssoConnections.orgId, org.id))
    .returning({ id: ssoConnections.id })
  if (removed.length === 0) throw notFound('Single sign-on is not configured for this instance')

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'sso.removed',
    entity: 'sso_connection',
    entityId: removed[0]?.id ?? null,
    summary: `${actor.name} removed the single sign-on connection`,
  })

  return c.json({ ok: true, removed: removed.length })
})

/* ------------------------------------------------------------------ *
 * Login / callback (public)
 * ------------------------------------------------------------------ */

routes.get('/login', async (c) => {
  const org = await publicOrg(c)
  if (org.status !== 'active') throw forbidden(`This instance is ${org.status}`)
  if (!org.features.sso) throw forbidden('Single sign-on is not enabled on this instance plan')
  const connection = await connectionFor(org.id)
  if (!connection || !connection.enabled) throw badRequest('Single sign-on is not enabled for this instance')

  const discovered = await discoverOrThrow(connection.issuer)
  const redirectUri = `${publicOrigin(c)}${MOUNT_PATH}/callback`
  const params = buildAuthorizeUrl({
    discovery: discovered,
    config: configFor(connection),
    redirectUri,
    loginHint: c.req.query('loginHint')?.slice(0, 200) || undefined,
  })

  // Only the values the callback needs are sealed; the authorize URL is
  // reconstructed there from the connection, not carried in a cookie.
  const handoff: SsoHandoff = {
    state: params.state,
    nonce: params.nonce,
    verifier: params.verifier,
    redirect: safeRedirect(c.req.query('redirect')),
    orgId: org.id,
    issuedAt: Date.now(),
  }
  setCookie(c, STATE_COOKIE, seal(handoff), {
    httpOnly: true,
    sameSite: 'Lax',
    secure: env.isProd,
    path: MOUNT_PATH,
    maxAge: STATE_TTL_SECONDS,
  })

  return c.redirect(params.url, 302)
})

routes.get('/callback', async (c) => {
  // Consume the handoff first: a failed attempt must not be replayable.
  const handoff = unseal(getCookie(c, STATE_COOKIE))
  deleteCookie(c, STATE_COOKIE, { path: MOUNT_PATH })
  if (!handoff) throw badRequest('This sign-in request has expired — please start again')

  const code = c.req.query('code')
  if (!code) throw badRequest('The identity provider did not return an authorization code')

  const org = await findOrgById(handoff.orgId)
  if (!org) throw notFound('Instance not found')
  if (org.status !== 'active') throw forbidden(`This instance is ${org.status}`)
  const connection = await connectionFor(org.id)
  if (!connection || !connection.enabled) throw badRequest('Single sign-on is not enabled for this instance')

  const discovered = await discoverOrThrow(connection.issuer)
  let profile: OidcProfile
  try {
    const result = await completeLogin({
      code,
      verifier: handoff.verifier,
      nonce: handoff.nonce,
      config: configFor(connection),
      discovery: discovered,
      redirectUri: `${publicOrigin(c)}${MOUNT_PATH}/callback`,
      state: c.req.query('state') ?? '',
      expectedState: handoff.state,
    })
    profile = result.profile
  } catch (error) {
    // completeLogin rejects a state mismatch (CSRF) and bad ID tokens; both are
    // the caller's problem to restart, never a server fault.
    throw badRequest(`Single sign-on failed: ${error instanceof Error ? error.message : 'provider error'}`)
  }

  if (!profile.email) throw badRequest('The identity provider did not send an email address')
  const email = profile.email.toLowerCase()

  // Email is the account key here, so an unverified one is an account takeover
  // waiting to happen: an IdP with "verify email" switched off will happily
  // assert `victim@corp.com` for whoever typed it. Providers that do not send
  // `email_verified` at all are common, so this is an explicit per-connection
  // decision rather than a hard-coded rule.
  if (!profile.emailVerified && !connection.allowUnverifiedEmail) {
    throw forbidden(
      'Your identity provider has not verified this email address. Ask an administrator to allow unverified emails for this connection.',
    )
  }

  const [existingUser] = await db.select().from(users).where(eq(users.email, email)).limit(1)
  let user: UserRow
  let provisioned = false

  if (!existingUser) {
    if (!connection.jitProvision) {
      throw forbidden('No account exists for this address — ask an administrator for an invitation')
    }
    user = await createFederatedUser({ profile, email, defaultRole: connection.defaultRole, org })
    await upsertMembership({ orgId: org.id, userId: user.id, role: connection.defaultRole })
    provisioned = true
  } else {
    user = existingUser
    if (!user.isActive) throw forbidden('This account has been deactivated')

    // Once an account has been linked to a subject, that subject is the only
    // thing that may sign in as it. Without this, a second issuer covering the
    // same domain — or a reassigned `sub` — maps onto any existing account,
    // including an instance administrator's.
    if (user.externalId && user.externalId !== profile.subject) {
      throw forbidden('This account is already linked to a different identity at your provider')
    }

    // Access is per instance, so a known identity is still refused unless this
    // instance opted into domain-based auto-assignment.
    const membership = await membershipFor(user.id, org.id)
    if (!membership) {
      const mayAssign = connection.autoAssignByDomain && emailMatchesDomain(email, connection.emailDomain)
      if (!mayAssign) throw forbidden('Your account is not a member of this instance')
      await upsertMembership({ orgId: org.id, userId: user.id, role: connection.defaultRole })
    }

    // Pin the IdP subject on first federated sign-in so a future subject
    // collision cannot hijack this account.
    if (!user.externalId && profile.subject) {
      await db.update(users).set({ externalId: profile.subject }).where(eq(users.id, user.id))
      user = { ...user, externalId: profile.subject }
    }
  }

  const meta = requestMeta(c)
  await db.update(users).set({ lastLoginAt: new Date(), lastLoginIp: meta.ip }).where(eq(users.id, user.id))
  // Exactly the cookie pair issued by /api/auth/login (os_at / os_rt). SSO proves
  // the first factor, never the second: an instance with mfaRequired still gets
  // a limited session that must be stepped up through /api/mfa.
  await issueSession(c, user, { ...meta, orgId: org.id, mfaVerified: false })
  await db.update(ssoConnections).set({ lastUsedAt: new Date() }).where(eq(ssoConnections.id, connection.id))

  await recordSync({
    userId: user.id,
    actorName: user.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: provisioned ? 'user.provisioned_sso' : 'user.login',
    entity: 'user',
    entityId: user.id,
    summary: `${user.name} signed in with single sign-on (${connection.issuer})`,
    meta: { provisioned, provider: connection.provider },
    ip: meta.ip,
  })

  return c.redirect(safeRedirect(handoff.redirect), 302)
})

export default routes
