/**
 * Proves the horizontal-scaling story against a real Redis and two real API
 * processes.
 *
 *   REDIS_URL=redis://localhost:56379 bun scripts/scale-check.ts
 *
 * Two nodes are booted on separate ports, sharing one Redis. The checks are the
 * two properties that a single-process design simply cannot have:
 *
 *  1. a write on node A reaches an SSE client connected to node B;
 *  2. a rate limit is a *fleet* budget — spreading requests across both nodes
 *     does not buy a second allowance.
 */
import { getPublisher } from '../src/lib/redis'

const redisUrl = process.env.REDIS_URL ?? ''
const NODE_A_PORT = 8801
const NODE_B_PORT = 8802
const SOLO_PORT = 8803

let passed = 0
let failed = 0

function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passed += 1
    console.log(`  \x1b[32m✓\x1b[0m ${label}`)
  } else {
    failed += 1
    console.log(`  \x1b[31m✗\x1b[0m ${label}`)
    if (detail !== undefined) console.log(`      ${JSON.stringify(detail).slice(0, 400)}`)
  }
}

async function waitForHealth(port: number, timeoutMs = 20_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`http://localhost:${port}/api/health`)).ok) return true
    } catch {
      /* not up yet */
    }
    await Bun.sleep(150)
  }
  return false
}

async function login(port: number): Promise<string> {
  const response = await fetch(`http://localhost:${port}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'anna@opensafety.dev', password: 'safety2026' }),
  })
  const setCookie = response.headers.getSetCookie?.() ?? []
  return setCookie.map((entry) => entry.split(';')[0]).join('; ')
}

if (!redisUrl) {
  console.error('No REDIS_URL — start the container first: docker start os-redis')
  process.exit(1)
}

console.log(`\nScale check → ${redisUrl}, nodes on :${NODE_A_PORT} and :${NODE_B_PORT}\n`)

/* Clear any budget left behind by a previous run. */
const redis = getPublisher(redisUrl)!
await redis.command('DEL', 'opensafety:rl:auth:login:local')

const nodes = [NODE_A_PORT, NODE_B_PORT].map((port) =>
  Bun.spawn(['bun', 'src/index.ts'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: { ...process.env, PORT: String(port), REDIS_URL: redisUrl },
    stdout: 'ignore',
    stderr: 'ignore',
  }),
)

try {
  const healthy = await Promise.all(nodes.map((_, index) => waitForHealth([NODE_A_PORT, NODE_B_PORT][index]!)))
  check('both nodes became healthy', healthy.every(Boolean), healthy)
  if (!healthy.every(Boolean)) process.exit(1)

  /* --- 1. cross-node live events ------------------------------------- */
  interface ReadyPayload {
    liveTransport?: string
  }
  const readyA = (await (await fetch(`http://localhost:${NODE_A_PORT}/api/ready`)).json()) as ReadyPayload
  const readyB = (await (await fetch(`http://localhost:${NODE_B_PORT}/api/ready`)).json()) as ReadyPayload
  check(
    'both nodes report the Redis event bus',
    readyA.liveTransport === 'redis pub/sub' && readyB.liveTransport === 'redis pub/sub',
    { a: readyA.liveTransport, b: readyB.liveTransport },
  )

  const cookieB = await login(NODE_B_PORT)
  check('node B accepts a sign-in', cookieB.includes('os_at'))

  const controller = new AbortController()
  const stream = await fetch(`http://localhost:${NODE_B_PORT}/api/events`, {
    headers: { Cookie: cookieB },
    signal: controller.signal,
  })
  check('node B accepts an SSE connection', stream.status === 200)

  // The stream opens with the events this node already replayed, so the whole
  // stream is scanned rather than just its first frame.
  let received = ''
  const collecting = (async () => {
    const reader = stream.body!.getReader()
    const decoder = new TextDecoder()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      received += decoder.decode(value, { stream: true })
    }
  })()

  // The write happens on node A, the client is listening on node B.
  await Bun.sleep(400)
  const created = await fetch(`http://localhost:${NODE_A_PORT}/api/sites`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: await login(NODE_A_PORT) },
    body: JSON.stringify({ name: 'Scale check site', code: `SCALE-${Date.now()}` }),
  })
  check('node A accepts the write', created.status === 201, await created.text())

  const deadline = Date.now() + 6000
  while (Date.now() < deadline && !received.includes('Scale check site')) {
    await Bun.sleep(100)
  }
  check(
    'an event written on node A reaches an SSE client on node B',
    received.includes('Scale check site'),
    received.slice(-300),
  )
  controller.abort()
  await collecting.catch(() => undefined)

  /* --- 2. a fleet-wide rate limit ------------------------------------ */
  // 12 is the per-minute login budget. Alternating nodes must not double it.
  let limited = 0
  let accepted = 0
  for (let attempt = 0; attempt < 18; attempt += 1) {
    const port = attempt % 2 === 0 ? NODE_A_PORT : NODE_B_PORT
    const response = await fetch(`http://localhost:${port}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@opensafety.dev', password: 'wrong-password' }),
    })
    if (response.status === 429) limited += 1
    else accepted += 1
  }
  check(
    'the login budget is shared across nodes, not doubled',
    limited > 0 && accepted <= 14,
    { accepted, limited },
  )
  check(
    'both nodes participate in the same budget',
    limited >= 4,
    { accepted, limited },
  )

  await redis.command('DEL', 'opensafety:rl:auth:login:local')

  /* --- 3. degradation: Redis configured but unreachable ---------------- */
  // A dead Redis must degrade the fleet, never take it offline.
  const solo = Bun.spawn(['bun', 'src/index.ts'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: {
      ...process.env,
      PORT: String(SOLO_PORT),
      // Nothing listens here.
      REDIS_URL: 'redis://127.0.0.1:56398',
    },
    stdout: 'ignore',
    stderr: 'ignore',
  })

  try {
    const up = await waitForHealth(SOLO_PORT)
    check('the API still starts with an unreachable Redis', up)

    if (up) {
      const ready = (await (await fetch(`http://localhost:${SOLO_PORT}/api/ready`)).json()) as {
        ready?: boolean
        checks?: Record<string, { ok: boolean; detail?: string }>
        liveTransport?: string
      }
      // Readiness must not fail: the API is perfectly able to serve locally.
      check('readiness does not fail because Redis is down', ready.ready === true, ready.checks)
      check(
        'readiness reports the event bus as unreachable rather than pretending',
        String(ready.checks?.eventBus?.detail ?? '').includes('unreachable'),
        ready.checks?.eventBus,
      )

      const degradedCookie = await login(SOLO_PORT)
      check('sign-in still works with Redis down', degradedCookie.includes('os_at'))

      const created = await fetch(`http://localhost:${SOLO_PORT}/api/sites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: degradedCookie },
        body: JSON.stringify({ name: 'Degraded mode site', code: `DEG-${Date.now().toString().slice(-10)}` }),
      })
      check('writes still succeed with Redis down', created.status === 201, await created.text())
    }
  } finally {
    solo.kill()
  }
} finally {
  for (const node of nodes) node.kill()
}

console.log(`\n${failed === 0 ? '\x1b[32m' : '\x1b[31m'}${passed} passed, ${failed} failed\x1b[0m\n`)
process.exit(failed === 0 ? 0 : 1)
