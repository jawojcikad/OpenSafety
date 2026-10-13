import { eq, sql } from 'drizzle-orm'
import { db } from '../db/client'
import {
  memberships,
  organizations,
  roles as rolesTable,
  type OrgBranding,
  type OrgFeatures,
  type OrgLimits,
  type OrgSettings,
  type OrgStatus,
  type IsolationMode,
  type MembershipRole,
  type Plan,
} from '../db/schema'
import { DEFAULT_ORG_SETTINGS, PLAN_FEATURES, PLAN_LIMITS } from '../db/schema'
import { notFound } from './errors'
import { newId } from './ids'
import { permissionsForRole, sanitisePermissions } from './permissions'

export const DEFAULT_ORG_SLUG = 'default'
export const BASE_DOMAIN = process.env.BASE_DOMAIN ?? 'opensafety.app'

/** The tenant attached to every request. */
export interface TenantContext {
  id: string
  name: string
  slug: string
  plan: Plan
  status: OrgStatus
  isolationMode: IsolationMode
  dataRegion: string
  locale: string
  timezone: string
  limits: OrgLimits
  features: OrgFeatures
  settings: OrgSettings
  branding: OrgBranding
  /** Platform operators bypass entitlement checks. */
  isPlatformView: boolean
}

export const DEFAULT_BRANDING: OrgBranding = {
  logoUploadId: null,
  primaryColor: '#38bdf8',
  accentColor: '#34d399',
  emailSenderName: null,
  supportUrl: null,
}

function withDefaults(row: typeof organizations.$inferSelect): TenantContext {
  const limits = { ...PLAN_LIMITS[row.plan], ...(row.limits ?? {}) }
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    plan: row.plan,
    status: row.status,
    isolationMode: row.isolationMode,
    dataRegion: row.dataRegion,
    locale: row.defaultLocale,
    timezone: row.defaultTimezone,
    limits,
    features: { ...PLAN_FEATURES[row.plan], ...(row.features ?? {}) },
    settings: { ...DEFAULT_ORG_SETTINGS, ...(row.settings ?? {}) },
    branding: { ...DEFAULT_BRANDING, ...(row.branding ?? {}) },
    isPlatformView: false,
  }
}

export async function findOrgById(id: string): Promise<TenantContext | null> {
  const [row] = await db.select().from(organizations).where(eq(organizations.id, id)).limit(1)
  return row ? withDefaults(row) : null
}

export async function findOrgBySlug(slug: string): Promise<TenantContext | null> {
  const [row] = await db.select().from(organizations).where(eq(organizations.slug, slug)).limit(1)
  return row ? withDefaults(row) : null
}

export async function requireOrgById(id: string): Promise<TenantContext> {
  const org = await findOrgById(id)
  if (!org) throw notFound('Instance not found')
  return org
}

/** Creates an instance row. Slug is lower-cased and must be DNS-safe. */
export function normaliseSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
}

export async function createOrganization(input: {
  name: string
  slug?: string
  plan?: Plan
  isolationMode?: IsolationMode
  locale?: string
  timezone?: string
  dataRegion?: string
  createdBy?: string | null
  contactEmail?: string | null
}): Promise<TenantContext> {
  const slug = normaliseSlug(input.slug || input.name)
  if (!slug) throw new Error('Instance slug cannot be empty')

  const [clash] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.slug, slug))
    .limit(1)
  if (clash) throw new Error(`Instance slug "${slug}" is already taken`)

  const plan = input.plan ?? 'starter'
  const now = new Date()
  const row: typeof organizations.$inferSelect = {
    id: newId('org'),
    name: input.name.trim(),
    slug,
    plan,
    status: 'active',
    isolationMode: input.isolationMode ?? 'shared',
    instanceSchema: null,
    instanceDatabase: null,
    dataRegion: input.dataRegion ?? 'eu-central-1',
    defaultLocale: input.locale ?? 'en',
    defaultTimezone: input.timezone ?? 'UTC',
    contactName: null,
    contactEmail: input.contactEmail ?? null,
    branding: DEFAULT_BRANDING,
    limits: PLAN_LIMITS[plan],
    features: PLAN_FEATURES[plan],
    settings: DEFAULT_ORG_SETTINGS,
    trialEndsAt: plan === 'trial' ? new Date(now.getTime() + 14 * 86_400_000) : null,
    suspendedAt: null,
    purgeScheduledAt: null,
    purgedAt: null,
    createdBy: input.createdBy ?? null,
    createdAt: now,
    updatedAt: now,
  }
  await db.insert(organizations).values(row)
  return withDefaults(row)
}

/** The instance used when a request carries no tenant hint at all. */
export async function ensureDefaultOrg(): Promise<TenantContext> {
  const existing = await findOrgBySlug(DEFAULT_ORG_SLUG)
  if (existing) return existing
  return createOrganization({
    name: 'OpenSafety Demo',
    slug: DEFAULT_ORG_SLUG,
    plan: 'business',
    locale: 'en',
    timezone: 'Europe/Warsaw',
  })
}

/* ------------------------------------------------------------------ *
 * Memberships
 * ------------------------------------------------------------------ */

