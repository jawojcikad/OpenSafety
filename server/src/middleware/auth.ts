import { ROLE_PERMISSIONS } from '../lib/permissions'
import { requirePermission } from './tenancy'
import type { MembershipRole } from '../db/schema'

export { requireAuth, requirePermission, requirePlatformAdmin, requireFeature } from './tenancy'

/**
 * Compatibility shim for the original role-based guards.
 *
 * Because the permission sets are nested (viewer ⊂ inspector ⊂ manager ⊂ admin)
 * a union of roles collapses to the largest set, so the old
 * `requireRole('admin', 'manager')` behaves as before — while custom roles that
 * were granted the same permission now pass too.
 */
export const requireRole = (...roles: MembershipRole[]) => {
  const union = new Set<string>()
  for (const role of roles) for (const permission of ROLE_PERMISSIONS[role] ?? []) union.add(permission)
  return requirePermission(...([...union] as never[]))
}
