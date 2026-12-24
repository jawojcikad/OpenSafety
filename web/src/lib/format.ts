import { getActiveLocale, getActiveTimezone, translate } from './i18n'
import type { IssueStatus, Severity } from './types'

/**
 * Locale-aware date, number and duration formatting.
 *
 * These are plain functions rather than hooks because most call sites sit
 * outside React (table cells, toast callbacks, CSV export). The `LocaleProvider`
 * publishes the resolved locale and instance timezone into `lib/i18n`, and the
 * formatters below are rebuilt whenever that pair changes — so switching to
 * Polish re-renders every date as `5 lis 2026` without touching a single call
 * site.
 *
 * Everything that needs a translated *phrase* rather than a formatted value goes
 * through `t()` in the caller; only the `Intl` work lives here.
 */

/** Richer than the bare language tag, and identical to the provider's mapping. */
const INTL_LOCALE: Record<string, string> = {
  en: 'en-GB',
  pl: 'pl-PL',
  de: 'de-DE',
  es: 'es-ES',
  ar: 'ar',
}

/**
 * `Intl` formatters are expensive to construct, so one of each is kept per
 * (locale, timezone). The cache is keyed explicitly rather than off a function
 * name, because bundlers rename functions and that would silently collapse
 * distinct formatters onto one cache entry.
 */
const cache = new Map<string, Intl.DateTimeFormat | Intl.RelativeTimeFormat>()

function dateFormatter(kind: 'date' | 'dateTime' | 'time'): Intl.DateTimeFormat {
  const locale = INTL_LOCALE[getActiveLocale()] ?? 'en-GB'
  const timeZone = getActiveTimezone()
  const key = `${locale}|${timeZone}|${kind}`
  const hit = cache.get(key)
  if (hit instanceof Intl.DateTimeFormat) return hit
  const options: Intl.DateTimeFormatOptions =
    kind === 'date'
      ? { day: '2-digit', month: 'short', year: 'numeric', timeZone }
      : kind === 'time'
        ? { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }
        : { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone }
  const created = new Intl.DateTimeFormat(locale, options)
  cache.set(key, created)
  return created
}

const dateFmt = () => dateFormatter('date')
const dateTimeFmt = () => dateFormatter('dateTime')
const timeFmt = () => dateFormatter('time')

const relativeFmt = () => {
  const locale = getActiveLocale()
  const key = `${locale}|relative`
  const hit = cache.get(key)
  if (hit instanceof Intl.RelativeTimeFormat) return hit
  const created = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  cache.set(key, created)
  return created
}

/** Decimal/percent formatting follows the locale too (`1 234,5` under `pl-PL`). */
export function formatNumber(value: number, digits?: number): string {
  const options: Intl.NumberFormatOptions =
    digits === undefined ? { maximumFractionDigits: 2 } : { minimumFractionDigits: digits, maximumFractionDigits: digits }
  return new Intl.NumberFormat(INTL_LOCALE[getActiveLocale()] ?? 'en-GB', options).format(value)
}

export const formatDate = (value: string | Date | null | undefined): string =>
  value ? dateFmt().format(new Date(value)) : translate('common.none')

export const formatDateTime = (value: string | Date | null | undefined): string =>
  value ? dateTimeFmt().format(new Date(value)) : translate('common.none')

export const formatTime = (value: string | Date | null | undefined): string =>
  value ? timeFmt().format(new Date(value)) : translate('common.none')

/** "3 hours ago", "in 2 days", "3 godz. temu", "za 2 dni". */
export function formatRelative(value: string | Date | null | undefined): string {
  if (!value) return translate('common.none')
  const diffMs = new Date(value).getTime() - Date.now()
  const abs = Math.abs(diffMs)
  const minute = 60_000
  const hour = 3_600_000
  const day = 86_400_000

  if (abs < minute) return translate('format.justNow')
  if (abs < hour) return relativeFmt().format(Math.round(diffMs / minute), 'minute')
  if (abs < day) return relativeFmt().format(Math.round(diffMs / hour), 'hour')
  if (abs < 7 * day) return relativeFmt().format(Math.round(diffMs / day), 'day')
  if (abs < 60 * day) return relativeFmt().format(Math.round(diffMs / (7 * day)), 'week')
  return dateFmt().format(new Date(value))
}

/**
 * The bare distance, with no "ago"/"in" wrapper.
 *
 * `Intl.RelativeTimeFormat` has no such mode, and stripping the words by string
 * surgery only works in English, so the distance is formatted as a plain
 * duration instead and the direction is carried by the surrounding phrase
 * ("Overdue 3 days" / "Po terminie 3 dni").
 */
