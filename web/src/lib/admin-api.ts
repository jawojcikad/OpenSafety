/**
 * Typed client for the enterprise surface: instances, the control plane, and
 * the identity/integration endpoints.
 *
 * Kept separate from `api.ts` so the field app — which only ever needs sites,
 * inspections and actions — does not carry the admin surface in its mental
 * model, and so an entitlement question has one obvious place to live.
 */
import { api } from './api'

export type Plan = 'trial' | 'starter' | 'business' | 'enterprise'
export type OrgStatus = 'active' | 'suspended' | 'closed' | 'purging'
export type IsolationMode = 'shared' | 'schema' | 'database'
export type MembershipRole = 'admin' | 'manager' | 'inspector' | 'viewer'

export interface OrgLimits {
  seats: number
  sites: number
  inspectionsPerMonth: number
  storageMb: number
  webhooks: number
  apiCallsPerDay: number
}

export interface OrgFeatures {
  sso: boolean
  scim: boolean
  mfaRequired: boolean
  approvals: boolean
  whiteLabel: boolean
  dataResidency: boolean
  apiAccess: boolean
  webhooks: boolean
}

export interface OrgBranding {
  logoUploadId: string | null
  primaryColor: string
  accentColor: string
  emailSenderName: string | null
  supportUrl: string | null
}

export interface OrgSettings {
  escalationDays: number
  requireVerification: boolean
  autoCloseDays: number
  retentionDays: number
  purgeAttachments: boolean
  scheduleTimezone: string
}

export interface Org {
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
}

export interface InstanceMembership {
  membershipId: string
  id: string
  name: string
  slug: string
  plan: Plan
  status: OrgStatus
  role: MembershipRole
  isCustomRole: boolean
  host: string
}

export interface Usage {
  members: number
  sites: number
  inspectionsThisMonth: number
  storageMb: number
  webhooks: number
}

export interface UsageResponse {
  plan: Plan
  limits: OrgLimits
  features: OrgFeatures
  usage: Usage
  atLimit: Record<string, boolean>
}

export interface FleetInstance {
  id: string
  name: string
  slug: string
  plan: Plan
  status: OrgStatus
  isolationMode: IsolationMode
  dataRegion: string
  locale: string
  host: string
  trialEndsAt: string | null
  suspendedAt: string | null
  purgeScheduledAt: string | null
  createdAt: string
  usage: { members: number; sites: number; inspections: number; openIssues: number }
  limits: OrgLimits
  features: OrgFeatures
}

export interface ApiToken {
  id: string
  name: string
  prefix: string
  scopes: string[]
  serviceAccount: boolean
  createdAt: string
  expiresAt: string | null
  lastUsedAt: string | null
  revokedAt: string | null
}

export interface Webhook {
  id: string
  url: string
  events: string[]
  description: string | null
  enabled: boolean
  backoffSeconds: number[]
  createdAt: string
  lastDeliveryAt: string | null
  lastStatus: string | null
}

export interface Schedule {
  id: string
  name: string
  templateId: string
  siteId: string
  assigneeId: string | null
  rrule: string
  timezone: string
  active: boolean
  nextRunAt: string | null
  lastRunAt: string | null
  autoClose: boolean
}

export interface MfaFactor {
  id: string
  label: string | null
  method: string
  enabled: boolean
  createdAt: string
  lastUsedAt: string | null
}

export interface SsoConfig {
  configured: boolean
  provider: 'oidc'
  issuer: string | null
  clientId: string | null
  scopes: string
  emailDomain: string | null
  jitProvision: boolean
  autoAssignByDomain: boolean
  allowUnverifiedEmail: boolean
  defaultRole: MembershipRole
  enabled: boolean
  redirectUri: string
}

export interface AuditVerification {
  ok: boolean
  entries: number
  brokenAt?: { seq: number; reason: string }
  checkedAt: string
}

export const instance = {
  current: () => api.get<{ org: Org; permissions: string[] }>('/api/organizations/current'),
  mine: () => api.get<{ instances: InstanceMembership[]; current: string | null }>('/api/organizations/mine'),
  usage: () => api.get<UsageResponse>('/api/organizations/current/usage'),
  /**
   * Note the asymmetry: reads speak `org.locale` / `org.timezone`, the write
   * takes the column names `defaultLocale` / `defaultTimezone` (the server's
   * `PATCH /api/organizations/current` schema).
   */
  update: (patch: Partial<Pick<Org, 'name'>> & { defaultLocale?: string; defaultTimezone?: string; dataRegion?: string; settings?: Partial<OrgSettings>; branding?: Partial<OrgBranding> }) =>
    api.patch<{ org: Org }>('/api/organizations/current', patch),
  members: () =>
    api.get<{ members: { membershipId: string; role: MembershipRole; roleId: string | null; status: string; createdAt: string; lastActiveAt: string | null; user: { id: string; name: string; email: string; jobTitle: string | null; avatarHue: number } }[] }>(
      '/api/organizations/current/members',
    ),
  addMember: (email: string, role: MembershipRole) =>
    api.post<{ member: unknown }>('/api/organizations/current/members', { email, role }),
  updateMember: (membershipId: string, patch: { role?: MembershipRole; status?: string }) =>
    api.patch<{ member: unknown }>(`/api/organizations/current/members/${membershipId}`, patch),
  verifyAudit: () => api.get<AuditVerification>('/api/organizations/current/audit/verify'),
  exportUrl: '/api/organizations/current/export',
  /**
   * The export endpoint is a POST that *queues* a job (202 `{ jobId, status }`)
   * rather than streaming a file, so it is not a plain download link.
   */
  requestExport: () =>
    api.post<{ jobId: string; status: string }>(instance.exportUrl, { include: ['sites', 'templates', 'inspections', 'issues', 'audit'], format: 'json' }),
}

