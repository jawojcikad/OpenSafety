/**
 * A small Redis client for the two things this product actually needs at scale:
 * pub/sub (so a live update published on one API node reaches SSE clients
 * connected to another) and shared counters (so a rate limit is a fleet-wide
 * budget rather than a per-process one).
 *
 * Deliberately dependency-free. It speaks RESP2 over a plain TCP socket, which
 * is a stable, tiny protocol, and it covers exactly the commands used here. If
 * this ever grows to need Lua, streams or cluster routing, swap it for a
 * maintained client — the interface below is the seam.
 *
 * Every entry point degrades gracefully: with no `REDIS_URL` the in-process
 * implementations are used, and with an unreachable Redis the API keeps serving
 * with local behaviour instead of failing requests.
 */
import { connect, type Socket } from 'node:net'

type Resp = string | number | null | Resp[]

/** Errors come back as a sentinel the reader translates into a throw. */
type Parsed = Resp | RedisError | undefined

interface ParsedUrl {
  host: string
  port: number
  username: string
  password: string
  database: number
}

function parseRedisUrl(raw: string): ParsedUrl {
  const url = new URL(raw)
  const database = Number(url.pathname.replace('/', '') || '0')
  return {
    host: url.hostname || '127.0.0.1',
    port: Number(url.port || 6379),
    username: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: Number.isFinite(database) ? database : 0,
  }
}

/** RESP2 encoding: every command is an array of bulk strings. */
function encodeCommand(args: string[]): string {
  return `*${args.length}\r\n${args.map((arg) => `$${Buffer.byteLength(arg)}\r\n${arg}\r\n`).join('')}`
}

/**
 * Incremental RESP2 reader.
 *
 * Buffers are read as they arrive because a reply can be split across TCP
 * segments; `pending` is the unconsumed tail.
 */
class RespReader {
  private buffer = ''

  push(chunk: string): void {
    this.buffer += chunk
  }

  /** Returns the next complete value, or null when more data is needed. */
  next(): Parsed {
    const { value, rest } = this.parse(this.buffer, 0)
    if (value === undefined) return undefined
    this.buffer = rest
    return value
  }

  private parse(input: string, start: number): { value: Parsed; rest: string } {
    if (start >= input.length) return { value: undefined, rest: input }
    const type = input[start]
    const lineEnd = input.indexOf('\r\n', start)
    if (lineEnd === -1) return { value: undefined, rest: input }
    const line = input.slice(start + 1, lineEnd)

    switch (type) {
      case '+':
        return { value: line, rest: input.slice(lineEnd + 2) }
      case '-':
        return { value: new RedisError(line), rest: input.slice(lineEnd + 2) }
      case ':':
        return { value: Number(line), rest: input.slice(lineEnd + 2) }
      case '$': {
        const length = Number(line)
        if (length === -1) return { value: null, rest: input.slice(lineEnd + 2) }
        const from = lineEnd + 2
        const to = from + length
        // The payload plus its trailing CRLF must both have arrived.
        if (input.length < to + 2) return { value: undefined, rest: input }
        return { value: input.slice(from, to), rest: input.slice(to + 2) }
      }
      case '*': {
        const count = Number(line)
        if (count === -1) return { value: null, rest: input.slice(lineEnd + 2) }
        const items: Resp[] = []
        let cursor = lineEnd + 2
        for (let index = 0; index < count; index += 1) {
          const parsed = this.parse(input, cursor)
          if (parsed.value === undefined) return { value: undefined, rest: input }
          if (!(parsed.value instanceof RedisError)) items.push(parsed.value)
          // `rest` is a suffix of the *whole* buffer, so the next offset is the
          // original length minus what is left — not the length itself.
          cursor = input.length - parsed.rest.length
        }
        return { value: items, rest: input.slice(cursor) }
      }
      default:
        return { value: undefined, rest: input }
    }
  }
}

export class RedisError extends Error {}

interface Connection {
  socket: Socket
  reader: RespReader
  /** Commands are answered in order, so replies queue up behind their command. */
  pending: { resolve: (value: Resp) => void; reject: (error: Error) => void }[]
  connected: boolean
  closing: boolean
}

