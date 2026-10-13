import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

export type LiveEvent = {
  id: number
  type: string
  at: number
  data: Record<string, unknown>
}

type Handler = (event: LiveEvent) => void

let source: EventSource | null = null
let refCount = 0
const handlers = new Set<Handler>()
let lastEventId = 0

/**
 * One shared SSE connection for the whole app. Components subscribe to the
 * events they care about; the socket is reference-counted and auto-reconnects
 * (the browser handles reconnection, and the server replays missed events via
 * Last-Event-ID).
 */
function ensureConnection(): void {
  if (source) return
  source = new EventSource('/api/events', { withCredentials: true })

  const forward = (type: string) => (raw: MessageEvent<string>) => {
    try {
      const event = JSON.parse(raw.data) as LiveEvent
      lastEventId = event.id
      for (const handler of handlers) handler(event)
    } catch {
      /* ignore malformed frames */
    }
  }

  for (const type of ['activity', 'inspection.created', 'inspection.updated', 'inspection.submitted', 'issue.created', 'issue.updated']) {
    source.addEventListener(type, forward(type) as EventListener)
  }

  source.onerror = () => {
    // EventSource retries on its own; drop our handle so the next
    // subscriber can build a fresh one if the browser gives up.
    if (source?.readyState === EventSource.CLOSED) {
      source = null
      lastEventId = 0
    }
  }
}

function releaseConnection(): void {
  refCount = Math.max(0, refCount - 1)
  if (refCount === 0) {
    source?.close()
    source = null
  }
}

export function useLiveEvents(onEvent: Handler, types?: string[]): { connected: boolean } {
  const queryClient = useQueryClient()
  const [connected, setConnected] = useState(false)
  const handlerRef = useRef(onEvent)
  handlerRef.current = onEvent

  useEffect(() => {
    refCount += 1
    ensureConnection()

    const handler: Handler = (event) => {
      // Invalidate the caches a live event can affect.
      const prefix = event.type
      if (prefix.startsWith('inspection')) {
        void queryClient.invalidateQueries({ queryKey: ['inspections'] })
        void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      }
      if (prefix.startsWith('issue')) {
        void queryClient.invalidateQueries({ queryKey: ['issues'] })
        void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      }
      if (prefix === 'activity') {
        void queryClient.invalidateQueries({ queryKey: ['audit'] })
      }
      handlerRef.current(event)
    }

    handlers.add(handler)
    const onOpen = () => setConnected(true)
    const onErr = () => setConnected(false)
    source?.addEventListener('open', onOpen)
    source?.addEventListener('error', onErr)
    if (source?.readyState === EventSource.OPEN) setConnected(true)

    return () => {
      handlers.delete(handler)
      source?.removeEventListener('open', onOpen)
      source?.removeEventListener('error', onErr)
      releaseConnection()
    }
    // queryClient is stable; re-subscribing on it would tear down the socket
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryClient])

  useEffect(() => {
    if (!types || types.length === 0) return
    // The filter is applied in the caller; this keeps the signature stable.
  }, [types])

  return { connected }
}
