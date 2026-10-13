/**
 * PostgreSQL schema.
 *
 * Deliberately a separate file rather than a shared abstraction: Drizzle's
 * column builders are dialect-specific, and a thin, readable second schema is
 * cheaper to maintain than a meta-framework wrapped around them. Everything
 * above the driver (routes, services, DTOs) is engine-agnostic and unchanged.
 */
import { relations, sql } from 'drizzle-orm'
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'

import type {
  AnswerValue,
  InspectionSnapshot,
  MembershipRole,
  OrgBranding,
  OrgFeatures,
  OrgLimits,
  OrgSettings,
  Role,
  Severity,
  SnapshotSection,
  AssetKind,
  ItemType,
  InspectionStatus,
  IssueStatus,
  OrgStatus,
  Plan,
  IsolationMode,
} from './schema.sqlite'

/* ------------------------------------------------------------------ *
 * Enums (native in Postgres, CHECK constraints in SQLite)
 * ------------------------------------------------------------------ */

export const roleEnum = pgEnum('role', ['admin', 'manager', 'inspector'])
export const itemTypeEnum = pgEnum('item_type', [
  'yesno',
  'rating',
  'choice',
  'number',
  'text',
  'date',
  'photo',
  'signature',
])
export const inspectionStatusEnum = pgEnum('inspection_status', [
  'draft',
  'in_progress',
  'submitted',
  'closed',
])
export const severityEnum = pgEnum('severity', ['low', 'medium', 'high', 'critical'])
export const issueStatusEnum = pgEnum('issue_status', [
  'open',
  'in_progress',
  'blocked',
  'resolved',
  'closed',
  'not_required',
])
export const planEnum = pgEnum('plan', ['trial', 'starter', 'business', 'enterprise'])
export const orgStatusEnum = pgEnum('org_status', ['active', 'suspended', 'closed', 'purging'])
export const isolationModeEnum = pgEnum('isolation_mode', ['shared', 'schema', 'database'])
export const membershipRoleEnum = pgEnum('membership_role', ['admin', 'manager', 'inspector', 'viewer'])
export const membershipStatusEnum = pgEnum('membership_status', ['active', 'invited', 'disabled'])
export const assetKindEnum = pgEnum('asset_kind', [
  'company',
  'site',
  'area',
  'asset',
  'vehicle',
  'machine',
])
export const jobStatusEnum = pgEnum('job_status', ['pending', 'running', 'done', 'failed', 'cancelled'])
export const deliveryStatusEnum = pgEnum('delivery_status', ['pending', 'delivered', 'failed', 'dead'])

/** Millisecond precision: Postgres keeps what we give it, unlike SQLite seconds. */
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })
const atMs = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

/* ------------------------------------------------------------------ *
 * Identity & tenancy
 * ------------------------------------------------------------------ */

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: roleEnum('role').notNull().default('inspector'),
    jobTitle: text('job_title'),
    phone: text('phone'),
    avatarHue: real('avatar_hue').notNull().default(210),
    isActive: boolean('is_active').notNull().default(true),
    locale: text('locale').notNull().default('en'),
    timezone: text('timezone').notNull().default('UTC'),
    prefs: jsonb('prefs').$type<Record<string, unknown>>(),
    isPlatformAdmin: boolean('is_platform_admin').notNull().default(false),
    externalId: text('external_id'),
    failedLogins: integer('failed_logins').notNull().default(0),
    lockedUntil: at('locked_until'),
    lastLoginIp: text('last_login_ip'),
    lastLoginAt: at('last_login_at'),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('users_email_idx').on(t.email),
    index('users_role_idx').on(t.role),
    // Case-insensitive uniqueness: two accounts differing only in case are a
    // classic tenant-splitting bug in a federated setup.
    uniqueIndex('users_email_lower_idx').on(sql`lower(${t.email})`),
  ],
)

