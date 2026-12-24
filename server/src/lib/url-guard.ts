/**
 * SSRF guard for outbound URLs.
 *
 * Shared by webhook registration and webhook delivery: a URL that was public
 * when it was saved can resolve to something else minutes later, so checking
 * only at registration is checking too early.
 */
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { env } from '../env'
import { badRequest } from './errors'

const PRIVATE_V4: [RegExp, string][] = [
  [/^0\./, 'this-network'],
  [/^10\./, 'private'],
  [/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, 'carrier-grade NAT'],
  [/^127\./, 'loopback'],
  [/^169\.254\./, 'link-local'],
  [/^172\.(1[6-9]|2\d|3[01])\./, 'private'],
  [/^192\.168\./, 'private'],
  [/^198\.(18|19)\./, 'benchmark'],
  [/^(22[4-9]|23\d)\./, 'multicast'],
  [/^(24\d|25[0-5])\./, 'reserved'],
]

/** Hostnames that point back inside our own network by convention. */
const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'metadata', 'metadata.google.internal'])

/**
 * Expands `::ffff:a.b.c.d` and `::ffff:xxxx:xxxx` into the dotted quad they
 * really are.
 *
 * `new URL()` normalises the dotted form to hex, so `https://[::ffff:169.254.169.254]/`
 * arrives here as `::ffff:a9fe:a9fe` and a dotted-quad pattern can never match
 * it. That made `https://[::ffff:a9fe:a9fe]/` — the cloud metadata endpoint —
 * pass the guard in every environment.
 */
function expandMappedIPv4(host: string): string | null {
  // Handle dotted IPv4 tail first (`::ffff:127.0.0.1` or `0:0:0:0:0:ffff:127.0.0.1`),
  // where the IPv4 literal occupies the final 32 bits (two 16-bit groups).
  const lastColon = host.lastIndexOf(':')
  if (lastColon !== -1 && host.slice(lastColon + 1).includes('.')) {
    const ipv4 = host.slice(lastColon + 1)
    if (isIP(ipv4) !== 4) return null
    // Preserve `::` when the dotted IPv4 immediately follows `::` (e.g. `64:ff9b::169.254.169.254`).
    const prefix = host[lastColon - 1] === ':' ? host.slice(0, lastColon + 1) : host.slice(0, lastColon)
    let prefixGroups: string[]
    if (prefix.includes('::')) {
      const [h = '', t = ''] = prefix.split('::')
      const head = h.split(':').filter(Boolean)
      const tail = t.split(':').filter(Boolean)
      const missing = 6 - head.length - tail.length
      if (missing < 0) return null
      prefixGroups = [...head, ...Array.from({ length: missing }, () => '0'), ...tail]
    } else {
      prefixGroups = prefix.split(':').filter(Boolean)
    }
    if (prefixGroups.length !== 6) return null
    if (!prefixGroups.every((group) => /^[0-9a-f]{1,4}$/i.test(group))) return null
    const v = (i: number) => Number.parseInt(prefixGroups[i]!, 16)
    const isMappedOrCompat =
      prefixGroups.slice(0, 5).every((_, i) => v(i) === 0) && (v(5) === 0 || v(5) === 0xffff)
    // Well-known NAT64 prefix 64:ff9b::/96 embeds an IPv4 address in the low 32 bits.
    const isNat64 = v(0) === 0x0064 && v(1) === 0xff9b && prefixGroups.slice(2, 6).every((_, i) => v(i + 2) === 0)
    return isMappedOrCompat || isNat64 ? ipv4 : null
  }

  // `::ffff:xxxx:xxxx` (mapped, RFC 4291), `::xxxx:xxxx` (compatible, deprecated),
  // and `64:ff9b::xxxx:xxxx` (NAT64, RFC 6052).
  let groups: string[]
  if (host.includes('::')) {
    const head = host.split('::')[0]!.split(':').filter(Boolean)
    const tail = host.split('::')[1]?.split(':').filter(Boolean) ?? []
    const missing = 8 - head.length - tail.length
    if (missing < 0) return null
    groups = [...head, ...Array.from({ length: missing }, () => '0'), ...tail]
  } else {
    groups = host.split(':')
  }

  if (groups.length !== 8) return null
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/i.test(group))) return null

  const value = (index: number): number => Number.parseInt(groups[index]!, 16)
  const leadingZero = groups.slice(0, 5).every((_, index) => value(index) === 0)
  const isNat64 =
    value(0) === 0x0064 && value(1) === 0xff9b && groups.slice(2, 6).every((_, index) => value(index + 2) === 0)

  // Group 6 decides which form this is: `ffff` for mapped, `0` for compatible.
  // Anything else is an ordinary IPv6 address that merely starts with zeroes.
  const sixth = value(5)
  const mapped = leadingZero && sixth === 0xffff
  const compatible = leadingZero && sixth === 0 && (value(6) !== 0 || value(7) !== 0)
  if (!mapped && !compatible && !isNat64) return null

  const high = value(6)
  const low = value(7)
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.')
}

