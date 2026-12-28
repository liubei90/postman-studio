/**
 * Parser and helpers for HTTP-file collections: plain-text .http files with variables,
 * multiple requests, headers and bodies (JetBrains HTTP Client / VS Code REST Client style).
 */

import { createEmptyRequest } from './factory.js'
import type { RequestDefinition } from './model.js'
import {
  findHttpFileResponseTarget,
  parseHttpFileVariableValue,
  type HttpFileResponseReference,
} from './http-file-response-variables.js'

/** Default text inserted when creating a new HTTP file collection. */
export const HTTP_FILE_TEMPLATE = `@baseUrl = 'http://localhost:8080'

POST {{baseUrl}}/api/example
Content-Type: application/json

{
  "message": "Hello"
}
`

/** One request header parsed from a .http file. */
export interface HttpFileHeader {
  key: string
  value: string
  line: number
}

/** One file-scoped variable definition. */
export interface HttpFileVariable {
  name: string
  value: string
  line: number
  isResponse: boolean
  responseRef: HttpFileResponseReference | null
}

/** A request block located in an HTTP file. */
export interface HttpFileRequest {
  index: number
  key: string
  name: string
  method: string
  url: string
  responseName: string | null
  headers: HttpFileHeader[]
  body: string
  bodyLanguage: 'json' | 'text' | 'none'
  line: number
  endLine: number
  bodyStartLine: number | null
  bodyEndLine: number | null
  raw: string
}

/** Parser diagnostic for a malformed line. */
export interface HttpFileError {
  line: number
  message: string
}

/** Parsed HTTP file. */
export interface HttpFileDocument {
  variables: HttpFileVariable[]
  parameters: Record<string, string>
  requests: HttpFileRequest[]
  comments: number[]
  separators: number[]
  errors: HttpFileError[]
}

const METHOD_PATTERN = /^\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|CONNECT)\s+(.+?)\s*$/iu
const VARIABLE_PATTERN = /^\s*@([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*?)\s*$/u
const HEADER_PATTERN = /^\s*([!#$%&'*+.^_`|~0-9A-Za-z-]+)\s*:\s*(.*?)\s*$/u
const NAME_PATTERN = /^\s*#\s*@name\s+(.+?)\s*$/u
const RESPONSE_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_-]*$/u
const ORDINAL_RESPONSE_PATTERN = /^res([1-9][0-9]*)$/u

interface BuildingRequest {
  line: number
  method: string
  url: string
  name: string | null
  headers: HttpFileHeader[]
  inBody: boolean
  bodyLines: string[]
  bodyBlankBuffer: number
  bodyStartLine: number | null
  lastContentLine: number
  lastBodyLine: string
}

/** Remove a trailing HTTP version marker from a URL line. */
function normalizeUrl(value: string): string {
  return value.trim().replace(/\s+HTTP\/[0-9.]+\s*$/iu, '').trim()
}

/** Determine the body language from the raw text. */
function detectBodyLanguage(body: string): 'json' | 'text' | 'none' {
  const trimmed = body.trim()
  if (trimmed === '') return 'none'
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (typeof parsed === 'object' && parsed !== null) return 'json'
    }
    catch (_invalidJson) {
      return 'text'
    }
  }
  return 'text'
}

/** Finish a request block and append it to the parsed list. */
function finishCurrent(building: BuildingRequest | null, lines: readonly string[], requests: HttpFileRequest[]): null {
  if (building === null) return null
  const body = building.bodyLines.join('\n').trimEnd()
  const bodyLanguage = detectBodyLanguage(body)
  const raw = lines.slice(building.line, building.lastContentLine + 1).join('\n')
  const index = requests.length
  const responseName = building.name !== null && RESPONSE_NAME_PATTERN.test(building.name) ? building.name : null
  requests.push({
    index,
    key: `${String(index)}:${building.method}:${building.url}`,
    name: building.name === null ? building.url : building.name,
    method: building.method,
    url: building.url,
    responseName,
    headers: building.headers,
    body,
    bodyLanguage,
    line: building.line,
    endLine: building.lastContentLine,
    bodyStartLine: body === '' ? null : building.bodyStartLine,
    bodyEndLine: body === '' ? null : building.lastContentLine,
    raw,
  })
  return null
}

