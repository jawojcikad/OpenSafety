import { sql } from 'drizzle-orm'
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

/* ------------------------------------------------------------------ *
 * Domain enums
 * ------------------------------------------------------------------ */

export const ROLES = ['admin', 'manager', 'inspector'] as const
export type Role = (typeof ROLES)[number]

export const ITEM_TYPES = [
  'yesno',
  'rating',
  'choice',
  'number',
  'text',
  'date',
  'photo',
  'signature',
] as const
export type ItemType = (typeof ITEM_TYPES)[number]

export const INSPECTION_STATUSES = ['draft', 'in_progress', 'submitted', 'closed'] as const
export type InspectionStatus = (typeof INSPECTION_STATUSES)[number]

export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const
export type Severity = (typeof SEVERITIES)[number]

export const ASSET_KINDS = ['company', 'site', 'area', 'asset', 'vehicle', 'machine'] as const
export type AssetKind = (typeof ASSET_KINDS)[number]

export const ISSUE_STATUSES = [
  'open',
  'in_progress',
  'blocked',
  'resolved',
  'closed',
  'not_required',
] as const
export type IssueStatus = (typeof ISSUE_STATUSES)[number]

/* ------------------------------------------------------------------ *
 * Identity
 * ------------------------------------------------------------------ */

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role', { enum: ROLES }).notNull().default('inspector'),
    jobTitle: text('job_title'),
    phone: text('phone'),
    /** Hue used for the deterministic avatar chip in the UI. */
    avatarHue: integer('avatar_hue').notNull().default(210),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    /** Preferred UI language (BCP-47). Falls back to the instance default. */
    locale: text('locale').notNull().default('en'),
    timezone: text('timezone').notNull().default('UTC'),
    /** Per-user UI preferences (density, reduced motion, favourites). */
    prefs: text('prefs', { mode: 'json' }).$type<Record<string, unknown>>(),
    /** Platform (control-plane) operator — can manage every instance. */
    isPlatformAdmin: integer('is_platform_admin', { mode: 'boolean' }).notNull().default(false),
    /** Directory id from the corporate IdP (SCIM `externalId`). */
    externalId: text('external_id'),
    failedLogins: integer('failed_logins').notNull().default(0),
    lockedUntil: integer('locked_until', { mode: 'timestamp' }),
    lastLoginIp: text('last_login_ip'),
    lastLoginAt: integer('last_login_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [uniqueIndex('users_email_idx').on(t.email), index('users_role_idx').on(t.role)],
)

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** sha256 of the refresh token — raw token never touches the database. */
    refreshHash: text('refresh_hash').notNull(),
    userAgent: text('user_agent'),
    ip: text('ip'),
    /** Instance this session is currently acting in. */
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    /** False until the second factor is verified (or MFA is not required). */
    mfaVerified: integer('mfa_verified', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    lastSeenAt: integer('last_seen_at', { mode: 'timestamp' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
    revokedAt: integer('revoked_at', { mode: 'timestamp' }),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_hash_idx').on(t.refreshHash)],
)

/* ------------------------------------------------------------------ *
 * Sites
 * ------------------------------------------------------------------ */

export const sites = sqliteTable(
  'sites',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    code: text('code').notNull(),
    address: text('address'),
    region: text('region'),
    contactName: text('contact_name'),
    notes: text('notes'),
    /**
     * Locations and physical assets share one table so the tree can be walked
     * uniformly: company → site → area → machine.
     */
    kind: text('kind', { enum: ASSET_KINDS }).notNull().default('site'),
    parentId: text('parent_id'),
    /** Only meaningful for assets that need their own inspection rhythm. */
    criticality: text('criticality', { enum: ['low', 'medium', 'high', 'critical'] }),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    /** Rotatable secret used to encode QR labels that link to a mobile deep link. */
    qrToken: text('qr_token').notNull(),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    createdBy: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    uniqueIndex('sites_code_idx').on(t.code, t.orgId),
    index('sites_parent_idx').on(t.parentId),
    uniqueIndex('sites_qr_token_idx').on(t.qrToken),
    index('sites_name_idx').on(t.name),
  ],
)

/* ------------------------------------------------------------------ *
 * Checklist templates
 * ------------------------------------------------------------------ */

export const templates = sqliteTable(
  'templates',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    category: text('category'),
    version: integer('version').notNull().default(1),
    isArchived: integer('is_archived', { mode: 'boolean' }).notNull().default(false),
    /** Aggregate stats, denormalised for list views. */
    itemCount: integer('item_count').notNull().default(0),
    criticalCount: integer('critical_count').notNull().default(0),
    timesUsed: integer('times_used').notNull().default(0),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    qrToken: text('qr_token'),
    createdBy: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    index('templates_name_idx').on(t.name),
    index('templates_archived_idx').on(t.isArchived),
    index('templates_org_idx').on(t.orgId),
  ],
)