export function formatRelativeDistance(value: string | Date): string {
  const diffMs = Math.abs(new Date(value).getTime() - Date.now())
  const minute = 60_000
  const hour = 3_600_000
  const day = 86_400_000

  if (diffMs < hour) return translate('format.minutes', { count: Math.max(1, Math.round(diffMs / minute)) })
  if (diffMs < day) return translate('format.hours', { count: Math.max(1, Math.round(diffMs / hour)) })
  if (diffMs < 7 * day) return translate('format.daysShort', { count: Math.max(1, Math.round(diffMs / day)) })
  return formatDate(value)
}

/** "1 h 24 min" for inspection duration, translated per locale. */
export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return translate('common.none')
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (hours === 0) return translate('format.minutes', { count: minutes })
  if (minutes === 0) return translate('format.hours', { count: hours })
  return translate('format.hoursMinutes', { hours, minutes })
}

/** Byte units are symbol-based, so only the number itself is localised. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${formatNumber(bytes)} B`
  if (bytes < 1024 * 1024) return `${formatNumber(bytes / 1024)} KB`
  return `${formatNumber(Number((bytes / 1024 / 1024).toFixed(1)))} MB`
}

export const formatPct = (value: number | null | undefined, digits = 0): string =>
  value === null || value === undefined ? translate('common.none') : `${formatNumber(value, digits)}%`

/* --- domain labels ----------------------------------------------------
 *
 * These were `Record<enum, string>` maps holding English. They are now key
 * maps plus a translator, so the same call site renders the right language:
 * `severityLabel('high')` → "High" / "Wysoka" / "عالية".
 *
 * The maps themselves stay English-free; only the key names are code.
 */

export const SEVERITY_KEY: Record<Severity, string> = {
  critical: 'enum.severity.critical',
  high: 'enum.severity.high',
  medium: 'enum.severity.medium',
  low: 'enum.severity.low',
}

export const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low']

export const SEVERITY_STYLE: Record<Severity, string> = {
  critical: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  high: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  medium: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  low: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
}

export const ISSUE_STATUS_KEY: Record<IssueStatus, string> = {
  open: 'enum.issueStatus.open',
  in_progress: 'enum.issueStatus.in_progress',
  blocked: 'enum.issueStatus.blocked',
  resolved: 'enum.issueStatus.resolved',
  closed: 'enum.issueStatus.closed',
  not_required: 'enum.issueStatus.not_required',
}

export const ISSUE_STATUS_STYLE: Record<IssueStatus, string> = {
  open: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  in_progress: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  blocked: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  resolved: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  closed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  not_required: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
}

export const ROLE_KEY: Record<string, string> = {
  admin: 'enum.role.admin',
  manager: 'enum.role.manager',
  inspector: 'enum.role.inspector',
  viewer: 'enum.role.viewer',
}

export const STATUS_KEY: Record<string, string> = {
  draft: 'enum.inspectionStatus.draft',
  in_progress: 'enum.inspectionStatus.in_progress',
  submitted: 'enum.inspectionStatus.submitted',
  closed: 'enum.inspectionStatus.closed',
}

export const ITEM_TYPE_KEY: Record<string, string> = {
  yesno: 'enum.itemType.yesno',
  rating: 'enum.itemType.rating',
  choice: 'enum.itemType.choice',
  number: 'enum.itemType.number',
  text: 'enum.itemType.text',
  date: 'enum.itemType.date',
  photo: 'enum.itemType.photo',
  signature: 'enum.itemType.signature',
}

/* --- enterprise surface ------------------------------------------------
 *
 * The admin pages speak in instance/plan/isolation vocabulary rather than the
 * field app's severity vocabulary, but the rule is the same: the map holds
 * dictionary keys, the renderer translates, and an unknown value falls through
 * to itself.
 */

export const ORG_STATUS_KEY: Record<string, string> = {
  active: 'enum.orgStatus.active',
  suspended: 'enum.orgStatus.suspended',
  closed: 'enum.orgStatus.closed',
  purging: 'enum.orgStatus.purging',
}

export const ORG_STATUS_STYLE: Record<string, string> = {
  active: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300',
  suspended: 'border-amber-500/30 bg-amber-500/15 text-amber-300',
  closed: 'border-edge bg-overlay text-faint',
  purging: 'border-rose-500/30 bg-rose-500/15 text-rose-300',
}

export const PLAN_KEY: Record<string, string> = {
  trial: 'enum.plan.trial',
  starter: 'enum.plan.starter',
  business: 'enum.plan.business',
  enterprise: 'enum.plan.enterprise',
}

export const PLAN_STYLE: Record<string, string> = {
  trial: 'border-edge bg-raised text-muted',
  starter: 'border-sky-500/30 bg-sky-500/15 text-sky-300',
  business: 'border-brand/30 bg-brand/15 text-brand',
  enterprise: 'border-info/30 bg-info/15 text-info',
}

export const ISOLATION_KEY: Record<string, string> = {
  shared: 'enum.isolation.shared',
  schema: 'enum.isolation.schema',
  database: 'enum.isolation.database',
}

