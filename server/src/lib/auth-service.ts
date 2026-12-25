import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { Context } from 'hono'
import { and, count, eq, gt, isNull, lt } from 'drizzle-orm'
import { db } from '../db/client'
import { sessions, users, type Role } from '../db/schema'
import { env } from '../env'
import { newId, randomToken, sha256 } from './ids'
import { signJwt, verifyJwt } from './jwt'
import type { AppEnv } from '../types'
import type { UserRow } from './serialize'

export const ACCESS_COOKIE = 'fw_at'
export const REFRESH_COOKIE = 'fw_rt'

const accessCookieOptions = () =>
  ({
    httpOnly: true,
    sameSite: 'Lax',
    secure: env.isProd,
    path: '/',
    maxAge: env.accessTtlSeconds,
  }) as const

const refreshCookieOptions = () =>
  ({
    httpOnly: true,
    sameSite: 'Lax',
    secure: env.isProd,
    path: '/api/auth',
    maxAge: env.refreshTtlSeconds,
  }) as const

function accessTokenFor(
  user: UserRow,
  orgId: string | null,
  mfaVerified: boolean,
  sessionId?: string,
): string {
  return signJwt(
    {
      sub: user.id,
      role: user.role,
      email: user.email,
      name: user.name,
      ...(orgId ? { orgId } : {}),
      // Carried in the token so the guard in middleware/tenancy.ts can refuse a
      // half-authenticated session without a session lookup on every request.
      mfa: mfaVerified,
      ...(sessionId ? { jti: sessionId } : {}),
    },
    env.jwtSecret,
    env.accessTtlSeconds,
  )
}

/** Creates a device session: access cookie + long-lived, rotating refresh cookie. */
export async function issueSession(
  c: Context<AppEnv>,
  user: UserRow,
  meta: { ip?: string | null; userAgent?: string | null; orgId?: string | null; mfaVerified?: boolean } = {},
): Promise<void> {
  const refreshToken = randomToken(32)
  const sessionId = newId('ses')
  const now = new Date()

  await db.insert(sessions).values({
    id: sessionId,
    userId: user.id,
    refreshHash: sha256(refreshToken),
    orgId: meta.orgId ?? null,
    mfaVerified: meta.mfaVerified ?? false,
    userAgent: meta.userAgent ?? null,
    ip: meta.ip ?? null,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + env.refreshTtlSeconds * 1000),
  })

  setCookie(
    c,
    ACCESS_COOKIE,
    accessTokenFor(user, meta.orgId ?? null, meta.mfaVerified ?? false, sessionId),
    accessCookieOptions(),
  )
  setCookie(c, REFRESH_COOKIE, refreshToken, refreshCookieOptions())
}

/**
 * Promotes an already-authenticated session to "second factor satisfied".
 *
 * Mints a fresh access token carrying `mfa: true` and marks the device session
 * so a later refresh cannot silently drop back to the unverified claim.
 * Uses the access token's `jti` (session id) because the refresh cookie is
 * scoped to `/api/auth` and is not sent to `/api/mfa/*`.
 */
export async function promoteSession(c: Context<AppEnv>, user: UserRow): Promise<void> {
  const accessToken = getCookie(c, ACCESS_COOKIE)
  const claims = accessToken ? verifyJwt(accessToken, env.jwtSecret) : null
  const sessionId = claims?.jti
  const refreshToken = getCookie(c, REFRESH_COOKIE)
  const orgId = c.get('org')?.id ?? null

  if (sessionId) {
    await db
      .update(sessions)
      .set({ mfaVerified: true })
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, user.id), isNull(sessions.revokedAt)))
  } else if (refreshToken) {
    await db
      .update(sessions)
      .set({ mfaVerified: true })
      .where(and(eq(sessions.refreshHash, sha256(refreshToken)), isNull(sessions.revokedAt)))
  }

  setCookie(c, ACCESS_COOKIE, accessTokenFor(user, orgId, true, sessionId), accessCookieOptions())
}

/**
 * Rotates the refresh token and mints a new access token. Returns false when
 * the token is missing, unknown, expired or already used. Revocation is
 * conditional (`revoked_at IS NULL`) so concurrent refreshes cannot both win.
 */
export async function rotateSession(
  c: Context<AppEnv>,
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<boolean> {
  const refreshToken = getCookie(c, REFRESH_COOKIE)
  if (!refreshToken) return false

  const hash = sha256(refreshToken)
  const now = new Date()

  // Atomically consume the single-use refresh token.
  const [session] = await db
    .update(sessions)
    .set({ revokedAt: now, lastSeenAt: now })
    .where(and(eq(sessions.refreshHash, hash), isNull(sessions.revokedAt)))
    .returning()

  if (!session) return false
  if (session.expiresAt.getTime() <= now.getTime()) return false

  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, session.userId), eq(users.isActive, true)))
    .limit(1)

  if (!user) return false

  await issueSession(c, user, {
    ...meta,
    ip: meta.ip ?? session.ip,
    orgId: session.orgId,
    mfaVerified: session.mfaVerified,
  })
  return true
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
  const now = new Date()
  const refreshToken = getCookie(c, REFRESH_COOKIE)
  if (refreshToken) {
    await db
      .update(sessions)
      .set({ revokedAt: now })
      .where(eq(sessions.refreshHash, sha256(refreshToken)))
  }
  const accessToken = getCookie(c, ACCESS_COOKIE)
  const claims = accessToken ? verifyJwt(accessToken, env.jwtSecret) : null
  if (claims?.jti) {
    await db
      .update(sessions)
      .set({ revokedAt: now })
      .where(and(eq(sessions.id, claims.jti), eq(sessions.userId, claims.sub), isNull(sessions.revokedAt)))
  }
  deleteCookie(c, ACCESS_COOKIE, { path: '/' })
  deleteCookie(c, REFRESH_COOKIE, { path: '/api/auth' })
}

/** Revokes active sessions for a user (optionally scoped to one instance). */
export async function revokeUserSessions(userId: string, orgId?: string): Promise<void> {
  const conditions = [eq(sessions.userId, userId), isNull(sessions.revokedAt)]
  if (orgId) conditions.push(eq(sessions.orgId, orgId))
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(...conditions))
}

/** Housekeeping: drop sessions that expired more than a day ago. */
export async function pruneSessions(): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const stale = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(lt(sessions.expiresAt, cutoff))
  if (stale.length === 0) return 0
  await db.delete(sessions).where(
    and(
      lt(sessions.expiresAt, cutoff),
      // keep anything created in the last minute (clock skew guard)
      lt(sessions.createdAt, new Date(Date.now() - 60_000)),
    ),
  )
  return stale.length
}

export async function activeSessionCount(userId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, new Date()),
      ),
    )
  return row?.value ?? 0
}

export const roleRank: Record<Role, number> = { admin: 3, manager: 2, inspector: 1 }
