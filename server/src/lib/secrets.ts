/**
 * Envelope encryption for the secrets this application must be able to *read*
 * back: an OIDC client secret, a TOTP seed, a webhook signing secret.
 *
 * A hash would be wrong for all three — the server has to present the client
 * secret and recompute the HMAC — so they are encrypted with AES-256-GCM under
 * `ENCRYPTION_KEY`.
 *
 * The ciphertext is self-describing (`v1.<iv>.<tag>.<ciphertext>`), which means
 * the key can be rotated later without a schema change: old rows stay readable
 * under the old key, new rows are written under the new one.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { env } from '../env'

const ALGORITHM = 'aes-256-gcm'
const PREFIX = 'v1'

/** The key, derived from whatever the operator configured. */
function key(): Buffer {
  return createHash('sha256').update(env.encryptionKey).digest()
}

/** True when the value is already ciphertext rather than a plaintext legacy row. */
export const isEncrypted = (value: string): boolean => value.startsWith(`${PREFIX}.`)

/**
 * Encrypts a secret for storage. An empty value stays empty, so "no client
 * secret configured" does not become a non-empty row.
 */
export function encryptSecret(plaintext: string): string {
  if (!plaintext) return plaintext
  if (isEncrypted(plaintext)) return plaintext

  const iv = randomBytes(12)
  const cipher = createCipheriv(ALGORITHM, key(), iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [PREFIX, iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.')
}

/**
 * Decrypts a stored secret.
 *
 * A value that was never encrypted passes through unchanged, so an existing
 * deployment keeps working after the upgrade and re-encrypts lazily on the next
 * write. A genuinely corrupt ciphertext fails loudly rather than silently
 * becoming an empty secret, which would look like "SSO is misconfigured".
 */
export function decryptSecret(stored: string): string {
  if (!stored || !isEncrypted(stored)) return stored

  const [, ivPart, tagPart, dataPart] = stored.split('.')
  if (!ivPart || !tagPart || !dataPart) throw new Error('Malformed encrypted secret')

  const decipher = createDecipheriv(ALGORITHM, key(), Buffer.from(ivPart, 'base64url'))
  decipher.setAuthTag(Buffer.from(tagPart, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(dataPart, 'base64url')), decipher.final()]).toString('utf8')
}
