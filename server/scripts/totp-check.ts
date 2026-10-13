/**
 * Verifies the TOTP implementation against RFC 6238 appendix B (SHA-1).
 *   bun run scripts/totp-check.ts
 */
import { base32Decode, generateSecret, otpauthUri, totp, verifyTotp } from '../src/lib/totp'

// RFC 6238 test key for SHA-1 is the ASCII string "12345678901234567890".
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
const vectors: { time: number; code: string }[] = [
  { time: 59, code: '287082' },
  { time: 1111111109, code: '081804' },
  { time: 1111111111, code: '050471' },
  { time: 1234567890, code: '005924' },
  { time: 2000000000, code: '279037' },
]

let failures = 0
console.log('\nRFC 6238 SHA-1 test vectors')

for (const vector of vectors) {
  const actual = totp(RFC_SECRET, vector.time * 1000)
  const ok = actual === vector.code
  if (!ok) failures += 1
  console.log(`  ${ok ? '✓' : '✗'} t=${vector.time} expected ${vector.code}, got ${actual}`)
}

const secret = generateSecret()
const now = Date.now()
const code = totp(secret, now)

console.log('\nround trip')
const checks: [string, boolean][] = [
  ['fresh code verifies', verifyTotp(secret, code)],
  ['wrong code rejected', !verifyTotp(secret, '000000'.replace(/^$/, code === '000000' ? '111111' : '000000'))],
  ['garbage rejected', !verifyTotp(secret, 'not-a-code')],
  ['one step back still accepted (±1 window)', verifyTotp(secret, totp(secret, now - 30_000))],
  ['ten steps back rejected', !verifyTotp(secret, totp(secret, now - 300_000))],
  ['base32 round trip', base32Decode(secret).length === 20],
  ['otpauth uri well formed', otpauthUri({ secret, account: 'a@b.c', issuer: 'OpenSafety' }).startsWith('otpauth://totp/')],
]

for (const [label, ok] of checks) {
  if (!ok) failures += 1
  console.log(`  ${ok ? '✓' : '✗'} ${label}`)
}

console.log(failures === 0 ? '\nAll TOTP checks passed\n' : `\n${failures} TOTP check(s) failed\n`)
process.exit(failures === 0 ? 0 : 1)