export const templateSections = sqliteTable(
  'template_sections',
  {
    id: text('id').primaryKey(),
    templateId: text('template_id')
      .notNull()
      .references(() => templates.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description'),
    order: integer('order').notNull().default(0),
  },
  (t) => [index('template_sections_template_idx').on(t.templateId)],
)

export const templateItems = sqliteTable(
  'template_items',
  {
    id: text('id').primaryKey(),
    sectionId: text('section_id')
      .notNull()
      .references(() => templateSections.id, { onDelete: 'cascade' }),
    prompt: text('prompt').notNull(),
    guidance: text('guidance'),
    type: text('type', { enum: ITEM_TYPES }).notNull().default('yesno'),
    required: integer('required', { mode: 'boolean' }).notNull().default(true),
    allowNa: integer('allow_na', { mode: 'boolean' }).notNull().default(true),
    /** Points awarded when the answer is compliant. */
    weight: integer('weight').notNull().default(1),
    /** A non-compliant critical item fails the whole inspection. */
    critical: integer('critical', { mode: 'boolean' }).notNull().default(false),
    /** rating: minimum score considered compliant (1..5). */
    minPass: integer('min_pass'),
    /** number: maximum acceptable value. */
    maxValue: real('max_value'),
    /** choice: ["A","B"] */
    options: text('options', { mode: 'json' }).$type<string[]>(),
    /** choice: subset of options considered compliant. */
    passOptions: text('pass_options', { mode: 'json' }).$type<string[]>(),
    order: integer('order').notNull().default(0),
  },
  (t) => [index('template_items_section_idx').on(t.sectionId)],
)

/* ------------------------------------------------------------------ *
 * Inspections
 * ------------------------------------------------------------------ */

export const inspections = sqliteTable(
  'inspections',
  {
    id: text('id').primaryKey(),
    /** Human reference, e.g. INS-2026-0042 */
    code: text('code').notNull(),
    title: text('title').notNull(),
    templateId: text('template_id')
      .notNull()
      .references(() => templates.id, { onDelete: 'restrict' }),
    templateVersion: integer('template_version').notNull().default(1),
    siteId: text('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    inspectorId: text('inspector_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    assigneeId: text('assignee_id').references(() => users.id, { onDelete: 'set null' }),
    status: text('status', { enum: INSPECTION_STATUSES }).notNull().default('in_progress'),
    /**
     * Immutable copy of the template at creation time so that historical
     * reports never change when a template is edited later.
     */
    snapshot: text('snapshot', { mode: 'json' }).$type<InspectionSnapshot>().notNull(),
    progress: integer('progress').notNull().default(0),
    answeredCount: integer('answered_count').notNull().default(0),
    itemCount: integer('item_count').notNull().default(0),
    score: real('score'),
    maxScore: real('max_score'),
    compliancePct: real('compliance_pct'),
    hasCriticalFail: integer('has_critical_fail', { mode: 'boolean' }).notNull().default(false),
    notes: text('notes'),
    scheduledFor: integer('scheduled_for', { mode: 'timestamp' }),
    startedAt: integer('started_at', { mode: 'timestamp' }).notNull(),
    submittedAt: integer('submitted_at', { mode: 'timestamp' }),
    closedAt: integer('closed_at', { mode: 'timestamp' }),
    durationSec: integer('duration_sec'),
    /** Idempotency key supplied by the offline client. */
    clientId: text('client_id'),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    uniqueIndex('inspections_code_idx').on(t.code),
    uniqueIndex('inspections_client_idx').on(t.clientId),
    index('inspections_site_idx').on(t.siteId),
    index('inspections_status_idx').on(t.status),
    index('inspections_inspector_idx').on(t.inspectorId),
    index('inspections_submitted_idx').on(t.submittedAt),
    index('inspections_org_idx').on(t.orgId),
  ],
)

/** Denormalised template copy stored on the inspection. */
export interface SnapshotItem {
  id: string
  prompt: string
  guidance?: string | null
  type: ItemType
  required: boolean
  allowNa: boolean
  weight: number
  critical: boolean
  minPass?: number | null
  maxValue?: number | null
  options?: string[] | null
  passOptions?: string[] | null
}
export interface SnapshotSection {
  id: string
  title: string
  description?: string | null
  items: SnapshotItem[]
}
export interface InspectionSnapshot {
  templateId: string
  templateName: string
  templateVersion: number
  category?: string | null
  sections: SnapshotSection[]
}

export const answers = sqliteTable(
  'answers',
  {
    id: text('id').primaryKey(),
    inspectionId: text('inspection_id')
      .notNull()
      .references(() => inspections.id, { onDelete: 'cascade' }),
    itemId: text('item_id').notNull(),
    /** type-dependent payload, e.g. true | 4 | 12 | "text" | ["fileId"]; null when cleared */
    value: text('value', { mode: 'json' }).$type<AnswerValue>(),
    /** null for descriptive item types or when unanswered. */
    compliant: integer('compliant', { mode: 'boolean' }),
    na: integer('na', { mode: 'boolean' }).notNull().default(false),
    note: text('note'),
    photoIds: text('photo_ids', { mode: 'json' }).$type<string[]>(),
    /** Client clock used for last-write-wins conflict resolution when offline. */
    clientUpdatedAt: integer('client_updated_at', { mode: 'timestamp' }).notNull(),
    updatedBy: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    uniqueIndex('answers_inspection_item_idx').on(t.inspectionId, t.itemId),
    index('answers_inspection_idx').on(t.inspectionId),
  ],
)

export type AnswerValue = boolean | number | string | string[] | null

/* ------------------------------------------------------------------ *
 * Issues / corrective actions
 * ------------------------------------------------------------------ */

export const issues = sqliteTable(
  'issues',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    severity: text('severity', { enum: SEVERITIES }).notNull().default('medium'),
    status: text('status', { enum: ISSUE_STATUSES }).notNull().default('open'),
    category: text('category'),
    siteId: text('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'restrict' }),
    inspectionId: text('inspection_id').references(() => inspections.id, { onDelete: 'set null' }),
    answerId: text('answer_id'),
    itemId: text('item_id'),
    /** Original checklist prompt, so the issue reads well without the template. */
    prompt: text('prompt'),
    photoIds: text('photo_ids', { mode: 'json' }).$type<string[]>(),
    assigneeId: text('assignee_id').references(() => users.id, { onDelete: 'set null' }),
    dueDate: integer('due_date', { mode: 'timestamp' }),
    rootCause: text('root_cause'),
    immediateAction: text('immediate_action'),
    createdBy: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    resolvedAt: integer('resolved_at', { mode: 'timestamp' }),
    resolutionNote: text('resolution_note'),
    verifiedAt: integer('verified_at', { mode: 'timestamp' }),
    verifiedBy: text('verified_by').references(() => users.id, { onDelete: 'set null' }),
    closedAt: integer('closed_at', { mode: 'timestamp' }),
    clientId: text('client_id'),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    uniqueIndex('issues_code_idx').on(t.code),
    uniqueIndex('issues_client_idx').on(t.clientId),
    index('issues_site_idx').on(t.siteId),
    index('issues_status_idx').on(t.status),
    index('issues_severity_idx').on(t.severity),
    index('issues_assignee_idx').on(t.assigneeId),
    index('issues_due_idx').on(t.dueDate),
    index('issues_org_idx').on(t.orgId),
  ],
)

export const comments = sqliteTable(
  'comments',
  {
    id: text('id').primaryKey(),
    issueId: text('issue_id')
      .notNull()
      .references(() => issues.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    /** "comment" | "status_change" | "assignment" */
    kind: text('kind').notNull().default('comment'),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [index('comments_issue_idx').on(t.issueId), index('comments_org_idx').on(t.orgId)],
)

/* ------------------------------------------------------------------ *
 * Attachments & audit
 * ------------------------------------------------------------------ */

export const uploads = sqliteTable(
  'uploads',
  {
    id: text('id').primaryKey(),
    filename: text('filename').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    /** Path on disk is derived from the id; never trusted from the client. */
    createdBy: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [index('uploads_user_idx').on(t.createdBy), index('uploads_org_idx').on(t.orgId)],
)

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    at: integer('at', { mode: 'timestamp' }).notNull(),
    /**
     * Monotonic insertion sequence. The hash chain is ordered by this, never by
     * `at`: entries can legitimately carry an event time in the future (a
     * scheduled inspection), which would otherwise reorder the chain.
     */
    seq: integer('seq').notNull().default(0),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name').notNull(),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    summary: text('summary').notNull(),
    meta: text('meta', { mode: 'json' }).$type<Record<string, unknown>>(),
    ip: text('ip'),
    requestId: text('request_id'),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'set null' }),
    /**
     * Tamper-evident chain: hash = sha256(prevHash + canonical entry). Any
     * deletion or edit breaks the chain and is detectable via /api/audit/verify.
     */
    hash: text('hash'),
    prevHash: text('prev_hash'),
    /** Which hash formula produced `hash`; see lib/audit.ts. */
    chainVersion: integer('chain_version').notNull().default(1),
  },
  (t) => [
    index('audit_at_idx').on(t.at),
    index('audit_entity_idx').on(t.entity, t.entityId),
    index('audit_user_idx').on(t.userId),
    index('audit_action_idx').on(t.action),
    uniqueIndex('audit_seq_idx').on(t.seq),
  ],
)

/* ------------------------------------------------------------------ *
 * Derived / aggregate helpers
 * ------------------------------------------------------------------ */

export const totalItemsSql = sql<number>`count(*)`

/* ================================================================== *
 * ENTERPRISE LAYER — tenancy, identity, integrations, jobs
 * ================================================================== */

/* ------------------------------------------------------------------ *
 * Plans & entitlements
 * ------------------------------------------------------------------ */

export const PLANS = ['trial', 'starter', 'business', 'enterprise'] as const
export type Plan = (typeof PLANS)[number]

export const ORG_STATUSES = ['active', 'suspended', 'closed', 'purging'] as const
export type OrgStatus = (typeof ORG_STATUSES)[number]

/**
 * How an instance's data is physically isolated from other instances.
 *  shared   – one schema, every row carries org_id (default, cheapest)
 *  schema   – a dedicated PostgreSQL schema per instance (search_path)
 *  database – a dedicated database per instance (hardest isolation)
 */
export const ISOLATION_MODES = ['shared', 'schema', 'database'] as const
export type IsolationMode = (typeof ISOLATION_MODES)[number]

export const ORG_MEMBERSHIP_ROLES = ['admin', 'manager', 'inspector', 'viewer'] as const
export type MembershipRole = (typeof ORG_MEMBERSHIP_ROLES)[number]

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
  /** Escalate corrective actions after N days overdue. 0 disables. */
  escalationDays: number
  /** Require a manager to verify before an action can close. */
  requireVerification: boolean
  /** Auto-close actions resolved without verification after N days. */
  autoCloseDays: number
  /** Retention window for inspections and audit records, in days. */
  retentionDays: number
  /** Delete attachments belonging to purged records. */
  purgeAttachments: boolean
  /** Default weekly/daily schedule timezone. */
  scheduleTimezone: string
}

