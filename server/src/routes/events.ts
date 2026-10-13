import { Hono } from 'hono'
import { eventsSince, subscribe, type AppEvent } from '../lib/sse'
import { requireAuth } from '../middleware/auth'
import type { AppEnv } from '../types'

const routes = new Hono<AppEnv>()

/**
 * Server-Sent Events feed that powers live dashboards. Bun handles the stream
 * natively; a 20s heartbeat keeps mobile proxies from dropping the connection.
 *
 * The stream itself carries no tenant data. Every broadcast that *is*
 * tenant-specific includes `orgId` in its payload (see the routes that call
 * `broadcast`), so a client can drop events that belong to another instance.
 */
routes.get('/', requireAuth, (c) => {
  const lastEventId = Number(c.req.header('last-event-id') ?? c.req.query('lastEventId') ?? 0)

  let unsubscribe: (() => void) | null = null
  let heartbeat: ReturnType<typeof setInterval> | null = null

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder()
      const send = (event: AppEvent | { id: number; type: string; data: unknown }) => {
        try {
          controller.enqueue(
            encoder.encode(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`),
          )
        } catch {
          cleanup()
        }
      }

      controller.enqueue(encoder.encode('retry: 3000\n\n'))
      for (const missed of eventsSince(Number.isFinite(lastEventId) ? lastEventId : 0)) send(missed)

      unsubscribe = subscribe(send)
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: ping ${Date.now()}\n\n`))
        } catch {
          cleanup()
        }
      }, 20_000)

      function cleanup() {
        if (heartbeat) clearInterval(heartbeat)
        heartbeat = null
        unsubscribe?.()
        unsubscribe = null
        try {
          controller.close()
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      unsubscribe?.()
      if (heartbeat) clearInterval(heartbeat)
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
})

export default routes
