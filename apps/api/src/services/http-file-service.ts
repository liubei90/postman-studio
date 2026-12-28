/**
 * HTTP file collection execution: parse the stored text file on the host and send one request
 * using the regular HttpService, with file-level static and response-derived local variables.
 */

import {
  BadRequestError,
  httpFileRequestToDefinition,
  httpFileResponseKey,
  parseHttpFile,
  resolveHttpFileVariables,
  type HttpFileDocument,
  type HttpFileRequest,
  type HttpFileResponseCapture,
  type HttpFileSendInput,
  type HttpFileVariable,
  type HttpFileVariableResolutionError,
  type HttpResponseData,
  type SendRequestResult,
} from '@postman-studio/shared'
import type { CollectionRepository } from '../repositories/collection-repository.js'
import type { HttpService } from './http-service.js'

interface CapturedResponse {
  body: string
  bodyEncoding: 'utf8' | 'base64'
  error: string | null
  fingerprint: string
}

/** Execute requests defined in HTTP-file collections. */
export class HttpFileService {
  readonly #collections: CollectionRepository
  readonly #http: HttpService
  readonly #captures = new Map<string, Map<string, CapturedResponse>>()

  constructor(collections: CollectionRepository, http: HttpService) {
    this.#collections = collections
    this.#http = http
  }

  /**
   * Parse and send one request from an HTTP file collection.
   * @param input - Workspace, collection, request index and optional unsaved content.
   * @returns The regular send result, including history id and raw response.
   */
  async send(input: HttpFileSendInput): Promise<SendRequestResult> {
    const collection = this.#collections.getCollection(input.collectionId)
    if (collection.workspaceId !== input.workspaceId) {
      throw new BadRequestError('Collection does not belong to the selected workspace')
    }
    if (collection.kind !== 'http') {
      throw new BadRequestError('Collection is not an HTTP file collection')
    }
    const parsed = parseHttpFile(input.content ?? collection.content)
    const request = parsed.requests.find(candidate => candidate.index === input.requestIndex)
    if (request === undefined) {
      throw new BadRequestError('Request is not present in the HTTP file')
    }
    const captures = this.#buildCaptures(collection.id, parsed)
    const resolved = resolveHttpFileVariables(parsed, captures)
    const referenced = collectReferencedVariables(parsed, request)
    const errors = resolved.errors.filter(error => referenced.has(error.name))
    if (errors.length > 0) {
      throw new BadRequestError('Cannot resolve HTTP file variables: ' + errors.map(formatResolutionError).join('; '))
    }
    const definition = httpFileRequestToDefinition(request)
    const result = await this.#http.sendRequest({
      workspaceId: input.workspaceId,
      request: definition,
      collectionId: collection.id,
      environmentId: input.environmentId,
      requestId: null,
      localVariables: resolved.values,
    })
    this.#recordCapture(collection.id, parsed, request, result.response)
    return result
  }

  #buildCaptures(collectionId: string, parsed: HttpFileDocument): Record<string, HttpFileResponseCapture> {
    const stored = this.#captures.get(collectionId)
    if (stored === undefined) return {}
    const current = new Map<string, HttpFileRequest>()
    for (const request of parsed.requests) current.set(httpFileResponseKey(request), request)
    for (const key of [...stored.keys()]) {
      if (!current.has(key)) stored.delete(key)
    }
    const captures: Record<string, HttpFileResponseCapture> = {}
    for (const [key, request] of current) {
      const capture = stored.get(key)
      if (capture === undefined) continue
      captures[key] = {
        body: capture.body,
        bodyEncoding: capture.bodyEncoding,
        error: capture.error,
        stale: capture.fingerprint !== requestFingerprint(parsed, request),
      }
    }
    return captures
  }

  #recordCapture(collectionId: string, parsed: HttpFileDocument, request: HttpFileRequest, response: HttpResponseData): void {
    const key = httpFileResponseKey(request)
    const sameKeyCount = parsed.requests.filter(candidate => httpFileResponseKey(candidate) === key).length
    if (sameKeyCount !== 1) return
    let stored = this.#captures.get(collectionId)
    if (stored === undefined) {
      stored = new Map()
      this.#captures.set(collectionId, stored)
    }
    stored.set(key, {
      body: response.body,
      bodyEncoding: response.bodyEncoding,
      error: response.error,
      fingerprint: requestFingerprint(parsed, request),
    })
  }
}

/** Stable fingerprint of the upstream request block and referenced static file variables. */
function requestFingerprint(parsed: HttpFileDocument, request: HttpFileRequest): string {
  const referenced = collectReferencedVariables(parsed, request)
  const staticEntries = Object.entries(parsed.parameters)
    .filter(([name]) => referenced.has(name))
    .sort(([left], [right]) => left.localeCompare(right))
  return JSON.stringify({
    method: request.method,
    url: request.url,
    responseName: request.responseName,
    headers: request.headers.map(header => ({ key: header.key, value: header.value })),
    body: request.body,
    staticParameters: staticEntries,
  })
}

/** Extract {{name}} references from a template string. */
function extractTemplateVariables(template: string): string[] {
  const pattern = /\{\{\s*([^{}]+?)\s*\}\}/gu
  const names: string[] = []
  let match = pattern.exec(template)
  while (match !== null) {
    const name = (match[1] ?? '').trim()
    if (name !== '') names.push(name)
    match = pattern.exec(template)
  }
  return names
}

/** Collect variables referenced by one request, following static file variable nesting. */
function collectReferencedVariables(doc: HttpFileDocument, request: HttpFileRequest): Set<string> {
  const effective = new Map<string, HttpFileVariable>()
  for (const variable of doc.variables) effective.set(variable.name, variable)
  const referenced = new Set<string>()
  const queue = extractTemplateVariables(request.raw)
  while (queue.length > 0) {
    const name = queue.pop()
    if (name === undefined || referenced.has(name)) continue
    referenced.add(name)
    const variable = effective.get(name)
    if (variable === undefined || variable.isResponse) continue
    for (const nested of extractTemplateVariables(variable.value)) {
      if (!referenced.has(nested)) queue.push(nested)
    }
  }
  return referenced
}

function formatResolutionError(error: HttpFileVariableResolutionError): string {
  return '@' + error.name + ' (line ' + String(error.line + 1) + '): ' + error.message
}