class RedisClient {
  private readonly options: ParsedUrl
  protected connection: Connection | null = null
  /** Serialises writes: RESP has no multiplexing. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(url: string) {
    this.options = parseRedisUrl(url)
  }

  protected async connect(): Promise<Connection> {
    if (this.connection?.connected) return this.connection

    const socket = connect({ host: this.options.host, port: this.options.port })
    const connection: Connection = {
      socket,
      reader: new RespReader(),
      pending: [],
      connected: false,
      closing: false,
    }
    this.connection = connection

    socket.setNoDelay(true)
    socket.on('error', (error) => {
      // Mark the connection dead so the next command reconnects, and fail
      // whatever was waiting on it rather than leaving those callers hanging.
      connection.connected = false
      for (const waiter of connection.pending.splice(0)) waiter.reject(error)
    })

    socket.on('data', (chunk: Buffer) => {
      connection.reader.push(chunk.toString('utf8'))
      for (;;) {
        const reply = connection.reader.next()
        if (reply === undefined) break
        const waiter = connection.pending.shift()
        if (!waiter) continue
        if (reply instanceof RedisError) waiter.reject(reply)
        else if (reply !== undefined) waiter.resolve(reply)
      }
    })

    // The permanent `error` handler above rejects every in-flight command, so
    // this only has to cover the window before the socket is usable. It is
    // removed once connected, otherwise it would reject an already-settled
    // promise and surface as an unhandled rejection.
    await new Promise<void>((resolve, reject) => {
      const onConnectError = (error: Error): void => reject(error)
      socket.once('connect', () => {
        socket.off('error', onConnectError)
        resolve()
      })
      socket.once('error', onConnectError)
    })

    if (this.options.password) {
      const user = this.options.username || 'default'
      await this.send(['AUTH', user, this.options.password])
    }
    if (this.options.database > 0) await this.send(['SELECT', String(this.options.database)])

    connection.connected = true
    return connection
  }

  private send(args: string[]): Promise<Resp> {
    const connection = this.connection
    if (!connection) return Promise.reject(new RedisError('Not connected'))
    return new Promise<Resp>((resolve, reject) => {
      connection.pending.push({ resolve, reject })
      connection.socket.write(encodeCommand(args))
    })
  }

  /** Issues a command, reconnecting once if the socket dropped. */
  command(...args: string[]): Promise<Resp> {
    const run = async (): Promise<Resp> => {
      await this.connect()
      try {
        return await this.send(args)
      } catch (error) {
        // A `-ERR …` reply is the server's answer to a bad command, not a broken
        // socket: retrying would only ask the same question again.
        if (error instanceof RedisError) throw error
        if (this.connection && !this.connection.closing) this.connection = null
        await this.connect()
        return this.send(args)
      }
    }

    // Commands are serialised, and the chain must survive a failure: the
    // returned promise belongs to this caller, while `this.queue` only keeps
    // the ordering. Letting the queue carry the rejection would surface it a
    // second time as an unhandled rejection.
    const result = this.queue.then(run, run)
    this.queue = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  async ping(): Promise<boolean> {
    try {
      return (await this.command('PING')) === 'PONG'
    } catch {
      return false
    }
  }

  async close(): Promise<void> {
    if (!this.connection) return
    this.connection.closing = true
    this.connection.connected = false
    this.connection.socket.destroy()
    this.connection = null
  }
}

class RedisSubscriber extends RedisClient {
  private handler: ((channel: string, message: string) => void) | null = null

  constructor(url: string) {
    super(url)
  }


  /** A subscription owns its socket: Redis forbids anything else on it. */
  async subscribe(channel: string, handler: (message: string) => void): Promise<void> {
    const connection = await this.connect()
    this.handler = (incoming, message) => {
      if (incoming === channel) handler(message)
    }
    // Messages are pushed, not awaited, so this socket gets its own reader.
    connection.socket.on('data', (chunk: Buffer) => {
      connection.reader.push(chunk.toString('utf8'))
      for (;;) {
        const reply = connection.reader.next()
        if (reply === undefined) break
        if (Array.isArray(reply) && reply.length === 3) {
          const [kind, incoming, message] = reply as [string, string, string]
          if (kind === 'message' && typeof message === 'string') this.handler?.(incoming, message)
        }
      }
    })
    await this.command('SUBSCRIBE', channel)
  }
}

let publisher: RedisClient | null = null
let subscriber: RedisSubscriber | null = null

export const redisConfigured = (url: string): boolean => Boolean(url)

export function getPublisher(url: string): RedisClient | null {
  if (!url) return null
  publisher ??= new RedisClient(url)
  return publisher
}

export function getSubscriber(url: string): RedisSubscriber | null {
  if (!url) return null
  subscriber ??= new RedisSubscriber(url)
  return subscriber
}

/** Test/teardown hook. */
export async function closeRedis(): Promise<void> {
  await publisher?.close()
  await subscriber?.close()
  publisher = null
  subscriber = null
}
