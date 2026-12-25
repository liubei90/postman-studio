/**
 * Small HTTP helpers shared by the host request builder and the client display.
 */

import type { HeaderPair, RawLanguage } from './model.js'

/** Default Content-Type for each raw body language. */
export const RAW_LANGUAGE_CONTENT_TYPES: Readonly<Record<RawLanguage, string>> = {
  text: 'text/plain',
  json: 'application/json',
  xml: 'application/xml',
  html: 'text/html',
  javascript: 'application/javascript',
  graphql: 'application/json',
  yaml: 'application/yaml',
}

/**
 * Resolve the default Content-Type for a raw body language.
 * @param language - Selected raw body syntax.
 * @returns A media type string.
 */
export function contentTypeForRawLanguage(language: RawLanguage): string {
  return RAW_LANGUAGE_CONTENT_TYPES[language]
}

/**
 * Read the first header matching a name without regard to case.
 * @param headers - Header pairs in display order.
 * @param name - Header name to look up.
 * @returns The header value, or undefined when absent.
 */
export function headerValue(headers: readonly HeaderPair[], name: string): string | undefined {
  const wanted = name.toLowerCase()
  return headers.find(header => header.key.toLowerCase() === wanted)?.value
}

/**
 * Whether a media type carries JSON.
 * @param contentType - Content-Type header value.
 * @returns True for application/json and structured +json types.
 */
export function isJsonContentType(contentType: string | undefined): boolean {
  if (contentType === undefined) return false
  const essence = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  return essence === 'application/json' || essence.endsWith('+json')
}

/**
 * Whether a media type is readable text for the response viewer.
 * @param contentType - Content-Type header value.
 * @returns True for text, JSON, XML, JavaScript, HTML, form and similar media types.
 */
export function isTextContentType(contentType: string | undefined): boolean {
  if (contentType === undefined || contentType.trim() === '') return true
  const essence = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (essence.startsWith('text/')) return true
  if (essence.endsWith('+json') || essence.endsWith('+xml')) return true
  return [
    'application/json',
    'application/xml',
    'application/javascript',
    'application/ecmascript',
    'application/x-www-form-urlencoded',
    'application/graphql',
    'application/x-yaml',
    'application/yaml',
    'application/sql',
    'image/svg+xml',
  ].includes(essence)
}

/**
 * Format a byte count the way Postman labels response sizes.
 * @param bytes - Number of bytes.
 * @returns Human-readable size such as "1.24 KB".
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes
  let unit = 'B'
  for (const candidate of units) {
    if (value < 1024) break
    value /= 1024
    unit = candidate
  }
  return `${value.toFixed(2)} ${unit}`
}