/** Create a new request builder. */
function createBuilding(line: number, method: string, url: string, name: string | null): BuildingRequest {
  return {
    line,
    method: method.toUpperCase(),
    url: normalizeUrl(url),
    name,
    headers: [],
    inBody: false,
    bodyLines: [],
    bodyBlankBuffer: 0,
    bodyStartLine: null,
    lastContentLine: line,
    lastBodyLine: '',
  }
}

/** Append one non-empty body line, flushing buffered blank lines first. */
function appendBodyLine(building: BuildingRequest, lineIndex: number, lineText: string): void {
  if (building.bodyBlankBuffer > 0) {
    for (let index = 0; index < building.bodyBlankBuffer; index += 1) building.bodyLines.push('')
    building.bodyBlankBuffer = 0
  }
  if (building.bodyStartLine === null) building.bodyStartLine = lineIndex
  building.bodyLines.push(lineText)
  building.lastContentLine = lineIndex
  building.lastBodyLine = lineText.trimEnd()
}

/**
 * Parse an HTTP file source into variables and request blocks.
 * Supports @name = value variables, comments, ### separators, optional request names,
 * headers, and JSON or text bodies with or without a blank line after headers.
 * @param source - Full file text.
 * @returns Parsed document with requests, variables and diagnostics.
 */
