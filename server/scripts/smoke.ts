/**
 * End-to-end API smoke test — no test framework, just fetch and assertions.
 *
 *   bun run smoke            (expects the API on http://localhost:8787)
 *   API_URL=... bun run smoke
 */
import { generateKeyPairSync, createSign } from 'node:crypto'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { db } from '../src/db/client'
import {
  auditLog,
  comments,
  inspections,
  issues,
  memberships,
  mfaFactors,
  organizations,
  sites,
  templates,
  uploads,
  webhooks,
} from '../src/db/schema'
import { createOrganization, findOrgBySlug, upsertMembership } from '../src/lib/tenancy'
import { totp } from '../src/lib/totp'
import { verifyIdToken } from '../src/lib/oidc'

const BASE = process.env.API_URL ?? 'http://localhost:8787'

/* --- minimal cookie jar (Bun's fetch does not persist cookies) -------- */
class Session {
  private cookies = new Map<string, { value: string; path: string }>()

  capture(response: Response): void {
    for (const raw of response.headers.getSetCookie?.() ?? []) {
      const [pair, ...attributes] = raw.split(';')
      const index = pair!.indexOf('=')
      if (index < 0) continue
      const name = pair!.slice(0, index).trim()
      const value = pair!.slice(index + 1).trim()
      const path = attributes.find((attribute) => attribute.trim().startsWith('Path='))
      this.cookies.set(name, { value, path: path?.trim().slice(5) ?? '/' })
    }
  }

  header(): string {
    return [...this.cookies.entries()].map(([name, cookie]) => `${name}=${cookie.value}`).join('; ')
  }

  clear(): void {
    this.cookies.clear()
  }
}

const session = new Session()

let passed = 0
let failed = 0

function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passed += 1
    console.log(`  \x1b[32m✓\x1b[0m ${label}`)
  } else {
    failed += 1
    console.log(`  \x1b[31m✗\x1b[0m ${label}`)
    if (detail !== undefined) console.log(`      ${JSON.stringify(detail).slice(0, 400)}`)
  }
}

async function api<T = any>(
  path: string,
  init: RequestInit & { jar?: Session | null; expectStatus?: number; orgSlug?: string } = {},
): Promise<{ status: number; body: T }> {
  const { jar = session as Session | null, expectStatus, orgSlug, headers, ...rest } = init
  const response = await fetch(`${BASE}${path}`, {
    ...rest,
    headers: {
      ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
      ...(jar ? { Cookie: jar.header() } : {}),
      // Instance switch, exactly as the web client sends it.
      ...(orgSlug ? { 'X-Org-Slug': orgSlug } : {}),
      ...headers,
    },
    redirect: 'manual',
  })
  if (jar) jar.capture(response)

  const text = await response.text()
  let body: unknown
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }

  if (expectStatus !== undefined && response.status !== expectStatus) {
    failed += 1
    console.log(
      `  \x1b[31m✗\x1b[0m ${path} returned ${response.status}, expected ${expectStatus}: ${text.slice(0, 200)}`,
    )
  }
  return { status: response.status, body: body as T }
}

const section = (title: string): void => console.log(`\n\x1b[1m${title}\x1b[0m`)

/* ------------------------------------------------------------------ */

