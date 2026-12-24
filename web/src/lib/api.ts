import type { ApiErrorBody } from './types'
import { getTenantSlug } from './tenant'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details?: unknown
  readonly requestId?: string

  constructor(status: number, body: ApiErrorBody | null, fallback: string) {
    super(body?.error?.message ?? fallback)
    this.name = 'ApiError'
    this.status = status
    this.code = body?.error?.code ?? 'error'
    this.details = body?.error?.details
    this.requestId = body?.error?.requestId
  }

  /** Field-level messages from zod, keyed by form field when available. */
  fieldErrors(): Record<string, string> {
    if (!Array.isArray(this.details)) return {}
    const result: Record<string, string> = {}
    for (const issue of this.details as { path?: (string | number)[]; message: string }[]) {
      const key = issue.path?.join('.') ?? '_'
      if (!result[key]) result[key] = issue.message
    }
    return result
  }

  get isAuth(): boolean {
    return this.status === 401
  }

  get isOffline(): boolean {
    return this.status === 0
  }
}

let refreshInFlight: Promise<boolean> | null = null

/**
 * Single-flight silent refresh. When an access token expires, every parallel
 * request waits on the same refresh call instead of firing N of them.
 */
async function refreshSession(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    try {
      const response = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      })
      return response.ok
    } catch {
      return false
    } finally {
      // Allow a later 401 to trigger a new attempt.
      setTimeout(() => {
        refreshInFlight = null
      }, 250)
    }
  })()
  return refreshInFlight
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown
  /** Set to false for endpoints that must not trigger a token refresh. */
  retryOn401?: boolean
  raw?: boolean
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, retryOn401 = true, raw = false, headers, ...rest } = options

  // The tenant header the server binds the request to. It is read per request,
  // so an instance switch takes effect immediately, and an explicit `headers`
  // entry still wins over it.
  const tenantSlug = getTenantSlug()

  let response: Response
  try {
    response = await fetch(path, {
      ...rest,
      credentials: 'include',
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(tenantSlug ? { 'X-Org-Slug': tenantSlug } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (error) {
    // Network-level failure: this is what the offline outbox reacts to.
    throw new ApiError(0, null, error instanceof Error ? error.message : 'Network unreachable')
  }

  if (response.status === 401 && retryOn401 && !path.startsWith('/api/auth/')) {
    if (await refreshSession()) {
      return request<T>(path, { ...options, retryOn401: false })
    }
  }

  if (!response.ok) {
    let payload: ApiErrorBody | null = null
    try {
      payload = (await response.json()) as ApiErrorBody
    } catch {
      payload = null
    }
    throw new ApiError(response.status, payload, `Request failed (${response.status})`)
  }

  if (response.status === 204) return undefined as T
  if (raw) return (await response.text()) as T
  return (await response.json()) as T
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) => request<T>(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'POST', body: body ?? {} }),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'PUT', body: body ?? {} }),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>(path, { ...options, method: 'PATCH', body: body ?? {} }),
  delete: <T>(path: string, options?: RequestOptions) => request<T>(path, { ...options, method: 'DELETE' }),
  /** Replay helper for the offline outbox (any method, JSON body). */
  send: <T>(method: string, path: string, body?: unknown, headers?: HeadersInit) =>
    request<T>(path, { method: method as RequestInit['method'], body, headers }),
}

/** Query-string builder that drops empty values. */
export function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue
    search.set(key, String(value))
  }
  const text = search.toString()
  return text ? `?${text}` : ''
}

export async function uploadPhoto(
  file: File,
  entity: 'answer' | 'issue' | 'inspection' | 'general' = 'general',
  retryOn401 = true,
): Promise<{ id: string; filename: string; mime: string; size: number; url: string }> {
  const form = new FormData()
  form.append('file', file)
  form.append('entity', entity)
  const tenantSlug = getTenantSlug()

  const response = await fetch('/api/uploads', {
    method: 'POST',
    credentials: 'include',
    headers: tenantSlug ? { 'X-Org-Slug': tenantSlug } : undefined,
    body: form,
  })

  if (response.status === 401 && retryOn401) {
    if (await refreshSession()) {
      return uploadPhoto(file, entity, false)
    }
  }

  if (!response.ok) {
    let payload: ApiErrorBody | null = null
    try {
      payload = (await response.json()) as ApiErrorBody
    } catch {
      payload = null
    }
    throw new ApiError(response.status, payload, 'Upload failed')
  }

  const data = (await response.json()) as { upload: { id: string; filename: string; mime: string; size: number; url: string } }
  return data.upload
}