export function parseHttpFile(source: string): HttpFileDocument {
  const rawLines = source.split('\n')
  const lines = rawLines.map(line => (line.endsWith('\r') ? line.slice(0, -1) : line))
  const variables: HttpFileVariable[] = []
  let parameters: Record<string, string> = {}
  const requests: HttpFileRequest[] = []
  const comments: number[] = []
  const separators: number[] = []
  const errors: HttpFileError[] = []
  let pendingName: string | null = null
  let current: BuildingRequest | null = null
  const recordVariable = (name: string, rawValue: string, line: number): void => {
    const parsed = parseHttpFileVariableValue(rawValue, line, errors)
    variables.push({ name, ...parsed, line })
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const trimmed = line.trim()

    if (trimmed.startsWith('###')) {
      current = finishCurrent(current, lines, requests)
      separators.push(index)
      const name = trimmed.replace(/^#+\s*/u, '').trim()
      if (name !== '') pendingName = name
      continue
    }

    const nameMatch = NAME_PATTERN.exec(line)
    if (nameMatch !== null) {
      current = finishCurrent(current, lines, requests)
      const name = (nameMatch[1] ?? '').trim()
      if (name !== '' && !RESPONSE_NAME_PATTERN.test(name)) {
        errors.push({
          line: index,
          message: `Response name "${name}" must start with a letter or underscore and contain only letters, digits, "_" or "-". Use "### Title" for a display-only name.`,
        })
      }
      pendingName = name
      comments.push(index)
      continue
    }

    if (trimmed.startsWith('#') || trimmed.startsWith('//')) {
      if (current !== null && current.inBody) {
        if (current.bodyBlankBuffer > 0) {
          current = finishCurrent(current, lines, requests)
          comments.push(index)
          continue
        }
        appendBodyLine(current, index, line)
        continue
      }
      comments.push(index)
      continue
    }

    if (current === null) {
      if (trimmed === '') continue
      const variableMatch = VARIABLE_PATTERN.exec(line)
      if (variableMatch !== null) {
        recordVariable(variableMatch[1] ?? '', variableMatch[2] ?? '', index)
        continue
      }
      const requestMatch = METHOD_PATTERN.exec(line)
      if (requestMatch !== null) {
        current = createBuilding(index, requestMatch[1] ?? 'GET', requestMatch[2] ?? '', pendingName)
        pendingName = null
        continue
      }
      if (/^\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|CONNECT)\s*$/iu.test(line)) {
        errors.push({ line: index, message: 'Request line is missing a URL' })
      }
      continue
    }

    if (!current.inBody) {
      if (trimmed === '') {
        current.inBody = true
        continue
      }
      const headerMatch = HEADER_PATTERN.exec(line)
      if (headerMatch !== null) {
        current.headers.push({ key: headerMatch[1] ?? '', value: headerMatch[2] ?? '', line: index })
        current.lastContentLine = index
        continue
      }
      const requestMatch = METHOD_PATTERN.exec(line)
      if (requestMatch !== null) {
        current = finishCurrent(current, lines, requests)
        current = createBuilding(index, requestMatch[1] ?? 'GET', requestMatch[2] ?? '', pendingName)
        pendingName = null
        continue
      }
      const variableMatch = VARIABLE_PATTERN.exec(line)
      if (variableMatch !== null) {
        current = finishCurrent(current, lines, requests)
        recordVariable(variableMatch[1] ?? '', variableMatch[2] ?? '', index)
        continue
      }
      current.inBody = true
      appendBodyLine(current, index, line)
      continue
    }

    // Body phase: decide whether the line terminates the current request block.
    if (trimmed === '') {
      current.bodyBlankBuffer += 1
      continue
    }

    const bodyEndsBlock = current.lastBodyLine.endsWith('}') || current.lastBodyLine.endsWith(']')
    const atBoundary = current.bodyBlankBuffer > 0 || current.bodyLines.length === 0 || bodyEndsBlock
    if (atBoundary) {
      const requestMatch = METHOD_PATTERN.exec(line)
      if (requestMatch !== null && !/^\s+/u.test(line)) {
        current = finishCurrent(current, lines, requests)
        current = createBuilding(index, requestMatch[1] ?? 'GET', requestMatch[2] ?? '', pendingName)
        pendingName = null
        continue
      }
      const variableMatch = VARIABLE_PATTERN.exec(line)
      if (variableMatch !== null) {
        current = finishCurrent(current, lines, requests)
        recordVariable(variableMatch[1] ?? '', variableMatch[2] ?? '', index)
        continue
      }
    }
    appendBodyLine(current, index, line)
  }

  finishCurrent(current, lines, requests)
  for (const request of requests) {
    if (request.responseName === null) continue
    const ordinal = ORDINAL_RESPONSE_PATTERN.exec(request.responseName)
    if (ordinal !== null && Number(ordinal[1]) !== request.index + 1) {
      errors.push({
        line: request.line,
        message: `Response name "${request.responseName}" conflicts with automatic alias res${String(request.index + 1)}.`,
      })
      request.responseName = null
    }
  }
  const nameCounts = new Map<string, number>()
  for (const request of requests) {
    if (request.responseName === null) continue
    nameCounts.set(request.responseName, (nameCounts.get(request.responseName) ?? 0) + 1)
  }
  for (const request of requests) {
    if (request.responseName === null) continue
    if ((nameCounts.get(request.responseName) ?? 0) > 1) {
      errors.push({ line: request.line, message: `Duplicate response name "${request.responseName}"; response names must be unique.` })
    }
  }
  for (const variable of variables) {
    if (!variable.isResponse || variable.responseRef === null) continue
    const target = findHttpFileResponseTarget(requests, variable.responseRef.name)
    if (target.kind === 'missing') errors.push({ line: variable.line, message: target.message })
  }
  parameters = {}
  const effectiveVariables = new Map<string, HttpFileVariable>()
  for (const variable of variables) effectiveVariables.set(variable.name, variable)
  for (const variable of effectiveVariables.values()) {
    if (!variable.isResponse) parameters[variable.name] = variable.value
  }
  errors.sort((left, right) => left.line - right.line)
  return { variables, parameters, requests, comments, separators, errors }
}

/**
 * Convert a parsed HTTP-file request into the regular RequestDefinition used by the host.
 * @param request - Parsed request block.
 * @returns A request definition with no auth and raw body.
 */
export function httpFileRequestToDefinition(request: HttpFileRequest): RequestDefinition {
  const definition = createEmptyRequest(request.name)
  definition.method = request.method
  definition.url = request.url
  definition.headers = request.headers.map((header, index) => ({
    id: `http-file-header-${String(index)}`,
    key: header.key,
    value: header.value,
    description: '',
    enabled: true,
  }))
  if (request.body !== '') {
    definition.body = {
      ...definition.body,
      mode: 'raw',
      raw: request.body,
      rawLanguage: request.bodyLanguage === 'json' ? 'json' : 'text',
    }
  }
  definition.auth = { type: 'none', params: {} }
  return definition
}
