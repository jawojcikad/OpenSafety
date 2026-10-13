import { ApiError } from '../lib/errors'
import { env } from '../env'
import type { AppEnv } from '../types'
import type { Context, ErrorHandler, NotFoundHandler } from 'hono'

export const onError: ErrorHandler<AppEnv> = (error, c) => {
  const requestId = c.get('requestId') ?? 'unknown'

  if (error instanceof ApiError) {
    return c.json(
      { error: { code: error.code, message: error.message, details: error.details, requestId } },
      error.status,
    )
  }

  // Zod (thrown directly by any missed validate call) and Hono's HTTP errors.
  if (error instanceof Error) {
    if ('status' in error && typeof (error as { status: number }).status === 'number') {
      const status = (error as Error & { status: number }).status
      return c.json(
        { error: { code: 'http_error', message: error.message, requestId } },
        status as 400,
      )
    }
    console.error(`[${requestId}] unhandled`, error)
    return c.json(
      {
        error: {
          code: 'server_error',
          message: env.isProd ? 'Unexpected server error' : error.message,
          requestId,
        },
      },
      500,
    )
  }

  console.error(`[${requestId}] unknown rejection`, error)
  return c.json({ error: { code: 'server_error', message: 'Unexpected server error', requestId } }, 500)
}

export const notFound: NotFoundHandler<AppEnv> = (c: Context<AppEnv>) =>
  c.json({ error: { code: 'not_found', message: `No route for ${c.req.method} ${c.req.path}` } }, 404)
