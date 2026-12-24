/**
 * Background worker.
 *
 * Runs as its own process (`bun run worker`) so slow exports, webhook retries
 * and retention sweeps never block an API request. Several workers can share
 * one queue — claiming is atomic, so jobs are never processed twice.
 */
import { hostname } from 'node:os'
import { claimJob, completeJob, enqueueJob, failJob, queueDepth, queueScheduleTick, queueRetentionSweep } from './lib/queue'
import { HANDLERS } from './lib/jobs'
import { describeEnv, env } from './env'
import { checkpoint } from './db/client'

const WORKER_ID = `${hostname()}:${process.pid}`
const IDLE_MS = Number(process.env.WORKER_IDLE_MS ?? 1000)
const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY ?? 4)

let running = true
let processed = 0
let failed = 0

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function tick(): Promise<boolean> {
  const job = await claimJob(WORKER_ID)
  if (!job) return false

  const handler = HANDLERS[job.kind]
  if (!handler) {
    await failJob(job.id, new Error(`No handler for job kind "${job.kind}"`), job.maxAttempts, job.maxAttempts)
    failed += 1
    return true
  }

  const began = Date.now()
  try {
    const result = await handler(job)
    await completeJob(job.id, result)
    processed += 1
    console.log(
      `[worker] ${job.kind} ${job.id} ok in ${Date.now() - began}ms${job.orgId ? ` (org ${job.orgId})` : ''}`,
    )
  } catch (error) {
    await failJob(job.id, error, job.attempts + 1, job.maxAttempts)
    failed += 1
    console.error(
      `[worker] ${job.kind} ${job.id} failed (attempt ${job.attempts + 1}/${job.maxAttempts}):`,
      error instanceof Error ? error.message : error,
    )
  }
  return true
}

/** Periodic self-scheduling: the worker always keeps the future queue topped up. */
async function scheduleRecurringJobs(): Promise<void> {
  await queueScheduleTick().catch(() => {})
  await queueRetentionSweep().catch(() => {})
  await enqueueJob({
    kind: 'session.prune',
    payload: {},
    priority: 95,
    dedupeKey: `session.prune:${new Date().toISOString().slice(0, 13)}`,
  }).catch(() => {})
}

async function main(): Promise<void> {
  console.log(`\n  OpenSafety worker  ${WORKER_ID}`)
  console.log(`  env: ${JSON.stringify(describeEnv())}`)

  const depth = await queueDepth()
  console.log(`  queue: ${depth.pending} pending, ${depth.running} running, ${depth.failed} failed\n`)

  await scheduleRecurringJobs()
  const ticker = setInterval(() => void scheduleRecurringJobs(), 60_000)

  // Small stagger so a fleet of workers does not poll in lockstep.
  await sleep(Math.floor(Math.random() * 500))

  const concurrency = Math.max(1, Number.isFinite(CONCURRENCY) ? Math.trunc(CONCURRENCY) : 4)
  while (running) {
    const batch = await Promise.all(Array.from({ length: concurrency }, () => tick()))
    const didWork = batch.some(Boolean)
    if (!didWork) await sleep(IDLE_MS)
  }

  clearInterval(ticker)
  console.log(`\n[worker] stopped after ${processed} job(s), ${failed} failure(s)`)
  checkpoint()
  process.exit(0)
}

const shutdown = (signal: string): void => {
  console.log(`\n[worker] ${signal} received, draining…`)
  running = false
  setTimeout(() => {
    checkpoint()
    process.exit(0)
  }, 2000).unref()
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

process.on('unhandledRejection', (error) => console.error('[worker] unhandled rejection', error))

void env.nodeEnv
void main()
