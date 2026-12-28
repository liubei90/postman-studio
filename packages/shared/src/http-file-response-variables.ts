/**
 * Parsing and resolution for HTTP-file response variables such as @token = #res1.data.token.
 * Kept separate from the base parser so response extraction is a pure shared helper used by
 * both the Host execution path and the editor diagnostics.
 */

import type { HttpFileDocument, HttpFileError, HttpFileRequest, HttpFileVariable } from './http-file.js'

/** One segment of a JSON path used to extract a response variable. */
export type HttpFilePathSegment = { kind: 'key'; key: string } | { kind: 'index'; index: number }

/** Parsed response reference such as #res1.data.token or #login.items[0].id. */
export interface HttpFileResponseReference {
  name: string
  path: HttpFilePathSegment[]
  expression: string
}

/** Captured response content available for resolving file variables. */
export interface HttpFileResponseCapture {
  body: string
  bodyEncoding?: 'utf8' | 'base64'
  error?: string | null
  stale?: boolean
}

/** Error category raised while resolving a response-derived variable. */
export type HttpFileVariableErrorKind =
  | 'invalid-reference'
  | 'missing-response'
  | 'duplicate-response'
  | 'stale-response'
  | 'response-error'
  | 'binary-response'
  | 'invalid-json'
  | 'missing-path'
  | 'invalid-path'

/** One failed response-variable resolution. */
export interface HttpFileVariableResolutionError {
  name: string
  line: number
  kind: HttpFileVariableErrorKind
  message: string
}

/** Static and resolved response-derived file variables. */
export interface HttpFileResolvedVariables {
  values: Record<string, string>
  errors: HttpFileVariableResolutionError[]
}

/** Parsed pieces of one variable value. */
export interface ParsedHttpFileVariableValue {
  value: string
  isResponse: boolean
  responseRef: HttpFileResponseReference | null
}

/** Result of parsing one response reference expression. */
export interface ParsedHttpFileResponseReference {
  reference: HttpFileResponseReference | null
  error: string | null
}

/** Response name resolution outcome. */
export type HttpFileResponseTarget =
  | { kind: 'ok'; request: HttpFileRequest }
  | { kind: 'missing'; message: string }
  | { kind: 'duplicate'; message: string }

const RESPONSE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/u
const ORDINAL_RESPONSE_PATTERN = /^res([1-9][0-9]*)$/u

/**
 * Validate an explicit request name for use as a response reference.
 * @param name - Trimmed name from a # @name directive or ### title.
 * @returns Whether the name is a valid response identifier.
 */
export function isValidResponseName(name: string): boolean {
  return RESPONSE_NAME_PATTERN.test(name)
}

/**
 * Parse a response reference expression beginning with # into a response name and JSON path.
 * @param expression - Raw variable value beginning with #.
 * @returns Reference, or a readable syntax error without throwing.
 */
