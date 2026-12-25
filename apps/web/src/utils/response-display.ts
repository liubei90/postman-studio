import type { HttpResponseData } from '@postman-studio/shared'

/** Map an HTTP status code to the shared status badge tone. */
export function responseTone(status: number): 'success' | 'redirect' | 'warn' | 'error' {
  if (status >= 500) return 'error'
  if (status >= 400) return 'warn'
  if (status >= 300) return 'redirect'
  return 'success'
}

/** Format a response body for display, pretty-printing JSON when possible. */
export function formatResponseBody(response: HttpResponseData): string {
  if (response.bodyEncoding === 'base64') return `[Binary response body: ${String(response.sizeBytes)} bytes]`
  if (response.body === '') return ''
  const trimmed = response.body.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (typeof parsed === 'object' && parsed !== null) return JSON.stringify(parsed, null, 2)
    }
    catch (_invalidJson) {
      return response.body
    }
  }
  return response.body
}

/** Build the fallback raw HTTP response text when rawResponse is unavailable. */
export function rawResponseFallback(response: HttpResponseData): string {
  if (response.rawResponse !== null) return response.rawResponse.text
  if (response.status === 0) return response.error ?? ''
  const statusLine = `HTTP/1.1 ${String(response.status)}${response.statusText === '' ? '' : ` ${response.statusText}`}`
  const headerText = response.headers.map(header => `${header.key}: ${header.value}`).join('\r\n')
  return `${statusLine}\r\n${headerText}\r\n\r\n${response.body}`
}
