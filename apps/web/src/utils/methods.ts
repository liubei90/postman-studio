/**
 * CSS class mapping for HTTP method labels.
 */

const METHOD_CLASSES: Readonly<Record<string, string>> = {
  GET: 'method-get',
  POST: 'method-post',
  PUT: 'method-put',
  PATCH: 'method-patch',
  DELETE: 'method-delete',
  HEAD: 'method-head',
  OPTIONS: 'method-options',
  COPY: 'method-copy',
  PURGE: 'method-purge',
  LOCK: 'method-lock',
  UNLOCK: 'method-unlock',
  PROPFIND: 'method-propfind',
  VIEW: 'method-view',
  LINK: 'method-link',
  UNLINK: 'method-unlink',
}

/**
 * Resolve the class that colors a method badge.
 * @param method - HTTP method.
 * @returns CSS class name.
 */
export function methodClass(method: string): string {
  return METHOD_CLASSES[method.toUpperCase()] ?? 'method-default'
}

/** The selectable methods, grouped like Postman's method dropdown. */
export const METHOD_OPTIONS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
  'COPY',
  'PURGE',
  'LOCK',
  'UNLOCK',
  'PROPFIND',
  'VIEW',
  'LINK',
  'UNLINK',
] as const
