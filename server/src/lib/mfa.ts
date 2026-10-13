/**
 * Multi-factor policy.
 *
 * `organizations.features.mfaRequired` is an instance-level control: when it is
 * on, a session starts life with `mfa: false` in its access token and stays
 * limited to the endpoints needed to satisfy the second factor. This module owns
 * that decision so login, SSO, the API guard and the MFA routes cannot drift
 * apart.
 */
import { and, count, eq } from 'drizzle-orm'
import { db } from '../db/client'
import { mfaFactors } from '../db/schema'
import type { TenantContext } from './tenancy'

/** Whether this instance demands a second factor from its members. */
export const mfaRequiredFor = (org: TenantContext): boolean => org.features?.mfaRequired === true

/** True when the person has at least one confirmed authenticator. */
export async function hasEnabledFactor(userId: string): Promise<boolean> {
  const [row] = await db
    .select({ total: count() })
    .from(mfaFactors)
    .where(and(eq(mfaFactors.userId, userId), eq(mfaFactors.enabled, true)))
  return (row?.total ?? 0) > 0
}

/**
 * Paths a half-authenticated session may still reach.
 *
 * Everything else is refused until the second factor is satisfied — that
 * includes the SPA's own data endpoints, so an MFA-required instance cannot be
 * used by presenting a password alone.
 */
const EXEMPT_PREFIXES = ['/api/mfa/', '/api/auth/me', '/api/auth/logout', '/api/auth/refresh', '/api/config']

export const mfaExempt = (path: string): boolean =>
  EXEMPT_PREFIXES.some((prefix) => path === prefix || path.startsWith(prefix))
