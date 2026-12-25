import { Hono } from 'hono'
import { sql } from 'drizzle-orm'
import { db, pingDatabase } from '../db/client'
import { organizations, sessions, users } from '../db/schema'
import { cacheConfigured, env } from '../env'
import { queueDepth } from '../lib/queue'
import { eventBusDescription, subscriberCount } from '../lib/sse'
import { rateLimiterDescription } from '../middleware/rate-limit'
import { getPublisher } from '../lib/redis'
import { requireAuth, requirePlatformAdmin } from '../middleware/tenancy'
import { metrics } from '../lib/metrics'
import type { AppEnv } from '../types'

/**
 * Operations surface: probes for the orchestrator, Prometheus metrics for the
 * scraper, and an OpenAPI description so the API is self-documenting.
 */
const routes = new Hono<AppEnv>()

const startedAt = Date.now()

/** Liveness: is the process up? Never touches the database. */
routes.get('/health', (c) =>
  c.json({ ok: true, service: 'fieldward', version: '1.1.0', uptimeSeconds: Math.round(process.uptime()) }),
)

/** True when the shared cache answers, without letting a failure escape. */
const redisReachable = async (): Promise<boolean> => {
  const redis = getPublisher(env.redisUrl)
  return redis ? redis.ping() : false
}

/** Readiness: can we serve traffic? Checks the database and reports the queue. */
routes.get('/ready', async (c) => {
  const checks: Record<string, { ok: boolean; detail?: string }> = {}

  try {
    await pingDatabase()
    checks.database = { ok: true, detail: env.dbDriver }
  } catch (error) {
    checks.database = { ok: false, detail: error instanceof Error ? error.message : 'unknown' }
  }

  try {
    const [row] = await db.select({ value: sql<number>`count(*)` }).from(organizations)
    checks.instances = { ok: true, detail: `${row?.value ?? 0} provisioned` }
  } catch (error) {
    checks.instances = { ok: false, detail: error instanceof Error ? error.message : 'unknown' }
  }

  // Redis is reported but never gates readiness: the API degrades to local
  // event fan-out and local rate limiting, so losing it degrades the fleet
  // rather than taking it offline.
  checks.eventBus = {
    ok: true,
    detail: cacheConfigured() ? await redisReachable().then((up) => (up ? 'redis pub/sub' : 'redis unreachable')) : 'in-process',
  }

  const ready = Object.values(checks).every((check) => check.ok)
  return c.json(
    {
      ready,
      checks,
      queue: await queueDepth().catch(() => null),
      cache: cacheConfigured() ? 'redis' : 'in-process',
      rateLimiter: rateLimiterDescription(),
      liveTransport: eventBusDescription(),
    },
    ready ? 200 : 503,
  )
})

/** Deeper operational view, behind auth. */
routes.get('/status', requireAuth, requirePlatformAdmin, async (c) => {
  const [instanceCount, userCount, sessionCount] = await Promise.all([
    db.select({ value: sql<number>`count(*)` }).from(organizations),
    db.select({ value: sql<number>`count(*)` }).from(users),
    db.select({ value: sql<number>`count(*)` }).from(sessions).where(sql`revoked_at is null`),
  ])

  return c.json({
    startedAt: new Date(startedAt).toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    memory: {
      rssMb: Math.round(process.memoryUsage.rss() / 1024 / 1024),
      heapMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
    },
    runtime: { node: process.version, engine: 'bun', env: env.nodeEnv },
    driver: env.dbDriver,
    cache: cacheConfigured() ? 'redis' : 'in-process',
    rateLimiter: rateLimiterDescription(),
    liveTransport: eventBusDescription(),
    queue: await queueDepth(),
    liveConnections: subscriberCount(),
    counts: {
      instances: instanceCount[0]?.value ?? 0,
      users: userCount[0]?.value ?? 0,
      activeSessions: sessionCount[0]?.value ?? 0,
    },
  })
})

