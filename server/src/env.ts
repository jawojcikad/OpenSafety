import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** …/server/src */
const srcDir = fileURLToPath(new URL('.', import.meta.url))
/** repository root */
const repoRoot = resolve(srcDir, '../..')

const num = (value: string | undefined, fallback: number) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

const DEFAULT_SECRET = 'dev-only-insecure-secret-change-me-opensafety'

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  /** Which SQL engine to run against. Both are first-class; see db/client.ts. */
  dbDriver: (process.env.DB_DRIVER ?? 'sqlite') as 'sqlite' | 'postgres',
  postgresUrl: process.env.POSTGRES_URL ?? process.env.DATABASE_URL ?? '',
  /** Pool size used by the postgres driver; 0 lets the driver decide. */
  postgresPoolMax: num(process.env.POSTGRES_POOL_MAX, 10),
  postgresReadReplicaUrl: process.env.POSTGRES_READ_REPLICA_URL ?? '',
  /** Shared cache/pubsub. Empty falls back to the in-process implementation. */
  redisUrl: process.env.REDIS_URL ?? '',
  isProd: process.env.NODE_ENV === 'production',
  host: process.env.HOST ?? '0.0.0.0',
  port: num(process.env.PORT, 8787),

  databasePath: process.env.DATABASE_PATH ?? resolve(repoRoot, 'server/data/safeguard.db'),
  uploadDir: process.env.UPLOAD_DIR ?? resolve(repoRoot, 'server/data/uploads'),

  jwtSecret: process.env.JWT_SECRET ?? DEFAULT_SECRET,
  accessTtlSeconds: num(process.env.ACCESS_TTL, 60 * 30), // 30 min
  refreshTtlSeconds: num(process.env.REFRESH_TTL, 60 * 60 * 24 * 30), // 30 days

  webDist: resolve(repoRoot, 'web/dist'),
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),

  maxUploadBytes: num(process.env.MAX_UPLOAD_BYTES, 12 * 1024 * 1024),

  /** Outbound mail. Empty = log-only preview transport. */
  smtpUrl: process.env.SMTP_URL ?? '',
  smtpToken: process.env.SMTP_TOKEN ?? '',
  /** Shared secret for signing instance-level exports. */
  encryptionKey: process.env.ENCRYPTION_KEY ?? 'dev-only-encryption-key-change-me-32bytes',
  /** Allow any *authenticated* user to hit rate limits without a proxy in front. */
  trustProxy: process.env.TRUST_PROXY === '1',
  /**
   * The origin this deployment is reachable at.
   *
   * OIDC requires `redirect_uri` to match a registered value exactly, and it is
   * the URL the authorization code is handed back to. Deriving it from the
   * request's `Host` header lets anyone who can spoof that header choose where
   * the code goes, so it is configured instead — falling back to the request
   * origin only in development.
   */
  publicOrigin: (process.env.PUBLIC_ORIGIN ?? '').replace(/\/+$/, ''),
  /** Escape hatch for pointing a webhook at a local receiver while developing. */
  allowPrivateWebhooks: process.env.ALLOW_PRIVATE_WEBHOOKS === '1',
  logSql: process.env.LOG_SQL === '1',
} as const

export function ensureRuntimeDirs(): void {
  mkdirSync(dirname(env.databasePath), { recursive: true })
  mkdirSync(env.uploadDir, { recursive: true })
}

export const cacheConfigured = (): boolean => Boolean(env.redisUrl)

export function describeEnv(): Record<string, string | number | boolean | string[]> {
  return {
    nodeEnv: env.nodeEnv,
    dbDriver: env.dbDriver,
    redisConfigured: Boolean(env.redisUrl),
    port: env.port,
    databasePath: env.databasePath,
    uploadDir: env.uploadDir,
    corsOrigins: env.corsOrigins,
    jwtSecretConfigured: env.jwtSecret !== DEFAULT_SECRET,
  }
}