export const MEMBERSHIP_ROLE_KEY: Record<string, string> = {
  admin: 'enum.role.admin',
  manager: 'enum.role.manager',
  inspector: 'enum.role.inspector',
  viewer: 'enum.role.viewer',
}

export const MEMBERSHIP_ROLE_STYLE: Record<string, string> = {
  admin: 'border-info/30 bg-info/15 text-info',
  manager: 'border-brand/30 bg-brand/15 text-brand',
  inspector: 'border-edge bg-raised text-muted',
  viewer: 'border-edge bg-raised text-faint',
}

export const ORG_STATUS_ORDER = ['active', 'suspended', 'closed', 'purging'] as const
export const PLAN_ORDER = ['trial', 'starter', 'business', 'enterprise'] as const
export const ISOLATION_ORDER = ['shared', 'schema', 'database'] as const
export const MEMBERSHIP_ROLE_ORDER = ['admin', 'manager', 'inspector', 'viewer'] as const

const enumLabel = (value: string | null | undefined, map: Record<string, string>): string =>
  (value && map[value]) ? translate(map[value]) : (value ?? '')

export const orgStatusLabel = (value: string | null | undefined): string => enumLabel(value, ORG_STATUS_KEY)
export const planLabel = (value: string | null | undefined): string => enumLabel(value, PLAN_KEY)
export const isolationLabel = (value: string | null | undefined): string => enumLabel(value, ISOLATION_KEY)
export const membershipRoleLabel = (value: string | null | undefined): string => enumLabel(value, MEMBERSHIP_ROLE_KEY)

export const orgStatusStyle = (value: string | null | undefined): string =>
  (value && ORG_STATUS_STYLE[value]) || 'border-edge bg-raised text-muted'
export const planStyle = (value: string | null | undefined): string =>
  (value && PLAN_STYLE[value]) || 'border-edge bg-raised text-muted'
export const membershipRoleStyle = (value: string | null | undefined): string =>
  (value && MEMBERSHIP_ROLE_STYLE[value]) || 'border-edge bg-raised text-muted'

/**
 * Renderers for server enums.
 *
 * Each takes the raw enum value the API sent and translates the *label* only;
 * the value itself is never rewritten, so filtering and sorting keep working in
 * every language. An unknown value falls through to the value itself, which is
 * the safest thing to show for something the dictionary has never seen.
 */
export const severityLabel = (value: string | null | undefined): string =>
  (value && SEVERITY_KEY[value as Severity]) ? translate(SEVERITY_KEY[value as Severity]) : (value ?? '')

export const issueStatusLabel = (value: string | null | undefined): string =>
  (value && ISSUE_STATUS_KEY[value as IssueStatus]) ? translate(ISSUE_STATUS_KEY[value as IssueStatus]) : (value ?? '')

export const roleLabel = (value: string | null | undefined): string =>
  (value && ROLE_KEY[value]) ? translate(ROLE_KEY[value]) : (value ?? '')

export const statusLabel = (value: string | null | undefined): string =>
  (value && STATUS_KEY[value]) ? translate(STATUS_KEY[value]) : (value ?? '')

export const itemTypeLabel = (value: string | null | undefined): string =>
  (value && ITEM_TYPE_KEY[value]) ? translate(ITEM_TYPE_KEY[value]) : (value ?? '')

/** Colour scale for compliance percentages. */
export function complianceColor(value: number | null | undefined): string {
  if (value === null || value === undefined) return 'text-muted'
  if (value >= 90) return 'text-emerald-400'
  if (value >= 75) return 'text-sky-400'
  if (value >= 60) return 'text-amber-400'
  return 'text-rose-400'
}

export function complianceBg(value: number | null | undefined): string {
  if (value === null || value === undefined) return 'bg-overlay'
  if (value >= 90) return 'bg-emerald-500'
  if (value >= 75) return 'bg-sky-500'
  if (value >= 60) return 'bg-amber-500'
  return 'bg-rose-500'
}

export const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')

/** Due-date chip. The overdue/due wording comes from the dictionary, not from
 *  string surgery on `formatRelative`, which only ever worked in English. */
export const dueLabel = (dueDate: string | null, isOverdue: boolean): string => {
  if (!dueDate) return translate('format.noDueDate')
  if (isOverdue) return translate('format.overdueBy', { when: formatRelativeDistance(dueDate) })
  const diff = new Date(dueDate).getTime() - Date.now()
  if (diff < 86_400_000) return translate('format.dueIn', { when: formatRelativeDistance(dueDate) })
  return translate('format.dueOn', { date: formatDate(dueDate) })
}

export const toDateInput = (value: string | Date | null | undefined): string => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toISOString().slice(0, 10)
}

export const toIso = (value: string): string | null => (value ? new Date(value).toISOString() : null)
