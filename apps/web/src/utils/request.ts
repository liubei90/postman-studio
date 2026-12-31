/**
 * Request definition cloning and error-response helpers.
 */

import type { HttpFileTabState, HttpResponseData, RequestDefinition, SavedRequest } from '@postman-studio/shared'

/**
 * Strip storage metadata from a saved request for editing in a tab.
 * @param saved - Saved request row.
 * @returns A deep-cloned editable request definition.
 */
export function definitionFromSaved(saved: SavedRequest): RequestDefinition {
  return {
    name: saved.name,
    description: saved.description,
    method: saved.method,
    url: saved.url,
    params: structuredClone(saved.params),
    pathVariables: structuredClone(saved.pathVariables),
    headers: structuredClone(saved.headers),
    body: structuredClone(saved.body),
    auth: structuredClone(saved.auth),
    scripts: structuredClone(saved.scripts),
    settings: structuredClone(saved.settings),
  }
}

/**
 * Resolve the HTTP-file request behind a tab, including legacy tabs that only stored a collection id.
 * @param tab - HTTP-file tab fields.
 * @param requests - Current saved requests.
 * @returns Matching HTTP-file request or undefined.
 */
export function findHttpFileRequest(
  tab: Pick<HttpFileTabState, 'requestId' | 'collectionId'>,
  requests: readonly SavedRequest[],
): SavedRequest | undefined {
  if (tab.requestId !== null) return requests.find(request => request.kind === 'http' && request.id === tab.requestId)
  return requests.find(request => request.kind === 'http' && String(request.id) === String(tab.collectionId))
    ?? requests.find(request => request.kind === 'http' && request.collectionId === tab.collectionId)
}

/**
 * Deep-clone a request definition.
 * @param definition - Request definition.
 * @returns An independent copy.
 */
export function cloneDefinition(definition: RequestDefinition): RequestDefinition {
  return structuredClone(definition)
}

/**
 * Build a client-side error response when the host API call itself fails.
 * @param definition - Request that could not be sent.
 * @param message - User-facing error description.
 * @returns Response-shaped error record.
 */
export function localErrorResponse(definition: RequestDefinition, message: string): HttpResponseData {
  return {
    request: {
      method: definition.method,
      url: definition.url,
      headers: [],
      bodyBytes: 0,
    },
    rawRequest: null,
    rawResponse: null,
    status: 0,
    statusText: '',
    protocol: null,
    headers: [],
    cookies: [],
    body: '',
    bodyEncoding: 'utf8',
    sizeBytes: 0,
    durationMs: 0,
    redirects: [],
    error: message,
    testResults: [],
    consoleLogs: [],
    scriptError: null,
    variablesChanged: false,
    truncated: false,
    executedAt: new Date().toISOString(),
  }
}

/**
 * Extract JSON body syntax from a response's content type.
 * @param response - Response data.
 * @returns Lower-cased content type or empty string.
 */
export function responseContentType(response: HttpResponseData): string {
  return response.headers.find(header => header.key.toLowerCase() === 'content-type')?.value ?? ''
}
