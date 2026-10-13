import { createHash, randomBytes, randomUUID } from 'node:crypto'

/** Sortable, prefixed id: `ins_lQ8fZx91aB`. */
export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString('base64url')}`
}

export const uuid = (): string => randomUUID()

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

/** URL-safe random secret (QR tokens, refresh tokens). */
export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString('base64url')
}

export function hueFromString(value: string): number {
  const digest = createHash('md5').update(value).digest()
  return digest[0] * 360 / 255
}