export const PLAN_LIMITS: Record<Plan, OrgLimits> = {
  trial: { seats: 5, sites: 3, inspectionsPerMonth: 200, storageMb: 512, webhooks: 0, apiCallsPerDay: 1_000 },
  starter: { seats: 25, sites: 25, inspectionsPerMonth: 5_000, storageMb: 20_000, webhooks: 2, apiCallsPerDay: 50_000 },
  business: { seats: 200, sites: 250, inspectionsPerMonth: 100_000, storageMb: 200_000, webhooks: 10, apiCallsPerDay: 500_000 },
  enterprise: {
    seats: 10_000,
    sites: 10_000,
    inspectionsPerMonth: 5_000_000,
    storageMb: 5_000_000,
    webhooks: 100,
    apiCallsPerDay: 50_000_000,
  },
}

export const PLAN_FEATURES: Record<Plan, OrgFeatures> = {
  trial: {
    sso: false, scim: false, mfaRequired: false, approvals: false,
    whiteLabel: false, dataResidency: false, apiAccess: true, webhooks: false,
  },
  starter: {
    sso: false, scim: false, mfaRequired: false, approvals: false,
    whiteLabel: false, dataResidency: false, apiAccess: true, webhooks: true,
  },
  business: {
    sso: true, scim: false, mfaRequired: false, approvals: true,
    whiteLabel: false, dataResidency: false, apiAccess: true, webhooks: true,
  },
  enterprise: {
    sso: true, scim: true, mfaRequired: true, approvals: true,
    whiteLabel: true, dataResidency: true, apiAccess: true, webhooks: true,
  },
}

