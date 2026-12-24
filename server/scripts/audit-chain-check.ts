/**
 * Tamper-evidence regression test.
 *
 *   bun scripts/audit-chain-check.ts
 *
 * Runs against a throwaway copy of the database and deliberately rewrites rows
 * to prove the chain notices, restoring each one afterwards. The reviewer's
 * original finding was that `user_id`, `actor_name`, `meta` and `ip` could all
 * be rewritten and the chain still reported `ok: true` — which made
 * "tamper-evident" true only of the summary text.
 *
 * The database handle is opened once against the copy, so `DATABASE_PATH` has to
 * be set before anything is imported; re-importing the modules would not rebind
 * an already-initialised handle.
 */
process.env.DATABASE_PATH = '/tmp/opensafety-audit-chain-check.db'

import { cpSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { Database } from 'bun:sqlite'

const source = resolve(new URL('../data/safeguard.db', import.meta.url).pathname)
const scratch = process.env.DATABASE_PATH

let passed = 0
let failed = 0

function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passed += 1
    console.log(`  \x1b[32m✓\x1b[0m ${label}`)
  } else {
    failed += 1
    console.log(`  \x1b[31m✗\x1b[0m ${label}`)
    if (detail !== undefined) console.log(`      ${String(detail).slice(0, 200)}`)
  }
}

// Checkpoint WAL so the copied file contains every committed audit row.
{
  const srcDb = new Database(source)
  srcDb.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  srcDb.close()
}
cpSync(source, scratch)

// Imported dynamically, and only once: ES module `import` statements are
// hoisted above module-level statements, so a static import would have evaluated
// `env.ts` before DATABASE_PATH was set and opened the *real* database.
const { verifyChain } = await import('../src/lib/audit')

const raw = new Database(scratch)
const defaultOrg = raw.query("SELECT id FROM organizations WHERE slug = 'default' LIMIT 1").get() as {
  id: string
} | null
const orgId = defaultOrg?.id ?? 'org_default'
const target = raw
  .query('SELECT id, seq FROM audit_log WHERE org_id = ? AND chain_version = 2 ORDER BY seq DESC LIMIT 1')
  .get(orgId) as { id: string; seq: number } | null

console.log('\nAudit chain tamper evidence\n')

if (!target) {
  check('a version-2 audit row exists to tamper with', false, 'run the seed first')
} else {
  const clean = await verifyChain(orgId)
  check(
    `the untouched chain verifies (${clean.checked} entries, mixed hash versions)`,
    clean.ok,
    clean.brokenAt ? JSON.stringify(clean.brokenAt) : undefined,
  )

  /**
   * Rewrites one field of the newest version-2 row, verifies that the chain
   * breaks at exactly that row, then puts the original value back.
   */
  const tamper = async (label: string, column: string, forged: string | number | null): Promise<void> => {
    const before = raw.query(`SELECT ${column} AS value FROM audit_log WHERE id = ?`).get(target.id) as {
      value: unknown
    }
    raw.run(`UPDATE audit_log SET ${column} = ? WHERE id = ?`, [forged, target.id])

    const result = await verifyChain(orgId)
    const caughtAtRow = !result.ok && result.brokenAt?.seq === target.seq
    check(
      `rewriting ${label} is detected at seq ${target.seq}`,
      caughtAtRow,
      `ok=${result.ok} brokenAt=${JSON.stringify(result.brokenAt)}`,
    )

    // Put it back, and prove the chain is whole again.
    raw.run(`UPDATE audit_log SET ${column} = ? WHERE id = ?`, [before.value as string, target.id])
    const restored = await verifyChain(orgId)
    check(
      `the chain verifies again after ${label} is restored`,
      restored.ok,
      restored.brokenAt ? JSON.stringify(restored.brokenAt) : undefined,
    )
  }

  console.log('')
  await tamper('actor_name', 'actor_name', 'Mallory')
  await tamper('user_id', 'user_id', 'usr_attacker')
  await tamper('meta', 'meta', '{"forged":true}')
  await tamper('ip', 'ip', '10.0.0.1')
  await tamper('summary', 'summary', 'nothing to see here')
  await tamper('action', 'action', 'user.deleted')
  await tamper('the timestamp', 'at', 0)

  // Deleting cannot be undone, so these run last and reload the file.
  console.log('')

  // A *middle* row: every later entry points at a hash that no longer exists.
  cpSync(source, scratch)
  const middle = raw
    .query('SELECT id, seq FROM audit_log WHERE org_id = ? AND chain_version = 2 ORDER BY seq DESC LIMIT 1 OFFSET 1')
    .get(orgId) as { id: string; seq: number } | null
  if (middle) {
    raw.run('DELETE FROM audit_log WHERE id = ?', [middle.id])
    const afterDelete = await verifyChain(orgId)
    check(
      `deleting an entry from the middle breaks the chain at seq ${middle.seq}`,
      !afterDelete.ok && afterDelete.brokenAt?.seq === middle.seq + 1,
      `ok=${afterDelete.ok} brokenAt=${JSON.stringify(afterDelete.brokenAt)}`,
    )
  }

  // Truncating the *tail* is the one thing a hash chain cannot see: the last
  // entry has nothing after it to disagree. Asserted rather than hidden, because
  // "the newest entries were deleted" is exactly the question an auditor asks.
  cpSync(source, scratch)
  const oldest = raw
    .query('SELECT id, seq FROM audit_log WHERE org_id = ? AND chain_version = 2 ORDER BY seq ASC LIMIT 1')
    .get(orgId) as { id: string; seq: number } | null
  const newest = raw
    .query('SELECT id, seq FROM audit_log WHERE org_id = ? AND chain_version = 2 ORDER BY seq DESC LIMIT 1')
    .get(orgId) as { id: string; seq: number } | null
  if (newest && raw.query('SELECT count(*) AS n FROM audit_log').get() && oldest) {
    raw.run('DELETE FROM audit_log WHERE org_id = ? AND seq >= ?', [orgId, newest.seq])
    const afterTruncate = await verifyChain(orgId)
    check(
      'truncating the newest entries is the known blind spot of a hash chain',
      afterTruncate.ok,
      'if this ever fails, the chain gained tail integrity — update this test and the docs',
    )
  }
}

raw.close()
rmSync(scratch, { force: true })

console.log(`\n${failed === 0 ? '\x1b[32m' : '\x1b[31m'}${passed} passed, ${failed} failed\x1b[0m\n`)
process.exit(failed === 0 ? 0 : 1)
