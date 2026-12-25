/**
 * Shared helpers for route handlers: request body validation and parameter extraction.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { z } from 'zod'
import { BadRequestError } from '@postman-studio/shared'
import { MethodNotAllowedError } from './errors.js'

/** Maximum JSON body accepted by the host, injected from config. */
export interface BodyReadOptions {
  maxBytes: number
}

/**
 * Read and parse a JSON request body.
 * @param request - Incoming HTTP request.
 * @param options - Size limit.
 * @returns Parsed JSON value, or undefined when the body is empty.
 */
export async function readJsonBody(request: IncomingMessage, options: BodyReadOptions): Promise<unknown> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of request) {
    const raw: unknown = chunk
    let buffer: Buffer
    if (typeof raw === 'string') buffer = Buffer.from(raw, 'utf8')
    else if (raw instanceof Uint8Array) buffer = Buffer.from(raw)
    else continue
    total += buffer.byteLength
    if (total > options.maxBytes) {
      throw new BadRequestError(`Request body exceeds ${String(options.maxBytes)} bytes`)
    }
    chunks.push(buffer)
  }
  if (total === 0) return undefined
  const text = Buffer.concat(chunks).toString('utf8')
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed
  }
  catch (_invalidJson) {
    throw new BadRequestError('Request body must be valid JSON')
  }
}

/**
 * Validate one value against a schema.
 * @param schema - Zod schema.
 * @param value - Value to validate.
 * @param label - Logical payload name used in the error message.
 * @returns Parsed typed value.
 */
export function validateInput<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const path = issue === undefined || issue.path.length === 0 ? label : `${label}.${issue.path.map(String).join('.')}`
    const message = issue === undefined ? 'Invalid input' : issue.message
    throw new BadRequestError(`${path}: ${message}`)
  }
  return parsed.data
}

/**
 * Read one required path parameter.
 * @param params - Match parameters.
 * @param name - Parameter name.
 * @returns The parameter value.
 */
export function pathParam(params: Record<string, string>, name: string): string {
  const value = params[name]
  if (value === undefined || value === '') throw new BadRequestError(`Missing path parameter ${name}`)
  return value
}

/** Convert a path or query value to a required string query parameter. */
export function queryParam(searchParams: URLSearchParams, name: string): string | null {
  return searchParams.get(name)
}

/** Error emitted for unsupported methods on an existing path. */
export function methodNotAllowed(method: string, pathname: string): MethodNotAllowedError {
  return new MethodNotAllowedError(method, pathname)
}

/**
 * Write one JSON response.
 * @param response - Server response.
 * @param status - HTTP status code.
 * @param payload - JSON-serializable body.
 */
export function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  const text = JSON.stringify(payload)
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Content-Length', Buffer.byteLength(text, 'utf8'))
  response.end(text)
}