export const organizations = pgTable(
  'organizations',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    plan: planEnum('plan').notNull().default('starter'),
    status: orgStatusEnum('status').notNull().default('active'),
    isolationMode: isolationModeEnum('isolation_mode').notNull().default('shared'),
    instanceSchema: text('instance_schema'),
    instanceDatabase: text('instance_database'),
    dataRegion: text('data_region').notNull().default('eu-central-1'),
    defaultLocale: text('default_locale').notNull().default('en'),
    defaultTimezone: text('default_timezone').notNull().default('UTC'),
    contactName: text('contact_name'),
    contactEmail: text('contact_email'),
    branding: jsonb('branding').$type<OrgBranding>(),
    limits: jsonb('limits').$type<OrgLimits>(),
    features: jsonb('features').$type<OrgFeatures>(),
    settings: jsonb('settings').$type<OrgSettings>(),
    trialEndsAt: at('trial_ends_at'),
    suspendedAt: at('suspended_at'),
    purgeScheduledAt: at('purge_scheduled_at'),
    purgedAt: at('purged_at'),
    createdBy: text('user_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('organizations_slug_idx').on(t.slug), index('organizations_status_idx').on(t.status)],
)

export const roles = pgTable(
  'roles',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    permissions: jsonb('permissions').$type<string[]>().notNull(),
    isSystem: boolean('is_system').notNull().default(false),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [index('roles_org_idx').on(t.orgId)],
)

export const memberships = pgTable(
  'memberships',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'cascade' }),
    role: membershipRoleEnum('role').notNull().default('inspector'),
    roleId: text('role_id').references((): AnyPgColumn => roles.id, { onDelete: 'set null' }),
    status: membershipStatusEnum('status').notNull().default('active'),
    notifications: jsonb('notifications').$type<Record<string, boolean>>(),
    invitedBy: text('invited_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    createdAt: at('created_at').notNull().defaultNow(),
    lastActiveAt: at('last_active_at'),
  },
  (t) => [uniqueIndex('memberships_org_user_idx').on(t.orgId, t.userId), index('memberships_user_idx').on(t.userId)],
)

export const ssoConnections = pgTable(
  'sso_connections',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull().default('oidc'),
    issuer: text('issuer').notNull(),
    clientId: text('client_id').notNull(),
    clientSecret: text('client_secret').notNull(),
    scopes: text('scopes').notNull().default('openid email profile'),
    authorizationEndpoint: text('authorization_endpoint'),
    tokenEndpoint: text('token_endpoint'),
    userinfoEndpoint: text('userinfo_endpoint'),
    jwksUri: text('jwks_uri'),
    emailDomain: text('email_domain'),
    jitProvision: boolean('jit_provision').notNull().default(true),
    autoAssignByDomain: boolean('auto_assign_by_domain').notNull().default(false),
    /** Only for providers that never send `email_verified`; see the SSO callback. */
    allowUnverifiedEmail: boolean('allow_unverified_email').notNull().default(false),
    defaultRole: membershipRoleEnum('default_role').notNull().default('inspector'),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: at('created_at').notNull().defaultNow(),
    lastUsedAt: at('last_used_at'),
  },
  (t) => [uniqueIndex('sso_issuer_org_idx').on(t.orgId, t.issuer)],
)

export const mfaFactors = pgTable(
  'mfa_factors',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'cascade' }),
    orgId: text('org_id').references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    method: text('method').notNull().default('totp'),
    secret: text('secret').notNull(),
    label: text('label'),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: at('created_at').notNull().defaultNow(),
    lastUsedAt: at('last_used_at'),
    /** Highest TOTP step already spent; blocks replay of an observed code. */
    lastCounter: integer('last_counter').notNull().default(0),
  },
  (t) => [index('mfa_user_idx').on(t.userId)],
)

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'cascade' }),
    refreshHash: text('refresh_hash').notNull(),
    userAgent: text('user_agent'),
    ip: text('ip'),
    orgId: text('org_id').references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    mfaVerified: boolean('mfa_verified').notNull().default(true),
    createdAt: at('created_at').notNull().defaultNow(),
    lastSeenAt: at('last_seen_at').notNull(),
    expiresAt: at('expires_at').notNull(),
    revokedAt: at('revoked_at'),
  },
  (t) => [index('sessions_user_idx').on(t.userId), uniqueIndex('sessions_hash_idx').on(t.refreshHash)],
)

