/**
 * Variable scopes, precedence resolution and dynamic variables for request execution and scripts.
 */

import { newId, type VariableRow } from '@postman-studio/shared'

/** Maps of resolved variables ordered by scope precedence (local highest). */
export interface VariableScopes {
  local: Map<string, string>
  iterationData: Map<string, string>
  environment: Map<string, string>
  collection: Map<string, string>
  global: Map<string, string>
  dynamic: boolean
}

/**
 * Build a runtime variable map from variable rows.
 * @param rows - Variable rows from an environment, collection or Globals table.
 * @returns Map with enabled non-empty keys; current value wins over initial value.
 */
export function variableRowsToMap(rows: readonly VariableRow[]): Map<string, string> {
  const map = new Map<string, string>()
  for (const row of rows) {
    if (!row.enabled || row.key.trim() === '') continue
    const value = row.currentValue !== '' ? row.currentValue : row.initialValue
    map.set(row.key, value)
  }
  return map
}

/**
 * Create an empty scope set.
 * @returns Scope maps with dynamic variables enabled.
 */
export function createEmptyScopes(): VariableScopes {
  return {
    local: new Map(),
    iterationData: new Map(),
    environment: new Map(),
    collection: new Map(),
    global: new Map(),
    dynamic: true,
  }
}

/**
 * Merge all non-dynamic variable scopes in Postman precedence order.
 * @param scopes - Runtime scopes.
 * @returns Variable values with local values winning over iteration data, environment, collection and globals.
 */
export function flattenVariableScopes(scopes: VariableScopes): Record<string, string> {
  return {
    ...Object.fromEntries(scopes.global),
    ...Object.fromEntries(scopes.collection),
    ...Object.fromEntries(scopes.environment),
    ...Object.fromEntries(scopes.iterationData),
    ...Object.fromEntries(scopes.local),
  }
}

/**
 * Look up a variable by name using Postman precedence: local, data, environment, collection, global.
 * @param name - Variable name without braces.
 * @param scopes - Runtime scopes.
 * @returns The variable value or undefined when unresolved.
 */
export function lookupVariable(name: string, scopes: VariableScopes): string | undefined {
  const key = name.trim()
  const direct = scopes.local.get(key)
    ?? scopes.iterationData.get(key)
    ?? scopes.environment.get(key)
    ?? scopes.collection.get(key)
    ?? scopes.global.get(key)
  if (direct !== undefined) return direct
  if (!scopes.dynamic) return undefined
  if (key.startsWith('$')) return dynamicVariable(key)
  return undefined
}

/**
 * Resolve all {{variable}} references in a string, including nested variable values.
 * @param template - Source text with optional template references.
 * @param scopes - Runtime scopes.
 * @returns Text with resolved variables; unresolved references remain intact.
 */
export function resolveVariables(template: string, scopes: VariableScopes): string {
  let current = template
  for (let depth = 0; depth < 10; depth += 1) {
    const next = current.replace(/\{\{\s*([^{}]+?)\s*\}\}/gu, (match, rawName: string) => {
      const value = lookupVariable(rawName, scopes)
      if (value === undefined) return match
      return value
    })
    if (next === current) return current
    current = next
  }
  return current
}

/**
 * Generate a dynamic variable value by name.
 * @param name - Dynamic variable name including the leading dollar sign.
 * @returns Generated value or undefined for unknown dynamic variables.
 */
export function dynamicVariable(name: string): string | undefined {
  switch (name) {
    case '$guid':
    case '$randomUUID':
      return newId()
    case '$timestamp': {
      const now = new Date()
      return String(Math.floor(now.getTime() / 1000))
    }
    case '$isoTimestamp':
      return new Date().toISOString()
    case '$randomInt':
      return String(Math.floor(Math.random() * 1001))
    case '$randomAlphaNumeric':
      return randomChars('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 1)
    case '$randomLetters':
      return randomChars('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ', 8)
    case '$randomFirstName':
      return pick(['James', 'Mary', 'John', 'Patricia', 'Robert', 'Jennifer', 'Michael', 'Linda', 'William', 'Elizabeth', 'Wei', 'Ming'])
    case '$randomLastName':
      return pick(['Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Li', 'Wang'])
    case '$randomFullName':
      return `${pick(['James', 'Mary', 'John', 'Patricia', 'Wei'])} ${pick(['Smith', 'Johnson', 'Brown', 'Li', 'Wang'])}`
    case '$randomEmail':
      return `user${String(Math.floor(Math.random() * 100000))}@example.com`
    case '$randomUserName':
      return `user_${randomChars('abcdefghijklmnopqrstuvwxyz0123456789', 8)}`
    case '$randomPhoneNumber':
      return `1${randomChars('0123456789', 10)}`
    case '$randomBoolean':
      return Math.random() < 0.5 ? 'true' : 'false'
    case '$randomCity':
      return pick(['Beijing', 'Shanghai', 'Shenzhen', 'Hangzhou', 'Chengdu', 'Xinyang', 'London', 'Paris', 'Tokyo', 'New York'])
    case '$randomCountry':
      return pick(['China', 'United States', 'United Kingdom', 'Japan', 'Germany', 'France', 'Canada', 'Australia'])
    case '$randomColor':
      return pick(['red', 'green', 'blue', 'yellow', 'purple', 'orange', 'pink', 'cyan'])
    case '$randomIP':
      return `${String(rand(1, 254))}.${String(rand(0, 255))}.${String(rand(0, 255))}.${String(rand(1, 254))}`
    case '$randomPassword':
      return `${randomChars('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ', 4)}${randomChars('0123456789', 4)}!`
    case '$randomLoremWords':
      return pick(['lorem', 'ipsum', 'dolor', 'sit', 'amet', 'consectetur', 'adipiscing', 'elit'])
    default:
      return undefined
  }
}

/** Choose a random item from a non-empty list. */
function pick(items: readonly string[]): string {
  const index = Math.floor(Math.random() * items.length)
  return items[index] ?? ''
}

/** Generate random characters from a charset. */
function randomChars(charset: string, length: number): string {
  let out = ''
  for (let index = 0; index < length; index += 1) {
    out += charset.charAt(Math.floor(Math.random() * charset.length))
  }
  return out
}

/** Inclusive random integer helper. */
function rand(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1))
}