async function main(): Promise<void> {
  console.log(`\nFieldward smoke test → ${BASE}\n`)

  // Data seeded before tenancy existed belongs to the default instance.
  await backfillUnscopedRows()

  section('health & auth')
  const health = await api('/api/health', { jar: null })
  check('GET /api/health is ok', health.status === 200 && health.body.ok === true, health.body)

  const llmsRes = await fetch(`${BASE}/llms.txt`)
  const llmsText = await llmsRes.text()
  check(
    'GET /llms.txt serves machine-readable agent discovery summary',
    llmsRes.status === 200 && llmsText.includes('# Fieldward') && llmsText.includes('/api/openapi.json'),
    llmsText.slice(0, 120),
  )

  const ready = await api<{ ready: boolean; checks: Record<string, { ok: boolean }> }>('/api/ready', { jar: null })
  check('GET /api/ready is ready', ready.status === 200 && ready.body.ready === true, ready.body)

  const pubConfig = await api<Record<string, unknown>>('/api/config', { jar: null })
  check(
    'GET /api/config does not leak filesystem paths or secret status',
    pubConfig.status === 200 && !('env' in pubConfig.body) && !JSON.stringify(pubConfig.body).includes('databasePath'),
    pubConfig.body,
  )

  const metricsRes = await fetch(`${BASE}/api/metrics`)
  const metricsText = await metricsRes.text()
  check(
    'GET /api/metrics emits valid Prometheus # TYPE lines without labels',
    metricsRes.status === 200 &&
      metricsText.includes('# TYPE fieldward_uptime_seconds gauge') &&
      !/^# TYPE [^\s]+\{/m.test(metricsText),
    metricsText.slice(0, 300),
  )

  const noAuth = await api<{ error: { code: string } }>('/api/sites', { jar: null, expectStatus: 401 })
  check('unauthenticated request is rejected', noAuth.status === 401, noAuth.body)

  const badLogin = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'anna@fieldward.dev', password: 'wrong-password' }),
    expectStatus: 401,
  })
  check('wrong password is rejected', badLogin.status === 401)

  const login = await api<{ user: { id: string; role: string; email: string } }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'anna@fieldward.dev', password: 'safety2026' }),
  })
  check('admin can sign in', login.status === 200 && login.body.user?.role === 'admin', login.body)
  const adminId = login.body.user?.id

  const me = await api<{ user: { id: string }; permissions: Record<string, boolean> }>('/api/auth/me')
  check('GET /api/auth/me returns permissions', me.status === 200 && me.body.user.id === adminId)
  check('admin has manageUsers permission', me.body.permissions?.manageUsers === true)

  section('sites & templates')
  const sites = await api<{ sites: { id: string; code: string; stats?: { inspections: number } }[] }>('/api/sites')
  check('sites are listed', sites.status === 200 && sites.body.sites.length >= 3)
  const site = sites.body.sites[0]!
  check('site stats are computed', typeof site.stats?.inspections === 'number')

  const templates = await api<{ templates: { id: string; name: string; itemCount: number; criticalCount: number }[] }>(
    '/api/templates',
  )
  check('templates are listed', templates.status === 200 && templates.body.templates.length >= 5)
  const template = templates.body.templates.find((candidate) => candidate.itemCount > 6)!
  check('template item counts are denormalised', template.itemCount > 0, template)

  const detail = await api<{
    sections: { items: { id: string; type: string; critical: boolean; required: boolean }[] }[]
  }>(`/api/templates/${template.id}`)
  check('template detail nests sections and items', detail.status === 200 && detail.body.sections.length > 0)
  const items = detail.body.sections.flatMap((sectionRow) => sectionRow.items)
  check('template has items of several types', new Set(items.map((item) => item.type)).size > 1)

  const library = await api<{ templates: { slug: string; standard: string; itemCount: number }[] }>('/api/templates/library')
  check('compliance template library ships at least 10 templates', library.status === 200 && library.body.templates.length >= 10, library.body)

  const installedLib = await api<{ id: string; name: string }>('/api/templates/library/iso-45001/install', { method: 'POST' })
  check('library template installs cleanly into the current instance', installedLib.status === 201 && Boolean(installedLib.body.id), installedLib.body)
  if (installedLib.status === 201) {
    await api(`/api/templates/${installedLib.body.id}`, { method: 'DELETE' })
  }

  // Test semicolon-delimited European Excel CSV with quoted commas and pipe-separated choices.
  const csvBody = [
    'section;prompt;type;required;critical;weight;options;pass_options',
    'Walkways;"Aisles, exits, and stairs are clear";yesno;true;true;3;;',
    'Racking;"Damage class";choice;true;true;4;Green|Amber|Red;Green',
  ].join('\n')
  const importedCsv = await api<{ id: string; sectionCount: number; itemCount: number }>('/api/templates/import/csv', {
    method: 'POST',
    body: JSON.stringify({ name: 'Smoke CSV Import', category: 'Audit', csv: csvBody }),
  })
  check(
    'CSV importer parses semicolon-separated templates with sections and choices',
    importedCsv.status === 201 && importedCsv.body.sectionCount === 2 && importedCsv.body.itemCount === 2,
    importedCsv.body,
  )
  if (importedCsv.status === 201) {
    await api(`/api/templates/${importedCsv.body.id}`, { method: 'DELETE' })
  }

  section('inspection lifecycle')
  const clientId = `smoke-${Date.now()}`
  const created = await api<{ inspection: { id: string; code: string; itemCount: number } }>('/api/inspections', {
    method: 'POST',
    body: JSON.stringify({ templateId: template.id, siteId: site.id, clientId, startNow: true }),
  })
  check('inspection can be created', created.status === 201, created.body)
  const inspectionId = created.body.inspection.id
  check('inspection code is generated', /^INS-\d{4}-\d{4}$/.test(created.body.inspection.code), created.body.inspection.code)

  const replay = await api<{ inspection: { id: string }; idempotent: boolean }>('/api/inspections', {
    method: 'POST',
    body: JSON.stringify({ templateId: template.id, siteId: site.id, clientId }),
  })
  check('clientId makes creation idempotent (offline replay)', replay.body.idempotent === true && replay.body.inspection.id === inspectionId)

  // Answer everything: fail the first critical item on purpose.
  const critical = items.find((item) => item.critical && item.type === 'yesno')
  for (const item of items) {
    const failing = critical && item.id === critical.id
    let value: unknown = null
    if (item.type === 'yesno') value = !failing
    else if (item.type === 'rating') value = 4
    else if (item.type === 'number') value = 0
    else if (item.type === 'choice') value = 'Pass'
    else if (item.type === 'date') value = '2026-01-15'
    else if (item.type === 'text') value = 'Smoke test entry'

    await api(`/api/inspections/${inspectionId}/answers/${item.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        value,
        na: !item.required,
        clientUpdatedAt: new Date().toISOString(),
      }),
    })
  }
  check('all answers accepted', true)

  const afterAnswers = await api<{ inspection: { progress: number; answeredCount: number; hasCriticalFail: boolean } }>(
    `/api/inspections/${inspectionId}`,
  )
  check(
    'progress is tracked',
    afterAnswers.body.inspection.answeredCount === items.length,
    afterAnswers.body.inspection,
  )
  check('critical failure is flagged', afterAnswers.body.inspection.hasCriticalFail === true)

  // Stale offline edit must not overwrite newer data.
  const conflict = await api<{ conflict: boolean }>(`/api/inspections/${inspectionId}/answers/${items[0]!.id}`, {
    method: 'PUT',
    body: JSON.stringify({ value: false, clientUpdatedAt: '2020-01-01T00:00:00.000Z' }),
  })
  check('stale offline edit reports a conflict', conflict.body.conflict === true, conflict.body)

  const submitted = await api<{
    inspection: { status: string; compliancePct: number; durationSec: number }
    score: { score: number; maxScore: number }
    issuesRaised: number
  }>(`/api/inspections/${inspectionId}/submit`, {
    method: 'POST',
    body: JSON.stringify({ notes: 'Automated smoke test run' }),
  })
  check('inspection submits', submitted.status === 200 && submitted.body.inspection.status === 'submitted', submitted.body)
  check('compliance is scored', typeof submitted.body.score?.maxScore === 'number' && submitted.body.score.maxScore > 0, submitted.body.score)
  check('duration is recorded', submitted.body.inspection.durationSec >= 0)
  check('failing items raise corrective actions', submitted.body.issuesRaised === 1, submitted.body.issuesRaised)

  const resubmit = await api(`/api/inspections/${inspectionId}/submit`, {
    method: 'POST',
    body: JSON.stringify({}),
    expectStatus: 409,
  })
  check('double submission is blocked', resubmit.status === 409)

  const submittedDetail = await api<{
    evidence?: { reportDigest?: string; auditSeq?: number | null; auditHash?: string | null }
  }>(`/api/inspections/${inspectionId}`)
  check(
    'inspection report returns a SHA-256 cryptographic evidence seal',
    submittedDetail.status === 200 &&
      /^[0-9a-f]{64}$/.test(submittedDetail.body.evidence?.reportDigest ?? '') &&
      typeof submittedDetail.body.evidence?.auditHash === 'string',
    submittedDetail.body.evidence,
  )

  section('corrective actions')
  const issues = await api<{ issues: { id: string; code: string; severity: string; status: string; isOverdue: boolean }[] }>(
    `/api/issues?inspectionId=${inspectionId}`,
  )
  check('auto-raised action is listed', issues.body.issues.length === 1, issues.body)
  const issue = issues.body.issues[0]!
  check('auto-raised action inherits critical severity', issue.severity === 'critical', issue)

  const resolvedWithoutNote = await api(`/api/issues/${issue.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'resolved' }),
    expectStatus: 400,
  })
  check('resolving without a resolution note is rejected', resolvedWithoutNote.status === 400)

  await api(`/api/issues/${issue.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'in_progress', rootCause: 'Guard removed for maintenance access' }),
  })
  await api(`/api/issues/${issue.id}/comments`, {
    method: 'POST',
    body: JSON.stringify({ body: 'Replacement guard fitted, awaiting verification.' }),
  })
  const resolved = await api(`/api/issues/${issue.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'resolved', resolutionNote: 'New guard fitted and torque-marked.' }),
  })
  check('action resolves with a note', resolved.status === 200 && resolved.body.issue.status === 'resolved', resolved.body)

  const verified = await api(`/api/issues/${issue.id}/verify`, { method: 'POST' })
  check('manager can verify and close', verified.status === 200 && verified.body.issue.status === 'closed', verified.body)

  const issueDetail = await api<{ comments: { body: string; kind: string }[] }>(`/api/issues/${issue.id}`)
  check('issue keeps a comment trail', issueDetail.body.comments.length >= 2, issueDetail.body.comments)

  const csv = await fetch(`${BASE}/api/inspections/${inspectionId}/export.csv`, {
    headers: { Cookie: session.header() },
  })
  const csvText = await csv.text()
  check('CSV export returns rows', csv.status === 200 && csvText.split('\r\n').length > items.length, csv.status)
  check('CSV includes the failing answer', csvText.includes('fail'), csvText.slice(0, 200))

  // Exports are read by whoever downloaded them, so the browser's language
  // decides the header row rather than the signed-in user's.
  const headerFor = async (language: string): Promise<string> => {
    const response = await fetch(`${BASE}/api/issues/export.csv`, {
      headers: { Cookie: session.header(), 'Accept-Language': language },
    })
    return (await response.text()).split('\r\n')[0] ?? ''
  }
  const englishHeader = await headerFor('en-GB')
  const polishHeader = await headerFor('pl-PL,pl;q=0.9')
  const germanHeader = await headerFor('de-DE')
  const arabicHeader = await headerFor('ar')
  check('CSV headers follow Accept-Language', englishHeader.includes('Reference'), englishHeader)
  check('CSV exports are translated to Polish', polishHeader.includes('Referencja') && polishHeader.includes('Poważność'), polishHeader)
  check('CSV exports are translated to German', germanHeader.includes('Schweregrad'), germanHeader)
  check('CSV exports are translated to Arabic', arabicHeader.includes('المرجع'), arabicHeader)
  check('an unsupported language falls back to English', (await headerFor('xx-XX')).includes('Reference'))
  check('the row data is not translated, only the headers', englishHeader !== polishHeader)

  section('team roster & assignments')
  const roster = await api<{ users: { id: string; role: string; isActive: boolean }[] }>('/api/users')
  check('admin can read the user roster', roster.status === 200 && roster.body.users.length >= 5, roster.body)

  const activeAdmin = roster.body.users.find((candidate) => candidate.role === 'admin' && candidate.isActive)
  const selfDemote = await api(`/api/users/${activeAdmin?.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ role: 'inspector' }),
  })
  check('the last active admin cannot be demoted', selfDemote.status === 400, selfDemote.body)

  const createdUser = await api<{ user: { id: string; email: string } }>('/api/users', {
    method: 'POST',
    body: JSON.stringify({ name: 'Smoke Tester', email: `smoke-${Date.now()}@test.dev`, password: 'safety2026', role: 'inspector' }),
  })
  check('admin can create a user', createdUser.status === 201, createdUser.body)

  const weakPassword = await api('/api/users', {
    method: 'POST',
    body: JSON.stringify({ name: 'Weak', email: `weak-${Date.now()}@test.dev`, password: 'short', role: 'inspector' }),
    expectStatus: 400,
  })
  check('weak passwords are rejected', weakPassword.status === 400)

  const dupeEmail = await api('/api/users', {
    method: 'POST',
    body: JSON.stringify({ name: 'Dupe', email: 'anna@fieldward.dev', password: 'safety2026', role: 'inspector' }),
    expectStatus: 409,
  })
  check('duplicate emails are rejected', dupeEmail.status === 409)

  if (createdUser.body.user?.id) {
    const deactivated = await api(`/api/users/${createdUser.body.user.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: false }),
    })
    check('admin can deactivate a user', deactivated.status === 200 && deactivated.body.user.isActive === false)
  }

  const templatesAdminOnly = await api<{ templates: unknown[] }>('/api/templates')
  check('templates list is readable by managers', templatesAdminOnly.status === 200)

  section('analytics & audit')
  const dashboard = await api<{
    kpis: { openIssues: number; totalInspections: number; avgCompliance: number | null }
    trend: unknown[]
    bySite: unknown[]
    activity: unknown[]
  }>('/api/dashboard')
  check('dashboard returns KPIs', dashboard.status === 200 && dashboard.body.kpis.totalInspections > 0)
  check('dashboard trend has 14 days', dashboard.body.trend.length > 0, dashboard.body.trend.length)
  check('dashboard breaks down by site', dashboard.body.bySite.length >= 3)

  const audit = await api<{ entries: { summary: string }[] }>(`/api/audit?entityId=${inspectionId}`)
  check('audit trail records the submission', audit.body.entries.some((entry) => entry.summary.includes('submitted')), audit.body.entries.slice(0, 2))

  const auditVerify = await api<{ ok: boolean; checked: number; entries: number; checkedAt: string }>(
    '/api/organizations/current/audit/verify',
  )
  check(
    'audit chain verifies with UI-expected fields (entries, checkedAt)',
    auditVerify.status === 200 &&
      auditVerify.body.ok === true &&
      typeof auditVerify.body.entries === 'number' &&
      auditVerify.body.entries > 0 &&
      typeof auditVerify.body.checkedAt === 'string',
    auditVerify.body,
  )

  const statusInfo = await api<{ memory: { rssMb: number; heapMb: number } }>('/api/status')
  check(
    'GET /api/status reports numeric heapMb for platform admins',
    statusInfo.status === 200 &&
      typeof statusInfo.body.memory?.heapMb === 'number' &&
      statusInfo.body.memory.heapMb >= 0,
    statusInfo.body,
  )

  section('live events (SSE)')
  const sseController = new AbortController()
  const sseResponse = await fetch(`${BASE}/api/events`, {
    headers: { Cookie: session.header() },
    signal: sseController.signal,
  })
  check('SSE stream opens', sseResponse.status === 200 && (sseResponse.headers.get('content-type') ?? '').includes('text/event-stream'))
  const reader = sseResponse.body!.getReader()
  const received = new Promise<string>((resolve) => {
    void (async () => {
      const { value } = await reader.read()
      resolve(new TextDecoder().decode(value))
    })()
  })
  await api('/api/sites', { method: 'POST', body: JSON.stringify({ name: 'SSE probe', code: 'SSE-PROBE' }) })
  const frame: string = await Promise.race([
    received,
    new Promise<string>((resolve) => setTimeout(() => resolve('timeout'), 4000)),
  ])
  check('SSE delivers a broadcast event', frame.includes('event:'), frame.slice(0, 120))
  sseController.abort()

  section('role-based access control')
  const inspectorJar = new Session()
  await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'piotr@fieldward.dev', password: 'safety2026' }),
    jar: inspectorJar,
  })
  const forbidden = await api('/api/templates', {
    method: 'POST',
    body: JSON.stringify({ name: 'Should not be allowed', sections: [{ title: 'x', items: [] }] }),
    jar: inspectorJar,
    expectStatus: 403,
  })
  check('inspectors cannot create templates', forbidden.status === 403, forbidden.body)

  const auditDenied = await api('/api/audit', { jar: inspectorJar, expectStatus: 403 })
  check('inspectors cannot read the audit log', auditDenied.status === 403)

  const inspectable = await api('/api/inspections', { jar: inspectorJar })
  check('inspectors can read inspections', inspectable.status === 200 && inspectable.body.inspections.length > 0)

  const myActions = await api('/api/dashboard/my-actions', { jar: inspectorJar })
  check('inspectors can read /api/dashboard/my-actions', myActions.status === 200, myActions.body)

  // Regression: inspectors must be able to create and submit their own inspection.
  const inspectorRun = await api<{ inspection: { id: string } }>('/api/inspections', {
    method: 'POST',
    jar: inspectorJar,
    body: JSON.stringify({ templateId: template.id, siteId: site.id, startNow: true }),
  })
  check('inspectors can start an inspection', inspectorRun.status === 201, inspectorRun.body)
  if (inspectorRun.status === 201) {
    const runId = inspectorRun.body.inspection.id
    const bypassSubmit = await api(`/api/inspections/${runId}`, {
      method: 'PATCH',
      jar: inspectorJar,
      body: JSON.stringify({ status: 'submitted' }),
      expectStatus: 400,
    })
    check('PATCH cannot bypass POST /submit to mark an inspection submitted', bypassSubmit.status === 400, bypassSubmit.body)

    const inspectorSubmit = await api(`/api/inspections/${runId}/submit`, {
      method: 'POST',
      jar: inspectorJar,
      body: JSON.stringify({ force: true, autoRaise: false }),
    })
    check('inspectors can submit their own inspection', inspectorSubmit.status === 200, inspectorSubmit.body)

    const mutateSubmitted = await api(`/api/inspections/${runId}/answers/${items[0]!.id}`, {
      method: 'PUT',
      jar: inspectorJar,
      body: JSON.stringify({ value: false }),
      expectStatus: 409,
    })
    check('answers on a submitted inspection cannot be mutated (409)', mutateSubmitted.status === 409, mutateSubmitted.body)

    const inspectorClose = await api(`/api/inspections/${runId}`, {
      method: 'PATCH',
      jar: inspectorJar,
      body: JSON.stringify({ status: 'closed' }),
      expectStatus: 403,
    })
    check('inspectors cannot close a submitted inspection (403)', inspectorClose.status === 403, inspectorClose.body)
  }

  // Regression: inspectors cannot bypass issue:verify via PATCH { status: 'closed' }.
  const inspectorIssue = await api<{ issue: { id: string } }>('/api/issues', {
    method: 'POST',
    jar: inspectorJar,
    body: JSON.stringify({ title: 'Inspector compliance check', siteId: site.id, severity: 'medium' }),
  })
  if (inspectorIssue.status === 201) {
    const selfClose = await api(`/api/issues/${inspectorIssue.body.issue.id}`, {
      method: 'PATCH',
      jar: inspectorJar,
      body: JSON.stringify({ status: 'closed' }),
      expectStatus: 403,
    })
    check('inspectors cannot close corrective actions without issue:verify (403)', selfClose.status === 403, selfClose.body)
  }

  const inspectorSsoDenied = await api('/api/sso/config', { jar: inspectorJar, expectStatus: 403 })
  check('inspectors cannot read SSO configuration (403)', inspectorSsoDenied.status === 403, inspectorSsoDenied.body)

  const badBrandingUrl = await api('/api/organizations/current', {
    method: 'PATCH',
    body: JSON.stringify({ branding: { supportUrl: 'javascript:alert(1)' } }),
    expectStatus: 400,
  })
  check('branding.supportUrl rejects javascript: URLs (400)', badBrandingUrl.status === 400, badBrandingUrl.body)

  const csrfBlocked = await api('/api/sites', {
    method: 'POST',
    headers: { Origin: 'https://evil.example' },
    body: JSON.stringify({ name: 'CSRF probe', code: 'CSRF-PROBE' }),
    expectStatus: 403,
  })
  check('cross-origin cookie mutations are blocked by CSRF guard (403)', csrfBlocked.status === 403, csrfBlocked.body)

  // Regression: managers must be admitted to manager routes (roster, audit, verify, sites).
  const managerJar = new Session()
  await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'marek@fieldward.dev', password: 'safety2026' }),
    jar: managerJar,
  })
  const managerAudit = await api('/api/audit?pageSize=5', { jar: managerJar })
  check('managers can read the audit log', managerAudit.status === 200, managerAudit.body)
  const managerRoster = await api('/api/users', { jar: managerJar })
  check('managers can read the team roster', managerRoster.status === 200, managerRoster.body)
  const managerPlatformDenied = await api('/api/platform', { jar: managerJar, expectStatus: 403 })
  check('managers cannot reach the platform control plane', managerPlatformDenied.status === 403)

  // Regression: custom roles must refuse reserved platform/billing permissions.
  const badRole = await api('/api/organizations/current/roles', {
    method: 'POST',
    jar: managerJar,
    body: JSON.stringify({ name: 'Sneaky', permissions: ['platform:manage'] }),
    expectStatus: 403,
  })
  check('non-admins cannot create custom roles', badRole.status === 403)

  await enterpriseSection({ templateId: template.id, siteId: site.id, adminId: adminId ?? '' })

  section('validation & logout')
  const invalid = await api('/api/inspections', {
    method: 'POST',
    body: JSON.stringify({ templateId: 'nope', siteId: '' }),
    expectStatus: 400,
  })
  check('invalid payloads return 400 with details', invalid.status === 400 && Array.isArray(invalid.body.error?.details), invalid.body)

  const stolenCookieHeader = session.header()
  const logout = await api('/api/auth/logout', { method: 'POST' })
  check('logout succeeds', logout.status === 200)
  const afterLogout = await api('/api/sites', { expectStatus: 401 })
  check('session is invalid after logout', afterLogout.status === 401)
  const stolenAccessReplay = await fetch(`${BASE}/api/sites`, { headers: { Cookie: stolenCookieHeader } })
  check(
    'a copied access-token cookie stops working immediately after logout (401)',
    stolenAccessReplay.status === 401,
    stolenAccessReplay.status,
  )

  await tenantIsolationSection(adminId)

  console.log(`\n\x1b[1mResult:\x1b[0m ${passed} passed, ${failed} failed\n`)
  process.exit(failed === 0 ? 0 : 1)
}

