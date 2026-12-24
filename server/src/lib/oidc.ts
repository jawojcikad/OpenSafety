/**
 * Minimal OIDC relying-party implementation.
 *
 * Authorization Code flow with PKCE (S256), `state` + `nonce` validation, and
 * RS256/ES256 ID-token verification against the provider's JWKS. Enough to
 * federate with Entra ID, Okta, Google, Keycloak and friends without pulling in
 * an identity library.
 */
import { createHash, createPublicKey, createVerify, randomBytes, timingSafeEqual } from 'node:crypto'
import { env } from '../env'
import { assertUsableUrl } from './url-guard'

export interface OidcDiscovery {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  userinfo_endpoint?: string
  jwks_uri: string
  end_session_endpoint?: string
}

export interface OidcConnectionConfig {
  issuer: string
  clientId: string
  clientSecret: string
  scopes: string
  authorizationEndpoint?: string | null
  tokenEndpoint?: string | null
  userinfoEndpoint?: string | null
  jwksUri?: string | null
}

export interface OidcProfile {
  subject: string
  email: string | null
  emailVerified: boolean
  name: string | null
  givenName: string | null
  familyName: string | null
  picture: string | null
  groups: string[]
}

const cache = new Map<string, { value: unknown; expiresAt: number }>()

async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && hit.expiresAt > Date.now()) return hit.value as T
  const value = await load()
  cache.set(key, { value, expiresAt: Date.now() + ttlMs })
  return value
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url')
}

/* ------------------------------------------------------------------ *
 * Discovery
 * ------------------------------------------------------------------ */

async function guardOidcUrl(rawUrl: string): Promise<void> {
  // In production enforce the full SSRF guard (HTTPS + public IP); in dev/test
  // allow localhost IdPs (e.g. local Keycloak / smoke test mock) unless pointing
  // at cloud metadata or non-loopback private ranges.
  if (env.isProd) {
    await assertUsableUrl(rawUrl)
    return
  }
  const parsed = new URL(rawUrl)
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('OIDC endpoints must use http or https')
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return
  await assertUsableUrl(rawUrl)
}