export const platform = {
  list: () => api.get<{ instances: FleetInstance[] }>('/api/platform'),
  stats: () =>
    api.get<{
      instances: number
      users: number
      inspections: number
      inspectionsLast24h: number
      issues: number
      storageMb: number
      queue: { pending: number; running: number; failed: number }
    }>('/api/platform/stats'),
  detail: (id: string) =>
    api.get<{
      instance: FleetInstance
      planCatalog?: { limits: Record<Plan, OrgLimits>; features: Record<Plan, OrgFeatures> }
    }>(`/api/platform/${id}`),
  provision: (body: { name: string; slug?: string; plan?: Plan; isolationMode?: IsolationMode; locale?: string; timezone?: string; dataRegion?: string; ownerEmail?: string }) =>
    api.post<{ instance: FleetInstance }>('/api/platform', body),
  update: (id: string, patch: Partial<{ name: string; plan: Plan; status: OrgStatus; dataRegion: string; defaultLocale: string; defaultTimezone: string; limits: Partial<OrgLimits>; features: Partial<OrgFeatures> }>) =>
    api.patch<{ instance: FleetInstance }>(`/api/platform/${id}`, patch),
  purge: (id: string) => api.post<{ instance: FleetInstance }>(`/api/platform/${id}/purge`),
  cancelPurge: (id: string) => api.post<{ instance: FleetInstance }>(`/api/platform/${id}/cancel-purge`),
  // `/jobs` is deliberately not the path: it would be captured by `/:id`.
  jobs: () =>
    api.get<{ jobs: { id: string; kind: string; status: string; attempts: number; createdAt: string; lastError: string | null }[] }>(
      '/api/platform/jobs/list',
    ),
  retryJob: (jobId: string) => api.post<{ ok: boolean }>(`/api/platform/jobs/${jobId}/retry`),
}

export const tokens = {
  list: () => api.get<{ tokens: ApiToken[]; availableScopes: string[] }>('/api/tokens'),
  /** The plaintext `os_pat_…` is present on the response exactly once. */
  create: (body: { name: string; scopes: string[]; expiresInDays?: number; serviceAccount?: boolean }) =>
    api.post<ApiToken & { token: string }>('/api/tokens', body),
  revoke: (id: string) => api.delete<{ ok: boolean; token: ApiToken }>(`/api/tokens/${id}`),
  /** The verb comes first on the server: `POST /api/tokens/rotate/:id`. */
  rotate: (id: string) => api.post<ApiToken & { token: string }>(`/api/tokens/rotate/${id}`),
}

export const webhooks = {
  events: () => api.get<{ events: string[]; signingAlgorithm: string; signatureHeader: string }>('/api/webhooks/events'),
  list: () => api.get<{ webhooks: Webhook[] }>('/api/webhooks'),
  create: (body: { url: string; events: string[]; description?: string; enabled?: boolean }) =>
    api.post<{ webhook: Webhook; secret: string }>('/api/webhooks', body),
  update: (id: string, patch: Partial<Pick<Webhook, 'url' | 'events' | 'description' | 'enabled'>>) =>
    api.patch<{ webhook: Webhook }>(`/api/webhooks/${id}`, patch),
  remove: (id: string) => api.delete<{ ok: boolean }>(`/api/webhooks/${id}`),
  deliveries: () => api.get<{ deliveries: { id: string; event: string; status: string; attempts: number; responseStatus: number | null; createdAt: string }[] }>('/api/webhooks/deliveries'),
}

export const schedules = {
  list: () => api.get<{ schedules: Schedule[] }>('/api/schedules'),
  create: (body: { name: string; templateId: string; siteId: string; assigneeId?: string | null; rrule: string; timezone?: string; startAt: string; autoClose?: boolean }) =>
    api.post<{ schedule: Schedule }>('/api/schedules', body),
  update: (id: string, patch: Partial<Omit<Schedule, 'id'>>) => api.patch<{ schedule: Schedule }>(`/api/schedules/${id}`, patch),
  remove: (id: string) => api.delete<{ ok: boolean }>(`/api/schedules/${id}`),
}

export const mfa = {
  factors: () => api.get<{ factors: MfaFactor[]; recoveryCodesRemaining: number }>('/api/mfa/factors'),
  start: (label?: string) => api.post<{ factorId: string; secret: string; otpauthUri: string; label: string }>('/api/mfa/setup', { label }),
  confirm: (factorId: string, code: string) =>
    api.post<{ enabled: boolean; recoveryCodes: string[] }>('/api/mfa/verify', { factorId, code }),
  challenge: (code: string) => api.post<{ ok: boolean; method: string; recoveryCodesRemaining: number | null }>('/api/mfa/challenge', { code }),
  disable: (factorId: string, code: string) => api.post<{ ok: boolean }>('/api/mfa/disable', { factorId, code }),
}

export const sso = {
  config: () => api.get<SsoConfig>('/api/sso/config'),
  save: (body: { issuer: string; clientId: string; clientSecret?: string; scopes?: string; emailDomain?: string | null; jitProvision?: boolean; autoAssignByDomain?: boolean; allowUnverifiedEmail?: boolean; defaultRole?: MembershipRole; enabled?: boolean }) =>
    api.put<SsoConfig>('/api/sso/config', body),
  remove: () => api.delete<{ ok: boolean }>('/api/sso/config'),
}
