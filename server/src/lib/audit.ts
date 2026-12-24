import { createHash } from 'node:crypto'
import { asc, desc, eq, sql } from 'drizzle-orm'
import { auditLog } from '../db/schema'
import { db } from '../db/client'
import { newId } from './ids'
import { broadcast } from './sse'

export interface AuditInput {
  userId?: string | null
  actorName?: string
  action: string
  entity: string
  entityId?: string | null
  summary: string
  meta?: Record<string, unknown> | null
  ip?: string | null
  requestId?: string | null
  orgId?: string | null
}

/** The genesis value of the per-instance audit chain. */
export const CHAIN_SEED = '0'.repeat(64)

/** Current hash formula. Bump only with a migration that backfills the column. */
export const CHAIN_VERSION = 2

export interface ChainEntry {
  orgId?: string | null
  action: string
  entity: string
  entityId?: string | null
  summary: string
  at: Date
  seq?: number
  userId?: string | null
  actorName?: string | null
}

/**
 * Tamper-evident chaining.
 *
 * hash = sha256(prevHash | canonical fields)
 *
 * Any edit or deletion of a historical entry changes that entry's hash, which
 * breaks every subsequent link. `/api/audit/verify` walks the chain and
 * reports the first divergence, so an auditor can prove the trail was not
 * rewritten after the fact.
 *
 * Version 1 covered only what the entry *said* — instance, action, entity,
 * summary, timestamp. It did not cover *who* said it, so rewriting `user_id`,
 * `actor_name` or `meta` on a row left the chain reporting `ok: true`. For a
 * compliance trail that is the one attribute that has to be unforgeable, so
 * version 2 adds the sequence number and the attribution.
 *
 * The version is stored per row rather than assumed, so a chain written before
 * the upgrade still verifies against the formula that produced it.
 */
/**
 * Deterministic JSON serialisation with recursively sorted object keys.
 *
 * PostgreSQL `jsonb` reorders object keys on storage (by key length, then
 * lexicographically), whereas SQLite preserves insertion order. Sorting keys
 * guarantees `chainHash` computes the exact same digest on both engines.
 */
function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export function chainHash(entry: ChainEntry, prevHash: string, version = CHAIN_VERSION): string {
  const fields = [
    prevHash,
    entry.orgId ?? '',
    entry.action,
    entry.entity,
    entry.entityId ?? '',
    entry.summary,
    // Seconds, not milliseconds: `timestamp` columns round-trip through
    // whole seconds, so hashing milliseconds would make every freshly
    // written row look tampered with on the next verification.
    String(Math.floor(new Date(entry.at).getTime() / 1000)),
  ]

  if (version >= 2) {
    // `meta` and `ip` are JSON/nullable and are folded in as stable text.
    fields.push(
      String(entry.seq ?? ''),
      entry.userId ?? '',
      entry.actorName ?? '',
      canonicalJson((entry as { meta?: unknown }).meta ?? null),
      (entry as { ip?: string | null }).ip ?? '',
    )
  }

  return createHash('sha256').update(fields.join('|')).digest('hex')
}

async function headOf(orgId: string | null): Promise<string> {
  const [last] = await db
    .select({ hash: auditLog.hash })
    .from(auditLog)
    .where(orgId ? eq(auditLog.orgId, orgId) : undefined)
    .orderBy(desc(auditLog.seq))
    .limit(1)
  return last?.hash ?? CHAIN_SEED
}

async function nextSeq(): Promise<number> {
  const [row] = await db.select({ max: sql<number | null>`max(${auditLog.seq})` }).from(auditLog)
  return (row?.max ?? 0) + 1
}

/** A lost race on the unique `seq` index, as opposed to any other fault. */
const isSeqConflict = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error)
  return /UNIQUE constraint failed: audit_log\.seq|duplicate key value violates unique constraint/i.test(message)
}

/**
 * Append-only trail. Never throws: an audit failure must not fail the action
 * being audited, but it is logged to stderr.
 */
export function record(input: AuditInput): void {
  void recordSync(input).catch((error: unknown) => {
    console.error('[audit] failed to record', input.action, error)
  })
}

/**
 * Writes the audit entry and its chain link in one insert — used where the
 * chain must not be able to lag behind the log itself.
 */
/**
 * Writes the entry and its chain link in a single insert, so the chain can
 * never lag behind the log itself.
 */