export const DEFAULT_ORG_SETTINGS: OrgSettings = {
  escalationDays: 7,
  requireVerification: true,
  autoCloseDays: 0,
  retentionDays: 0,
  purgeAttachments: true,
  scheduleTimezone: 'UTC',
}

/* ------------------------------------------------------------------ *
 * Instances (tenants)
 * ------------------------------------------------------------------ */

export const organizations = sqliteTable(
  'organizations',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /** Hostname label — used for acme.opensafety.dev resolution. */
    slug: text('slug').notNull(),
    plan: text('plan', { enum: PLANS }).notNull().default('starter'),
    status: text('status', { enum: ORG_STATUSES }).notNull().default('active'),
    isolationMode: text('isolation_mode', { enum: ISOLATION_MODES }).notNull().default('shared'),
    /** Physical instance coordinates when isolationMode !== 'shared'. */
    instanceSchema: text('instance_schema'),
    instanceDatabase: text('instance_database'),
    dataRegion: text('data_region').notNull().default('eu-central-1'),
    defaultLocale: text('default_locale').notNull().default('en'),
    defaultTimezone: text('default_timezone').notNull().default('UTC'),
    contactName: text('contact_name'),
    contactEmail: text('contact_email'),
    branding: text('branding', { mode: 'json' }).$type<OrgBranding>(),
    limits: text('limits', { mode: 'json' }).$type<OrgLimits>(),
    features: text('features', { mode: 'json' }).$type<OrgFeatures>(),
    settings: text('settings', { mode: 'json' }).$type<OrgSettings>(),
    trialEndsAt: integer('trial_ends_at', { mode: 'timestamp' }),
    suspendedAt: integer('suspended_at', { mode: 'timestamp' }),
    purgeScheduledAt: integer('purge_scheduled_at', { mode: 'timestamp' }),
    purgedAt: integer('purged_at', { mode: 'timestamp' }),
    createdBy: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    uniqueIndex('organizations_slug_idx').on(t.slug),
    index('organizations_status_idx').on(t.status),
    index('organizations_plan_idx').on(t.plan),
  ],
)

