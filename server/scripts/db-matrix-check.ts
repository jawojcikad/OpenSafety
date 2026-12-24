/**
 * Cross-engine proof: run the *same* end-to-end suite against every configured
 * SQL engine.
 *
 *   bun run scripts/db-matrix-check.ts
 *
 * For each engine it wipes the data, migrates, seeds, boots the API on its own
 * port and runs `scripts/smoke.ts` unchanged. A route that works on SQLite but
 * silently misbehaves on PostgreSQL — a wrong value mapper, a dialect-specific
 * query — fails here rather than in production.
 */
import { Client } from 'pg'

interface EngineTarget {
  label: string
  env: Record<string, string>
  /** Engines other than the default need an explicit reset before seeding. */
  wipe?: () => Promise<void>
}

/**
 * Defaults to the throwaway credential of the local dev container
 * (localhost only, port 55432). It carries no security value — set
 * POSTGRES_URL to point the matrix at a real database.
 */
const POSTGRES_URL =
  process.env.POSTGRES_URL ?? 'postgres://opensafety:opensafety@localhost:55432/opensafety'

/** Table order is irrelevant with CASCADE; it clears everything but the journal. */
async function wipePostgres(): Promise<void> {
  const client = new Client({ connectionString: POSTGRES_URL })
  await client.connect()
  try {
    const { rows } = await client.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '__migrations'`,
    )
    if (rows.length > 0) {
      await client.query(`TRUNCATE ${rows.map((row) => `"${row.tablename}"`).join(', ')} CASCADE`)
    }
  } finally {
    await client.end()
  }
}

const TARGETS: EngineTarget[] = [
  { label: 'SQLite', env: { DB_DRIVER: 'sqlite' } },
  {
    label: 'PostgreSQL',
    env: { DB_DRIVER: 'postgres', POSTGRES_URL },
    wipe: wipePostgres,
  },
]

function run(
  command: string[],
  options: { env?: Record<string, string> } = {},
): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    let captured = ''
    const child = Bun.spawn(command, {
      cwd: new URL('..', import.meta.url).pathname,
      env: { ...process.env, ...options.env },
      stdout: 'pipe',
      stderr: 'pipe',
    })

    // Drain both pipes *before* resolving, otherwise onExit races the reads and
    // the tail of the report is silently lost.
    const drain = (async () => {
      const [out, err] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ])
      captured += `${out}${err}`
    })()

    // Read to EOF *first*: awaiting the exit code can win the race against the
    // pipes closing, which silently truncates the final line of the report.
    void (async () => {
      await drain
      const exitCode = await child.exited
      resolve({ code: exitCode ?? 1, output: captured })
    })()
  })
}

async function waitForHealth(port: number, timeoutMs = 20_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://localhost:${port}/api/health`)
      if (response.ok) return true
    } catch {
      /* not up yet */
    }
    await Bun.sleep(150)
  }
  return false
}

interface Outcome {
  label: string
  status: 'passed' | 'failed' | 'skipped'
  detail: string
}

const results: Outcome[] = []

for (const target of TARGETS) {
  console.log(`\n\x1b[1m━━ ${target.label} ━━\x1b[0m`)

  const basePort = target.env.DB_DRIVER === 'postgres' ? 8790 : 8791

  try {
    await target.wipe?.()

    const migrate = await run(['bun', 'src/db/migrate.ts'], { env: target.env })
    if (migrate.code !== 0) throw new Error(`migrate failed:\n${migrate.output.slice(-800)}`)
    console.log(migrate.output.trim().split('\n').map((line) => `  ${line}`).join('\n'))

    const seed = await run(['bun', 'src/db/seed.ts'], { env: target.env })
    if (seed.code !== 0) throw new Error(`seed failed:\n${seed.output.slice(-800)}`)

    // The server's own log is what explains a failed assertion, so pump it as it
    // is produced. Reading it to completion would deadlock: the pipe only closes
    // when the server exits, and the server is still running at that point.
    let serverLog = ''
    const server = Bun.spawn(['bun', 'src/index.ts'], {
      cwd: new URL('..', import.meta.url).pathname,
      env: { ...process.env, ...target.env, PORT: String(basePort) },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const pump = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
      const decoder = new TextDecoder()
      for await (const chunk of stream) serverLog += decoder.decode(chunk, { stream: true })
    }
    void Promise.all([pump(server.stdout), pump(server.stderr)])

    try {
      if (!(await waitForHealth(basePort))) throw new Error('API did not become healthy in time')

      const smoke = await run(['bun', 'scripts/smoke.ts'], {
        env: { ...target.env, API_URL: `http://localhost:${basePort}` },
      })
      // The report is colourised, so match against a stripped copy.
      const plain = smoke.output.replace(/\u001b\[[0-9;]*m/g, '')
      const summary = plain.match(/Result: (\d+) passed, (\d+) failed/)
      if (!summary) {
        const failures = serverLog
          .split('\n')
          .filter((line) => line.includes('"level":"error"'))
          .slice(-3)
          .join('\n')
        const tail = smoke.output
          .split('\n')
          .slice(-8)
          .map((line) => `    ${line}`)
          .join('\n')
        throw new Error(
          `smoke produced no summary.\n  ${failures || '(no server errors logged)'}\n${tail}`,
        )
      }

      const [, passed, failed] = summary
      if (failed !== '0') {
        const failedLines = plain
          .split('\n')
          .filter((line) => line.includes('✗') || line.trimStart().startsWith('{'))
          .slice(0, 20)
          .join('\n')
        throw new Error(`${failed} assertion(s) failed:\n${failedLines}`)
      }
      results.push({ label: target.label, status: 'passed', detail: `${passed} assertions` })
      console.log(`  \x1b[32m✓ ${passed} assertions\x1b[0m`)
    } finally {
      server.kill()
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const skippable = target.label === 'PostgreSQL' && /ECONNREFUSED|password authentication|connect /.test(message)
    results.push({
      label: target.label,
      status: skippable ? 'skipped' : 'failed',
      detail: skippable ? 'no server reachable — start os-pg' : message.slice(0, 300),
    })
    console.log(`  \x1b[${skippable ? 33 : 31}m${skippable ? '−' : '✗'}\x1b[0m ${message.slice(0, 300)}`)
  }
}

console.log('\n\x1b[1m━━ matrix ━━\x1b[0m')
for (const outcome of results) {
  const mark = outcome.status === 'passed' ? '\x1b[32m✓\x1b[0m' : outcome.status === 'skipped' ? '\x1b[33m−\x1b[0m' : '\x1b[31m✗\x1b[0m'
  console.log(`  ${mark} ${outcome.label.padEnd(12)} ${outcome.detail}`)
}

process.exit(results.some((outcome) => outcome.status === 'failed') ? 1 : 0)
