import { Hono } from 'hono'
import type { Context } from 'hono'
import { z } from 'zod'
import { and, count, desc, eq, inArray } from 'drizzle-orm'
import { db } from '../db/client'
import { jobs, webhookDeliveries, webhooks } from '../db/schema'
import { conflict, notFound, validate } from '../lib/errors'
import { recordSync } from '../lib/audit'
import { newId, randomToken } from '../lib/ids'
import { intParam } from '../lib/request'
import { queueWebhookDelivery } from '../lib/queue'
import { assertUsableUrl } from '../lib/url-guard'
import { encryptSecret } from '../lib/secrets'
import { WEBHOOK_EVENTS } from '../lib/jobs'
import { requireAuth, requireFeature, requirePermission } from '../middleware/tenancy'
import type { AppEnv } from '../types'

/**
 * Outbound webhooks.
 *
 * Every delivery is a queue job: signing, retries and backoff live in the
 * worker, so a slow endpoint never blocks an inspection submission.
 */
const routes = new Hono<AppEnv>()
routes.use('*', requireAuth)

export { WEBHOOK_EVENTS }

const DELIVERY_STATUSES = ['pending', 'delivered', 'failed', 'dead'] as const
const RESPONSE_BODY_LIMIT = 2000

type WebhookRow = typeof webhooks.$inferSelect
type DeliveryRow = typeof webhookDeliveries.$inferSelect

/* ------------------------------------------------------------------ *
 * Serialisation
 * ------------------------------------------------------------------ */

function serializeWebhook(row: WebhookRow) {
  return {
    id: row.id,
    url: row.url,
    events: row.events,
    description: row.description,
    enabled: row.enabled,
    backoffSeconds: row.backoffSeconds,
    createdAt: row.createdAt.toISOString(),
    lastDeliveryAt: row.lastDeliveryAt?.toISOString() ?? null,
    lastStatus: row.lastStatus,
    // `secret` is never part of a response: it is shown once, at creation.
  }
}

function serializeDelivery(row: DeliveryRow) {
  return {
    id: row.id,
    webhookId: row.webhookId,
    event: row.event,
    payload: row.payload,
    status: row.status,
    attempts: row.attempts,
    responseStatus: row.responseStatus,
    responseBody: row.responseBody?.slice(0, RESPONSE_BODY_LIMIT) ?? null,
    createdAt: row.createdAt.toISOString(),
    nextAttemptAt: row.nextAttemptAt?.toISOString() ?? null,
    deliveredAt: row.deliveredAt?.toISOString() ?? null,
  }
}

/* ------------------------------------------------------------------ *
 * Endpoints
 * ------------------------------------------------------------------ */

routes.get('/events', (c) =>
  c.json({ events: WEBHOOK_EVENTS, signingAlgorithm: 'sha256', signatureHeader: 'X-OpenSafety-Signature' }),
)

routes.get('/', requirePermission('webhook:manage'), async (c) => {
  const org = c.get('org')
  const rows = await db
    .select()
    .from(webhooks)
    .where(eq(webhooks.orgId, org.id))
    .orderBy(desc(webhooks.createdAt))
  return c.json({ webhooks: rows.map(serializeWebhook) })
})

const createSchema = z.object({
  url: z.string().trim().min(1).max(500),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1, 'Subscribe to at least one event'),
  description: z.string().trim().max(240).nullish(),
  enabled: z.boolean().default(true),
})

routes.post('/', requirePermission('webhook:manage'), requireFeature('webhooks'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const body = validate(createSchema, await c.req.json())
  await assertUsableUrl(body.url)

  if (org.limits.webhooks > 0) {
    const [{ value }] = await db
      .select({ value: count() })
      .from(webhooks)
      .where(eq(webhooks.orgId, org.id))
    if ((value ?? 0) >= org.limits.webhooks) {
      throw conflict(`Webhook limit reached (${org.limits.webhooks}) — upgrade the plan to add more`)
    }
  }

  const id = newId('whk')
  const secret = randomToken(32)
  await db.insert(webhooks).values({
    id,
    orgId: org.id,
    url: body.url,
    // Encrypted at rest; the plaintext is returned once, below.
    secret: encryptSecret(secret),
    events: [...body.events],
    description: body.description ?? null,
    enabled: body.enabled,
    backoffSeconds: [30, 120, 600, 3600],
    createdBy: actor.id,
    createdAt: new Date(),
  })

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'webhook.created',
    entity: 'webhook',
    entityId: id,
    summary: `${actor.name} created webhook ${body.url}`,
    meta: { events: body.events },
  })

  // The signing secret exists in plaintext exactly here.
  return c.json({ webhook: serializeWebhook(await webhookInOrg(c, id)), secret }, 201)
})

async function webhookInOrg(c: Context<AppEnv>, id: string): Promise<WebhookRow> {
  const [row] = await db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.orgId, c.get('org').id)))
    .limit(1)
  if (!row) throw notFound('Webhook not found in this instance')
  return row
}