routes.get('/metrics', (c) => {
  c.header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  return c.body(metrics())
})

export default routes

/* ------------------------------------------------------------------ *
 * OpenAPI 3.1 — hand-written for the surface that matters
 * ------------------------------------------------------------------ */

export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'Fieldward API',
    version: '1.1.0',
    description:
      'Multi-instance safety operations API. Every request is scoped to one instance, resolved from the `X-Org-Slug` header, the request hostname, or the caller’s session. Authenticate with the httpOnly session cookie, or with `Authorization: Bearer fw_pat_…` on `/api/v1`.',
    license: { name: 'MIT' },
  },
  servers: [{ url: '/api', description: 'This instance' }],
  tags: [
    { name: 'auth', description: 'Sessions, SSO, MFA' },
    { name: 'instance', description: 'Current instance, members, roles, usage' },
    { name: 'platform', description: 'Control plane (platform operators only)' },
    { name: 'inspections', description: 'Checklist runs and reports' },
    { name: 'issues', description: 'Corrective actions' },
    { name: 'integrations', description: 'Webhooks, schedules, tokens, SCIM' },
    { name: 'ops', description: 'Health, readiness, metrics' },
  ],
  components: {
    securitySchemes: {
      sessionCookie: { type: 'apiKey', in: 'cookie', name: 'fw_at' },
      bearerToken: { type: 'http', scheme: 'bearer', description: 'API token (fw_pat_…)' },
    },
    parameters: {
      orgSlug: {
        name: 'X-Org-Slug',
        in: 'header',
        required: false,
        schema: { type: 'string' },
        description: 'Selects the instance for this request. Defaults to the session’s instance.',
      },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              details: { type: 'array', items: { type: 'object' } },
              requestId: { type: 'string' },
            },
            required: ['code', 'message'],
          },
        },
      },
      Inspection: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          code: { type: 'string', examples: ['INS-2026-0042'] },
          title: { type: 'string' },
          status: { type: 'string', enum: ['draft', 'in_progress', 'submitted', 'closed'] },
          progress: { type: 'integer' },
          score: { type: ['number', 'null'] },
          maxScore: { type: ['number', 'null'] },
          compliancePct: { type: ['number', 'null'] },
          hasCriticalFail: { type: 'boolean' },
          siteId: { type: 'string' },
          templateId: { type: 'string' },
          startedAt: { type: 'string', format: 'date-time' },
          submittedAt: { type: ['string', 'null'], format: 'date-time' },
        },
        required: ['id', 'code', 'status'],
      },
      Issue: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          code: { type: 'string', examples: ['ACT-2026-0007'] },
          title: { type: 'string' },
          severity: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
          status: {
            type: 'string',
            enum: ['open', 'in_progress', 'blocked', 'resolved', 'closed', 'not_required'],
          },
          dueDate: { type: ['string', 'null'], format: 'date-time' },
          isOverdue: { type: 'boolean' },
          assigneeId: { type: ['string', 'null'] },
        },
        required: ['id', 'code', 'severity', 'status'],
      },
    },
  },
  security: [{ sessionCookie: [] }, { bearerToken: [] }],
  paths: {
    '/auth/bootstrap': {
      post: {
        tags: ['auth'],
        summary: 'Create the initial platform administrator on a fresh deployment (only when 0 users exist)',
        responses: { 201: { description: 'Administrator created and session issued' }, 409: { description: 'Already bootstrapped' } },
      },
    },
    '/auth/login': {
      post: {
        tags: ['auth'],
        summary: 'Sign in with email and password',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: { email: { type: 'string', format: 'email' }, password: { type: 'string' } },
              },
            },
          },
        },
        responses: { 200: { description: 'Session cookie issued' }, 401: { description: 'Bad credentials' } },
      },
    },
    '/auth/refresh': { post: { tags: ['auth'], summary: 'Rotate the access and refresh cookies', responses: { 200: { description: 'Rotated' } } } },
    '/auth/me': { get: { tags: ['auth'], summary: 'Current principal, permissions and instance', responses: { 200: { description: 'OK' } } } },
    '/organizations/current': { get: { tags: ['instance'], summary: 'The instance this request is scoped to', responses: { 200: { description: 'OK' } } } },
    '/organizations/mine': { get: { tags: ['instance'], summary: 'Instances the caller belongs to', responses: { 200: { description: 'OK' } } } },
    '/organizations/current/usage': { get: { tags: ['instance'], summary: 'Usage against plan limits', responses: { 200: { description: 'OK' } } } },
    '/organizations/current/members': {
      get: { tags: ['instance'], summary: 'Instance roster', responses: { 200: { description: 'OK' } } },
      post: { tags: ['instance'], summary: 'Add a member', responses: { 201: { description: 'Created' }, 409: { description: 'Seat limit reached' } } },
    },
    '/organizations/current/audit/verify': {
      get: { tags: ['instance'], summary: 'Verify the tamper-evident audit chain', responses: { 200: { description: 'OK' } } },
    },
    '/platform': {
      get: {
        tags: ['platform'],
        summary: 'Fleet overview (platform operators only)',
        parameters: [{ $ref: '#/components/parameters/orgSlug' }],
        responses: { 200: { description: 'OK' }, 403: { description: 'Not a platform operator' } },
      },
      post: { tags: ['platform'], summary: 'Provision a new instance', responses: { 201: { description: 'Provisioned' } } },
    },
    '/platform/stats': { get: { tags: ['platform'], summary: 'Fleet counters', responses: { 200: { description: 'OK' } } } },
    '/templates/library': {
      get: {
        tags: ['inspections'],
        summary: 'List curated compliance checklist templates (ISO 45001, OSHA 1910, LOTO, HACCP, EU BHP)',
        responses: { 200: { description: 'OK' } },
      },
    },
    '/templates/library/{slug}/install': {
      post: {
        tags: ['inspections'],
        summary: 'Install a compliance library template into the current instance',
        parameters: [{ name: 'slug', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 201: { description: 'Installed' }, 404: { description: 'Unknown library slug' } },
      },
    },
    '/templates/import/csv': {
      post: {
        tags: ['inspections'],
        summary: 'Import a checklist template from CSV (comma, semicolon, or tab delimited)',
        responses: { 201: { description: 'Imported' }, 400: { description: 'Invalid CSV' } },
      },
    },
    '/inspections': {
      get: {
        tags: ['inspections'],
        summary: 'List inspections',
        parameters: [
          { name: 'status', in: 'query', schema: { type: 'string' } },
          { name: 'siteId', in: 'query', schema: { type: 'string' } },
          { name: 'q', in: 'query', schema: { type: 'string' } },
          { name: 'page', in: 'query', schema: { type: 'integer' } },
        ],
        responses: { 200: { description: 'OK' } },
      },
      post: {
        tags: ['inspections'],
        summary: 'Start an inspection (idempotent on clientId)',
        responses: { 201: { description: 'Created' } },
      },
    },
    '/inspections/{id}': {
      get: {
        tags: ['inspections'],
        summary: 'Inspection detail with its frozen template snapshot',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK' }, 404: { description: 'Not found in this instance' } },
      },
    },
    '/inspections/{id}/answers/{itemId}': {
      put: {
        tags: ['inspections'],
        summary: 'Upsert one answer (last-write-wins on clientUpdatedAt)',
        responses: { 200: { description: 'Saved; conflict=true when a newer answer exists' } },
      },
    },
    '/inspections/{id}/submit': {
      post: { tags: ['inspections'], summary: 'Submit and raise corrective actions', responses: { 200: { description: 'OK' }, 400: { description: 'Required questions missing' } } },
    },
    '/issues': {
      get: { tags: ['issues'], summary: 'List corrective actions', responses: { 200: { description: 'OK' } } },
      post: { tags: ['issues'], summary: 'Raise an action', responses: { 201: { description: 'Created' } } },
    },
    '/issues/{id}/verify': {
      post: { tags: ['issues'], summary: 'Verify and close an action', responses: { 200: { description: 'OK' }, 403: { description: 'Requires issue:verify' } } },
    },
    '/webhooks': {
      get: { tags: ['integrations'], summary: 'List webhook endpoints', responses: { 200: { description: 'OK' } } },
      post: { tags: ['integrations'], summary: 'Register an endpoint (returns the signing secret once)', responses: { 201: { description: 'Created' } } },
    },
    '/schedules': {
      get: { tags: ['integrations'], summary: 'Recurring inspection schedules', responses: { 200: { description: 'OK' } } },
      post: { tags: ['integrations'], summary: 'Create a schedule', responses: { 201: { description: 'Created' } } },
    },
    '/tokens': {
      get: { tags: ['integrations'], summary: 'List API tokens', responses: { 200: { description: 'OK' } } },
      post: { tags: ['integrations'], summary: 'Mint a token (plaintext returned once)', responses: { 201: { description: 'Created' } } },
    },
    '/tokens/{id}': {
      delete: {
        tags: ['integrations'],
        summary: 'Revoke a token immediately',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Revoked' } },
      },
    },
    '/mfa/factors': {
      get: { tags: ['auth'], summary: 'Authenticators enrolled by the caller', responses: { 200: { description: 'OK' } } },
    },
    '/mfa/setup': {
      post: {
        tags: ['auth'],
        summary: 'Begin enrolment; returns the secret and an otpauth:// URI',
        responses: { 201: { description: 'Pending factor' } },
      },
    },
    '/mfa/verify': {
      post: {
        tags: ['auth'],
        summary: 'Confirm enrolment with a code; releases a limited session',
        responses: { 200: { description: 'Enabled; recovery codes returned once' } },
      },
    },
    '/mfa/challenge': {
      post: {
        tags: ['auth'],
        summary: 'Satisfy the second factor for the current session',
        description: 'Accepts a TOTP code from any confirmed authenticator, or a single-use recovery code.',
        responses: { 200: { description: 'Session promoted' }, 400: { description: 'Invalid code' }, 429: { description: 'Rate limited' } },
      },
    },
    '/mfa/disable': {
      post: { tags: ['auth'], summary: 'Remove an authenticator', responses: { 200: { description: 'Removed' } } },
    },
    '/mfa/recovery': {
      post: {
        tags: ['auth'],
        summary: 'Unauthenticated recovery: reset MFA with a recovery code',
        responses: { 200: { description: 'Reset; every session revoked' }, 401: { description: 'Invalid' } },
      },
    },
    '/sso/config': {
      get: { tags: ['auth'], summary: 'The instance SSO connection, without its secret', responses: { 200: { description: 'OK' } } },
      put: {
        tags: ['auth'],
        summary: 'Create or update the SSO connection',
        description: 'Performs live OIDC discovery, so a mistyped issuer is refused immediately.',
        responses: { 200: { description: 'Saved' }, 400: { description: 'Discovery failed' } },
      },
      delete: { tags: ['auth'], summary: 'Remove the SSO connection', responses: { 200: { description: 'Removed' } } },
    },
    '/sso/login': {
      get: {
        tags: ['auth'],
        summary: 'Redirect to the identity provider (PKCE S256, state, nonce)',
        responses: { 302: { description: 'Redirect' } },
      },
    },
    '/webhooks/events': {
      get: { tags: ['integrations'], summary: 'Subscribable event catalogue', responses: { 200: { description: 'OK' } } },
    },
    '/webhooks/{id}': {
      patch: {
        tags: ['integrations'],
        summary: 'Change or pause an endpoint',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Updated' } },
      },
      delete: {
        tags: ['integrations'],
        summary: 'Remove an endpoint',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Removed' } },
      },
    },
    '/webhooks/deliveries': {
      get: { tags: ['integrations'], summary: 'Delivery attempts, for replay and debugging', responses: { 200: { description: 'OK' } } },
    },
    '/schedules/{id}': {
      patch: {
        tags: ['integrations'],
        summary: 'Update or pause a recurring schedule',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Updated' } },
      },
      delete: {
        tags: ['integrations'],
        summary: 'Remove a schedule',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Removed' } },
      },
    },
    '/platform/{id}': {
      get: {
        tags: ['platform'],
        summary: 'Instance detail (platform operators only)',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK' }, 403: { description: 'Not a platform operator' } },
      },
      patch: {
        tags: ['platform'],
        summary: 'Change plan, limits, features or status',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Updated' } },
      },
    },
    '/platform/{id}/purge': {
      post: {
        tags: ['platform'],
        summary: 'Schedule or cancel the deletion of an instance and all its data',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Scheduled' } },
      },
    },
    '/platform/jobs/list': {
      get: { tags: ['platform'], summary: 'Background job queue across the fleet', responses: { 200: { description: 'OK' } } },
    },
    '/health': { get: { tags: ['ops'], summary: 'Liveness probe', responses: { 200: { description: 'Alive' } } } },
    '/ready': {
      get: {
        tags: ['ops'],
        summary: 'Readiness probe',
        description: 'Reports the database, the instance count, the job queue and the live-event transport.',
        responses: { 200: { description: 'Ready' }, 503: { description: 'Degraded' } },
      },
    },
    '/status': {
      get: { tags: ['ops'], summary: 'Operational detail (platform operators only)', responses: { 200: { description: 'OK' }, 403: { description: 'Not a platform operator' } } },
    },
    '/metrics': { get: { tags: ['ops'], summary: 'Prometheus metrics', responses: { 200: { description: 'text/plain' } } } },
  },
}