/** Why an address is unusable, or null when it is publicly routable. */
export function classifyAddress(address: string): string | null {
  // URL.hostname keeps IPv6 in brackets; strip brackets and any IPv6 zone id (%eth0).
  const host = address.replace(/^\[|\]$/g, '').split('%')[0]!.toLowerCase()

  // Loopback and the unspecified address are handled before the mapped-address
  // expansion, which would otherwise report `::1` as 0.0.0.1.
  if (isIP(host) === 6) {
    if (host === '::' || host === '::1') return 'loopback'
    if (/^0*(:0*)*$/.test(host)) return 'loopback'
  }

  const mapped = expandMappedIPv4(host)
  if (mapped) return classifyAddress(mapped)

  if (isIP(host) === 4) {
    for (const [pattern, reason] of PRIVATE_V4) if (pattern.test(host)) return reason
    return null
  }
  if (isIP(host) === 6) {
    if (/^f[cd][0-9a-f]{2}:/.test(host)) return 'unique-local'
    if (/^fe[89ab][0-9a-f]:/.test(host)) return 'link-local'
    if (/^ff[0-9a-f]{2}:/.test(host)) return 'multicast'
    return null
  }
  return null
}

/**
 * Rejects endpoints that could reach the database, the cloud metadata service
 * or an internal admin panel.
 *
 * The checks are deliberately split, because the old "production only" gate
 * made every staging and preview deployment an open SSRF pivot:
 *
 *  - a *literal* private address, or a hostname that is private by name, is
 *    always refused — there is no legitimate webhook target there;
 *  - resolving a public-looking name and checking where it points, plus the
 *    https requirement, applies in production, where a tunnel or a public name
 *    is always available.
 *
 * A developer who genuinely needs a local receiver opts in explicitly with
 * `ALLOW_PRIVATE_WEBHOOKS=1` rather than by not setting NODE_ENV.
 */
export async function assertPublicUrl(rawUrl: string): Promise<void> {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw badRequest('That endpoint URL could not be parsed')
  }
  if (url.username || url.password) throw badRequest('Credentials in the endpoint URL are not supported')

  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  const privateByName =
    BLOCKED_HOSTNAMES.has(host) || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')
  const literal = classifyAddress(host)

  if (!env.allowPrivateWebhooks && (privateByName || literal)) {
    throw badRequest(
      literal ? `That endpoint resolves to a ${literal} address` : 'That endpoint points at a private host',
    )
  }

  if (isIP(host) === 0 && !env.allowPrivateWebhooks) {
    let resolved: { address: string }[]
    try {
      resolved = await lookup(host, { all: true, verbatim: true })
    } catch {
      throw badRequest(`The host "${host}" could not be resolved`)
    }
    // Every answer must be public: a mixed A/AAAA set is how DNS rebinding hides.
    for (const entry of resolved) {
      const reason = classifyAddress(entry.address)
      if (reason) throw badRequest(`The host "${host}" resolves to a ${reason} address`)
    }
  }
}

/** Full policy: scheme, credentials, and destination. */
export async function assertUsableUrl(rawUrl: string): Promise<void> {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw badRequest('That endpoint URL could not be parsed')
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && !env.isProd)) {
    throw badRequest('Webhook endpoints must use https')
  }
  await assertPublicUrl(rawUrl)
}
