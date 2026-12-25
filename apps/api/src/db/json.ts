/**
 * JSON column parsing and serialization with schema validation.
 */

import type { z } from 'zod'
import { InternalError } from '@postman-studio/shared'

/**
 * Parse a JSON text column and validate its value against a schema.
 * @param value - Raw column value read from SQLite.
 * @param schema - Schema describing the stored value.
 * @param context - Field label used in the diagnostic.
 * @returns The validated value.
 */
export function parseJsonValue<T>(value: unknown, schema: z.ZodType<T>, context: string): T {
  if (typeof value !== 'string') {
    throw new InternalError(`Database column ${context} is not text`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(value)
  }
  catch (error) {
    throw new InternalError(`Database column ${context} contains invalid JSON`, { cause: error })
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    throw new InternalError(`Database column ${context} does not match the current schema`, {
      details: { issues: parsed.error.issues.map(issue => issue.message) },
    })
  }
  return parsed.data
}

/**
 * Serialize a value for a JSON text column.
 * @param value - JSON-compatible value.
 * @returns Serialized JSON text.
 */
export function stringifyJson(value: unknown): string {
  return JSON.stringify(value)
}