/** Custom roles per instance; system roles (null orgId) are shared. */
export const roles = sqliteTable(
  'roles',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    permissions: text('permissions', { mode: 'json' }).$type<string[]>().notNull(),
    isSystem: integer('is_system', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [index('roles_org_idx').on(t.orgId), uniqueIndex('roles_slug_idx').on(t.slug, t.orgId)],
)

/**
 * A user's membership in one instance. Identity (users) is global; access is
 * per instance — the same person can be an admin in one company and an
 * inspector in another.
 */
export const memberships = sqliteTable(
  'memberships',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ORG_MEMBERSHIP_ROLES }).notNull().default('inspector'),
    /** Set when a custom role is assigned; overrides `role`. */
    roleId: text('role_id').references(() => roles.id, { onDelete: 'set null' }),
    status: text('status', { enum: ['active', 'invited', 'disabled'] }).notNull().default('active'),
    /** Per-instance notification preferences. */
    notifications: text('notifications', { mode: 'json' }).$type<Record<string, boolean>>(),
    invitedBy: text('invited_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    lastActiveAt: integer('last_active_at', { mode: 'timestamp' }),
  },
  (t) => [
    uniqueIndex('memberships_org_user_idx').on(t.orgId, t.userId),
    index('memberships_user_idx').on(t.userId),
    index('memberships_org_idx').on(t.orgId),
  ],
)

