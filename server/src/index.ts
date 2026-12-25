import { existsSync } from 'node:fs'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { secureHeaders } from 'hono/secure-headers'
import { timing } from 'hono/timing'
import { env } from './env'
import { onError, notFound } from './middleware/error'
import { ApiError } from './lib/errors'
import { newId } from './lib/ids'
import { pruneSessions } from './lib/auth-service'
import { observeRequest } from './lib/metrics'
import { startEventBus } from './lib/sse'

import authRoutes from './routes/auth'
import organizationsRoutes from './routes/organizations'
import platformRoutes from './routes/platform'
import opsRoutes, { openApiRoutes } from './routes/ops'
import usersRoutes from './routes/users'
import sitesRoutes from './routes/sites'
import templatesRoutes from './routes/templates'
import inspectionsRoutes from './routes/inspections'
import issuesRoutes from './routes/issues'
import dashboardRoutes from './routes/dashboard'
import uploadsRoutes from './routes/uploads'
import filesRoutes from './routes/files'
import auditRoutes from './routes/audit'
import eventsRoutes from './routes/events'
import mfaRoutes from './routes/mfa'
import ssoRoutes from './routes/sso'
import tokenRoutes, { apiTokenAuth } from './routes/tokens'
import webhookRoutes from './routes/webhooks'
import scheduleRoutes from './routes/schedules'
import scimRoutes from './routes/scim'
import { checkpoint } from './db/client'
import type { AppEnv } from './types'
import type { Context } from 'hono'

export function createApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>()

  app.use('*', timing())
  app.use(
    '*',
    secureHeaders({
      // Locked down in production; the Vite dev server needs inline/eval.
      contentSecurityPolicy: env.isProd
        ? {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", 'data:', 'blob:'],
            connectSrc: ["'self'"],
            fontSrc: ["'self'", 'data:'],
            objectSrc: ["'none'"],
            frameAncestors: ["'self'"],
          }
        : undefined,
      crossOriginEmbedderPolicy: false,
    }),
  )
  // Structured access log: one JSON object per request, with a duration that
  // also feeds the Prometheus histogram.
  app.use('*', async (c, next) => {
    if (c.req.path === '/api/metrics') return next()
    const began = performance.now()
    await next()
    const seconds = (performance.now() - began) / 1000
    const requestId = c.get('requestId') ?? 'unknown'
    const user = c.get('user')
    const org = c.get('org')

    observeRequest(c.req.path, c.req.method, c.res.status, seconds)

    if (env.nodeEnv !== 'test') {
      console.log(
        JSON.stringify({
          level: c.res.status >= 500 ? 'error' : c.res.status >= 400 ? 'warn' : 'info',
          requestId,
          method: c.req.method,
          path: c.req.path,
          status: c.res.status,
          ms: Math.round(seconds * 1000),
          // A 500 with no cause is a 500 nobody can act on.
          ...(c.error instanceof Error ? { error: c.error.message } : {}),
          ...(user ? { userId: user.id } : {}),
          ...(org ? { orgId: org.id, orgSlug: org.slug } : {}),
        }),
      )
    }
  })
  app.use(
    '*',
    cors({
      origin: (origin) => (origin ? env.corsOrigins.includes(origin) ? origin : null : origin),
      credentials: true,
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Org-Slug', 'Accept-Language', 'Last-Event-ID', 'X-Request-Id'],
      exposeHeaders: ['Content-Disposition', 'X-Request-Id'],
      maxAge: 600,
    }),
  )
  app.use('*', async (c, next) => {
    c.set('requestId', c.req.header('x-request-id') ?? newId('req'))
    c.header('X-Request-Id', c.get('requestId'))
    await next()
  })

  // CSRF defence-in-depth for cookie-authenticated mutations (especially
  // multipart uploads and empty-body POSTs that bypass CORS preflight).
  // Bearer-authenticated API calls and non-browser clients (no Origin/Sec-Fetch-Site)
  // pass through untouched.
  app.use('/api/*', async (c, next) => {
    const method = c.req.method
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next()
    if (c.req.header('authorization')) return next()

    const allowedOrigins = new Set<string>([
      ...env.corsOrigins,
      ...(env.publicOrigin ? [env.publicOrigin] : []),
    ])
    const requestUrlOrigin = (() => {
      try {
        return new URL(c.req.url).origin
      } catch {
        return ''
      }
    })()
    if (requestUrlOrigin) allowedOrigins.add(requestUrlOrigin)

    const origin = c.req.header('origin')
    if (origin && !allowedOrigins.has(origin)) {
      throw new ApiError(403, 'Cross-origin request blocked', 'csrf_origin_mismatch')
    }
    const fetchSite = c.req.header('sec-fetch-site')
    if (fetchSite === 'cross-site' && (!origin || !allowedOrigins.has(origin))) {
      throw new ApiError(403, 'Cross-site request blocked', 'csrf_cross_site')
    }
    return next()
  })

  // API-token authentication runs ahead of every route: a bearer token is a
  // complete credential, while cookie sessions keep working unchanged.
  app.use('/api/*', apiTokenAuth)

  app.onError(onError)
  app.notFound(notFound)

  // Public client capability summary — never expose filesystem paths or secret state.
  app.get('/api/config', (c) =>
    c.json({ service: 'fieldward', version: '1.1.0', features: { offline: true, sse: true, qr: true } }),
  )

  // Machine-readable agent discovery file (https://llmstxt.org).
  app.get('/llms.txt', async (c) => {
    const file = Bun.file(new URL('../../llms.txt', import.meta.url).pathname)
    if (!(await file.exists())) return c.text('# Fieldward\nOpenAPI: /api/openapi.json\n', 200)
    c.header('Content-Type', 'text/plain; charset=utf-8')
    c.header('Cache-Control', 'public, max-age=3600')
    return c.body(file)
  })

  app.route('/api/auth', authRoutes)
  app.route('/api/organizations', organizationsRoutes)
  app.route('/api/platform', platformRoutes)
  app.route('/api/users', usersRoutes)
  app.route('/api/sites', sitesRoutes)
  app.route('/api/templates', templatesRoutes)
  app.route('/api/inspections', inspectionsRoutes)
  app.route('/api/issues', issuesRoutes)
  app.route('/api/dashboard', dashboardRoutes)
  app.route('/api/uploads', uploadsRoutes)
  app.route('/api/files', filesRoutes)
  app.route('/api/audit', auditRoutes)
  app.route('/api/events', eventsRoutes)
  app.route('/api/mfa', mfaRoutes)
  app.route('/api/sso', ssoRoutes)
  app.route('/api/tokens', tokenRoutes)
  app.route('/api/webhooks', webhookRoutes)
  app.route('/api/schedules', scheduleRoutes)
  app.route('/api', opsRoutes)
  app.route('/api', openApiRoutes)
  // SCIM is an IdP contract, not a UI one: it lives outside /api and is
  // authenticated only by a service-account token, never by a session cookie.
  app.route('/scim/v2', scimRoutes)

  app.all('/api/*', (c) => {
    throw new ApiError(404, `No route for ${c.req.method} ${c.req.path}`)
  })
  app.all('/scim/*', (c) => {
    throw new ApiError(404, `No SCIM route for ${c.req.method} ${c.req.path}`)
  })

  // Production: serve the built SPA (and let the router handle deep links).
  if (existsSync(env.webDist)) {
    app.get('*', async (c, next) => {
      if (c.req.path.startsWith('/api/') || c.req.path.startsWith('/scim/')) return next()

      // Real files win: hashed assets, the service worker, the manifest, icons.
      const staticFile = await tryServeStatic(c)
      if (staticFile) return staticFile

      // Everything else is a client-side route.
      return serveIndex(c)
    })
  }

  return app
}

