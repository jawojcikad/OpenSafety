import { and, eq } from 'drizzle-orm'
import { db } from '../db/client'
import { webhookDeliveries, webhooks } from '../db/schema'
import { newId } from './ids'
import { queueWebhookDelivery } from './queue'
import type { WebhookEvent } from './jobs'

/**
 * Enqueues signed webhook deliveries for every enabled endpoint in `orgId`
 * subscribed to `event`. Fire-and-forget safe: logs errors instead of failing
 * the originating write.
 */
export function emitWebhookEvent(
  orgId: string,
  event: WebhookEvent,
  data: Record<string, unknown>,
): void {
  void (async () => {
    try {
      const hooks = await db
        .select({ id: webhooks.id, events: webhooks.events })
        .from(webhooks)
        .where(and(eq(webhooks.orgId, orgId), eq(webhooks.enabled, true)))

      const subscribed = hooks.filter((hook) => Array.isArray(hook.events) && hook.events.includes(event))
      if (subscribed.length === 0) return

      const now = new Date()
      for (const hook of subscribed) {
        const deliveryId = newId('whd')
        await db.insert(webhookDeliveries).values({
          id: deliveryId,
          orgId,
          webhookId: hook.id,
          event,
          payload: data,
          status: 'pending',
          attempts: 0,
          createdAt: now,
        })
        await queueWebhookDelivery({ orgId, webhookId: hook.id, deliveryId })
      }
    } catch (error) {
      console.error('[webhooks] failed to enqueue deliveries for', event, error)
    }
  })()
}
