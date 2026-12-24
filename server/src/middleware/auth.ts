import { createMiddleware } from 'hono/factory'
import { ROLE_PERMISSIONS } from '../lib/permissions'
import { forbidden, unauthorized } from '../lib/errors'
import type { MembershipRole } from '../db/schema'
import type { AppEnv } from '../types'

export { requireAuth, requirePermission, requirePlatformAdmin, requireFeature } from './tenancy'

/**
 * Role-based guard with custom-role compatibility.
 *
 * A caller passes if they hold `*` OR hold every permission of *at least one*
 * of the listed roles (so `requireRole('admin', 'manager')` admits managers,
 * admins, and custom roles with manager-equivalent permissions, while still
 * refusing inspectors and viewers).
 */
export const requireRole = (...roles: MembershipRole[]) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user')
    if (!user) throw unauthorized()
    if (user.permissions.includes('*')) return next()

    const granted = new Set(user.permissions)
    const allowed = roles.some((role) => {
      const needed = ROLE_PERMISSIONS[role]
      return needed && needed.every((permission) => granted.has(permission))
    })
    if (!allowed) {
      throw forbidden(`Requires one of roles: ${roles.join(', ')}`)
    }
    await next()
  })