/* --- static file serving (no extra dependency needed) ---------------- */

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

async function tryServeStatic(c: Context<AppEnv>): Promise<Response | null> {
  // Only ever look at the basename: no path traversal out of web/dist.
  const requested = c.req.path.split('?')[0]!
  if (requested.includes('..')) return null
  const relative = requested === '/' ? 'index.html' : requested.replace(/^\/+/, '')
  if (!/^[\w./-]+$/.test(relative)) return null

  const file = Bun.file(`${env.webDist}/${relative}`)
  if (!(await file.exists())) return null

  const extension = relative.slice(relative.lastIndexOf('.'))
  c.header('Content-Type', MIME[extension] ?? 'application/octet-stream')
  c.header(
    'Cache-Control',
    relative.startsWith('assets/')
      ? 'public, max-age=31536000, immutable'
      : // The service worker and manifest must always be revalidated.
        relative === 'sw.js' || relative.endsWith('.webmanifest')
        ? 'no-cache'
        : 'public, max-age=3600',
  )
  if (relative === 'sw.js') c.header('Service-Worker-Allowed', '/')
  return c.body(file)
}

async function serveIndex(c: Context<AppEnv>) {
  const file = Bun.file(`${env.webDist}/index.html`)
  if (!(await file.exists())) {
    return c.json(
      { error: { code: 'no_frontend', message: 'web/dist is missing — run `bun run build` in web/' } },
      404,
    )
  }
  c.header('Content-Type', 'text/html; charset=utf-8')
  c.header('Cache-Control', 'no-cache')
  return c.body(file)
}

/* --- entrypoint ------------------------------------------------------ */

const isEntrypoint = typeof Bun !== 'undefined' && import.meta.main

if (isEntrypoint) {
  const app = createApp()
  // Join the fleet-wide event channel before serving, so a live update written
  // on another node reaches clients attached to this one.
  void startEventBus().then((joined) => {
    if (env.redisUrl) {
      console.log(joined ? '  live events    →  redis pub/sub' : '  live events    →  in-process (redis unreachable)')
    }
  })
  const server = Bun.serve({
    port: env.port,
    hostname: env.host,
    fetch: app.fetch,
    idleTimeout: 120,
  })

  console.log(`\n  Fieldward API  →  http://localhost:${server.port}`)
  console.log(`  health          →  http://localhost:${server.port}/api/health`)
  console.log(`  web build       →  ${existsSync(env.webDist) ? env.webDist : 'not built (run: cd web && bun run build)'}\n`)

  // Nightly-ish maintenance: prune stale sessions and checkpoint WAL.
  const housekeeping = setInterval(() => {
    void pruneSessions().catch(() => {})
    checkpoint()
  }, 60 * 60 * 1000)
  housekeeping.unref?.()

  const shutdown = async (signal: string) => {
    console.log(`\n${signal} received, shutting down`)
    clearInterval(housekeeping)
    await server.stop()
    checkpoint()
    process.exit(0)
  }
  process.on('SIGINT', () => void shutdown('SIGINT'))
  process.on('SIGTERM', () => void shutdown('SIGTERM'))
}