export const openApiRoutes = new Hono<AppEnv>()
openApiRoutes.get('/openapi.json', (c) => c.json(openApiDocument))
openApiRoutes.get('/docs', (c) =>
  c.html(
    `<!doctype html><html><head><meta charset="utf-8"><title>Fieldward API</title>
     <meta name="viewport" content="width=device-width,initial-scale=1">
     <style>body{font:15px/1.6 ui-sans-serif,system-ui;background:#070b14;color:#e8eefb;margin:0;padding:40px}main{max-width:900px;margin:auto}
     h1{font-size:24px}a{color:#38bdf8}code{background:#131e33;padding:2px 6px;border-radius:4px;font-size:13px}
     .tag{font-size:11px;text-transform:uppercase;letter-spacing:.1em;color:#8fa1c2}
     .op{border-top:1px solid #223350;padding:14px 0}.m{display:inline-block;min-width:64px;font-weight:700}
     .get{color:#34d399}.post{color:#38bdf8}.patch{color:#fbbf24}.delete{color:#fb7185}</style></head>
     <body><main>
     <h1>Fieldward API</h1>
     <p class="tag">OpenAPI ${openApiDocument.openapi}</p>
     <p>Machine-readable description: <a href="/api/openapi.json">/api/openapi.json</a></p>
     ${Object.entries(openApiDocument.paths)
       .map(
         ([path, methods]) =>
           `<div class="op"><code>${path}</code><ul>` +
           Object.entries(methods as Record<string, { summary?: string; tags?: string[] }>)
             .map(
               ([method, op]) =>
                 `<li><span class="m ${method.toLowerCase()}">${method.toUpperCase()}</span> ${op.summary ?? ''} <span class="tag">${(op.tags ?? []).join(' · ')}</span></li>`,
             )
             .join('') +
           '</ul></div>',
       )
       .join('')}
     </main></body></html>`,
  ),
)