export const apiTokens = pgTable(
  'api_tokens',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    prefix: text('prefix').notNull(),
    hash: text('hash').notNull(),
    scopes: jsonb('scopes').$type<string[]>().notNull(),
    serviceAccount: boolean('service_account').notNull().default(false),
    createdBy: text('user_id')
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'cascade' }),
    createdAt: at('created_at').notNull().defaultNow(),
    expiresAt: at('expires_at'),
    revokedAt: at('revoked_at'),
    lastUsedAt: at('last_used_at'),
  },
  (t) => [index('api_tokens_org_idx').on(t.orgId), index('api_tokens_prefix_idx').on(t.prefix)],
)

/* ------------------------------------------------------------------ *
 * Fleet & content
 * ------------------------------------------------------------------ */

export const sites = pgTable(
  'sites',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    code: text('code').notNull(),
    address: text('address'),
    region: text('region'),
    contactName: text('contact_name'),
    notes: text('notes'),
    kind: assetKindEnum('kind').notNull().default('site'),
    parentId: text('parent_id'),
    criticality: text('criticality'),
    orgId: text('org_id').references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    qrToken: text('qr_token').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: text('user_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('sites_code_idx').on(t.code, t.orgId),
    index('sites_org_idx').on(t.orgId),
    index('sites_parent_idx').on(t.parentId),
    // Hierarchical lookups walk (org, parent).
    index('sites_org_parent_idx').on(t.orgId, t.parentId),
  ],
)

