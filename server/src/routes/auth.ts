import { Hono } from 'hono'
import { z } from 'zod'
import { count, eq } from 'drizzle-orm'
import { db } from '../db/client'
import { users } from '../db/schema'
import { hashPassword, passwordProblems, verifyPassword } from '../lib/password'
import { ACCESS_COOKIE, destroySession, issueSession, rotateSession } from '../lib/auth-service'
import { badRequest, conflict, unauthorized, validate } from '../lib/errors'
import { record } from '../lib/audit'
import { hueFromString, newId } from '../lib/ids'
import { requestMeta } from '../lib/request'
import { serializeUser } from '../lib/serialize'
import { ensureDefaultOrg, findOrgById, listMemberships, upsertMembership } from '../lib/tenancy'
import { hasEnabledFactor, mfaRequiredFor } from '../lib/mfa'
import { rateLimit } from '../middleware/rate-limit'
import { requireAuth } from '../middleware/auth'
import type { AppEnv } from '../types'

const auth = new Hono<AppEnv>()

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
})

const bootstrapSchema = loginSchema.extend({
  name: z.string().trim().min(2, 'Tell us your name').max(80),
})

const loginLimiter = rateLimit({ scope: 'auth:login', windowMs: 60_000, max: 12 })
const refreshLimiter = rateLimit({ scope: 'auth:refresh', windowMs: 60_000, max: 30 })

/** Lets the login screen know whether the instance still needs its first admin. */
auth.get('/status', async (c) => {
  const [row] = await db.select({ value: count() }).from(users)
  return c.json({
    appName: 'OpenSafety',
    needsBootstrap: (row?.value ?? 0) === 0,
  })
})

/** Creates the very first account (instance owner). Refused once any user exists. */
auth.post('/bootstrap', loginLimiter, async (c) => {
  const body = validate(bootstrapSchema, await c.req.json())

  const problems = passwordProblems(body.password)
  if (problems.length > 0) {
    throw badRequest(`Password needs ${problems.join(', ')}`)
  }

  // The first account owns the default instance and administers it.
  const org = await ensureDefaultOrg()
  const passwordHash = await hashPassword(body.password)
  const now = new Date()

  const user = {
    id: newId('usr'),
    email: body.email,
    name: body.name,
    passwordHash,
    role: 'admin' as const,
    jobTitle: 'Administrator',
    phone: null,
    avatarHue: hueFromString(body.email),
    isActive: true,
    locale: 'en',
    timezone: 'UTC',
    prefs: null,
    isPlatformAdmin: true,
    externalId: null,
    failedLogins: 0,
    lockedUntil: null,
    lastLoginIp: requestMeta(c).ip,
    lastLoginAt: now,
    createdAt: now,
  }

  // Re-check inside a transaction so concurrent bootstrap requests cannot race
  // to create two platform-admin accounts on a fresh deployment.
  await db.transaction(async (tx) => {
    const [existing] = await tx.select({ value: count() }).from(users)
    if ((existing?.value ?? 0) > 0) {
      throw conflict('This instance is already set up — sign in instead')
    }
    await tx.insert(users).values(user)
  })
  await upsertMembership({ orgId: org.id, userId: user.id, role: 'admin', status: 'active' })

  await issueSession(c, user, { ...requestMeta(c), orgId: org.id, mfaVerified: false })
  record({
    userId: user.id,
    actorName: user.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'user.created',
    entity: 'user',
    entityId: user.id,
    summary: `${user.name} created the instance and became administrator`,
  })

  return c.json({ user: serializeUser({ ...user, lastLoginAt: new Date() }) }, 201)
})

auth.post('/login', loginLimiter, async (c) => {
  const body = validate(loginSchema, await c.req.json())

  const MAX_FAILED_LOGINS = 10
  const LOCKOUT_MS = 15 * 60_000

  const [user] = await db.select().from(users).where(eq(users.email, body.email)).limit(1)
  // Always run a verification to keep the response time constant.
  const ok = await verifyPassword(body.password, user?.passwordHash ?? 'scrypt$AAAA$AAAA')

  if (user?.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    throw unauthorized('Account temporarily locked after too many failed attempts — try again later')
  }

  if (!user || !ok) {
    if (user) {
      const nextFailures = (user.failedLogins ?? 0) + 1
      await db
        .update(users)
        .set({
          failedLogins: nextFailures,
          lockedUntil: nextFailures >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCKOUT_MS) : null,
        })
        .where(eq(users.id, user.id))
    }
    throw unauthorized('Email or password is incorrect')
  }
  if (!user.isActive) throw unauthorized('This account has been deactivated')

  // Land in the caller's primary instance and keep the session bound to it.
  const [primary] = await listMemberships(user.id)
  const orgId = primary?.orgId ?? null
  const org = orgId ? await findOrgById(orgId) : null

  // An instance that mandates a second factor hands out a *limited* session:
  // the API refuses everything outside the MFA flow until the code is proven.
  // The session itself records `mfaVerified: false` until a second factor is
  // actually verified, so switching later into another instance that requires
  // MFA still enforces the challenge.
  const mfaRequired = org ? mfaRequiredFor(org) : false
  const mfaEnrolled = await hasEnabledFactor(user.id)
  const meta = requestMeta(c)
  const now = new Date()

  await db
    .update(users)
    .set({ lastLoginAt: now, lastLoginIp: meta.ip, failedLogins: 0, lockedUntil: null })
    .where(eq(users.id, user.id))
  await issueSession(c, { ...user, lastLoginAt: now }, {
    ...meta,
    orgId,
    mfaVerified: false,
  })
  record({
    userId: user.id,
    actorName: user.name,
    orgId,
    requestId: c.get('requestId'),
    action: 'user.login',
    entity: 'user',
    entityId: user.id,
    summary: `${user.name} signed in`,
    ip: meta.ip,
  })

  return c.json({
    user: serializeUser({ ...user, lastLoginAt: now }),
    // The client routes to the challenge screen on `mfaRequired && !mfaEnrolled`
    // (enrol) or `mfaRequired && mfaEnrolled` (prompt for a code).
    mfaRequired,
    mfaEnrolled,
    mfaVerified: !mfaRequired,
  })
})

/** Silent refresh — rotates both cookies. Called by the web client on 401. */
auth.post('/refresh', refreshLimiter, async (c) => {
  const ok = await rotateSession(c, requestMeta(c))
  if (!ok) throw unauthorized('Session expired, please sign in again')
  return c.json({ ok: true })
})

auth.post('/logout', async (c) => {
  await destroySession(c)
  return c.json({ ok: true })
})

auth.get('/me', requireAuth, (c) => {
  const user = c.get('user')
  const org = c.get('org')
  // Derived from the membership's permissions, so custom roles work too.
  const granted = (permission: string) => user.permissions.includes('*') || user.permissions.includes(permission)
  return c.json({
    user,
    org: { id: org.id, slug: org.slug, name: org.name, plan: org.plan, status: org.status },
    mfaRequired: mfaRequiredFor(org),
    permissions: {
      manageUsers: granted('member:manage'),
      manageTemplates: granted('template:manage'),
      manageSites: granted('site:manage'),
      verifyActions: granted('issue:verify'),
    },
  })
})

export { ACCESS_COOKIE }
export default auth
