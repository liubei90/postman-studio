/**
 * Host-specific failures that are not domain errors shared with the client.
 */

import { AppError } from '@postman-studio/shared'

/** Invalid or missing host configuration at startup. */
export class ConfigError extends AppError {
  override readonly name = 'ConfigError'

  constructor(message: string) {
    super('CONFIG_INVALID', message, 500)
  }
}

/** A persistence operation failed or returned an unreadable row. */
export class DatabaseError extends AppError {
  override readonly name = 'DatabaseError'

  constructor(message: string, options?: { cause?: unknown }) {
    super('DATABASE_ERROR', message, 500, options)
  }
}

/** The route did not match any registered endpoint. */
export class RouteNotFoundError extends AppError {
  override readonly name = 'RouteNotFoundError'

  constructor(method: string, path: string) {
    super('ROUTE_NOT_FOUND', `No API route matches ${method} ${path}`, 404)
  }
}

/** The request body exceeded the configured JSON limit. */
export class PayloadTooLargeError extends AppError {
  override readonly name = 'PayloadTooLargeError'

  constructor(limitBytes: number) {
    super('PAYLOAD_TOO_LARGE', `Request body exceeds ${String(limitBytes)} bytes`, 413)
  }
}

/** A pre-request or test script exceeded its execution budget. */
export class ScriptTimeoutError extends AppError {
  override readonly name = 'ScriptTimeoutError'

  constructor(timeoutMs: number) {
    super('SCRIPT_TIMEOUT', `Script exceeded the ${String(timeoutMs)} ms execution budget`, 408)
  }
}

/** The path exists but does not accept the requested HTTP method. */
export class MethodNotAllowedError extends AppError {
  override readonly name = 'MethodNotAllowedError'

  constructor(method: string, path: string) {
    super('METHOD_NOT_ALLOWED', `Method ${method} is not allowed for ${path}`, 405)
  }
}