export async function discover(issuer: string): Promise<OidcDiscovery> {
  const base = issuer.replace(/\/+$/, '')
  const discoveryUrl = `${base}/.well-known/openid-configuration`
  await guardOidcUrl(discoveryUrl)
  return cached(`oidc:${base}`, 10 * 60_000, async () => {
    const response = await fetch(discoveryUrl, {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) throw new Error(`OIDC discovery failed for ${base} (HTTP ${response.status})`)
    const document = (await response.json()) as Partial<OidcDiscovery>
    if (!document.authorization_endpoint || !document.token_endpoint || !document.jwks_uri) {
      throw new Error(`OIDC discovery document for ${base} is missing required endpoints`)
    }
    return {
      issuer: document.issuer ?? base,
      authorization_endpoint: document.authorization_endpoint,
      token_endpoint: document.token_endpoint,
      userinfo_endpoint: document.userinfo_endpoint,
      jwks_uri: document.jwks_uri,
      end_session_endpoint: document.end_session_endpoint,
    }
  })
}

/* ------------------------------------------------------------------ *
 * Authorization request
 * ------------------------------------------------------------------ */

export interface AuthorizeParams {
  url: string
  state: string
  nonce: string
  verifier: string
}

export function buildAuthorizeUrl(input: {
  discovery: OidcDiscovery
  config: OidcConnectionConfig
  redirectUri: string
  loginHint?: string
}): AuthorizeParams {
  const state = randomBytes(16).toString('base64url')
  const nonce = randomBytes(16).toString('base64url')
  const verifier = randomBytes(48).toString('base64url')
  const challenge = base64url(createHash('sha256').update(verifier).digest())

  const url = new URL(
    input.config.authorizationEndpoint ?? input.discovery.authorization_endpoint,
  )
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', input.config.clientId)
  url.searchParams.set('redirect_uri', input.redirectUri)
  url.searchParams.set('scope', input.config.scopes || 'openid email profile')
  url.searchParams.set('state', state)
  url.searchParams.set('nonce', nonce)
  url.searchParams.set('code_challenge', challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  if (input.loginHint) url.searchParams.set('login_hint', input.loginHint)

  return { url: url.toString(), state, nonce, verifier }
}

/* ------------------------------------------------------------------ *
 * Token exchange + validation
 * ------------------------------------------------------------------ */

interface Jwk {
  kid: string
  kty: string
  alg?: string
  n?: string
  e?: string
  crv?: string
  x?: string
  y?: string
}

async function jwks(uri: string): Promise<Jwk[]> {
  await guardOidcUrl(uri)
  return cached(`jwks:${uri}`, 10 * 60_000, async () => {
    const response = await fetch(uri, { redirect: 'error', signal: AbortSignal.timeout(8000) })
    if (!response.ok) throw new Error(`JWKS fetch failed (HTTP ${response.status})`)
    return ((await response.json()) as { keys?: Jwk[] }).keys ?? []
  })
}

function publicKeyFor(key: Jwk): ReturnType<typeof createPublicKey> {
  if (key.kty === 'RSA') {
    return createPublicKey({
      key: {
        kty: 'RSA',
        n: key.n,
        e: key.e,
      },
      format: 'jwk',
    })
  }
  if (key.kty === 'EC') {
    return createPublicKey({
      key: { kty: 'EC', crv: key.crv, x: key.x, y: key.y },
      format: 'jwk',
    })
  }
  throw new Error(`Unsupported JWK key type ${key.kty}`)
}

const ALG_TO_SPEC: Record<string, { digest: string; kty: 'RSA' | 'EC' }> = {
  RS256: { digest: 'RSA-SHA256', kty: 'RSA' },
  RS384: { digest: 'RSA-SHA384', kty: 'RSA' },
  RS512: { digest: 'RSA-SHA512', kty: 'RSA' },
  ES256: { digest: 'sha256', kty: 'EC' },
  ES384: { digest: 'sha384', kty: 'EC' },
  ES512: { digest: 'sha512', kty: 'EC' },
}

export function verifyIdToken(input: {
  token: string
  keys: Jwk[]
  issuer: string
  clientId: string
  nonce: string
  nowMs?: number
}): Record<string, unknown> {
  const parts = input.token.split('.')
  if (parts.length !== 3) throw new Error('ID token is not a JWT')

  const header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8')) as {
    alg?: string
    kid?: string
  }
  const spec = header.alg ? ALG_TO_SPEC[header.alg] : undefined
  if (!spec) throw new Error(`Unsupported ID token algorithm "${header.alg ?? 'none'}"`)

  const candidates = input.keys.filter(
    (key) => key.kty === spec.kty && (!header.kid || key.kid === header.kid),
  )
  if (candidates.length === 0) throw new Error(`No JWKS key matches kid "${header.kid ?? 'unknown'}"`)

  const signed = `${parts[0]}.${parts[1]}`
  const signature = Buffer.from(parts[2]!, 'base64url')
  let verified = false
  let payload = ''

  for (const key of candidates) {
    const verifier = createVerify(spec.digest)
    verifier.update(signed)
    verifier.end()
    try {
      const publicKey = publicKeyFor(key)
      // JWS ECDSA signatures use raw IEEE P1363 (r || s) encoding, not ASN.1 DER.
      const ok =
        spec.kty === 'EC'
          ? verifier.verify({ key: publicKey, dsaEncoding: 'ieee-p1363' }, signature)
          : verifier.verify(publicKey, signature)
      if (ok) {
        verified = true
        payload = Buffer.from(parts[1]!, 'base64url').toString('utf8')
        break
      }
    } catch {
      /* try the next key */
    }
  }

  if (!verified) throw new Error('ID token signature is not valid')

  const claims = JSON.parse(payload) as Record<string, unknown>
  const now = Math.floor((input.nowMs ?? Date.now()) / 1000)

  if (typeof claims.sub !== 'string' || claims.sub.length === 0) throw new Error('ID token is missing subject')
  if (typeof claims.exp !== 'number') throw new Error('ID token is missing expiry')
  if (claims.exp < now - 60) throw new Error('ID token has expired')
  if (typeof claims.nbf === 'number' && claims.nbf > now + 60) throw new Error('ID token is not valid yet')
  if (typeof claims.iat === 'number' && claims.iat > now + 300) throw new Error('ID token was issued in the future')
  if (claims.iss !== input.issuer && String(claims.iss).replace(/\/+$/, '') !== input.issuer.replace(/\/+$/, '')) {
    throw new Error(`ID token issuer "${claims.iss}" does not match "${input.issuer}"`)
  }
  const audience = Array.isArray(claims.aud) ? claims.aud.map(String) : [String(claims.aud)]
  if (!audience.includes(input.clientId)) throw new Error('ID token audience does not include this client')
  if (claims.azp !== undefined && audience.length > 1 && String(claims.azp) !== input.clientId) {
    throw new Error('ID token azp does not match this client')
  }
  if (input.nonce && claims.nonce !== input.nonce) throw new Error('ID token nonce mismatch')

  return claims
}

function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

export interface OidcLoginResult {
  profile: OidcProfile
  claims: Record<string, unknown>
}

export async function completeLogin(input: {
  code: string
  verifier: string
  nonce: string
  config: OidcConnectionConfig
  discovery: OidcDiscovery
  redirectUri: string
  state?: string
  expectedState?: string
}): Promise<OidcLoginResult> {
  if (input.expectedState !== undefined && !constantTimeEquals(input.expectedState, input.state ?? '')) {
    throw new Error('OIDC state mismatch — possible CSRF')
  }

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    client_id: input.config.clientId,
    code_verifier: input.verifier,
  })

  const tokenEndpoint = input.config.tokenEndpoint ?? input.discovery.token_endpoint
  await guardOidcUrl(tokenEndpoint)

  const tokenHeaders: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json',
  }
  if (input.config.clientSecret) {
    tokenHeaders.Authorization = `Basic ${Buffer.from(`${input.config.clientId}:${input.config.clientSecret}`).toString('base64')}`
  }

  const response = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: tokenHeaders,
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  })

  if (!response.ok) {
    throw new Error(`Token endpoint returned HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`)
  }

  const tokens = (await response.json()) as {
    access_token: string
    id_token?: string
    token_type?: string
  }

  const keys = await jwks(input.config.jwksUri ?? input.discovery.jwks_uri)
  if (!tokens.id_token) throw new Error('Provider did not return an ID token')

  const claims = verifyIdToken({
    token: tokens.id_token,
    keys,
    issuer: input.config.issuer,
    clientId: input.config.clientId,
    nonce: input.nonce,
  })

  // Userinfo is optional but gives us the claims we need to provision a user.
  const userinfoEndpoint = input.config.userinfoEndpoint ?? input.discovery.userinfo_endpoint
  let userinfo: Record<string, unknown> = {}
  if (userinfoEndpoint) {
    await guardOidcUrl(userinfoEndpoint)
    const infoResponse = await fetch(userinfoEndpoint, {
      headers: { Authorization: `Bearer ${tokens.access_token}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
    if (infoResponse.ok) userinfo = (await infoResponse.json()) as Record<string, unknown>
  }

  const email = (claims.email ?? userinfo.email) as string | undefined
  const profile: OidcProfile = {
    subject: String(claims.sub),
    email: email ?? null,
    emailVerified: Boolean(claims.email_verified ?? userinfo.email_verified),
    name: (claims.name ?? userinfo.name) as string | undefined ?? null,
    givenName: (claims.given_name ?? userinfo.given_name) as string | undefined ?? null,
    familyName: (claims.family_name ?? userinfo.family_name) as string | undefined ?? null,
    picture: (claims.picture ?? userinfo.picture) as string | undefined ?? null,
    groups: Array.isArray(claims.groups)
      ? (claims.groups as unknown[]).map(String)
      : typeof claims.groups === 'string'
        ? [claims.groups]
        : [],
  }

  return { profile, claims }
}

/** Domain rule for auto-assignment, e.g. `acme.com`. */
export function emailMatchesDomain(email: string | null, domain: string | null): boolean {
  if (!email || !domain) return false
  const candidate = domain.trim().toLowerCase().replace(/^@/, '')
  return email.toLowerCase().endsWith(`@${candidate}`)
}
