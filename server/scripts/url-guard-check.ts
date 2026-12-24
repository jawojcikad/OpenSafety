/**
 * Regression tests for the SSRF guard.
 *
 *   bun scripts/url-guard-check.ts
 *
 * The IPv4-mapped IPv6 case is here because it is invisible in review:
 * `new URL()` rewrites `::ffff:169.254.169.254` to `::ffff:a9fe:a9fe`, so a
 * dotted-quad pattern can never match, and a guard that looks correct passes
 * `https://[::ffff:a9fe:a9fe]/` — the cloud metadata endpoint.
 */
import { classifyAddress } from '../src/lib/url-guard'

let passed = 0
let failed = 0

function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passed += 1
    console.log(`  \x1b[32m✓\x1b[0m ${label}`)
  } else {
    failed += 1
    console.log(`  \x1b[31m✗\x1b[0m ${label}${detail === undefined ? '' : ` — ${String(detail)}`}`)
  }
}

const BLOCKED: [string, string][] = [
  ['127.0.0.1', 'IPv4 loopback'],
  ['10.0.0.1', 'IPv4 private'],
  ['172.16.0.1', 'IPv4 private'],
  ['192.168.1.1', 'IPv4 private'],
  ['169.254.169.254', 'cloud metadata (link-local)'],
  ['100.64.0.1', 'carrier-grade NAT'],
  ['0.0.0.0', 'this-network'],
  ['::1', 'IPv6 loopback'],
  ['::', 'IPv6 unspecified'],
  ['fe80::1', 'IPv6 link-local'],
  ['fc00::1', 'IPv6 unique-local'],
  ['fd00::1', 'IPv6 unique-local'],
  ['::ffff:7f00:1', 'IPv4-mapped loopback, hex form'],
  ['::ffff:127.0.0.1', 'IPv4-mapped loopback, dotted form'],
  ['::ffff:a00:1', 'IPv4-mapped 10.0.0.1'],
  ['::ffff:a9fe:a9fe', 'IPv4-mapped cloud metadata — the regression'],
  ['0:0:0:0:0:ffff:a9fe:a9fe', 'IPv4-mapped metadata, fully expanded'],
  ['0:0:0:0:0:ffff:127.0.0.1', 'IPv4-mapped loopback, expanded dotted form'],
  ['::a9fe:a9fe', 'IPv4-compatible metadata (deprecated form)'],
  ['::a00:1', 'IPv4-compatible 10.0.0.1'],
  ['64:ff9b::169.254.169.254', 'NAT64-embedded cloud metadata (dotted)'],
  ['64:ff9b::a9fe:a9fe', 'NAT64-embedded cloud metadata (hex)'],
  ['fe80::1%eth0', 'IPv6 link-local with zone id'],
  ['ff02::1', 'IPv6 multicast'],
  ['224.0.0.1', 'IPv4 multicast'],
  ['255.255.255.255', 'IPv4 broadcast'],
]

const PUBLIC: [string, string][] = [
  ['8.8.8.8', 'public IPv4'],
  ['1.1.1.1', 'public IPv4'],
  ['2606:4700:4700::1111', 'public IPv6'],
  ['2001:4860:4860::8888', 'public IPv6'],
  ['2001:db8::1', 'documentation range'],
  ['::ffff:8.8.8.8', 'IPv4-mapped public address'],
  ['::ffff:0808:0808', 'IPv4-mapped public address, hex form'],
]

console.log('\nSSRF guard classification\n')

for (const [address, note] of BLOCKED) {
  const reason = classifyAddress(address)
  check(`${address} is refused (${note})`, reason !== null, reason)
}

for (const [address, note] of PUBLIC) {
  check(`${address} is allowed (${note})`, classifyAddress(address) === null, classifyAddress(address))
}

console.log(`\n${failed === 0 ? '\x1b[32m' : '\x1b[31m'}${passed} passed, ${failed} failed\x1b[0m\n`)
process.exit(failed === 0 ? 0 : 1)
