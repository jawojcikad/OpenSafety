import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { ZodType } from 'zod'

export class ApiError extends Error {
  readonly status: ContentfulStatusCode
  readonly code: string
  readonly details?: unknown

  constructor(status: ContentfulStatusCode, message: string, code = 'error', details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new ApiError(400, message, 'bad_request', details)
export const unauthorized = (message = 'Authentication required') =>
  new ApiError(401, message, 'unauthorized')
export const forbidden = (message = 'You do not have access to this resource') =>
  new ApiError(403, message, 'forbidden')
export const notFound = (message = 'Not found') => new ApiError(404, message, 'not_found')
export const conflict = (message: string, details?: unknown) =>
  new ApiError(409, message, 'conflict', details)
export const tooMany = (message: string, details?: unknown) =>
  new ApiError(429, message, 'too_many_requests', details)
export const serverError = (message = 'Unexpected server error') =>
  new ApiError(500, message, 'server_error')

/** Parse-and-throw: every request body/query goes through one of these. */
export function validate<S extends ZodType>(schema: S, data: unknown): ReturnType<S['parse']> {
  const result = schema.safeParse(data)
  if (!result.success) {
    throw badRequest('Validation failed', result.error.issues)
  }
  return result.data
}
