/**
 * Cookie parsing, matching and Set-Cookie persistence helpers.
 */

import {
  brand,
  newId,
  type CookieRecord,
  type ResponseCookie,
  type WorkspaceId,
} from '@postman-studio/shared'
import type { CookieRepository } from '../repositories/cookie-repository.js'

/**
 * Parse one Set-Cookie header value.
 * @param header - Raw Set-Cookie header.
 * @param requestUrl - URL that produced the response.
 * @returns Parsed cookie attributes or null for malformed headers.
 */
export function parseSetCookie(header: string, requestUrl: URL): ResponseCookie | null {
  const parts = header.split(';')
  const first = parts[0]
  if (first === undefined) return null
  const equals = first.indexOf('=')
  if (equals <= 0) return null
  const name = first.slice(0, equals).trim()
  const value = first.slice(equals + 1).trim()
  if (name === '') return null
  let domain = requestUrl.hostname.toLowerCase()
  let hostOnly = true
  let path = defaultCookiePath(requestUrl.pathname)
  let expires: string | null = null
  let httpOnly = false
  let secure = false
  let sameSite: 'Strict' | 'Lax' | 'None' | null = null
  let maxAgeSeconds: number | null = null
  for (const rawPart of parts.slice(1)) {
    const part = rawPart.trim()
    if (part === '') continue
    const eq = part.indexOf('=')
    const attrName = (eq === -1 ? part : part.slice(0, eq)).trim().toLowerCase()
    const attrValue = eq === -1 ? '' : part.slice(eq + 1).trim()
    switch (attrName) {
      case 'domain': {
        const normalized = attrValue.replace(/^\./u, '').toLowerCase()
        if (normalized !== '') {
          domain = normalized
          hostOnly = false
        }
        break
      }
      case 'path':
        path = attrValue.startsWith('/') ? attrValue : defaultCookiePath(requestUrl.pathname)
        break
      case 'expires': {
        const timestamp = Date.parse(attrValue)
        if (!Number.isNaN(timestamp)) expires = new Date(timestamp).toISOString()
        break
      }
      case 'max-age': {
        const seconds = Number.parseInt(attrValue, 10)
        if (Number.isFinite(seconds)) maxAgeSeconds = seconds
        break
      }
      case 'httponly':
        httpOnly = true
        break
      case 'secure':
        secure = true
        break
      case 'samesite': {
        const lowered = attrValue.toLowerCase()
        if (lowered === 'strict') sameSite = 'Strict'
        else if (lowered === 'lax') sameSite = 'Lax'
        else if (lowered === 'none') sameSite = 'None'
        break
      }
      default:
        break
    }
  }
  if (!hostOnly && !domainMatches(requestUrl.hostname.toLowerCase(), domain)) return null
  if (maxAgeSeconds !== null) {
    expires = new Date(Date.now() + maxAgeSeconds * 1000).toISOString()
  }
  return { name, value, domain, path, expires, httpOnly, secure, sameSite, hostOnly }
}

/**
 * Compute the default cookie path for a request path.
 * @param pathname - Request URL pathname.
 * @returns RFC 6265 default path.
 */
export function defaultCookiePath(pathname: string): string {
  if (!pathname.startsWith('/')) return '/'
  const lastSlash = pathname.lastIndexOf('/')
  if (lastSlash <= 0) return '/'
  return pathname.slice(0, lastSlash)
}

/**
 * Whether a cookie domain matches a host.
 * @param hostname - Request hostname.
 * @param domain - Cookie domain without leading dot.
 * @returns True when the host is the domain or one of its subdomains.
 */
export function domainMatches(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`)
}

/**
 * Whether a stored cookie should be sent to a URL.
 * @param cookie - Cookie jar record.
 * @param url - Destination URL.
 * @param nowMs - Current epoch milliseconds.
 * @returns True when path, domain, secure and expiry constraints all allow sending.
 */
export function cookieMatchesUrl(cookie: CookieRecord, url: URL, nowMs = Date.now()): boolean {
  if (cookie.expires !== null) {
    const expiry = Date.parse(cookie.expires)
    if (!Number.isNaN(expiry) && expiry <= nowMs) return false
  }
  if (cookie.secure && url.protocol !== 'https:') return false
  const host = url.hostname.toLowerCase()
  const domain = cookie.domain.toLowerCase()
  if (cookie.hostOnly) {
    if (host !== domain) return false
  }
  else if (!domainMatches(host, domain)) {
    return false
  }
  const path = url.pathname === '' ? '/' : url.pathname
  const cookiePath = cookie.path === '' ? '/' : cookie.path
  if (path === cookiePath) return true
  if (!path.startsWith(cookiePath)) return false
  if (cookiePath.endsWith('/')) return true
  return path.charAt(cookiePath.length) === '/'
}

/**
 * Build a Cookie request header from matching stored cookies.
 * @param cookies - Workspace cookie jar.
 * @param url - Destination URL.
 * @returns Cookie header value, or undefined when no cookie matches.
 */
export function cookieHeaderForUrl(cookies: readonly CookieRecord[], url: URL): string | undefined {
  const matching = cookies
    .filter(cookie => cookieMatchesUrl(cookie, url))
    .sort((left, right) => right.path.length - left.path.length)
  if (matching.length === 0) return undefined
  return matching.map(cookie => `${cookie.name}=${cookie.value}`).join('; ')
}

/**
 * Persist parsed response cookies into the workspace jar, dropping those that fail domain checks.
 * @param repo - Cookie repository.
 * @param workspaceId - Workspace owning the jar.
 * @param cookies - Cookies parsed from Set-Cookie headers.
 * @param nowIso - Current timestamp.
 */
export function storeResponseCookies(
  repo: CookieRepository,
  workspaceId: WorkspaceId,
  cookies: readonly ResponseCookie[],
  nowIso: string,
): void {
  for (const cookie of cookies) {
    const existing = repo.findIdentity(workspaceId, cookie.name, cookie.domain, cookie.path)
    const record: CookieRecord = {
      id: existing?.id ?? brand<string, 'CookieId'>(newId()),
      workspaceId,
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path,
      expires: cookie.expires,
      httpOnly: cookie.httpOnly,
      secure: cookie.secure,
      sameSite: cookie.sameSite,
      hostOnly: cookie.hostOnly,
      createdAt: existing?.createdAt ?? nowIso,
      updatedAt: nowIso,
    }
    repo.upsert(record)
  }
}