export function parseHttpFileResponseReference(expression: string): ParsedHttpFileResponseReference {
  const raw = expression.trim()
  if (!raw.startsWith('#')) return { reference: null, error: 'Response reference must start with #.' }
  let index = 1
  if (index >= raw.length || !/[A-Za-z_]/u.test(raw.charAt(index))) {
    return { reference: null, error: 'Response reference "' + raw + '" must start with # followed by a response name (letter or underscore).' }
  }
  const nameStart = index
  index += 1
  while (index < raw.length && /[A-Za-z0-9_-]/u.test(raw.charAt(index))) index += 1
  const name = raw.slice(nameStart, index)
  const path: HttpFilePathSegment[] = []
  while (index < raw.length) {
    const char = raw.charAt(index)
    if (char === '.') {
      index += 1
      const propertyStart = index
      while (index < raw.length && /[A-Za-z0-9_$-]/u.test(raw.charAt(index))) index += 1
      if (index === propertyStart) {
        return { reference: null, error: 'Response reference "' + raw + '" has an empty property name after ".".' }
      }
      path.push({ kind: 'key', key: raw.slice(propertyStart, index) })
      continue
    }
    if (char === '[') {
      index += 1
      if (index >= raw.length) return { reference: null, error: 'Response reference "' + raw + '" is missing "]".' }
      const next = raw.charAt(index)
      if (next === '"' || next === "'") {
        const quote = next
        index += 1
        let key = ''
        let closed = false
        while (index < raw.length) {
          const keyChar = raw.charAt(index)
          if (keyChar === '\\') {
            index += 1
            if (index >= raw.length) break
            const escaped = raw.charAt(index)
            index += 1
            if (escaped === 'n') key += '\n'
            else if (escaped === 't') key += '\t'
            else if (escaped === 'r') key += '\r'
            else key += escaped
            continue
          }
          if (keyChar === quote) {
            index += 1
            closed = true
            break
          }
          key += keyChar
          index += 1
        }
        if (!closed) return { reference: null, error: 'Response reference "' + raw + '" has an unterminated quoted key.' }
        if (index >= raw.length || raw.charAt(index) !== ']') {
          return { reference: null, error: 'Response reference "' + raw + '" is missing "]" after the quoted key.' }
        }
        index += 1
        path.push({ kind: 'key', key })
        continue
      }
      if (/[0-9]/u.test(next)) {
        const start = index
        while (index < raw.length && /[0-9]/u.test(raw.charAt(index))) index += 1
        if (index >= raw.length || raw.charAt(index) !== ']') {
          return { reference: null, error: 'Response reference "' + raw + '" has an invalid array index; expected digits followed by "]".' }
        }
        const parsedIndex = Number(raw.slice(start, index))
        if (!Number.isSafeInteger(parsedIndex)) {
          return { reference: null, error: 'Response reference "' + raw + '" has an out-of-range array index.' }
        }
        index += 1
        path.push({ kind: 'index', index: parsedIndex })
        continue
      }
      return { reference: null, error: 'Response reference "' + raw + '" has an invalid bracket segment; use [0] or ["key"].' }
    }
    const shown = char === ' ' ? 'space' : char
    return { reference: null, error: 'Response reference "' + raw + '" contains unexpected "' + shown + '".' }
  }
  return { reference: { name, path, expression: raw }, error: null }
}

/**
 * Parse one variable definition value, distinguishing unquoted # expressions from static strings.
 * @param rawValue - Variable value after "=" without surrounding whitespace.
 * @param line - Zero-based source line for diagnostics.
 * @param errors - Parser diagnostics to append syntax failures to.
 * @returns Parsed value details.
 */
export function parseHttpFileVariableValue(rawValue: string, line: number, errors: HttpFileError[]): ParsedHttpFileVariableValue {
  const trimmed = rawValue.trim()
  if (!trimmed.startsWith('#')) {
    return { value: stripQuotes(rawValue), isResponse: false, responseRef: null }
  }
  const parsed = parseHttpFileResponseReference(trimmed)
  if (parsed.error !== null) {
    errors.push({ line, message: parsed.error })
    return { value: trimmed, isResponse: true, responseRef: null }
  }
  return { value: trimmed, isResponse: true, responseRef: parsed.reference }
}

/** Strip surrounding single or double quotes from a static variable value. */
function stripQuotes(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2) {
    const first = trimmed.charAt(0)
    const last = trimmed.charAt(trimmed.length - 1)
    if ((first === "'" && last === "'") || (first === '"' && last === '"')) {
      return trimmed.slice(1, -1)
    }
  }
  return trimmed
}

/**
 * Resolve a response reference name to a request. Explicit names win; otherwise resN is the
 * 1-based request ordinal.
 * @param requests - Parsed requests in file order.
 * @param name - Response name from a # expression.
 * @returns Target request or a readable missing/duplicate result.
 */