routes.get('/deliveries', requirePermission('webhook:manage'), async (c) => {
  const org = c.get('org')
  const webhookId = c.req.query('webhookId')?.trim()
  const status = z.enum(DELIVERY_STATUSES).safeParse(c.req.query('status'))
  const limit = Math.min(200, Math.max(1, intParam(c.req.query('limit'), 50)))

  const filters = [eq(webhookDeliveries.orgId, org.id)]
  if (webhookId) filters.push(eq(webhookDeliveries.webhookId, webhookId))
  if (status.success) filters.push(eq(webhookDeliveries.status, status.data))

  const rows = await db
    .select()
    .from(webhookDeliveries)
    .where(and(...filters))
    .orderBy(desc(webhookDeliveries.createdAt))
    .limit(limit)

  return c.json({ deliveries: rows.map(serializeDelivery) })
})

routes.post('/deliveries/:id/replay', requirePermission('webhook:manage'), requireFeature('webhooks'), async (c) => {
  const org = c.get('org')
  const id = c.req.param('id')

  const [delivery] = await db
    .select()
    .from(webhookDeliveries)
    .where(and(eq(webhookDeliveries.id, id), eq(webhookDeliveries.orgId, org.id)))
    .limit(1)
  if (!delivery) throw notFound('Delivery not found in this instance')
  if (delivery.status === 'pending') throw conflict('This delivery is already queued')

  // A still-pending job for the same delivery would make the replay a no-op
  // (the queue dedupes on the delivery id), so it is dropped first.
  await db
    .delete(jobs)
    .where(
      and(
        eq(jobs.dedupeKey, `webhook:${delivery.id}`),
        eq(jobs.orgId, org.id),
        inArray(jobs.status, ['pending', 'running']),
      ),
    )

  await db
    .update(webhookDeliveries)
    .set({ status: 'pending', attempts: 0, responseStatus: null, responseBody: null, nextAttemptAt: new Date(), deliveredAt: null })
    .where(eq(webhookDeliveries.id, delivery.id))

  const jobId = await queueWebhookDelivery({ orgId: org.id, webhookId: delivery.webhookId, deliveryId: delivery.id })
  return c.json({ ok: true, deliveryId: delivery.id, jobId }, 202)
})

const patchSchema = z.object({
  url: z.string().trim().min(1).max(500).optional(),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).optional(),
  description: z.string().trim().max(240).nullish(),
  enabled: z.boolean().optional(),
})

routes.patch('/:id', requirePermission('webhook:manage'), requireFeature('webhooks'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const id = c.req.param('id')
  const body = validate(patchSchema, await c.req.json())
  const row = await webhookInOrg(c, id)

  if (body.url !== undefined) await assertUsableUrl(body.url)

  await db
    .update(webhooks)
    .set({
      url: body.url ?? row.url,
      events: body.events ? [...body.events] : row.events,
      description: body.description !== undefined ? body.description : row.description,
      enabled: body.enabled ?? row.enabled,
    })
    .where(eq(webhooks.id, id))

  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'webhook.updated',
    entity: 'webhook',
    entityId: id,
    summary: `${actor.name} updated webhook ${row.url}`,
    meta: { fields: Object.keys(body) },
  })

  return c.json({ webhook: serializeWebhook(await webhookInOrg(c, id)) })
})

routes.delete('/:id', requirePermission('webhook:manage'), requireFeature('webhooks'), async (c) => {
  const org = c.get('org')
  const actor = c.get('user')
  const id = c.req.param('id')
  const row = await webhookInOrg(c, id)

  await db.delete(webhooks).where(eq(webhooks.id, id))
  await recordSync({
    userId: actor.id,
    actorName: actor.name,
    orgId: org.id,
    requestId: c.get('requestId'),
    action: 'webhook.deleted',
    entity: 'webhook',
    entityId: id,
    summary: `${actor.name} deleted webhook ${row.url}`,
  })

  return c.json({ ok: true })
})

/** Fires a synthetic `ping` through the real signing + delivery path. */
routes.post('/:id/test', requirePermission('webhook:manage'), requireFeature('webhooks'), async (c) => {
  const org = c.get('org')
  const row = await webhookInOrg(c, c.req.param('id'))
  // The worker skips disabled endpoints, so queueing a test for one would look
  // like a silent failure.
  if (!row.enabled) throw conflict('Enable the endpoint before sending a test delivery')

  const deliveryId = newId('whd')
  await db.insert(webhookDeliveries).values({
    id: deliveryId,
    orgId: org.id,
    webhookId: row.id,
    event: 'ping',
    payload: { ping: true, webhookId: row.id, url: row.url, sentAt: new Date().toISOString() },
    status: 'pending',
    attempts: 0,
    createdAt: new Date(),
  })

  const jobId = await queueWebhookDelivery({ orgId: org.id, webhookId: row.id, deliveryId })
  return c.json({ ok: true, deliveryId, jobId, event: 'ping' }, 202)
})

export default routes
