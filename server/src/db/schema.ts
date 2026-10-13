/**
 * The schema the rest of the application imports.
 *
 * Two concrete schemas exist — `schema.sqlite.ts` and `schema.pg.ts` — and this
 * module picks the one matching `DB_DRIVER` at runtime. The distinction matters
 * more than it looks: a Drizzle column carries its own value mapper, so
 * `timestamp({ mode: 'timestamp' })` turns a `Date` into *seconds* while
 * `timestamp({ mode: 'date' })` passes the `Date` through. Handing a PostgreSQL
 * query builder a SQLite column therefore produces valid SQL with invalid
 * parameters ("date/time field value out of range"). Every route, service and
 * seed imports its tables from here so the mapper always belongs to the engine
 * actually connected.
 *
 * Types are always the SQLite ones — the application only uses the portable
 * subset of the query builder, and `db/client.ts` casts the handle to match.
 * `drizzle-kit` reads `schema.sqlite.ts` / `schema.pg.ts` directly, never this
 * facade.
 */
import { env } from '../env'
import * as pgSchema from './schema.pg'
import * as sqliteSchema from './schema.sqlite'

/** Everything except the tables: domain enums, plan limits, JSON shapes. */
export * from './schema.sqlite'

type SqliteSchemaModule = typeof import('./schema.sqlite')

const tables = (env.dbDriver === 'postgres' ? pgSchema : sqliteSchema) as unknown as SqliteSchemaModule

export const users = tables.users
export const sessions = tables.sessions
export const sites = tables.sites
export const templates = tables.templates
export const templateSections = tables.templateSections
export const templateItems = tables.templateItems
export const inspections = tables.inspections
export const answers = tables.answers
export const issues = tables.issues
export const comments = tables.comments
export const uploads = tables.uploads
export const auditLog = tables.auditLog
export const organizations = tables.organizations
export const roles = tables.roles
export const memberships = tables.memberships
export const ssoConnections = tables.ssoConnections
export const mfaFactors = tables.mfaFactors
export const apiTokens = tables.apiTokens
export const webhooks = tables.webhooks
export const webhookDeliveries = tables.webhookDeliveries
export const jobs = tables.jobs
export const schedules = tables.schedules

/** Relations differ per engine (SQLite has no native enum type); not exposed. */
