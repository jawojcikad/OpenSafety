import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { Context } from 'hono'
import { and, eq, gt, isNull, lt } from 'drizzle-orm'
import { db } from '../db/client'
import { sessions, users, type Role } from '../db/schema'
import { env } from '../env'
import { newId, randomToken, sha256 } from './ids'
import { signJwt } from './jwt'
import type { AppEnv } from '../types'
import type { UserRow } from './serialize'

export const ACCESS_COOKIE = 'os_at'
export const REFRESH_COOKIE = 'os_rt'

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

function accessTokenFor(user: UserRow, orgId: string | null, mfaVerified: boolean): string {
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
  const now = new Date()

  await db.insert(sessions).values({
    id: newId('ses'),
    userId: user.id,
    refreshHash: sha256(refreshToken),
    orgId: meta.orgId ?? null,
    mfaVerified: meta.mfaVerified ?? true,
    userAgent: meta.userAgent ?? null,
    ip: meta.ip ?? null,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + env.refreshTtlSeconds * 1000),
  })

  setCookie(c, ACCESS_COOKIE, accessTokenFor(user, meta.orgId ?? null, meta.mfaVerified ?? true), accessCookieOptions())
  setCookie(c, REFRESH_COOKIE, refreshToken, refreshCookieOptions())
}

/**
 * Promotes an already-authenticated session to "second factor satisfied".
 *
 * Mints a fresh access token carrying `mfa: true` and marks the device session
 * so a later refresh cannot silently drop back to the unverified claim.
 */
export async function promoteSession(c: Context<AppEnv>, user: UserRow): Promise<void> {
  const refreshToken = getCookie(c, REFRESH_COOKIE)
  const orgId = c.get('org')?.id ?? null

  if (refreshToken) {
    await db
      .update(sessions)
      .set({ mfaVerified: true })
      .where(and(eq(sessions.refreshHash, sha256(refreshToken)), isNull(sessions.revokedAt)))
  }

  setCookie(c, ACCESS_COOKIE, accessTokenFor(user, orgId, true), accessCookieOptions())
}

/**
 * Rotates the refresh token and mints a new access token. Returns null when
 * the token is missing, unknown, expired or already used (replay detection:
 * the row is revoked so the stolen token dies too).
 */
export async function rotateSession(
  c: Context<AppEnv>,
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<boolean> {
  const refreshToken = getCookie(c, REFRESH_COOKIE)
  if (!refreshToken) return false

  const hash = sha256(refreshToken)
  const [session] = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.refreshHash, hash), isNull(sessions.revokedAt)))
    .limit(1)

  if (!session) return false

  const now = new Date()
  if (session.expiresAt.getTime() <= now.getTime()) {
    await db.update(sessions).set({ revokedAt: now }).where(eq(sessions.id, session.id))
    return false
  }

  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, session.userId), eq(users.isActive, true)))
    .limit(1)

  if (!user) {
    await db.update(sessions).set({ revokedAt: now }).where(eq(sessions.id, session.id))
    return false
  }

  // Single-use refresh token.
  await db
    .update(sessions)
    .set({ revokedAt: now, lastSeenAt: now })
    .where(eq(sessions.id, session.id))

  await issueSession(c, user, {
    ...meta,
    ip: meta.ip ?? session.ip,
    orgId: session.orgId,
    mfaVerified: session.mfaVerified,
  })
  return true
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
  const refreshToken = getCookie(c, REFRESH_COOKIE)
  if (refreshToken) {
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(eq(sessions.refreshHash, sha256(refreshToken)))
  }
  deleteCookie(c, ACCESS_COOKIE, { path: '/' })
  deleteCookie(c, REFRESH_COOKIE, { path: '/api/auth' })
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
    .select({ id: sessions.id })
    .from(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, new Date()),
      ),
    )
  return row ? 1 : 0
}

export const roleRank: Record<Role, number> = { admin: 3, manager: 2, inspector: 1 }