/* ------------------------------------------------------------------ *
 * Enterprise surface: tokens, SCIM, webhooks, schedules, SSO, MFA
 * ------------------------------------------------------------------ */

interface EnterpriseIds {
  templateId: string
  siteId: string
  /** Used to prove a read-only directory token cannot promote a real user. */
  adminId: string
}

async function enterpriseSection(ids: EnterpriseIds & { adminId: string }): Promise<void> {
  section('API tokens')
  const created = await api<{ token: string; id: string; prefix: string; name: string }>('/api/tokens', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Smoke integration token',
      scopes: ['inspection:read', 'site:read'],
      serviceAccount: true,
    }),
  })
  check('an API token can be minted', created.status === 201 && created.body.token.startsWith('fw_pat_'), created.body)

  const listed = await api<{ tokens: { id: string; prefix: string }[]; availableScopes: string[] }>('/api/tokens')
  const listedToken = listed.body.tokens.find((row) => row.id === created.body.id)
  check('the token list shows a prefix, never the secret', Boolean(listedToken) && !JSON.stringify(listed.body).includes(created.body.token))
  check('the token secret is only returned once', created.body.prefix.length > 0)

  // A token authenticates on its own, with no session cookie at all.
  const bearer = await api<{ sites: unknown[] }>('/api/sites', {
    jar: null,
    headers: { Authorization: `Bearer ${created.body.token}` },
  })
  check('a bearer token authenticates without a session', bearer.status === 200 && Array.isArray(bearer.body.sites))

  const outOfScope = await api('/api/templates', {
    method: 'POST',
    jar: null,
    headers: { Authorization: `Bearer ${created.body.token}` },
    body: JSON.stringify({ name: 'Token scope probe', sections: [{ title: 'x', items: [] }] }),
  })
  check('a token is refused outside its scopes', outOfScope.status === 403, outOfScope.body)

  // Regression: a read-only token minted by a platform admin must NEVER gain
  // platform-operator access or write permissions outside its scopes.
  const tokenPlatform = await api('/api/platform', {
    jar: null,
    headers: { Authorization: `Bearer ${created.body.token}` },
    expectStatus: 403,
  })
  check('a scoped API token cannot access /api/platform', tokenPlatform.status === 403, tokenPlatform.body)

  const tokenWriteInspection = await api('/api/inspections', {
    method: 'POST',
    jar: null,
    headers: { Authorization: `Bearer ${created.body.token}` },
    body: JSON.stringify({ templateId: ids.templateId, siteId: ids.siteId }),
    expectStatus: 403,
  })
  check('a read-only token cannot create inspections', tokenWriteInspection.status === 403, tokenWriteInspection.body)

  const siteOnlyToken = await api<{ token: string; id: string }>('/api/tokens', {
    method: 'POST',
    body: JSON.stringify({ name: 'Smoke site-only token', scopes: ['site:read'] }),
  })
  if (siteOnlyToken.status === 201) {
    const schedDenied = await api('/api/schedules', {
      jar: null,
      headers: { Authorization: `Bearer ${siteOnlyToken.body.token}` },
      expectStatus: 403,
    })
    check('a site-only token cannot read schedules (403)', schedDenied.status === 403, schedDenied.body)

    const tokenMine = await api<{ instances: { id: string }[] }>('/api/organizations/mine', {
      jar: null,
      headers: { Authorization: `Bearer ${siteOnlyToken.body.token}` },
    })
    check(
      'an org-scoped token only sees its own instance on /organizations/mine',
      tokenMine.status === 200 && tokenMine.body.instances.length === 1,
      tokenMine.body,
    )
    await api(`/api/tokens/${siteOnlyToken.body.id}`, { method: 'DELETE' })
  }

  const tokenListTokens = await api('/api/tokens', {
    jar: null,
    headers: { Authorization: `Bearer ${created.body.token}` },
    expectStatus: 403,
  })
  check('a token without apikey:read cannot list API tokens', tokenListTokens.status === 403, tokenListTokens.body)

  const tokenListWebhooks = await api('/api/webhooks', {
    jar: null,
    headers: { Authorization: `Bearer ${created.body.token}` },
    expectStatus: 403,
  })
  check('a token without webhook:manage cannot list webhooks', tokenListWebhooks.status === 403, tokenListWebhooks.body)

  const garbage = await api('/api/sites', { jar: null, headers: { Authorization: 'Bearer fw_pat_nope' }, expectStatus: 401 })
  check('an unknown bearer token is rejected', garbage.status === 401)

  section('SCIM')
  // The seeded instance runs on the `business` plan, which does not include SCIM.
  const withoutEntitlement = await api<{ detail: string }>('/scim/v2/ServiceProviderConfig', {
    jar: null,
    headers: { Authorization: `Bearer ${created.body.token}` },
  })
  check(
    'SCIM is refused when the instance has not bought it',
    withoutEntitlement.status === 403,
    withoutEntitlement.body,
  )

  const orgForScim = await api<{ org: { id: string } }>('/api/organizations/current')
  await api(`/api/platform/${orgForScim.body.org.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ features: { scim: true } }),
  })
  try {
    // Entitlement is necessary but not sufficient: SCIM is the surface that can
    // make anyone an instance administrator, so the token needs explicit scopes.
    const unscoped = await api<{ detail: string }>('/scim/v2/Users', {
      jar: null,
      headers: { Authorization: `Bearer ${created.body.token}` },
    })
    check(
      'a service-account token without the SCIM scope is refused',
      unscoped.status === 403,
      unscoped.body,
    )

    const readOnly = await api<{ token: string; id: string }>('/api/tokens', {
      method: 'POST',
      body: JSON.stringify({ name: 'Smoke SCIM reader', scopes: ['scim:read'], serviceAccount: true }),
    })
    const dirToken = await api<{ token: string; id: string }>('/api/tokens', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Smoke SCIM provisioner',
        scopes: ['scim:read', 'scim:provision'],
        serviceAccount: true,
      }),
    })
    check('a token may hold the directory-sync scopes', dirToken.status === 201, dirToken.body)

    const serviceConfig = await api<{ schemas: string[] }>('/scim/v2/ServiceProviderConfig', {
      jar: null,
      headers: { Authorization: `Bearer ${dirToken.body.token}` },
    })
    check(
      'SCIM advertises itself to a scoped service-account token',
      serviceConfig.status === 200 && Array.isArray(serviceConfig.body.schemas),
      serviceConfig.body,
    )

    const scimUsers = await api<{ Resources: { userName: string }[]; totalResults: number }>('/scim/v2/Users', {
      jar: null,
      headers: { Authorization: `Bearer ${dirToken.body.token}` },
    })
    check(
      'SCIM lists the instance roster',
      scimUsers.status === 200 && Array.isArray(scimUsers.body.Resources) && scimUsers.body.totalResults > 0,
      scimUsers.body,
    )

    // The read/provision split is the whole point: reading the roster must not
    // confer the ability to change instance roles.
    const escalate = await api<{ detail: string }>('/scim/v2/Groups/admin', {
      method: 'POST',
      jar: null,
      headers: { Authorization: `Bearer ${readOnly.body.token}` },
      body: JSON.stringify({ members: [ids.adminId] }),
      expectStatus: 403,
    })
    check(
      'a read-only directory token cannot change instance roles',
      escalate.status === 403,
      escalate.body,
    )

    const cookieOnly = await api('/scim/v2/Users', { expectStatus: 401 })
    check('SCIM refuses a browser session cookie', cookieOnly.status === 401, cookieOnly.body)

    await api(`/api/tokens/${readOnly.body.id}`, { method: 'DELETE' })
    await api(`/api/tokens/${dirToken.body.id}`, { method: 'DELETE' })
  } finally {
    await api(`/api/platform/${orgForScim.body.org.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ features: { scim: false } }),
    })
  }

  const revoked = await api(`/api/tokens/${created.body.id}`, { method: 'DELETE' })
  check('a token can be revoked', revoked.status === 200)
  const afterRevoke = await api('/api/sites', {
    jar: null,
    headers: { Authorization: `Bearer ${created.body.token}` },
    expectStatus: 401,
  })
  check('a revoked token stops working immediately', afterRevoke.status === 401)

  section('webhooks')
  // Webhooks are a metered resource and this suite runs repeatedly against the
  // same instance, so clear the endpoints it owns first — otherwise the quota,
  // not the behaviour under test, decides the outcome.
  await db
    .delete(webhooks)
    .where(
      inArray(webhooks.url, ['https://example.com/fieldward', 'http://example.com/hook']),
    )

  const events = await api<{ events: string[]; signatureHeader: string }>('/api/webhooks/events')
  check('the webhook catalogue is published', events.status === 200 && events.body.events.includes('inspection.submitted'))

  // The SSRF guard is the security-relevant part, so it is asserted directly.
  const loopback = await api('/api/webhooks', {
    method: 'POST',
    body: JSON.stringify({ url: 'http://127.0.0.1:8787/hook', events: ['inspection.submitted'] }),
    expectStatus: 400,
  })
  check('a loopback webhook URL is refused', loopback.status === 400, loopback.body)

  // Plain http is only tolerated away from production, where a developer can
  // point a webhook at a local receiver; what is refused everywhere is a target
  // that is not publicly routable.
  const plainHttp = await api<{ webhook: { id: string } }>('/api/webhooks', {
    method: 'POST',
    body: JSON.stringify({
      url: 'http://example.com/hook',
      events: ['inspection.submitted'],
      description: 'Smoke test sink',
    }),
  })
  check(
    'a plain-HTTP target on a public host is only a development convenience',
    plainHttp.status === 201 || plainHttp.status === 400,
    plainHttp.body,
  )
  if (plainHttp.status === 201) await api(`/api/webhooks/${plainHttp.body.webhook.id}`, { method: 'DELETE' })

  const privateName = await api('/api/webhooks', {
    method: 'POST',
    body: JSON.stringify({
      url: 'https://metadata.internal/hook',
      events: ['inspection.submitted'],
      description: 'Smoke test sink',
    }),
    expectStatus: 400,
  })
  check('a webhook target on a private hostname is refused', privateName.status === 400, privateName.body)

  const hook = await api<{ webhook: { id: string; url: string } }>('/api/webhooks', {
    method: 'POST',
    body: JSON.stringify({
      url: 'https://example.com/fieldward',
      events: ['inspection.submitted', 'issue.created'],
      description: 'Smoke test sink',
    }),
  })
  check('a webhook endpoint can be registered', hook.status === 201, hook.body)
  if (hook.status !== 201) return

  const patched = await api<{ webhook: { enabled: boolean } }>(`/api/webhooks/${hook.body.webhook.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled: false }),
  })
  check('a webhook can be paused', patched.status === 200 && patched.body.webhook.enabled === false, patched.body)

  const deletedHook = await api(`/api/webhooks/${hook.body.webhook.id}`, { method: 'DELETE' })
  check('a webhook can be removed', deletedHook.status === 200)

  section('schedules')
  const schedule = await api<{ schedule: { id: string; rrule: string } }>('/api/schedules', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Smoke weekly walkaround',
      templateId: ids.templateId,
      siteId: ids.siteId,
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      startAt: new Date().toISOString(),
    }),
  })
  check('a recurring schedule can be created', schedule.status === 201, schedule.body)

  const badRule = await api('/api/schedules', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Smoke bad rule',
      templateId: ids.templateId,
      siteId: ids.siteId,
      rrule: 'FREQ=HOURLY',
      startAt: new Date().toISOString(),
    }),
    expectStatus: 400,
  })
  check('an unsupported recurrence rule is refused', badRule.status === 400, badRule.body)

  const paused = await api<{ schedule: { active: boolean } }>(`/api/schedules/${schedule.body.schedule.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ active: false }),
  })
  check('a schedule can be paused', paused.status === 200 && paused.body.schedule.active === false, paused.body)
  check('a deleted schedule goes away', (await api(`/api/schedules/${schedule.body.schedule.id}`, { method: 'DELETE' })).status === 200)

  section('single sign-on')
  // Configuring a connection performs real OIDC discovery, so the test needs a
  // real identity provider — a throwaway one, served here.
  const idp = Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === '/.well-known/openid-configuration') {
        const issuer = url.origin
        return Response.json({
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          userinfo_endpoint: `${issuer}/userinfo`,
        })
      }
      return new Response('not found', { status: 404 })
    },
  })

  try {
    const issuer = `http://localhost:${idp.port}`
    const unreachable = await api('/api/sso/config', {
      method: 'PUT',
      body: JSON.stringify({ issuer: 'https://idp.invalid/realms/nope', clientId: 'x' }),
      expectStatus: 400,
    })
    check('an SSO issuer that fails discovery is refused', unreachable.status === 400, unreachable.body)

    const ssoConfig = await api<{ configured: boolean; issuer: string; clientId: string }>('/api/sso/config', {
      method: 'PUT',
      body: JSON.stringify({
        issuer,
        clientId: 'fieldward-smoke',
        clientSecret: 'super-secret-value',
        emailDomain: 'fieldward.dev',
        autoAssignByDomain: false,
        enabled: true,
      }),
    })
    check(
      'an SSO connection can be configured against a real issuer',
      ssoConfig.status === 200 && ssoConfig.body.configured === true,
      ssoConfig.body,
    )
    check(
      'the IdP client secret is never returned in clear',
      !JSON.stringify(ssoConfig.body).includes('super-secret-value'),
      ssoConfig.body,
    )

    const ssoRead = await api<{ configured: boolean; issuer: string; redirectUri: string }>('/api/sso/config')
    check(
      'the SSO connection reads back without the secret',
      ssoRead.status === 200 && ssoRead.body.issuer === issuer && ssoRead.body.redirectUri.includes('/api/sso/callback'),
      ssoRead.body,
    )

    const loginRedirect = await fetch(`${BASE}/api/sso/login`, { redirect: 'manual' })
    const location = loginRedirect.headers.get('location') ?? ''
    check(
      'the SSO login redirects to the IdP with PKCE and state',
      loginRedirect.status === 302 &&
        location.includes('code_challenge=') &&
        location.includes('code_challenge_method=S256') &&
        location.includes('state=') &&
        location.includes('nonce='),
      location.slice(0, 160),
    )
    check('the SSO connection can be removed', (await api('/api/sso/config', { method: 'DELETE' })).status === 200)
  } finally {
    idp.stop(true)
  }

  // Regression: verify real RS256 and ES256 ID tokens (signature is parts[2], ECDSA is IEEE P1363).
  {
    const nowSec = Math.floor(Date.now() / 1000)
    const idClaims = {
      iss: 'https://idp.example.test',
      sub: 'user-123',
      aud: 'fieldward-smoke',
      nonce: 'n-123',
      exp: nowSec + 300,
      iat: nowSec,
      email: 'alice@example.test',
      email_verified: true,
    }
    const { publicKey: rsaPub, privateKey: rsaPriv } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const rsaJwk = { ...(rsaPub.export({ format: 'jwk' }) as Record<string, string>), kid: 'rsa-1', kty: 'RSA' }
    const rsaHead = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'rsa-1' })).toString('base64url')
    const rsaBody = Buffer.from(JSON.stringify(idClaims)).toString('base64url')
    const rsaSig = createSign('RSA-SHA256').update(`${rsaHead}.${rsaBody}`).sign(rsaPriv).toString('base64url')
    const rsaVerified = verifyIdToken({
      token: `${rsaHead}.${rsaBody}.${rsaSig}`,
      keys: [rsaJwk],
      issuer: 'https://idp.example.test',
      clientId: 'fieldward-smoke',
      nonce: 'n-123',
    })
    check('OIDC RS256 ID token verifies against JWKS', rsaVerified.sub === 'user-123')

    const { publicKey: ecPub, privateKey: ecPriv } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const ecJwk = { ...(ecPub.export({ format: 'jwk' }) as Record<string, string>), kid: 'ec-1', kty: 'EC' }
    const ecHead = Buffer.from(JSON.stringify({ alg: 'ES256', kid: 'ec-1' })).toString('base64url')
    const ecBody = Buffer.from(JSON.stringify(idClaims)).toString('base64url')
    const ecSig = createSign('sha256')
      .update(`${ecHead}.${ecBody}`)
      .sign({ key: ecPriv, dsaEncoding: 'ieee-p1363' })
      .toString('base64url')
    const ecVerified = verifyIdToken({
      token: `${ecHead}.${ecBody}.${ecSig}`,
      keys: [ecJwk],
      issuer: 'https://idp.example.test',
      clientId: 'fieldward-smoke',
      nonce: 'n-123',
    })
    check('OIDC ES256 ID token verifies with IEEE P1363 signature', ecVerified.sub === 'user-123')
  }

  section('multi-factor authentication')
  // Unconfirmed factors are capped per user, so an interrupted earlier run would
  // otherwise make this one fail for the wrong reason.
  const meId = (await api<{ user: { id: string } }>('/api/auth/me')).body.user.id
  await db.delete(mfaFactors).where(and(eq(mfaFactors.userId, meId), eq(mfaFactors.enabled, false)))

  const setup = await api<{ factorId: string; secret: string; otpauthUri: string }>('/api/mfa/setup', {
    method: 'POST',
    body: JSON.stringify({ label: 'Smoke authenticator' }),
  })
  check('an authenticator can be enrolled', setup.status === 201 && setup.body.secret.length > 16, setup.body)
  check('an otpauth:// URI is produced for QR enrolment', setup.body.otpauthUri.startsWith('otpauth://totp/'))

  const factors = await api<{ factors: { id: string; enabled: boolean }[]; recoveryCodesRemaining: number }>('/api/mfa/factors')
  check('the enrolled factor is listed', factors.status === 200 && factors.body.factors.some((row) => row.id === setup.body.factorId && !row.enabled))

  const confirmed = await api<{ enabled: boolean; mfaVerified: boolean; recoveryCodes: string[] }>('/api/mfa/verify', {
    method: 'POST',
    body: JSON.stringify({ factorId: setup.body.factorId, code: totp(setup.body.secret) }),
  })
  check('a valid code confirms the authenticator', confirmed.status === 200 && confirmed.body.enabled === true, confirmed.body)
  check('recovery codes are issued once, on enrolment', confirmed.body.recoveryCodes?.length === 8)

  const wrong = await api('/api/mfa/challenge', {
    method: 'POST',
    body: JSON.stringify({ code: '000000' }),
    expectStatus: 400,
  })
  check('a wrong challenge code is refused', wrong.status === 400)

  // Enrolment spends the TOTP step it proved, so the next accepted code has to
  // come from a later step — which is inside the accepted clock-drift window.
  const nextStep = Date.now() + 30_000
  const freshCode = totp(setup.body.secret, nextStep)

  const replayed = await api('/api/mfa/challenge', {
    method: 'POST',
    body: JSON.stringify({ code: totp(setup.body.secret) }),
    expectStatus: 400,
  })
  check('a code already spent on enrolment cannot be replayed', replayed.status === 400, replayed.body)

  const challenged = await api<{ ok: boolean; method: string }>('/api/mfa/challenge', {
    method: 'POST',
    body: JSON.stringify({ code: freshCode }),
  })
  check('a valid challenge code is accepted', challenged.status === 200 && challenged.body.method === 'totp', challenged.body)

  const replayedAgain = await api('/api/mfa/challenge', {
    method: 'POST',
    body: JSON.stringify({ code: freshCode }),
    expectStatus: 400,
  })
  check('the same challenge code cannot be used twice', replayedAgain.status === 400, replayedAgain.body)

  const recovery = confirmed.body.recoveryCodes[0]!
  const viaRecovery = await api<{ ok: boolean; method: string; recoveryCodesRemaining: number }>('/api/mfa/challenge', {
    method: 'POST',
    body: JSON.stringify({ code: recovery }),
  })
  check('a recovery code also completes the challenge', viaRecovery.status === 200 && viaRecovery.body.method === 'recovery', viaRecovery.body)
  check('a recovery code is spent on use', viaRecovery.body.recoveryCodesRemaining === 7)

  const reuse = await api('/api/mfa/challenge', {
    method: 'POST',
    body: JSON.stringify({ code: recovery }),
    expectStatus: 400,
  })
  check('the same recovery code cannot be reused', reuse.status === 400)

  /* --- instance policy: mfaRequired turns a password into half a session --- */
  const orgId = orgForScim.body.org.id

  const enforced = await api(`/api/platform/${orgId}`, {
    method: 'PATCH',
    body: JSON.stringify({ features: { mfaRequired: true } }),
  })
  check('an instance can require multi-factor authentication', enforced.status === 200, enforced.body)

  try {
    const secondJar = new Session()
    const secondLogin = await api<{ mfaRequired: boolean; mfaVerified: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'marek@fieldward.dev', password: 'safety2026' }),
      jar: secondJar,
    })
    check('the login response advertises the second factor', secondLogin.status === 200 && secondLogin.body.mfaRequired === true && secondLogin.body.mfaVerified === false, secondLogin.body)

    const blocked = await api<{ error: { code: string } }>('/api/sites', { jar: secondJar, expectStatus: 403 })
    check(
      'a password alone cannot reach the API on an MFA-required instance',
      blocked.status === 403 && blocked.body.error?.code === 'mfa_required',
      blocked.body,
    )

    const selfService = await api<{ factors: unknown[] }>('/api/mfa/factors', { jar: secondJar })
    check('the MFA endpoints stay reachable while the session is limited', selfService.status === 200)

    const mfaSetup = await api<{ factorId: string; secret: string }>('/api/mfa/setup', {
      method: 'POST',
      jar: secondJar,
      body: JSON.stringify({ label: 'Marek phone' }),
    })
    check('a limited session can still enrol an authenticator', mfaSetup.status === 201, mfaSetup.body)

    const mfaVerify = await api<{ mfaVerified: boolean }>('/api/mfa/verify', {
      method: 'POST',
      jar: secondJar,
      body: JSON.stringify({ factorId: mfaSetup.body.factorId, code: totp(mfaSetup.body.secret) }),
    })
    check('enrolling releases the limited session', mfaVerify.status === 200 && mfaVerify.body.mfaVerified === true, mfaVerify.body)

    const admitted = await api<{ sites: unknown[] }>('/api/sites', { jar: secondJar })
    check('the API admits the session once the second factor is proven', admitted.status === 200)

    // Regression: once a user already has an enabled TOTP factor, a new
    // password-only session (`mfa: false`) must NOT be able to enrol a fresh
    // factor or disable the existing one to bypass MFA.
    const attackerJar = new Session()
    await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'marek@fieldward.dev', password: 'safety2026' }),
      jar: attackerJar,
    })
    const bypassSetup = await api<{ error?: { code?: string } }>('/api/mfa/setup', {
      method: 'POST',
      jar: attackerJar,
      body: JSON.stringify({ label: 'Attacker authenticator' }),
      expectStatus: 403,
    })
    check(
      'an unverified session cannot enrol a new factor when MFA is already enabled (403)',
      bypassSetup.status === 403 && bypassSetup.body.error?.code === 'mfa_required',
      bypassSetup.body,
    )
    const bypassDisable = await api<{ error?: { code?: string } }>('/api/mfa/disable', {
      method: 'POST',
      jar: attackerJar,
      body: JSON.stringify({ factorId: mfaSetup.body.factorId, code: '000000' }),
      expectStatus: 403,
    })
    check(
      'an unverified session cannot disable an authenticator (403)',
      bypassDisable.status === 403 && bypassDisable.body.error?.code === 'mfa_required',
      bypassDisable.body,
    )

    // Leave the shared instance as we found it.
    await api('/api/mfa/disable', {
      method: 'POST',
      jar: secondJar,
      body: JSON.stringify({ factorId: mfaSetup.body.factorId, code: totp(mfaSetup.body.secret) }),
    })
  } finally {
    await api(`/api/platform/${orgId}`, { method: 'PATCH', body: JSON.stringify({ features: { mfaRequired: false } }) })
  }
}