export function findHttpFileResponseTarget(requests: readonly HttpFileRequest[], name: string): HttpFileResponseTarget {
  const explicit = requests.filter(request => request.responseName === name)
  if (explicit.length > 1) {
    return { kind: 'duplicate', message: 'Response "' + name + '" is defined more than once; response names must be unique.' }
  }
  const matched = explicit[0]
  if (matched !== undefined) return { kind: 'ok', request: matched }
  const ordinal = ORDINAL_RESPONSE_PATTERN.exec(name)
  if (ordinal !== null) {
    const number = Number(ordinal[1])
    const target = Number.isSafeInteger(number) ? requests[number - 1] : undefined
    if (target !== undefined) return { kind: 'ok', request: target }
    let suffix = 's'
    if (requests.length === 1) suffix = ''
    return { kind: 'missing', message: 'Response "' + name + '" is not defined; the file has ' + String(requests.length) + ' request' + suffix + '.' }
  }
  return {
    kind: 'missing',
    message: 'Response "' + name + '" is not defined. Add "# @name ' + name + '" above the request that captures it.',
  }
}

/**
 * Stable capture key for a request: explicit name, otherwise its 1-based resN alias.
 * @param request - Parsed request block.
 * @returns Response key used by captures and resolvers.
 */
export function httpFileResponseKey(request: HttpFileRequest): string {
  return request.responseName ?? 'res' + String(request.index + 1)
}

/** Read a JSON value from parsed response data without throwing on malformed paths. */
function readResponsePath(
  root: unknown,
  reference: HttpFileResponseReference,
): { value: unknown; error: null } | { value: null; error: { kind: 'missing-path' | 'invalid-path'; message: string } } {
  let current: unknown = root
  const traversed: string[] = []
  for (const segment of reference.path) {
    const location = traversed.length === 0 ? reference.expression : reference.expression + ' at ' + traversed.join('.')
    if (segment.kind === 'key') {
      if (current === null || typeof current !== 'object') {
        return {
          value: null,
          error: { kind: 'invalid-path', message: 'Cannot read "' + segment.key + '" from ' + location + ': parent is not an object.' },
        }
      }
      if (Array.isArray(current)) {
        if (!/^(0|[1-9][0-9]*)$/u.test(segment.key)) {
          return {
            value: null,
            error: { kind: 'missing-path', message: 'Property "' + segment.key + '" was not found in response path ' + reference.expression + '.' },
          }
        }
        const index = Number(segment.key)
        if (!Number.isSafeInteger(index) || index >= current.length) {
          return {
            value: null,
            error: { kind: 'missing-path', message: 'Index [' + String(index) + '] is out of range in response path ' + reference.expression + '.' },
          }
        }
        current = current[index]
        traversed.push('[' + String(index) + ']')
        continue
      }
      if (!Object.prototype.hasOwnProperty.call(current, segment.key)) {
        return {
          value: null,
          error: { kind: 'missing-path', message: 'Property "' + segment.key + '" was not found in response path ' + reference.expression + '.' },
        }
      }
      current = (current as Record<string, unknown>)[segment.key]
      traversed.push(segment.key)
      continue
    }
    if (!Array.isArray(current)) {
      return {
        value: null,
        error: { kind: 'invalid-path', message: 'Cannot use index [' + String(segment.index) + '] in ' + location + ': parent is not an array.' },
      }
    }
    if (segment.index >= current.length) {
      return {
        value: null,
        error: { kind: 'missing-path', message: 'Index [' + String(segment.index) + '] is out of range in response path ' + reference.expression + '.' },
      }
    }
    current = current[segment.index]
    traversed.push('[' + String(segment.index) + ']')
  }
  return { value: current, error: null }
}

