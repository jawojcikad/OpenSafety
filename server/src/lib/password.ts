import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCallback) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>

const ALGORITHM = 'scrypt'
const KEY_LENGTH = 64
// OWASP-recommended scrypt parameters (N=2^14, r=8, p=1).
const PARAMS = { N: 16384, r: 8, p: 1, maxmem: 96 * 1024 * 1024 }

/** Returns `scrypt$<salt>$<hash>` (base64url). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const derived = await scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, PARAMS)
  return `${ALGORITHM}$${salt.toString('base64url')}$${derived.toString('base64url')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algorithm, saltPart, hashPart] = stored.split('$')
  if (algorithm !== ALGORITHM || !saltPart || !hashPart) return false

  const expected = Buffer.from(hashPart, 'base64url')
  const derived = await scrypt(password.normalize('NFKC'), Buffer.from(saltPart, 'base64url'), expected.length, PARAMS)
  if (derived.length !== expected.length) return false
  return timingSafeEqual(derived, expected)
}

export function passwordProblems(password: string): string[] {
  const problems: string[] = []
  if (password.length < 8) problems.push('at least 8 characters')
  if (!/[a-zA-Z]/.test(password)) problems.push('a letter')
  if (!/[0-9]/.test(password)) problems.push('a number')
  return problems
}
