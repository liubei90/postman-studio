/**
 * Computed variable lookup for HTTP-file editor hover tooltips. Combines the current
 * file's static/response variables with active environment, collection and global scopes.
 */

import {
  httpFileResponseKey,
  parseHttpFileScriptExpression,
  resolveHttpFileVariables,
  type AppSnapshot,
  type CollectionId,
  type EnvironmentId,
  type HttpFileDocument,
  type HttpFileResponseCapture,
  type HttpFileVariable,
  type HttpFileVariableResolutionError,
  type HttpResponseData,
  type VariableRow,
} from '@postman-studio/shared'

/** Where a variable value resolved from. */
export type HttpFileVariableScope = 'file' | 'response' | 'environment' | 'collection' | 'global' | 'dynamic' | 'script' | 'unknown'

/** Computed hover information for one variable name. */
export interface HttpFileVariableHoverInfo {
  name: string
  scope: HttpFileVariableScope
  value: string | null
  error: string | null
  unresolved: string[]
}

/** Inputs used to build variable hover lookup for the active HTTP-file tab. */
export interface HttpFileVariableContextInput {
  parsed: HttpFileDocument
  responses: Readonly<Record<string, HttpResponseData>>
  data: Pick<AppSnapshot, 'environments' | 'collections'> | null
  activeEnvironmentId: EnvironmentId | null
  collectionId: CollectionId | null
}

/** Built lookup and raw resolution diagnostics from the response variable resolver. */
export interface HttpFileVariableContext {
  describe: (name: string) => HttpFileVariableHoverInfo
  resolutionErrors: HttpFileVariableResolutionError[]
}

interface RawVariable {
  scope: Exclude<HttpFileVariableScope, 'unknown'>
  value: string | null
  error: string | null
  dynamic: boolean
}

function enabledVariableMap(rows: readonly VariableRow[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const row of rows) {
    if (!row.enabled || row.key.trim() === '') continue
    map.set(row.key, row.currentValue !== '' ? row.currentValue : row.initialValue)
  }
  return map
}

function buildCaptures(
  parsed: HttpFileDocument,
  responses: Readonly<Record<string, HttpResponseData>>,
): Record<string, HttpFileResponseCapture> {
  const captures: Record<string, HttpFileResponseCapture> = {}
  for (const request of parsed.requests) {
    const response = responses[request.key]
    if (response === undefined) continue
    captures[httpFileResponseKey(request)] = {
      body: response.body,
      bodyEncoding: response.bodyEncoding,
      error: response.error,
    }
  }
  return captures
}

/**
 * Build a variable-name lookup that expands nested {{placeholder}} references using current
 * file variables and response captures, with environment/collection/global fallbacks.
 * @param input - Parsed document, current inline responses and workspace snapshots.
 * @returns Variable hover lookup and resolution errors.
 */
export function createHttpFileVariableContext(input: HttpFileVariableContextInput): HttpFileVariableContext {
  const { parsed, responses, data, activeEnvironmentId, collectionId } = input
  const resolution = resolveHttpFileVariables(parsed, buildCaptures(parsed, responses))
  const fileVariables = new Map<string, HttpFileVariable>()
  for (const variable of parsed.variables) fileVariables.set(variable.name, variable)
  const fileValues = new Map<string, string>(Object.entries(resolution.values))
  const fileErrors = new Map<string, string>()
  for (const error of resolution.errors) {
    if (!fileErrors.has(error.name)) fileErrors.set(error.name, error.message)
  }

  const activeEnvironment = data?.environments.find(environment => (
    environment.kind === 'environment' && environment.id === activeEnvironmentId
  ))
  const globals = data?.environments.find(environment => environment.kind === 'global')
  const collection = collectionId === null ? undefined : data?.collections.find(candidate => candidate.id === collectionId)
  const environmentMap = enabledVariableMap(activeEnvironment?.variables ?? [])
  const globalsMap = enabledVariableMap(globals?.variables ?? [])
  const collectionMap = enabledVariableMap(collection?.variables ?? [])

  const lookup = (name: string): RawVariable | null => {
    if (name.startsWith('@')) {
      const scriptExpression = parseHttpFileScriptExpression(name)
      if (scriptExpression.error !== null || scriptExpression.module === null) {
        return { scope: 'script', value: null, error: scriptExpression.error ?? '无效的脚本表达式。', dynamic: false }
      }
      if (!parsed.scripts.some(script => script.name === scriptExpression.module)) {
        return { scope: 'script', value: null, error: '脚本模块“' + scriptExpression.module + '”未定义。', dynamic: false }
      }
      return { scope: 'script', value: null, error: null, dynamic: false }
    }
    const fileVariable = fileVariables.get(name)
    if (fileVariable !== undefined) {
      const scope = fileVariable.isResponse ? 'response' : 'file'
      const error = fileErrors.get(name)
      if (error !== undefined) return { scope, value: null, error, dynamic: false }
      return { scope, value: fileValues.get(name) ?? '', error: null, dynamic: false }
    }
    if (environmentMap.has(name)) {
      return { scope: 'environment', value: environmentMap.get(name) ?? '', error: null, dynamic: false }
    }
    if (collectionMap.has(name)) {
      return { scope: 'collection', value: collectionMap.get(name) ?? '', error: null, dynamic: false }
    }
    if (globalsMap.has(name)) {
      return { scope: 'global', value: globalsMap.get(name) ?? '', error: null, dynamic: false }
    }
    if (name.startsWith('$')) {
      return { scope: 'dynamic', value: null, error: null, dynamic: true }
    }
    return null
  }

  const expand = (template: string, stack: ReadonlySet<string>, depth: number): string => {
    if (depth >= 10) return template
    return template.replace(/\{\{\s*([^{}]+?)\s*\}\}/gu, (match, rawName: string) => {
      const nestedName = rawName.trim()
      if (nestedName === '' || stack.has(nestedName)) return match
      const target = lookup(nestedName)
      if (target === null || target.dynamic || target.error !== null || target.value === null) return match
      const nextStack = new Set(stack)
      nextStack.add(nestedName)
      return expand(target.value, nextStack, depth + 1)
    })
  }

  const describe = (name: string): HttpFileVariableHoverInfo => {
    const target = lookup(name)
    if (target === null) return { name, scope: 'unknown', value: null, error: null, unresolved: [] }
    if (target.dynamic) return { name, scope: 'dynamic', value: null, error: null, unresolved: [] }
    if (target.error !== null || target.value === null) {
      return { name, scope: target.scope, value: null, error: target.error, unresolved: [] }
    }
    const value = expand(target.value, new Set([name]), 0)
    const unresolved: string[] = []
    const pattern = /\{\{\s*([^{}]+?)\s*\}\}/gu
    let match = pattern.exec(value)
    while (match !== null) {
      const nestedName = (match[1] ?? '').trim()
      const isScriptExpression = nestedName.startsWith('@') && parseHttpFileScriptExpression(nestedName).error === null
      if (nestedName !== '' && !isScriptExpression && !unresolved.includes(nestedName)) unresolved.push(nestedName)
      match = pattern.exec(value)
    }
    return { name, scope: target.scope, value, error: null, unresolved }
  }

  return { describe, resolutionErrors: resolution.errors }
}
