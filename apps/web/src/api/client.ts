/**
 * Typed HTTP client for the Postman Studio host API.
 */

import { AppError, isApiEnvelope, type ApiEnvelope } from '@postman-studio/shared'

/** A failure returned by the host or encountered while reaching it. */
export class RequestFailedError extends AppError {
  override readonly name = 'RequestFailedError'
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method }
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' }
    init.body = JSON.stringify(body)
  }
  let response: Response
  try {
    response = await fetch(path, init)
  }
  catch (error) {
    throw new RequestFailedError('NETWORK_ERROR', 'Could not reach the Postman Studio host. Check that it is running and try again.', 0, { cause: error })
  }
  let payload: unknown
  try {
    payload = await response.json()
  }
  catch (error) {
    throw new RequestFailedError('INVALID_RESPONSE', `The host returned HTTP ${String(response.status)} with an unreadable body.`, response.status, { cause: error })
  }
  if (!isApiEnvelope(payload)) {
    throw new RequestFailedError('INVALID_RESPONSE', 'The host returned an unexpected response.', response.status)
  }
  const envelope = payload as ApiEnvelope<T>
  if (!envelope.ok) {
    throw new RequestFailedError(envelope.error.code, envelope.error.message, response.status)
  }
  return envelope.data
}

/** HTTP verbs used by the client. */
export const api = {
  get: <T>(path: string): Promise<T> => request<T>('GET', path),
  post: <T>(path: string, body: unknown = {}): Promise<T> => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown): Promise<T> => request<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown): Promise<T> => request<T>('PATCH', path, body),
  delete: <T>(path: string): Promise<T> => request<T>('DELETE', path),
}

/** Extract a user-safe message from a caught error. */
export function errorMessage(error: unknown): string {
  if (error instanceof AppError) return error.message
  return 'Something went wrong. Try again.'
}