export const templates = pgTable(
  'templates',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    category: text('category'),
    version: integer('version').notNull().default(1),
    isArchived: boolean('is_archived').notNull().default(false),
    itemCount: integer('item_count').notNull().default(0),
    criticalCount: integer('critical_count').notNull().default(0),
    timesUsed: integer('times_used').notNull().default(0),
    orgId: text('org_id').references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    qrToken: text('qr_token'),
    createdBy: text('user_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [index('templates_org_idx').on(t.orgId), index('templates_name_idx').on(t.name)],
)

export const templateSections = pgTable(
  'template_sections',
  {
    id: text('id').primaryKey(),
    templateId: text('template_id')
      .notNull()
      .references((): AnyPgColumn => templates.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description'),
    order: integer('order').notNull().default(0),
  },
  (t) => [index('template_sections_template_idx').on(t.templateId)],
)

export const templateItems = pgTable(
  'template_items',
  {
    id: text('id').primaryKey(),
    sectionId: text('section_id')
      .notNull()
      .references((): AnyPgColumn => templateSections.id, { onDelete: 'cascade' }),
    prompt: text('prompt').notNull(),
    guidance: text('guidance'),
    type: itemTypeEnum('type').notNull().default('yesno'),
    required: boolean('required').notNull().default(true),
    allowNa: boolean('allow_na').notNull().default(true),
    weight: integer('weight').notNull().default(1),
    critical: boolean('critical').notNull().default(false),
    minPass: integer('min_pass'),
    maxValue: real('max_value'),
    options: jsonb('options').$type<string[]>(),
    passOptions: jsonb('pass_options').$type<string[]>(),
    order: integer('order').notNull().default(0),
  },
  (t) => [index('template_items_section_idx').on(t.sectionId)],
)

/* ------------------------------------------------------------------ *
 * Field data
 * ------------------------------------------------------------------ */

export const inspections = pgTable(
  'inspections',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull(),
    title: text('title').notNull(),
    templateId: text('template_id')
      .notNull()
      .references((): AnyPgColumn => templates.id, { onDelete: 'restrict' }),
    templateVersion: integer('template_version').notNull().default(1),
    siteId: text('site_id')
      .notNull()
      .references((): AnyPgColumn => sites.id, { onDelete: 'restrict' }),
    inspectorId: text('inspector_id')
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    assigneeId: text('assignee_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    status: inspectionStatusEnum('status').notNull().default('in_progress'),
    snapshot: jsonb('snapshot').$type<InspectionSnapshot>().notNull(),
    progress: integer('progress').notNull().default(0),
    answeredCount: integer('answered_count').notNull().default(0),
    itemCount: integer('item_count').notNull().default(0),
    score: real('score'),
    maxScore: real('max_score'),
    compliancePct: real('compliance_pct'),
    hasCriticalFail: boolean('has_critical_fail').notNull().default(false),
    notes: text('notes'),
    scheduledFor: at('scheduled_for'),
    startedAt: at('started_at').notNull(),
    submittedAt: at('submitted_at'),
    closedAt: at('closed_at'),
    durationSec: integer('duration_sec'),
    clientId: text('client_id'),
    orgId: text('org_id').references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('inspections_code_idx').on(t.code),
    uniqueIndex('inspections_client_idx').on(t.clientId),
    index('inspections_org_idx').on(t.orgId),
    index('inspections_status_idx').on(t.status),
    // The dashboard's default listing: one instance, newest first.
    index('inspections_org_started_idx').on(t.orgId, t.startedAt),
    index('inspections_submitted_idx').on(t.submittedAt),
  ],
)

export const answers = pgTable(
  'answers',
  {
    id: text('id').primaryKey(),
    inspectionId: text('inspection_id')
      .notNull()
      .references((): AnyPgColumn => inspections.id, { onDelete: 'cascade' }),
    itemId: text('item_id').notNull(),
    value: jsonb('value').$type<AnswerValue>(),
    compliant: boolean('compliant'),
    na: boolean('na').notNull().default(false),
    note: text('note'),
    photoIds: jsonb('photo_ids').$type<string[]>(),
    clientUpdatedAt: atMs('client_updated_at').notNull(),
    updatedBy: text('user_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    updatedAt: at('updated_at').notNull(),
  },
  (t) => [uniqueIndex('answers_inspection_item_idx').on(t.inspectionId, t.itemId)],
)

export const issues = pgTable(
  'issues',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    severity: severityEnum('severity').notNull().default('medium'),
    status: issueStatusEnum('status').notNull().default('open'),
    category: text('category'),
    siteId: text('site_id')
      .notNull()
      .references((): AnyPgColumn => sites.id, { onDelete: 'restrict' }),
    inspectionId: text('inspection_id').references((): AnyPgColumn => inspections.id, { onDelete: 'set null' }),
    answerId: text('answer_id'),
    itemId: text('item_id'),
    prompt: text('prompt'),
    photoIds: jsonb('photo_ids').$type<string[]>(),
    orgId: text('org_id').references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    assigneeId: text('assignee_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    dueDate: at('due_date'),
    rootCause: text('root_cause'),
    immediateAction: text('immediate_action'),
    createdBy: text('user_id')
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    resolvedAt: at('resolved_at'),
    resolutionNote: text('resolution_note'),
    verifiedAt: at('verified_at'),
    verifiedBy: text('verified_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    closedAt: at('closed_at'),
    clientId: text('client_id'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('issues_code_idx').on(t.code),
    uniqueIndex('issues_client_idx').on(t.clientId),
    index('issues_org_idx').on(t.orgId),
    index('issues_severity_idx').on(t.severity),
    index('issues_due_idx').on(t.dueDate),
    // The corrective-action queue: one instance, still open, soonest due first.
    index('issues_org_status_due_idx').on(t.orgId, t.status, t.dueDate),
  ],
)

export const comments = pgTable(
  'comments',
  {
    id: text('id').primaryKey(),
    issueId: text('issue_id')
      .notNull()
      .references((): AnyPgColumn => issues.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'cascade' }),
    orgId: text('org_id').references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    kind: text('kind').notNull().default('comment'),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [index('comments_issue_idx').on(t.issueId), index('comments_org_idx').on(t.orgId)],
)

export const uploads = pgTable(
  'uploads',
  {
    id: text('id').primaryKey(),
    filename: text('filename').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    orgId: text('org_id').references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    createdBy: text('user_id')
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'cascade' }),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  (t) => [index('uploads_org_idx').on(t.orgId)],
)

/* ------------------------------------------------------------------ *
 * Audit & automation
 * ------------------------------------------------------------------ */

export const auditLog = pgTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    at: at('at').notNull(),
    seq: serial('seq').notNull(),
    userId: text('user_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    actorName: text('actor_name').notNull(),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    summary: text('summary').notNull(),
    meta: jsonb('meta').$type<Record<string, unknown>>(),
    ip: text('ip'),
    requestId: text('request_id'),
    orgId: text('org_id').references((): AnyPgColumn => organizations.id, { onDelete: 'set null' }),
    hash: text('hash'),
    prevHash: text('prev_hash'),
    /** Which hash formula produced `hash`; see lib/audit.ts. */
    chainVersion: integer('chain_version').notNull().default(1),
  },
  (t) => [
    uniqueIndex('audit_seq_idx').on(t.seq),
    index('audit_at_idx').on(t.at),
    index('audit_entity_idx').on(t.entity, t.entityId),
    // Audit verification reads one instance's chain in sequence order.
    index('audit_org_seq_idx').on(t.orgId, t.seq),
  ],
)

export const webhooks = pgTable(
  'webhooks',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    secret: text('secret').notNull(),
    events: jsonb('events').$type<string[]>().notNull(),
    description: text('description'),
    enabled: boolean('enabled').notNull().default(true),
    backoffSeconds: jsonb('backoff_seconds').$type<number[]>(),
    createdBy: text('user_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    createdAt: at('created_at').notNull().defaultNow(),
    lastDeliveryAt: at('last_delivery_at'),
    lastStatus: integer('last_status'),
  },
  (t) => [index('webhooks_org_idx').on(t.orgId)],
)

export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    webhookId: text('webhook_id')
      .notNull()
      .references((): AnyPgColumn => webhooks.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: deliveryStatusEnum('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    responseStatus: integer('response_status'),
    responseBody: text('response_body'),
    nextAttemptAt: at('next_attempt_at'),
    createdAt: at('created_at').notNull().defaultNow(),
    deliveredAt: at('delivered_at'),
  },
  (t) => [index('deliveries_status_idx').on(t.status, t.nextAttemptAt), index('deliveries_webhook_idx').on(t.webhookId)],
)

export const jobs = pgTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    status: jobStatusEnum('status').notNull().default('pending'),
    priority: integer('priority').notNull().default(100),
    runAt: at('run_at').notNull(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    lockedBy: text('locked_by'),
    lockedAt: at('locked_at'),
    result: jsonb('result').$type<Record<string, unknown>>(),
    lastError: text('last_error'),
    dedupeKey: text('dedupe_key'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    // The worker's hot query: pending jobs due now, ordered by priority.
    index('jobs_dispatch_idx').on(t.status, t.runAt, t.priority),
    index('jobs_org_idx').on(t.orgId),
    index('jobs_kind_idx').on(t.kind),
  ],
)

export const schedules = pgTable(
  'schedules',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references((): AnyPgColumn => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    templateId: text('template_id')
      .notNull()
      .references((): AnyPgColumn => templates.id, { onDelete: 'cascade' }),
    siteId: text('site_id')
      .notNull()
      .references((): AnyPgColumn => sites.id, { onDelete: 'cascade' }),
    assigneeId: text('assignee_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    rrule: text('rrule').notNull(),
    timezone: text('timezone').notNull().default('UTC'),
    startAt: at('start_at').notNull(),
    nextRunAt: at('next_run_at').notNull(),
    lastRunAt: at('last_last_run_at'),
    lastInspectionId: text('last_inspection_id'),
    autoClose: boolean('auto_close').notNull().default(false),
    active: boolean('active').notNull().default(true),
    createdBy: text('user_id').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [index('schedules_org_idx').on(t.orgId), index('schedules_next_idx').on(t.active, t.nextRunAt)],
)

/* ------------------------------------------------------------------ *
 * Relations (only what the app actually joins through)
 * ------------------------------------------------------------------ */

export const usersRelations = relations(users, ({ many }) => ({
  memberships: many(memberships),
  inspections: many(inspections),
  issues: many(issues),
}))

export const organizationsRelations = relations(organizations, ({ many }) => ({
  memberships: many(memberships),
  sites: many(sites),
  templates: many(templates),
  inspections: many(inspections),
  issues: many(issues),
}))

export const membershipsRelations = relations(memberships, ({ one }) => ({
  org: one(organizations, { fields: [memberships.orgId], references: [organizations.id] }),
  user: one(users, { fields: [memberships.userId], references: [users.id] }),
  role_: one(roles, { fields: [memberships.roleId], references: [roles.id] }),
}))

export const sitesRelations = relations(sites, ({ one, many }) => ({
  org: one(organizations, { fields: [sites.orgId], references: [organizations.id] }),
  parent: one(sites, { fields: [sites.parentId], references: [sites.id], relationName: 'site_tree' }),
  children: many(sites, { relationName: 'site_tree' }),
  inspections: many(inspections),
  issues: many(issues),
}))

export const templatesRelations = relations(templates, ({ many }) => ({
  sections: many(templateSections),
  inspections: many(inspections),
}))

export const templateSectionsRelations = relations(templateSections, ({ one, many }) => ({
  template: one(templates, { fields: [templateSections.templateId], references: [templates.id] }),
  items: many(templateItems),
}))

export const templateItemsRelations = relations(templateItems, ({ one }) => ({
  section: one(templateSections, { fields: [templateItems.sectionId], references: [templateSections.id] }),
}))

export const inspectionsRelations = relations(inspections, ({ one, many }) => ({
  site: one(sites, { fields: [inspections.siteId], references: [sites.id] }),
  template: one(templates, { fields: [inspections.templateId], references: [templates.id] }),
  inspector: one(users, { fields: [inspections.inspectorId], references: [users.id] }),
  answers: many(answers),
  issues: many(issues),
}))

export const answersRelations = relations(answers, ({ one }) => ({
  inspection: one(inspections, { fields: [answers.inspectionId], references: [inspections.id] }),
}))

export const issuesRelations = relations(issues, ({ one, many }) => ({
  site: one(sites, { fields: [issues.siteId], references: [sites.id] }),
  inspection: one(inspections, { fields: [issues.inspectionId], references: [inspections.id] }),
  assignee: one(users, { fields: [issues.assigneeId], references: [users.id], relationName: 'issue_assignee' }),
  comments: many(comments),
}))

export const commentsRelations = relations(comments, ({ one }) => ({
  issue: one(issues, { fields: [comments.issueId], references: [issues.id] }),
  author: one(users, { fields: [comments.userId], references: [users.id] }),
}))

export const webhooksRelations = relations(webhooks, ({ many }) => ({ deliveries: many(webhookDeliveries) }))

export type PgSchema = {
  users: typeof users
  organizations: typeof organizations
  roles: typeof roles
  memberships: typeof memberships
  ssoConnections: typeof ssoConnections
  mfaFactors: typeof mfaFactors
  sessions: typeof sessions
  apiTokens: typeof apiTokens
  sites: typeof sites
  templates: typeof templates
  templateSections: typeof templateSections
  templateItems: typeof templateItems
  inspections: typeof inspections
  answers: typeof answers
  issues: typeof issues
  comments: typeof comments
  uploads: typeof uploads
  auditLog: typeof auditLog
  webhooks: typeof webhooks
  webhookDeliveries: typeof webhookDeliveries
  jobs: typeof jobs
  schedules: typeof schedules
}

export type PgSections = SnapshotSection[]
export type PgEnums = {
  Role: Role
  Severity: Severity
  ItemType: ItemType
  InspectionStatus: InspectionStatus
  IssueStatus: IssueStatus
  MembershipRole: MembershipRole
  Plan: Plan
  OrgStatus: OrgStatus
  IsolationMode: IsolationMode
  AssetKind: AssetKind
}
