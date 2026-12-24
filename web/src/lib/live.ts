import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { getTenantSlug, subscribeTenant } from './tenant'

export type LiveEvent = {
  id: number
  type: string
  at: number
  data: Record<string, unknown>
}

type Handler = (event: LiveEvent) => void

let source: EventSource | null = null
let sourceTenant: string | null = null
let refCount = 0
const handlers = new Set<Handler>()

/**
 * One shared SSE connection for the whole app. Components subscribe to the
 * events they care about; the socket is reference-counted, scoped to the active
 * instance via `?org=`, and reconnects automatically on instance switches.
 */
function ensureConnection(): void {
  const slug = getTenantSlug()
  if (source && sourceTenant === slug) return
  if (source) {
    source.close()
    source = null
  }
  sourceTenant = slug
  const url = slug ? `/api/events?org=${encodeURIComponent(slug)}` : '/api/events'
  source = new EventSource(url, { withCredentials: true })

  const forward = () => (raw: MessageEvent<string>) => {
    try {
      const event = JSON.parse(raw.data) as LiveEvent
      for (const handler of handlers) handler(event)
    } catch {
      /* ignore malformed frames */
    }
  }

  for (const type of ['activity', 'inspection.created', 'inspection.updated', 'inspection.submitted', 'issue.created', 'issue.updated']) {
    source.addEventListener(type, forward() as EventListener)
  }

  source.onerror = () => {
    // EventSource retries on its own; drop our handle so the next
    // subscriber can build a fresh one if the browser gives up.
    if (source?.readyState === EventSource.CLOSED) {
      source = null
    }
  }
}

function releaseConnection(): void {
  refCount = Math.max(0, refCount - 1)
  if (refCount === 0) {
    source?.close()
    source = null
    sourceTenant = null
  }
}

export function useLiveEvents(onEvent: Handler, types?: string[]): { connected: boolean } {
  const queryClient = useQueryClient()
  const [connected, setConnected] = useState(false)
  const [tenantVersion, setTenantVersion] = useState(0)
  const handlerRef = useRef(onEvent)
  handlerRef.current = onEvent

  useEffect(() => subscribeTenant(() => setTenantVersion((v) => v + 1)), [])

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
    const activeSource = source
    const onOpen = () => setConnected(true)
    const onErr = () => setConnected(false)
    activeSource?.addEventListener('open', onOpen)
    activeSource?.addEventListener('error', onErr)
    if (activeSource?.readyState === EventSource.OPEN) setConnected(true)

    return () => {
      handlers.delete(handler)
      activeSource?.removeEventListener('open', onOpen)
      activeSource?.removeEventListener('error', onErr)
      releaseConnection()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryClient, tenantVersion])

  useEffect(() => {
    if (!types || types.length === 0) return
  }, [types])

  return { connected }
}
