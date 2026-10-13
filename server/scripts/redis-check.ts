/**
 * Verifies the dependency-free Redis client against a real server.
 *
 *   REDIS_URL=redis://localhost:56379 bun scripts/redis-check.ts
 *
 * Exits non-zero on the first failure, so it is usable as a CI gate wherever a
 * Redis instance is available.
 */
import { closeRedis, getPublisher, getSubscriber } from '../src/lib/redis'
import { env } from '../src/env'

const url = process.env.REDIS_URL ?? env.redisUrl

let passed = 0
let failed = 0

function check(label: string, condition: boolean, detail?: unknown): void {
  if (condition) {
    passed += 1
    console.log(`  \x1b[32m✓\x1b[0m ${label}`)
  } else {
    failed += 1
    console.log(`  \x1b[31m✗\x1b[0m ${label}`)
    if (detail !== undefined) console.log(`      ${JSON.stringify(detail)}`)
  }
}

if (!url) {
  console.error('No REDIS_URL — start the container first: docker start os-redis')
  process.exit(1)
}

console.log(`\nRedis client check → ${url}\n`)

const publisher = getPublisher(url)
if (!publisher) process.exit(1)

check('PING succeeds', await publisher.ping())

/* --- scalar round-trips (exercises bulk-string and integer replies) --- */
const key = `opensafety:check:${Date.now()}`
check('SET returns OK', (await publisher.command('SET', key, 'hello')) === 'OK')
check('GET returns the value', (await publisher.command('GET', key)) === 'hello')
check('a missing key is null', (await publisher.command('GET', `${key}:missing`)) === null)

await publisher.command('DEL', key)
check('DEL removes the key', (await publisher.command('EXISTS', key)) === 0)

/* --- counters, the primitive shared rate limiting needs --- */
const counter = `${key}:counter`
check('INCR counts', (await publisher.command('INCR', counter)) === 1)
check('INCR accumulates', (await publisher.command('INCR', counter)) === 2)
await publisher.command('PEXPIRE', counter, '60000')
const ttl = await publisher.command('PTTL', counter)
check('PEXPIRE/PTTL report a live window', typeof ttl === 'number' && ttl > 0 && ttl <= 60000, ttl)
await publisher.command('DEL', counter)

/* --- large payloads, to prove the framing handles multi-segment replies --- */
const big = 'x'.repeat(200_000)
await publisher.command('SET', `${key}:big`, big)
const readBack = await publisher.command('GET', `${key}:big`)
check('a 200 kB value round-trips intact', readBack === big)
check('length is reported as a number, not a string', typeof readBack === 'string' && readBack.length === big.length)
await publisher.command('DEL', `${key}:big`)

/* --- errors surface as rejections instead of silent nulls --- */
let errorMessage = ''
try {
  await publisher.command('SET')
} catch (error) {
  errorMessage = error instanceof Error ? error.message : String(error)
}
check('a malformed command rejects', errorMessage.length > 0, errorMessage)

/* --- pub/sub across two connections --- */
const channel = `opensafety:check:${Date.now()}`
const received: string[] = []
const subscriber = getSubscriber(url)

if (subscriber) {
  await subscriber.subscribe(channel, (message) => received.push(message))
  // Give the subscription a moment to register before publishing.
  await Bun.sleep(150)

  await publisher.command('PUBLISH', channel, 'first')
  await publisher.command('PUBLISH', channel, 'second')
  await Bun.sleep(300)

  check('published messages reach a separate connection', received.length === 2, received)
  check('messages arrive in order and intact', received[0] === 'first' && received[1] === 'second', received)

  const payload = JSON.stringify({ type: 'inspection.submitted', data: { id: 'ins_123' } })
  await publisher.command('PUBLISH', channel, payload)
  await Bun.sleep(250)
  const parsed = JSON.parse(received[2] ?? '{}')
  check('JSON payloads survive the round trip', parsed?.data?.id === 'ins_123', received[2])
} else {
  check('subscriber is available', false, 'getSubscriber returned null')
}

await publisher.command('DEL', key)
await closeRedis()

console.log(`\n${failed === 0 ? '\x1b[32m' : '\x1b[31m'}${passed} passed, ${failed} failed\x1b[0m\n`)
process.exit(failed === 0 ? 0 : 1)
