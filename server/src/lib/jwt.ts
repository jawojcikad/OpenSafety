import { createHmac, timingSafeEqual } from 'node:crypto'

export interface JwtClaims {
  sub: string
  role: string
  email: string
  name: string
  /** Instance the token is scoped to; absent means "resolve per request". */
  orgId?: string
  /** False while the second factor is still outstanding. */
  mfa?: boolean
  iat: number
  exp: number
  jti?: string
}

const encode = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')

export function signJwt(
  payload: Omit<JwtClaims, 'iat' | 'exp'>,
  secret: string,
  ttlSeconds: number,
): string {
  const issuedAt = Math.floor(Date.now() / 1000)
  const claims: JwtClaims = { ...payload, iat: issuedAt, exp: issuedAt + ttlSeconds }
  const head = encode({ alg: 'HS256', typ: 'JWT' })
  const body = encode(claims)
  const signature = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url')
  return `${head}.${body}.${signature}`
}

/** Returns the claims when the signature and expiry are valid, otherwise null. */
export function verifyJwt(token: string, secret: string): JwtClaims | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null

  const expected = createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest('base64url')
  const expectedBuffer = Buffer.from(expected)
  const actualBuffer = Buffer.from(parts[2] ?? '')
  if (
    expectedBuffer.length !== actualBuffer.length ||
    !timingSafeEqual(expectedBuffer, actualBuffer)
  ) {
    return null
  }

  try {
    const header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8')) as { alg?: string }
    if (header.alg !== 'HS256') return null
    const claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as JwtClaims
    if (typeof claims.exp !== 'number' || claims.exp * 1000 <= Date.now()) return null
    if (typeof claims.sub !== 'string') return null
    return claims
  } catch {
    return null
  }
}
