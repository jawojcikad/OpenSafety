/**
 * TOTP (RFC 6238) — no dependency, and verifiable against the RFC's own
 * test vectors (see scripts/totp-check.ts).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { hashPassword, verifyPassword } from './password'

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(buffer: Buffer): string {
  let bits = 0
  let value = 0
  let output = ''
  for (const byte of buffer) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  return output
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/=+$/, '').replace(/\s/g, '')
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char)
    if (index < 0) continue
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

export function generateSecret(bytes = 20): string {
  return base32Encode(randomBytes(bytes))
}

function hotp(secret: Buffer, counter: number, digits = 6): string {
  const buffer = Buffer.alloc(8)
  buffer.writeBigUInt64BE(BigInt(counter))
  const digest = createHmac('sha1', secret).update(buffer).digest()
  const offset = digest[digest.length - 1]! & 0x0f
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff)
  return String(binary % 10 ** digits).padStart(digits, '0')
}

export function totp(secretBase32: string, atMs = Date.now(), stepSeconds = 30, digits = 6): string {
  const counter = Math.floor(atMs / 1000 / stepSeconds)
  return hotp(base32Decode(secretBase32), counter, digits)
}

/**
 * Verifies a submitted code, allowing `window` steps of clock drift in each
 * direction (phone clocks are routinely a minute or two off).
 */
export function verifyTotp(
  secretBase32: string,
  token: string,
  options: { atMs?: number; stepSeconds?: number; window?: number } = {},
): boolean {
  return matchTotp(secretBase32, token, options) !== null
}

export interface TotpMatch {
  /** The counter that matched, for replay protection. */
  counter: number
}

/**
 * Same check as `verifyTotp`, but reports *which* step matched.
 *
 * RFC 6238 §5.2 recommends rejecting a reused code, and without the counter
 * there is nothing to compare: a six-digit code stays valid across three
 * consecutive steps, so one observed code would otherwise satisfy every
 * challenge for the next minute and a half.
 */
export function matchTotp(
  secretBase32: string,
  token: string,
  options: { atMs?: number; stepSeconds?: number; window?: number } = {},
): TotpMatch | null {
  const { atMs = Date.now(), stepSeconds = 30, window = 1 } = options
  const cleaned = token.replace(/\s/g, '')
  if (!/^\d{6,8}$/.test(cleaned)) return null

  const counter = Math.floor(atMs / 1000 / stepSeconds)
  for (let drift = -window; drift <= window; drift += 1) {
    const candidate = counter + drift
    const expected = hotp(base32Decode(secretBase32), candidate)
    const a = Buffer.from(expected)
    const b = Buffer.from(cleaned.padStart(expected.length, '0'))
    if (a.length === b.length && timingSafeEqual(a, b)) return { counter: candidate }
  }
  return null
}

/** otpauth:// URI for authenticator apps — the standard enrolment format. */
export function otpauthUri(input: {
  secret: string
  account: string
  issuer: string
  digits?: number
  period?: number
}): string {
  const label = encodeURIComponent(`${input.issuer}:${input.account}`)
  const params = new URLSearchParams({
    secret: input.secret,
    issuer: input.issuer,
    algorithm: 'SHA1',
    digits: String(input.digits ?? 6),
    period: String(input.period ?? 30),
  })
  return `otpauth://totp/${label}?${params.toString()}`
}

/** Recovery codes are typed by hand, so spacing and case must not matter. */
const normaliseRecoveryCode = (code: string): string => code.replace(/[\s-]/g, '').toUpperCase()

/** 48 bits of entropy each: eight of them is a comfortable offline margin. */
const RECOVERY_BYTES = 6

/**
 * One-time recovery codes.
 *
 * Hashed with the same scrypt KDF as a password, each with its own random
 * salt. The previous implementation used one HMAC keyed by a constant that was
 * committed to this repository, so anyone holding a copy of `users.prefs` — a
 * backup, a replica, an unrelated SQL injection — could recover *every*
 * account's recovery codes offline, and those codes are accepted by the
 * unauthenticated `/api/mfa/recovery`. A data leak became a universal MFA reset.
 */
export async function generateRecoveryCodes(count = 8): Promise<{ codes: string[]; hashes: string[] }> {
  const codes = Array.from({ length: count }, () => {
    const raw = randomBytes(RECOVERY_BYTES).toString('hex').toUpperCase()
    return `${raw.slice(0, 6)}-${raw.slice(6, 12)}`
  })
  return { codes, hashes: await Promise.all(codes.map((code) => hashRecoveryCode(code))) }
}

export async function hashRecoveryCode(code: string): Promise<string> {
  return hashPassword(normaliseRecoveryCode(code))
}

export async function verifyRecoveryCode(code: string, stored: string): Promise<boolean> {
  return verifyPassword(normaliseRecoveryCode(code), stored)
}