/* ------------------------------------------------------------------ *
 * Enterprise identity
 * ------------------------------------------------------------------ */

/** OIDC / SAML-flavoured SSO connection. Discovery is OIDC; SAML via metadata. */
export const ssoConnections = sqliteTable(
  'sso_connections',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull().default('oidc'),
    issuer: text('issuer').notNull(),
    clientId: text('client_id').notNull(),
    /** Encrypted at rest with the instance secret. */
    clientSecret: text('client_secret').notNull(),
    scopes: text('scopes').notNull().default('openid email profile'),
    authorizationEndpoint: text('authorization_endpoint'),
    tokenEndpoint: text('token_endpoint'),
    userinfoEndpoint: text('userinfo_endpoint'),
    jwksUri: text('jwks_uri'),
    emailDomain: text('email_domain'),
    jitProvision: integer('jit_provision', { mode: 'boolean' }).notNull().default(true),
    /** Auto-create a membership when a verified email matches the domain. */
    autoAssignByDomain: integer('auto_assign_by_domain', { mode: 'boolean' }).notNull().default(false),
    /** Only for providers that never send `email_verified`; see the SSO callback. */
    allowUnverifiedEmail: integer('allow_unverified_email', { mode: 'boolean' }).notNull().default(false),
    defaultRole: text('default_role', { enum: ORG_MEMBERSHIP_ROLES }).notNull().default('inspector'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp' }),
  },
  (t) => [index('sso_org_idx').on(t.orgId), uniqueIndex('sso_issuer_org_idx').on(t.orgId, t.issuer)],
)

export const mfaFactors = sqliteTable(
  'mfa_factors',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    method: text('method').notNull().default('totp'),
    /** Base32 TOTP seed, encrypted at rest. */
    secret: text('secret').notNull(),
    label: text('label'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp' }),
    /** Highest TOTP step already spent; blocks replay of an observed code. */
    lastCounter: integer('last_counter').notNull().default(0),
  },
  (t) => [index('mfa_user_idx').on(t.userId)],
)

/** Machine identities for integrations, SCIM and the public API. */
export const apiTokens = sqliteTable(
  'api_tokens',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Shown in the UI: os_pat_xxxxxxxx… */
    prefix: text('prefix').notNull(),
    /** SHA-256 of the secret; the plaintext is returned exactly once. */
    hash: text('hash').notNull(),
    scopes: text('scopes', { mode: 'json' }).$type<string[]>().notNull(),
    /** SCIM/service tokens may bypass MFA and session cookies. */
    serviceAccount: integer('service_account', { mode: 'boolean' }).notNull().default(false),
    createdBy: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp' }),
    revokedAt: integer('revoked_at', { mode: 'timestamp' }),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp' }),
  },
  (t) => [
    index('api_tokens_org_idx').on(t.orgId),
    index('api_tokens_prefix_idx').on(t.prefix),
  ],
)

