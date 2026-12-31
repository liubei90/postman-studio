/**
 * HTTP file collection execution: parse the stored text file on the host and send one request
 * using the regular HttpService, with file-level static, response-derived and embedded-JS
 * local variables evaluated per send.
 */

import {
  BadRequestError,
  httpFileRequestToDefinition,
  httpFileResponseKey,
  parseHttpFile,
  resolveHttpFileVariables,
  scanHttpFileScriptReferences,
  type HttpFileDocument,
  type HttpFileRequest,
  type HttpFileResponseCapture,
  type HttpFileSendInput,
  type HttpFileVariable,
  type HttpFileVariableResolutionError,
  type HttpResponseData,
  type SendRequestResult,
} from '@postman-studio/shared'
import type { HostConfig } from '../config.js'
import type { CollectionRepository } from '../repositories/collection-repository.js'
import { HttpFileScriptEvaluator } from './http-file-scripts.js'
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
  readonly #config: Pick<HostConfig, 'scriptTimeoutMs'>
  readonly #captures = new Map<string, Map<string, CapturedResponse>>()

  constructor(collections: CollectionRepository, http: HttpService, config: Pick<HostConfig, 'scriptTimeoutMs'>) {
    this.#collections = collections
    this.#http = http
    this.#config = config
  }

  /**
   * Parse and send one request from an HTTP-file request.
   * @param input - Workspace, HTTP-file request id, request index and optional unsaved content.
   * @returns The regular send result, including history id and raw response.
   */
  async send(input: HttpFileSendInput): Promise<SendRequestResult> {
    const httpFile = this.#collections.getRequest(input.requestId)
    if (httpFile.kind !== 'http') {
      throw new BadRequestError('该请求不是 HTTP 文件')
    }
    const collection = this.#collections.getCollection(httpFile.collectionId)
    if (collection.workspaceId !== input.workspaceId) {
      throw new BadRequestError('集合不属于所选工作区')
    }
    const parsed = parseHttpFile(input.content ?? httpFile.content)
    const request = parsed.requests.find(candidate => candidate.index === input.requestIndex)
    if (request === undefined) {
      throw new BadRequestError('HTTP 文件中不存在该请求')
    }
    const captures = this.#buildCaptures(httpFile.id, parsed)
    const resolved = resolveHttpFileVariables(parsed, captures)
    const referenced = collectReferencedVariables(parsed, request)
    const errors = resolved.errors.filter(error => referenced.has(error.name))
    if (errors.length > 0) {
      throw new BadRequestError('无法解析 HTTP 文件变量：' + errors.map(formatResolutionError).join('；'))
    }
    const definition = httpFileRequestToDefinition(request)
    const localVariables = { ...resolved.values }
    const effectiveVariables = effectiveVariableMap(parsed)
    const referencedStatic = referencedStaticVariables(referenced, effectiveVariables)
    const scriptTemplates = [
      definition.url,
      ...definition.headers.flatMap(header => [header.key, header.value]),
      definition.body.mode === 'raw' ? definition.body.raw : '',
      ...referencedStatic.map(variable => variable.value),
    ]
    if (scriptTemplates.some(hasScriptPlaceholder)) {
      const snapshot = this.#http.variableSnapshot({
        workspaceId: input.workspaceId,
        collectionId: collection.id,
        environmentId: input.environmentId,
        localVariables,
      })
      const bodyLine = request.bodyStartLine ?? request.line
      let resolvedBody: string | null = null
      let resolvingBody = false
      let evaluator: HttpFileScriptEvaluator | null = null
      const resolveBodyText = (): string => {
        if (resolvedBody !== null) return resolvedBody
        if (definition.body.mode !== 'raw') {
          resolvedBody = ''
          return resolvedBody
        }
        if (resolvingBody) {
          throw new BadRequestError('第 ' + String(bodyLine + 1) + ' 行：脚本在请求体求值过程中访问 request.body，无法解析循环引用。')
        }
        const active = evaluator
        if (active === null) throw new BadRequestError('HTTP 文件脚本求值器尚未初始化')
        resolvingBody = true
        try {
          const withScripts = evaluateScriptTemplates(definition.body.raw, bodyLine, active)
          resolvedBody = this.#http.resolveHttpFileTemplate({
            workspaceId: input.workspaceId,
            collectionId: collection.id,
            environmentId: input.environmentId,
            localVariables,
            template: withScripts,
          })
          return resolvedBody
        }
        finally {
          resolvingBody = false
        }
      }
      evaluator = new HttpFileScriptEvaluator(parsed.scripts, {
        variables: snapshot,
        timeoutMs: this.#config.scriptTimeoutMs,
        getRequestBody: resolveBodyText,
      })
      const activeEvaluator = evaluator
      for (const variable of referencedStatic) {
        localVariables[variable.name] = evaluateScriptTemplates(variable.value, variable.line, activeEvaluator)
      }
      if (definition.body.mode === 'raw') {
        definition.body.raw = resolveBodyText()
      }
      definition.url = evaluateScriptTemplates(definition.url, request.line, activeEvaluator)
      definition.headers = definition.headers.map((header, index) => {
        const source = request.headers[index]
        const line = source?.line ?? request.line
        return {
          ...header,
          key: evaluateScriptTemplates(header.key, line, activeEvaluator),
          value: evaluateScriptTemplates(header.value, line, activeEvaluator),
        }
      })
    }
    const result = await this.#http.sendRequest({
      workspaceId: input.workspaceId,
      request: definition,
      collectionId: collection.id,
      environmentId: input.environmentId,
      requestId: null,
      localVariables,
    })
    this.#recordCapture(httpFile.id, parsed, request, result.response)
    return result
  }

  #buildCaptures(requestId: string, parsed: HttpFileDocument): Record<string, HttpFileResponseCapture> {
    const stored = this.#captures.get(requestId)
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

  #recordCapture(requestId: string, parsed: HttpFileDocument, request: HttpFileRequest, response: HttpResponseData): void {
    const key = httpFileResponseKey(request)
    const sameKeyCount = parsed.requests.filter(candidate => httpFileResponseKey(candidate) === key).length
    if (sameKeyCount !== 1) return
    let stored = this.#captures.get(requestId)
    if (stored === undefined) {
      stored = new Map()
      this.#captures.set(requestId, stored)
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
  const moduleNames = collectReferencedScriptModules(parsed, request)
  const scriptEntries = parsed.scripts
    .filter(script => moduleNames.has(script.name))
    .map(script => ({ name: script.name, source: script.source }))
  return JSON.stringify({
    method: request.method,
    url: request.url,
    responseName: request.responseName,
    headers: request.headers.map(header => ({ key: header.key, value: header.value })),
    body: request.body,
    staticParameters: staticEntries,
    scripts: scriptEntries,
    strictSSL: request.strictSSL,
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
  const effective = effectiveVariableMap(doc)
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

/** Last definition wins per variable name, matching variable resolution. */
function effectiveVariableMap(doc: HttpFileDocument): Map<string, HttpFileVariable> {
  const effective = new Map<string, HttpFileVariable>()
  for (const variable of doc.variables) effective.set(variable.name, variable)
  return effective
}

/** Static file variables referenced by the request in first-reference order. */
function referencedStaticVariables(
  referenced: ReadonlySet<string>,
  effective: ReadonlyMap<string, HttpFileVariable>,
): HttpFileVariable[] {
  const variables: HttpFileVariable[] = []
  for (const name of referenced) {
    const variable = effective.get(name)
    if (variable !== undefined && !variable.isResponse) variables.push(variable)
  }
  return variables
}

/** Whether a template contains a script placeholder or a malformed script placeholder. */
function hasScriptPlaceholder(template: string): boolean {
  if (!template.includes('{{')) return false
  const scan = scanHttpFileScriptReferences(template)
  return scan.references.length > 0 || scan.issues.length > 0
}

/** Replace every `{{@module.expression}}` placeholder in a template using the send's evaluator. */
function evaluateScriptTemplates(template: string, baseLine: number, evaluator: HttpFileScriptEvaluator): string {
  const scan = scanHttpFileScriptReferences(template, baseLine)
  if (scan.issues.length > 0) {
    throw new BadRequestError(
      '无法求值 HTTP 文件脚本表达式：' + scan.issues.map(formatScriptIssue).join('；'),
    )
  }
  if (scan.references.length === 0) return template
  let output = ''
  let cursor = 0
  for (const reference of scan.references) {
    output += template.slice(cursor, reference.start)
    output += evaluator.evaluate(reference)
    cursor = reference.end
  }
  return output + template.slice(cursor)
}

function formatScriptIssue(issue: { line: number; message: string }): string {
  return '第 ' + String(issue.line + 1) + ' 行：' + issue.message
}

/** Module names referenced by the request directly or through referenced static file variables. */
function collectReferencedScriptModules(doc: HttpFileDocument, request: HttpFileRequest): Set<string> {
  const effective = effectiveVariableMap(doc)
  const modules = new Set<string>()
  const addFromText = (text: string): void => {
    for (const reference of scanHttpFileScriptReferences(text).references) modules.add(reference.module)
  }
  addFromText(request.raw)
  const referenced = collectReferencedVariables(doc, request)
  for (const variable of referencedStaticVariables(referenced, effective)) addFromText(variable.value)
  return modules
}

function formatResolutionError(error: HttpFileVariableResolutionError): string {
  return '@' + error.name + '（第 ' + String(error.line + 1) + ' 行）：' + error.message
}