export async function recordSync(input: AuditInput): Promise<void> {
  const row = {
    orgId: input.orgId ?? null,
    action: input.action,
    entity: input.entity,
    entityId: input.entityId ?? null,
    summary: input.summary,
    at: new Date(),
  }
  const prevHash = await headOf(input.orgId ?? null)
  const id = newId('aud')
  // `seq` is allocated by reading the current maximum, so two concurrent
  // writers can pick the same one. `audit_log.seq` is unique, and without a
  // retry the loser throws *after* its mutation has already been committed —
  // turning a successful write into a 500 (and, for webhook registration,
  // losing the one-time signing secret). Retrying recomputes both the head and
  // the sequence, so the chain stays correct.
  const actorName = input.actorName ?? 'System'
  let inserted = false
  for (let attempt = 0; attempt < 5 && !inserted; attempt += 1) {
    const seq = await nextSeq()
    const chainHead = attempt === 0 ? prevHash : await headOf(input.orgId ?? null)
    const entry = {
      ...row,
      seq,
      userId: input.userId ?? null,
      actorName,
      meta: input.meta ?? null,
      ip: input.ip ?? null,
    }
    try {
      await db.insert(auditLog).values({
        id,
        at: row.at,
        seq,
        userId: input.userId ?? null,
        actorName,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId ?? null,
        summary: input.summary,
        meta: input.meta ?? null,
        ip: input.ip ?? null,
        requestId: input.requestId ?? null,
        orgId: input.orgId ?? null,
        prevHash: chainHead,
        hash: chainHash(entry, chainHead, CHAIN_VERSION),
        chainVersion: CHAIN_VERSION,
      })
      inserted = true
    } catch (error) {
      if (!isSeqConflict(error)) throw error
      // Back off a little so the winner has finished committing.
      await Bun.sleep(5 * (attempt + 1))
    }
  }
  if (!inserted) {
    // Contention this persistent is a real fault, but the caller's mutation has
    // already happened: failing loudly here would report a failed write for work
    // that is durably done. Report it and move on.
    console.error('[audit] could not allocate a sequence after 5 attempts', input.action)
    return
  }
  broadcast(
    'activity',
    {
      id: null,
      orgId: input.orgId ?? null,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId ?? null,
      summary: input.summary,
      actorName: input.actorName ?? 'System',
      at: row.at.toISOString(),
    },
    input.orgId ?? null,
  )
}

/** Walks an instance's chain and reports the first broken link. */
export async function verifyChain(orgId: string | null, limit = 20_000): Promise<{
  ok: boolean
  checked: number
  brokenAt: { id: string; seq: number; at: string; action: string; reason: 'hash-mismatch' | 'link-mismatch' } | null
}> {
  const rows = await db
    .select()
    .from(auditLog)
    .where(orgId ? eq(auditLog.orgId, orgId) : undefined)
    .orderBy(asc(auditLog.seq))
    .limit(limit)

  let prev = CHAIN_SEED
  let checked = 0

  for (const row of rows) {
    if (!row.hash) continue // entry predates chaining
    checked += 1

    if (row.prevHash !== prev) {
      return {
        ok: false,
        checked,
        brokenAt: { id: row.id, seq: row.seq, at: row.at.toISOString(), action: row.action, reason: 'link-mismatch' },
      }
    }
    // Each row is checked against the formula that produced it, so chains
    // written before version 2 keep verifying.
    if (chainHash(row, row.prevHash ?? CHAIN_SEED, row.chainVersion ?? 1) !== row.hash) {
      return {
        ok: false,
        checked,
        brokenAt: { id: row.id, seq: row.seq, at: row.at.toISOString(), action: row.action, reason: 'hash-mismatch' },
      }
    }
    prev = row.hash
  }

  return { ok: true, checked, brokenAt: null }
}

/**
 * Recovery path for a broken chain.
 *
 * Rewriting history silently would defeat the point of the chain, so a repair
 * (a) only runs when explicitly asked for, (b) records what it re-anchored in a
 * fresh `audit.chain_reanchored` entry, and (c) is itself the first link of the
 * new chain. Legacy entries with no hash are linked in without being modified.
 */
export async function reanchorChain(orgId: string | null): Promise<{ relinked: number; reason: string | null }> {
  const before = await verifyChain(orgId)
  const rows = await db
    .select()
    .from(auditLog)
    .where(orgId ? eq(auditLog.orgId, orgId) : undefined)
    .orderBy(asc(auditLog.seq))

  let prev = CHAIN_SEED
  let relinked = 0

  for (const row of rows) {
    const hash = chainHash(row, prev, CHAIN_VERSION)
    if (row.hash !== hash || row.prevHash !== prev || row.chainVersion !== CHAIN_VERSION) {
      await db
        .update(auditLog)
        .set({ prevHash: prev, hash, chainVersion: CHAIN_VERSION })
        .where(eq(auditLog.id, row.id))
      relinked += 1
    }
    prev = hash
  }

  if (!before.ok && relinked > 0) {
    await recordSync({
      actorName: 'System',
      orgId,
      action: 'audit.chain_reanchored',
      entity: 'audit',
      entityId: null,
      summary: `Audit chain re-anchored after tampering was detected at entry ${before.brokenAt?.id}`,
      meta: { brokenAt: before.brokenAt, relinked },
    })
  }

  return { relinked, reason: before.brokenAt?.reason ?? null }
}