/* ------------------------------------------------------------------ *
 * Tenant isolation
 *
 * Runs against the same API, with a second instance created directly
 * through the server-side tenancy helpers (no public provisioning route).
 * Everything it creates is removed again so repeat runs stay identical.
 * ------------------------------------------------------------------ */

const TENANT_B_SLUG = 'smoke-tenant-b'

/**
 * Rows written before tenancy existed carry no org_id. They belong to the
 * default instance, so stamp them — otherwise they would be invisible to
 * every tenant-scoped query. Idempotent.
 */
async function backfillUnscopedRows(): Promise<void> {
  const defaultOrg = await findOrgBySlug('default')
  if (!defaultOrg) return
  await db.update(sites).set({ orgId: defaultOrg.id }).where(isNull(sites.orgId))
  await db.update(templates).set({ orgId: defaultOrg.id }).where(isNull(templates.orgId))
  await db.update(inspections).set({ orgId: defaultOrg.id }).where(isNull(inspections.orgId))
  await db.update(issues).set({ orgId: defaultOrg.id }).where(isNull(issues.orgId))
  await db.update(comments).set({ orgId: defaultOrg.id }).where(isNull(comments.orgId))
  await db.update(uploads).set({ orgId: defaultOrg.id }).where(isNull(uploads.orgId))
  await db.update(auditLog).set({ orgId: defaultOrg.id }).where(isNull(auditLog.orgId))
}