/* ------------------------------------------------------------------ *
 * Integrations & automation
 * ------------------------------------------------------------------ */

export const webhooks = sqliteTable(
  'webhooks',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    /** HMAC signing secret, encrypted at rest. */
    secret: text('secret').notNull(),
    events: text('events', { mode: 'json' }).$type<string[]>().notNull(),
    description: text('description'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    /** Backoff schedule in seconds for failed deliveries. */
    backoffSeconds: text('backoff_seconds', { mode: 'json' }).$type<number[]>(),
    createdBy: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    lastDeliveryAt: integer('last_delivery_at', { mode: 'timestamp' }),
    lastStatus: integer('last_status'),
  },
  (t) => [index('webhooks_org_idx').on(t.orgId)],
)

export const webhookDeliveries = sqliteTable(
  'webhook_deliveries',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    webhookId: text('webhook_id')
      .notNull()
      .references(() => webhooks.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    status: text('status', { enum: ['pending', 'delivered', 'failed', 'dead'] }).notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    responseStatus: integer('response_status'),
    responseBody: text('response_body'),
    nextAttemptAt: integer('next_attempt_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    deliveredAt: integer('delivered_at', { mode: 'timestamp' }),
  },
  (t) => [
    index('deliveries_status_idx').on(t.status, t.nextAttemptAt),
    index('deliveries_webhook_idx').on(t.webhookId),
    index('deliveries_org_idx').on(t.orgId),
  ],
)

export const JOB_KINDS = [
  'webhook.deliver',
  'email.send',
  'export.instance',
  'org.purge',
  'retention.sweep',
  'schedules.materialise',
  'audit.chain_backfill',
  'session.prune',
] as const
export type JobKind = (typeof JOB_KINDS)[number]

/** One queue for every background concern; drained by the worker process. */
export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    status: text('status', { enum: ['pending', 'running', 'done', 'failed', 'cancelled'] })
      .notNull()
      .default('pending'),
    priority: integer('priority').notNull().default(100),
    runAt: integer('run_at', { mode: 'timestamp' }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    lockedBy: text('locked_by'),
    lockedAt: integer('locked_at', { mode: 'timestamp' }),
    result: text('result', { mode: 'json' }).$type<Record<string, unknown>>(),
    lastError: text('last_error'),
    dedupeKey: text('dedupe_key'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    index('jobs_dispatch_idx').on(t.status, t.runAt),
    index('jobs_org_idx').on(t.orgId),
    index('jobs_kind_idx').on(t.kind),
  ],
)

/** Recurring inspections: a schedule materialises real inspections. */
export const schedules = sqliteTable(
  'schedules',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    templateId: text('template_id')
      .notNull()
      .references(() => templates.id, { onDelete: 'cascade' }),
    siteId: text('site_id')
      .notNull()
      .references(() => sites.id, { onDelete: 'cascade' }),
    assigneeId: text('assignee_id').references(() => users.id, { onDelete: 'set null' }),
    /** RFC 5545 subset: FREQ=DAILY|WEEKLY|MONTHLY;INTERVAL=n;BYDAY=MO,TU */
    rrule: text('rrule').notNull(),
    timezone: text('timezone').notNull().default('UTC'),
    startAt: integer('start_at', { mode: 'timestamp' }).notNull(),
    nextRunAt: integer('next_run_at', { mode: 'timestamp' }).notNull(),
    lastRunAt: integer('last_last_run_at', { mode: 'timestamp' }),
    lastInspectionId: text('last_inspection_id'),
    /** Auto-submit the created inspection (fully automated checklists). */
    autoClose: integer('auto_close', { mode: 'boolean' }).notNull().default(false),
    active: integer('active', { mode: 'boolean' }).notNull().default(true),
    createdBy: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (t) => [
    index('schedules_org_idx').on(t.orgId),
    index('schedules_next_idx').on(t.active, t.nextRunAt),
  ],
)
