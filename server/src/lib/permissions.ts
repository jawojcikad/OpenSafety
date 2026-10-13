/**
 * Permission catalogue.
 *
 * Access is decided per instance (not per user): a membership carries a role,
 * a role carries permissions, and every route guard checks permissions rather
 * than hard-coded role names. Custom roles created in the UI are just new sets
 * of these strings, so they work with the same guards.
 */
import type { MembershipRole, Role } from '../db/schema'

export const PERMISSIONS = [
  // instance
  'org:read',
  'org:manage',
  'org:billing',
  'org:branding',
  // people
  'member:read',
  'member:invite',
  'member:manage',
  'member:remove',
  'role:manage',
  // fleet & content
  'site:read',
  'site:manage',
  'template:read',
  'template:manage',
  // field work
  'inspection:read',
  'inspection:create',
  'inspection:run',
  'inspection:manage',
  'inspection:export',
  'schedule:manage',
  // corrective actions
  'issue:read',
  'issue:create',
  'issue:manage',
  'issue:verify',
  // governance
  'audit:read',
  'audit:export',
  'report:read',
  'report:export',
  // integrations & machine identity
  'webhook:manage',
  'apitoken:manage',
  'sso:manage',
  'apikey:read',
  // directory sync, split so reading the roster is not the same authority as
  // provisioning users and changing instance roles
  'scim:read',
  'scim:provision',
  // control plane (not grantable inside an instance)
  'platform:manage',
] as const

export type Permission = (typeof PERMISSIONS)[number]

const READ_ONLY: Permission[] = [
  'org:read',
  'member:read',
  'site:read',
  'template:read',
  'inspection:read',
  'issue:read',
  'report:read',
]

const INSPECTOR: Permission[] = [
  ...READ_ONLY,
  'inspection:create',
  'inspection:run',
  'inspection:export',
  'issue:create',
]

const MANAGER: Permission[] = [
  ...INSPECTOR,
  'site:manage',
  'template:manage',
  'inspection:manage',
  'issue:manage',
  'issue:verify',
  'audit:read',
  'audit:export',
  'report:export',
  'schedule:manage',
  'apikey:read',
]

const ADMIN: Permission[] = [
  ...MANAGER,
  'org:manage',
  'org:branding',
  'member:invite',
  'member:manage',
  'member:remove',
  'role:manage',
  'webhook:manage',
  'apitoken:manage',
  'sso:manage',
]

export const ROLE_PERMISSIONS: Record<MembershipRole, Permission[]> = {
  viewer: READ_ONLY,
  inspector: INSPECTOR,
  manager: MANAGER,
  admin: ADMIN,
}

/** Legacy global roles map onto instance roles for the migration path. */
export const LEGACY_ROLE_TO_MEMBERSHIP: Record<Role, MembershipRole> = {
  admin: 'admin',
  manager: 'manager',
  inspector: 'inspector',
}

export const isPermission = (value: string): value is Permission =>
  (PERMISSIONS as readonly string[]).includes(value)

/** Drops unknown strings so a hand-edited role cannot grant phantom powers. */
export function sanitisePermissions(input: unknown): Permission[] {
  if (!Array.isArray(input)) return []
  return [...new Set(input.filter((value): value is Permission => typeof value === 'string' && isPermission(value)))]
}

export function permissionsForRole(role: MembershipRole): Permission[] {
  return ROLE_PERMISSIONS[role] ?? READ_ONLY
}

export function hasPermission(granted: readonly string[], required: Permission): boolean {
  return granted.includes(required)
}

export function hasAny(granted: readonly string[], required: readonly Permission[]): boolean {
  return required.some((permission) => granted.includes(permission))
}

export function hasAll(granted: readonly string[], required: readonly Permission[]): boolean {
  return required.every((permission) => granted.includes(permission))
}

/** Everything an admin of an instance may not grant (billing, control plane). */
export const RESERVED_PERMISSIONS: Permission[] = ['org:billing', 'platform:manage']

export function canGrant(granted: readonly string[], candidate: Permission): boolean {
  if (RESERVED_PERMISSIONS.includes(candidate)) return granted.includes('platform:manage')
  return granted.includes('role:manage') || granted.includes('org:manage')
}
