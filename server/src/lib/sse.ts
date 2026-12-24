/**
 * Live event fan-out for Server-Sent Events.
 *
 * With no Redis configured a single Bun process holds every subscriber, so a
 * shared `Set` is the fastest possible transport and nothing else is needed.
 *
 * With Redis configured the picture changes: the API runs as several nodes
 * behind a load balancer, and a write on node A has to reach an SSE client
 * attached to node B. The event is therefore published to a Redis channel and
 * every node — including the publisher — delivers it from its own subscription.
 * Event ids come from a Redis counter so `Last-Event-ID` replay keeps working
 * across the fleet instead of restarting at 1 on each node.
 *
 * Redis is never on the critical path: if it is slow or unreachable the event
 * is still delivered to local subscribers, and only the cross-node copy is lost.
 */
import { env } from '../env'
import { getPublisher, getSubscriber } from './redis'
import { newId } from './ids'

export interface AppEvent {
  id: number
  type: string
  orgId: string | null
  at: number
  data: unknown
}

type Subscriber = (event: AppEvent) => void

const subscribers = new Set<Subscriber>()
const RING_SIZE = 100
const ring: AppEvent[] = []
const sequenceKey = 'opensafety:events:seq'
const channel = 'opensafety:events'

/** Identifies this process, so a node ignores the echo of its own publish. */
const nodeId = newId('node')

let localSequence = 0
let started = false

export function subscribe(subscriber: Subscriber): () => void {
  subscribers.add(subscriber)
  return () => {
    subscribers.delete(subscriber)
  }
}

/** Events emitted before a client (re)connected, scoped to one instance. */
export function eventsSince(lastEventId: number, orgId?: string | null): AppEvent[] {
  return ring.filter(
    (event) => event.id > lastEventId && (orgId === undefined || event.orgId === orgId),
  )
}

function deliver(event: AppEvent): void {
  for (const subscriber of subscribers) {
    try {
      subscriber(event)
    } catch {
      // A broken connection must not stop the others from being notified.
      subscribers.delete(subscriber)
    }
  }
}

function remember(event: AppEvent): void {
  ring.push(event)
  if (ring.length > RING_SIZE) ring.shift()
}

function extractOrgId(data: unknown, explicit?: string | null): string | null {
  if (explicit !== undefined) return explicit
  if (data && typeof data === 'object' && 'orgId' in data) {
    const value = (data as { orgId?: unknown }).orgId
    return typeof value === 'string' ? value : null
  }
  return null
}

/**
 * Publishes an event to every connected client.
 *
 * Returns as soon as local subscribers have been notified; the Redis leg is
 * deliberately not awaited so a slow cache cannot slow down the write path.
 */
export function broadcast(type: string, data: unknown, orgId?: string | null): void {
  const resolvedOrgId = extractOrgId(data, orgId)
  const redis = getPublisher(env.redisUrl)
  if (!redis) {
    const event: AppEvent = { id: ++localSequence, type, orgId: resolvedOrgId, at: Date.now(), data }
    remember(event)
    deliver(event)
    return
  }

  void (async () => {
    try {
      const counter = await redis.command('INCR', sequenceKey)
      const id = typeof counter === 'number' ? counter : ++localSequence
      const event: AppEvent = { id, type, orgId: resolvedOrgId, at: Date.now(), data }

      remember(event)
      deliver(event)
      // The origin marker lets the publishing node recognise its own echo.
      await redis.command('PUBLISH', channel, JSON.stringify({ nodeId, event }))
    } catch {
      // Redis is down: fall back to a locally numbered event rather than
      // dropping the notification.
      const event: AppEvent = { id: ++localSequence, type, orgId: resolvedOrgId, at: Date.now(), data }
      remember(event)
      deliver(event)
    }
  })()
}

/**
 * Joins the fleet-wide event channel. Called once at start-up; safe to call
 * again, and a no-op when Redis is not configured.
 */
export async function startEventBus(): Promise<boolean> {
  if (started || !env.redisUrl) return false
  const subscriber = getSubscriber(env.redisUrl)
  if (!subscriber) return false

  try {
    await subscriber.subscribe(channel, (message) => {
      try {
        const parsed = JSON.parse(message) as { nodeId?: string; event?: AppEvent }
        const event = parsed.event
        if (!event || parsed.nodeId === nodeId || typeof event.id !== 'number') return
        // Another node already has this in its own history only if it published
        // it; a replayed event is ignored so a client never sees it twice.
        if (ring.some((known) => known.id === event.id)) return
        remember(event)
        deliver(event)
      } catch {
        /* a malformed message must not kill the subscription */
      }
    })
    started = true
    return true
  } catch {
    return false
  }
}

/** Live transport in use, for `/api/status`. */
export const eventBusDescription = (): string => (env.redisUrl ? 'redis pub/sub' : 'in-process')

export const subscriberCount = (): number => subscribers.size
