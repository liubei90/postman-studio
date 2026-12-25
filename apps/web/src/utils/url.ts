/**
 * URL/query/path-variable synchronization helpers for the request editor.
 */

import { createKeyValueRow, newId, type KeyValueRow } from '@postman-studio/shared'

/** Encode one URL component while leaving {{variable}} tokens readable. */
function encodePreservingVariables(value: string): string {
  const parts = value.split(/(\{\{\s*[^{}]+?\s*\}\})/gu)
  return parts.map((part) => {
    if (/^\{\{\s*[^{}]+?\s*\}\}$/u.test(part)) return part
    return encodeURIComponent(part)
  }).join('')
}

/**
 * Parse query parameters from a URL into rows, reusing matching rows by key.
 * Disabled rows from the existing list are preserved after the parsed rows.
 * @param url - URL text.
 * @param existing - Current rows.
 * @returns New parameter rows.
 */
export function parseQueryParams(url: string, existing: readonly KeyValueRow[] = []): KeyValueRow[] {
  const hashIndex = url.indexOf('#')
  const withoutHash = hashIndex === -1 ? url : url.slice(0, hashIndex)
  const question = withoutHash.indexOf('?')
  const parsed: KeyValueRow[] = []
  if (question !== -1) {
    const query = withoutHash.slice(question + 1)
    const params = new URLSearchParams(query)
    const used = new Set<string>()
    for (const [key, value] of params.entries()) {
      const id = `${key}:${String(used.size)}`
      used.add(id)
      const match = existing.find(row => row.enabled && row.key === key && !parsed.some(other => other.id === row.id))
      parsed.push({
        id: match?.id ?? newId(),
        key,
        value,
        description: match?.description ?? '',
        enabled: true,
      })
    }
  }
  const disabled = existing.filter(row => !row.enabled)
  return [...parsed, ...disabled]
}

/**
 * Rebuild a URL's query string from rows.
 * @param url - Current URL text.
 * @param rows - Parameter rows.
 * @returns URL with only enabled rows encoded in the query string.
 */
export function rebuildUrlWithParams(url: string, rows: readonly KeyValueRow[]): string {
  const hashIndex = url.indexOf('#')
  const hash = hashIndex === -1 ? '' : url.slice(hashIndex)
  const withoutHash = hashIndex === -1 ? url : url.slice(0, hashIndex)
  const question = withoutHash.indexOf('?')
  const base = question === -1 ? withoutHash : withoutHash.slice(0, question)
  const query = rows
    .filter(row => row.enabled && row.key.trim() !== '')
    .map(row => `${encodePreservingVariables(row.key)}=${encodePreservingVariables(row.value)}`)
    .join('&')
  return `${base}${query === '' ? '' : `?${query}`}${hash}`
}

/**
 * Find unique :name path variables in the URL path, ignoring scheme and query.
 * @param url - URL text.
 * @returns Variable names in order of first appearance.
 */
export function derivePathVariableNames(url: string): string[] {
  const hashIndex = url.indexOf('#')
  const withoutHash = hashIndex === -1 ? url : url.slice(0, hashIndex)
  const question = withoutHash.indexOf('?')
  let pathPart = question === -1 ? withoutHash : withoutHash.slice(0, question)
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/[^/]*)(.*)$/u.exec(pathPart)
  if (schemeMatch !== null) pathPart = schemeMatch[2] ?? ''
  const names: string[] = []
  for (const match of pathPart.matchAll(/:([A-Za-z_][A-Za-z0-9_]*)/gu)) {
    const name = match[1]
    if (name !== undefined && !names.includes(name)) names.push(name)
  }
  return names
}

/**
 * Synchronize the pathVariables rows with :name tokens present in the URL.
 * @param url - URL text.
 * @param existing - Current path variable rows.
 * @returns Rows matching tokens in the URL.
 */
export function syncPathVariables(url: string, existing: readonly KeyValueRow[]): KeyValueRow[] {
  const names = derivePathVariableNames(url)
  return names.map((name) => {
    const match = existing.find(row => row.key === name)
    if (match !== undefined) return { ...match, enabled: true }
    return { ...createKeyValueRow(), key: name }
  })
}

/**
 * Append or update a single row in a key/value row list.
 * @param rows - Rows to update.
 * @param id - Row id.
 * @param patch - Fields to change.
 * @returns New row array.
 */
export function patchRow(rows: readonly KeyValueRow[], id: string, patch: Partial<KeyValueRow>): KeyValueRow[] {
  return rows.map(row => (row.id === id ? { ...row, ...patch } : row))
}

/**
 * Build a URL for display from the request URL and path variables.
 * @param url - URL text.
 * @returns URL unchanged; path variables are resolved by the host at send time.
 */
export function displayUrl(url: string): string {
  return url
}
