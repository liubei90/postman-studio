/**
 * Typed failure hierarchy shared by the host and the browser client.
 *
 * Every product failure carries a stable machine code and an HTTP status; callers branch on
 * {@link AppError.code} and never parse the message.
 */

/** Error options accepted by {@link AppError}. */
export interface AppErrorOptions {
  /** Underlying failure retained for diagnostics. */
  cause?: unknown
  /** Non-sensitive structured details for logs; not sent to clients. */
  details?: Record<string, unknown>
}

/** Base class for expected, typed product failures. */
export class AppError extends Error { // plain-error: typed error base class
  override readonly name: string = 'AppError'
  readonly code: string
  readonly status: number
  readonly details: Record<string, unknown> | undefined

  /**
   * @param code - Stable UPPER_SNAKE_CASE error code.
   * @param message - User-safe summary that names the failed operation and a next step.
   * @param status - HTTP status that represents the failure.
   * @param options - Optional cause and non-sensitive details.
   */
  constructor(code: string, message: string, status = 500, options?: AppErrorOptions) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause }) // plain-error: typed error base class
    this.code = code
    this.status = status
    this.details = options?.details
  }
}

/** Request input failed runtime validation. */
export class BadRequestError extends AppError {
  override readonly name = 'BadRequestError'

  constructor(message: string, options?: AppErrorOptions) {
    super('BAD_REQUEST', message, 400, options)
  }
}

/** The requested entity does not exist. */
export class NotFoundError extends AppError {
  override readonly name = 'NotFoundError'

  constructor(entity: string, id: string) {
    super('NOT_FOUND', `${entity} "${id}" was not found`, 404)
  }
}

/** A uniqueness or version constraint rejected the write. */
export class ConflictError extends AppError {
  override readonly name = 'ConflictError'

  constructor(message: string) {
    super('CONFLICT', message, 409)
  }
}

/** Imported content could not be interpreted as the requested format. */
export class ImportError extends AppError {
  override readonly name = 'ImportError'

  constructor(message: string, options?: AppErrorOptions) {
    super('IMPORT_FAILED', message, 400, options)
  }
}

/** The operation is valid but not implemented by this host. */
export class UnsupportedOperationError extends AppError {
  override readonly name = 'UnsupportedOperationError'

  constructor(message: string) {
    super('UNSUPPORTED_OPERATION', message, 400)
  }
}

/** An unexpected constraint or runtime fault reached a guarded path. */
export class InternalError extends AppError {
  override readonly name = 'InternalError'

  constructor(message: string, options?: AppErrorOptions) {
    super('INTERNAL_ERROR', message, 500, options)
  }
}
