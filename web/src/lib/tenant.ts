/**
 * Which instance the client is currently working in.
 *
 * The API resolves the tenant from the `X-Org-Slug` request header (see
 * `server/src/middleware/tenancy.ts`), so switching instance is three steps:
 * publish the new slug here, let `lib/api.ts` attach the header, and let the
 * caller drop the query cache — every cached response belongs to the instance
 * it was fetched for.
 *
 * The slug is remembered in `localStorage` so a reload — or a second tab — lands
 * back in the same instance instead of the server's primary membership. Storage
 * failures are not fatal: the session stays bound to whatever the server picks.
 */

const STORAGE_KEY = 'opensafety.orgSlug'

/** Mirrors the server's slug rules closely enough to reject obvious junk. */
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/

function readStored(): string | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)?.trim().toLowerCase() ?? ''
    return SLUG_PATTERN.test(stored) ? stored : null
  } catch {
    return null
  }
}

function writeStored(slug: string | null): void {
  try {
    if (slug) window.localStorage.setItem(STORAGE_KEY, slug)
    else window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Private mode: the choice still applies for this session.
  }
}

let activeSlug: string | null = readStored()
const listeners = new Set<() => void>()

/** Read synchronously by `lib/api.ts` on every request. */
export const getTenantSlug = (): string | null => activeSlug

/**
 * Publishes the instance to work in. Returns the normalised slug, or `null`
 * when the value was rejected — a switch that silently kept the old instance
 * would look like a successful switch but change nothing.
 */
export function setTenantSlug(slug: string): string | null
export function setTenantSlug(slug: null): null
export function setTenantSlug(slug: string | null): string | null {
  const next = slug === null ? null : slug.trim().toLowerCase()
  if (next !== null && !SLUG_PATTERN.test(next)) return null
  if (next === activeSlug) return next

  activeSlug = next
  writeStored(next)
  for (const listener of listeners) listener()
  return next
}

/** Notifies subscribers (the switcher) when the instance changes elsewhere. */
export function subscribeTenant(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Signed-in before, so a stale slug from a previous account is dropped. */
export function forgetTenant(): void {
  setTenantSlug(null)
}

/**
 * Appends `?org=<slug>` to relative URLs used by native browser elements
 * (`<img>`, `<a download>`) that cannot attach the `X-Org-Slug` header.
 */
export function withTenantQuery(path: string): string {
  if (!activeSlug) return path
  const separator = path.includes('?') ? '&' : '?'
  return `${path}${separator}org=${encodeURIComponent(activeSlug)}`
}