/** Convert a resolved JSON value into a string variable value. */
function responseValueString(value: unknown, expression: string): { value: string; error: string | null } {
  if (typeof value === 'string') return { value, error: null }
  if (typeof value === 'number' || typeof value === 'boolean') return { value: String(value), error: null }
  if (value === null) return { value: '', error: null }
  if (typeof value === 'object') {
    try {
      return { value: JSON.stringify(value), error: null }
    }
    catch (_serializeError) {
      return { value: '', error: 'Cannot serialize value from response path ' + expression + '.' }
    }
  }
  return { value: '', error: 'Cannot use value from response path ' + expression + '.' }
}

/**
 * Resolve static variables and response-derived variables for an HTTP file.
 * Missing, stale or malformed captures return structured errors and never throw.
 * @param doc - Parsed HTTP file document.
 * @param responses - Captured response bodies keyed by httpFileResponseKey.
 * @returns Resolved values (last definition wins per name) and resolution errors.
 */
export function resolveHttpFileVariables(
  doc: HttpFileDocument,
  responses: Readonly<Record<string, HttpFileResponseCapture | undefined>>,
): HttpFileResolvedVariables {
  const effective = new Map<string, HttpFileVariable>()
  for (const variable of doc.variables) effective.set(variable.name, variable)
  const values: Record<string, string> = {}
  const errors: HttpFileVariableResolutionError[] = []
  for (const variable of effective.values()) {
    if (!variable.isResponse) {
      values[variable.name] = variable.value
      continue
    }
    const reference = variable.responseRef
    if (reference === null) {
      errors.push({
        name: variable.name,
        line: variable.line,
        kind: 'invalid-reference',
        message: 'Invalid response reference "' + variable.value + '" for variable @' + variable.name + '.',
      })
      continue
    }
    const target = findHttpFileResponseTarget(doc.requests, reference.name)
    if (target.kind === 'missing') {
      errors.push({ name: variable.name, line: variable.line, kind: 'missing-response', message: target.message })
      continue
    }
    if (target.kind === 'duplicate') {
      errors.push({ name: variable.name, line: variable.line, kind: 'duplicate-response', message: target.message })
      continue
    }
    const key = httpFileResponseKey(target.request)
    const capture = responses[key]
    if (capture === undefined) {
      errors.push({
        name: variable.name,
        line: variable.line,
        kind: 'missing-response',
        message: 'Response "' + reference.name + '" has not been captured yet. Run request ' + String(target.request.index + 1) + ' first.',
      })
      continue
    }
    if (capture.stale === true) {
      errors.push({
        name: variable.name,
        line: variable.line,
        kind: 'stale-response',
        message: 'Response "' + reference.name + '" is stale because its request definition changed. Run request ' + String(target.request.index + 1) + ' again.',
      })
      continue
    }
    if (capture.error !== undefined && capture.error !== null && capture.error !== '') {
      errors.push({
        name: variable.name,
        line: variable.line,
        kind: 'response-error',
        message: 'Response "' + reference.name + '" failed: ' + capture.error,
      })
      continue
    }
    if (reference.path.length === 0) {
      values[variable.name] = capture.body
      continue
    }
    if (capture.bodyEncoding === 'base64') {
      errors.push({
        name: variable.name,
        line: variable.line,
        kind: 'binary-response',
        message: 'Response "' + reference.name + '" body is binary and cannot be read as JSON.',
      })
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(capture.body)
    }
    catch (_invalidJson) {
      errors.push({
        name: variable.name,
        line: variable.line,
        kind: 'invalid-json',
        message: 'Response "' + reference.name + '" body is not valid JSON; cannot resolve "' + reference.expression + '".',
      })
      continue
    }
    const read = readResponsePath(parsed, reference)
    if (read.error !== null) {
      errors.push({ name: variable.name, line: variable.line, kind: read.error.kind, message: read.error.message })
      continue
    }
    const stringified = responseValueString(read.value, reference.expression)
    if (stringified.error !== null) {
      errors.push({ name: variable.name, line: variable.line, kind: 'invalid-path', message: stringified.error })
      continue
    }
    values[variable.name] = stringified.value
  }
  errors.sort((left, right) => left.line - right.line)
  return { values, errors }
}
