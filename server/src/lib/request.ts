import type { Context } from 'hono'
import { env } from '../env'
import type { AppEnv } from '../types'

/**
 * The client's address, and the only value that may key a rate limit or appear
 * in the audit trail.
 *
 * `x-forwarded-for` and `x-real-ip` are attacker-controlled headers: reading
 * them without `trustProxy` lets anyone mint an unlimited supply of identities,
 * which turns every per-IP limit into no limit at all. Behind a proxy the
 * socket address is the proxy, so the forwarded chain is the real answer — but
 * only then, and only the left-most entry a proxy actually appended to.
 *
 * Without a proxy the socket address is used, which means genuinely distinct
 * clients get genuinely distinct buckets (and a direct TCP peer without an
 * address falls back to one shared bucket, which fails closed).
 */
export function clientIp(c: Context<AppEnv>): string {
  if (env.trustProxy) {
    const forwarded = c.req.header('x-forwarded-for')
    if (forwarded) return forwarded.split(',')[0]!.trim()
    const realIp = c.req.header('x-real-ip')
    if (realIp) return realIp.trim()
  }
  const socket = (c.env as { server?: { requestIP?: (req: Request) => { address: string } | null } } | undefined)
    ?.server?.requestIP?.(c.req.raw)
  return socket?.address ?? 'unknown'
}

export function requestMeta(c: Context<AppEnv>): { ip: string | null; userAgent: string | null } {
  return {
    ip: clientIp(c),
    userAgent: c.req.header('user-agent')?.slice(0, 300) ?? null,
  }
}

export function intParam(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback
}

export function boolParam(value: string | undefined, fallback = false): boolean {
  if (value === undefined) return fallback
  return value === '1' || value === 'true' || value === 'yes'
}