export interface MembershipWithOrg {
  membershipId: string
  orgId: string
  orgName: string
  orgSlug: string
  orgPlan: Plan
  orgStatus: OrgStatus
  role: MembershipRole
  permissions: string[]
  isCustomRole: boolean
  createdAt: Date
}

export async function membershipFor(userId: string, orgId: string): Promise<MembershipWithOrg | null> {
  const [row] = await db
    .select({
      membership: memberships,
      org: organizations,
    })
    .from(memberships)
    .innerJoin(organizations, eq(memberships.orgId, organizations.id))
    .where(sql`${memberships.userId} = ${userId} AND ${memberships.orgId} = ${orgId}`)
    .limit(1)

  if (!row || row.membership.status !== 'active') return null

  const permissions = await resolvePermissions(row.membership.role, row.membership.roleId)
  return {
    membershipId: row.membership.id,
    orgId: row.org.id,
    orgName: row.org.name,
    orgSlug: row.org.slug,
    orgPlan: row.org.plan,
    orgStatus: row.org.status,
    role: row.membership.role,
    permissions,
    isCustomRole: Boolean(row.membership.roleId),
    createdAt: row.membership.createdAt,
  }
}

/** Custom role permissions win; unknown roles fall back to the preset. */
export async function resolvePermissions(role: MembershipRole, roleId: string | null): Promise<string[]> {
  if (roleId) {
    const [custom] = await db.select().from(rolesTable).where(eq(rolesTable.id, roleId)).limit(1)
    if (custom) return sanitisePermissions(custom.permissions)
  }
  return permissionsForRole(role)
}

export async function listMemberships(userId: string): Promise<MembershipWithOrg[]> {
  const rows = await db
    .select({ membership: memberships, org: organizations })
    .from(memberships)
    .innerJoin(organizations, eq(memberships.orgId, organizations.id))
    .where(sql`${memberships.userId} = ${userId} AND ${memberships.status} = 'active'`)
    .orderBy(organizations.name)

  const result: MembershipWithOrg[] = []
  for (const row of rows) {
    result.push({
      membershipId: row.membership.id,
      orgId: row.org.id,
      orgName: row.org.name,
      orgSlug: row.org.slug,
      orgPlan: row.org.plan,
      orgStatus: row.org.status,
      role: row.membership.role,
      permissions: await resolvePermissions(row.membership.role, row.membership.roleId),
      isCustomRole: Boolean(row.membership.roleId),
      createdAt: row.membership.createdAt,
    })
  }
  return result
}

export async function upsertMembership(input: {
  orgId: string
  userId: string
  role: MembershipRole
  roleId?: string | null
  invitedBy?: string | null
  status?: 'active' | 'invited' | 'disabled'
}): Promise<string> {
  const [existing] = await db
    .select()
    .from(memberships)
    .where(sql`${memberships.orgId} = ${input.orgId} AND ${memberships.userId} = ${input.userId}`)
    .limit(1)

  if (existing) {
    await db
      .update(memberships)
      .set({
        role: input.role,
        roleId: input.roleId ?? null,
        status: input.status ?? existing.status,
        lastActiveAt: new Date(),
      })
      .where(eq(memberships.id, existing.id))
    return existing.id
  }

  const id = newId('mem')
  await db.insert(memberships).values({
    id,
    orgId: input.orgId,
    userId: input.userId,
    role: input.role,
    roleId: input.roleId ?? null,
    status: input.status ?? 'active',
    invitedBy: input.invitedBy ?? null,
    createdAt: new Date(),
  })
  return id
}

/* ------------------------------------------------------------------ *
 * Hostname resolution (cloud deployment)
 * ------------------------------------------------------------------ */

/**
 * acme.opensafety.app → "acme". Returns null for bare/localhost hosts so local
 * development keeps working without a wildcard DNS entry.
 */
export function slugFromHost(host: string | null | undefined): string | null {
  if (!host) return null
  const withoutPort = host.split(':')[0]!.toLowerCase()
  if (withoutPort === 'localhost' || withoutPort === '127.0.0.1' || /^\d+\.\d+\.\d+\.\d+$/.test(withoutPort)) {
    return null
  }
  if (withoutPort === BASE_DOMAIN || withoutPort === `www.${BASE_DOMAIN}`) return null

  const suffix = `.${BASE_DOMAIN}`
  if (withoutPort.endsWith(suffix)) {
    const subdomain = withoutPort.slice(0, -suffix.length)
    // Only the first label is the tenant; deeper labels are app subdomains.
    return subdomain.split('.').filter(Boolean)[0] ?? null
  }
  // Custom domain: the first label identifies the tenant.
  if (withoutPort.split('.').length >= 2) {
    return withoutPort.split('.')[0]!
  }
  return null
}

export function canonicalHost(slug: string): string {
  return `${slug}.${BASE_DOMAIN}`
}

/* ------------------------------------------------------------------ *
 * Entitlements
 * ------------------------------------------------------------------ */

export interface UsageSnapshot {
  members: number
  sites: number
  inspectionsThisMonth: number
  storageBytes: number
  webhooks: number
}

export function exceeds(limit: number, used: number): boolean {
  return limit > 0 && used >= limit
}

export function remaining(limit: number, used: number): number | null {
  if (limit <= 0) return null
  return Math.max(0, limit - used)
}