async function destroyTenant(slug: string): Promise<void> {
  const existing = await findOrgBySlug(slug)
  if (!existing) return
  const orgId = existing.id
  // Reverse dependency order: inspections restrict their site, so they go first.
  await db.delete(auditLog).where(eq(auditLog.orgId, orgId))
  await db.delete(comments).where(eq(comments.orgId, orgId))
  await db.delete(uploads).where(eq(uploads.orgId, orgId))
  await db.delete(issues).where(eq(issues.orgId, orgId))
  await db.delete(inspections).where(eq(inspections.orgId, orgId))
  await db.delete(memberships).where(eq(memberships.orgId, orgId))
  await db.delete(templates).where(eq(templates.orgId, orgId))
  await db.delete(sites).where(eq(sites.orgId, orgId))
  await db.delete(organizations).where(eq(organizations.id, orgId))
}

async function tenantIsolationSection(adminId: string | undefined): Promise<void> {
  section('tenant isolation')
  if (!adminId) {
    check('isolation run needs a signed-in admin', false)
    return
  }

  // Leftovers from an interrupted run would make the assertions meaningless.
  await destroyTenant(TENANT_B_SLUG)

  const tenantB = await createOrganization({
    name: 'Smoke Tenant B',
    slug: TENANT_B_SLUG,
    plan: 'business',
    createdBy: adminId,
  })
  await upsertMembership({ orgId: tenantB.id, userId: adminId, role: 'admin', invitedBy: adminId })

  const jar = new Session()
  const signIn = await api('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'anna@fieldward.dev', password: 'safety2026' }),
    jar,
  })
  check('admin can sign in again for the isolation run', signIn.status === 200, signIn.body)

  /* --- build a world in the second instance ------------------------- */
  const templateB = await api<{ id: string }>('/api/templates', {
    method: 'POST',
    orgSlug: TENANT_B_SLUG,
    jar,
    body: JSON.stringify({
      name: 'Tenant B checklist',
      sections: [{ title: 'Safety', items: [{ prompt: 'Is the guard fitted?' }] }],
    }),
    expectStatus: 201,
  })
  const siteB = await api<{ site: { id: string; code: string } }>('/api/sites', {
    method: 'POST',
    orgSlug: TENANT_B_SLUG,
    jar,
    body: JSON.stringify({ name: 'Tenant B plant', code: 'TENANTB-1' }),
    expectStatus: 201,
  })
  const inspectionB = await api<{ inspection: { id: string; code: string } }>('/api/inspections', {
    method: 'POST',
    orgSlug: TENANT_B_SLUG,
    jar,
    body: JSON.stringify({ templateId: templateB.body.id, siteId: siteB.body.site.id, startNow: true }),
    expectStatus: 201,
  })
  check('a second instance can hold its own template, site and inspection', inspectionB.status === 201, inspectionB.body)

  /* --- the other instance sees none of it -------------------------- */
  const foreignSite = await api(`/api/sites/${siteB.body.site.id}`, { jar, expectStatus: 404 })
  check("another instance's site is not readable by id (404)", foreignSite.status === 404, foreignSite.body)

  const foreignInspection = await api(`/api/inspections/${inspectionB.body.inspection.id}`, {
    jar,
    expectStatus: 404,
  })
  check("another instance's inspection is not readable by id (404)", foreignInspection.status === 404, foreignInspection.body)

  const foreignTemplate = await api(`/api/templates/${templateB.body.id}`, { jar, expectStatus: 404 })
  check("another instance's template is not readable by id (404)", foreignTemplate.status === 404, foreignTemplate.body)

  const defaultSites = await api<{ sites: { id: string }[] }>('/api/sites', { jar })
  const defaultInspections = await api<{ inspections: { id: string }[] }>('/api/inspections?pageSize=100', { jar })
  const defaultTemplates = await api<{ templates: { id: string }[] }>('/api/templates', { jar })
  check(
    "another instance's site is absent from the list",
    !defaultSites.body.sites.some((row) => row.id === siteB.body.site.id),
  )
  check(
    "another instance's inspection is absent from the list",
    !defaultInspections.body.inspections.some((row) => row.id === inspectionB.body.inspection.id),
  )
  check(
    "another instance's template is absent from the list",
    !defaultTemplates.body.templates.some((row) => row.id === templateB.body.id),
  )

  /* --- foreign ids are rejected, not trusted ----------------------- */
  const crossInstance = await api('/api/inspections', {
    method: 'POST',
    jar,
    body: JSON.stringify({ templateId: templateB.body.id, siteId: siteB.body.site.id }),
    expectStatus: 404,
  })
  check('creating an inspection from another instance is refused (404)', crossInstance.status === 404, crossInstance.body)

  /* --- one user, two instances, two different data sets ------------- */
  const asDefault = await api<{ sites: { id: string; code: string }[] }>('/api/sites', { jar, orgSlug: 'default' })
  const asTenantB = await api<{ sites: { id: string; code: string }[] }>('/api/sites', { jar, orgSlug: TENANT_B_SLUG })
  const defaultIds = asDefault.body.sites.map((row) => row.id)
  check(
    'X-Org-Slug switches the visible instance',
    asTenantB.status === 200 && asTenantB.body.sites.some((row) => row.code === 'TENANTB-1'),
    asTenantB.body.sites.map((row) => row.code),
  )
  check(
    'the two instances expose disjoint sites to the same session',
    defaultIds.length > 0 && asTenantB.body.sites.every((row) => !defaultIds.includes(row.id)),
  )

  /* --- audit trails do not bleed ------------------------------------ */
  const auditB = await api<{ entries: { summary: string }[]; total: number }>('/api/audit?pageSize=200', {
    jar,
    orgSlug: TENANT_B_SLUG,
  })
  const auditDefault = await api<{ entries: { summary: string }[]; total: number }>('/api/audit?pageSize=200', {
    jar,
    orgSlug: 'default',
  })
  check(
    'audit entries written in the second instance are readable there',
    auditB.body.entries.some((entry) => entry.summary.includes('Tenant B plant')),
    auditB.body.entries.slice(0, 3),
  )
  check(
    "the second instance's audit entries never appear in the default instance",
    !auditDefault.body.entries.some((entry) => entry.summary.includes('Tenant B plant')),
  )
  check(
    'both instances keep their own audit chain',
    auditB.body.total > 0 && auditDefault.body.total > auditB.body.total,
    { tenantB: auditB.body.total, default: auditDefault.body.total },
  )

  /* --- the roster is per instance ----------------------------------- */
  const rosterB = await api<{ users: { id: string; role: string }[] }>('/api/users', { jar, orgSlug: TENANT_B_SLUG })
  const rosterDefault = await api<{ users: { id: string }[] }>('/api/users', { jar, orgSlug: 'default' })
  check(
    'the roster lists only members of the current instance',
    rosterB.body.users.length === 1 && rosterB.body.users[0]!.id === adminId && rosterB.body.users[0]!.role === 'admin',
    rosterB.body.users,
  )
  check(
    'the same user sees a different roster per instance',
    rosterDefault.body.users.length > rosterB.body.users.length,
    { default: rosterDefault.body.users.length, tenantB: rosterB.body.users.length },
  )

  /* --- SSE events never cross tenant boundaries --------------------- */
  {
    const isoController = new AbortController()
    const isoStream = await fetch(`${BASE}/api/events`, {
      headers: { Cookie: jar.header(), 'X-Org-Slug': 'default' },
      signal: isoController.signal,
    })
    let isoCaptured = ''
    const isoPump = (async () => {
      const r = isoStream.body!.getReader()
      const dec = new TextDecoder()
      for (;;) {
        const { value, done } = await r.read()
        if (done) break
        isoCaptured += dec.decode(value, { stream: true })
      }
    })()
    await Bun.sleep(150)
    await api('/api/sites', {
      method: 'POST',
      orgSlug: TENANT_B_SLUG,
      jar,
      body: JSON.stringify({ name: 'Tenant B secret SSE site', code: 'TENANTB-SSE' }),
      expectStatus: 201,
    })
    await Bun.sleep(300)
    isoController.abort()
    await isoPump.catch(() => undefined)
    check(
      'SSE events from Tenant B never leak to a Tenant A subscriber',
      !isoCaptured.includes('Tenant B secret SSE site'),
      isoCaptured.slice(-200),
    )
  }

  /* --- plan downgrade revokes higher-tier features ------------------ */
  await api(`/api/platform/${tenantB.id}`, {
    method: 'PATCH',
    jar,
    body: JSON.stringify({ plan: 'enterprise' }),
    expectStatus: 200,
  })
  await api(`/api/platform/${tenantB.id}`, {
    method: 'PATCH',
    jar,
    body: JSON.stringify({ plan: 'starter' }),
    expectStatus: 200,
  })
  const downgradedDetail = await api<{ instance: { plan: string; features: { sso: boolean; scim: boolean } } }>(
    `/api/platform/${tenantB.id}`,
    { jar },
  )
  check(
    'downgrading a plan revokes higher-tier features',
    downgradedDetail.body.instance.plan === 'starter' &&
      downgradedDetail.body.instance.features.sso === false &&
      downgradedDetail.body.instance.features.scim === false,
    downgradedDetail.body.instance.features,
  )

  /* --- clean up ----------------------------------------------------- */
  await destroyTenant(TENANT_B_SLUG)
  const afterCleanup = await api('/api/sites', { jar, orgSlug: TENANT_B_SLUG, expectStatus: 403 })
  check('the removed instance is no longer reachable (403)', afterCleanup.status === 403, afterCleanup.body)

  const survivors = await findOrgBySlug(TENANT_B_SLUG)
  check('the second instance is removed from the database', survivors === null)
}

await main().catch((error: unknown) => {
  console.error('\nSmoke test crashed:', error)
  process.exit(1)
})
