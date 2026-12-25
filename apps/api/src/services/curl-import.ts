/**
 * cURL command import. Parses common curl flags into a request definition without running the
 * command or reading files referenced by it.
 */

import {
  ImportError,
  createEmptyRequest,
  keyValueRowSchema,
  newId,
  type AuthConfig,
  type FormDataRow,
  type KeyValueRow,
  type RawLanguage,
  type RequestBody,
  type RequestDefinition,
} from '@postman-studio/shared'

/** Options that consume the following token as their value. */
const VALUE_FLAGS = new Set([
  '-X', '--request', '-H', '--header', '-d', '--data', '--data-raw', '--data-binary', '--data-ascii',
  '--data-urlencode', '--json', '-F', '--form', '--form-string', '-u', '--user', '-A', '--user-agent',
  '-e', '--referer', '-b', '--cookie', '--url', '-o', '--output', '-x', '--proxy', '--connect-timeout',
  '--max-time', '-m', '-c', '--cookie-jar', '--cacert', '--cert', '--key', '--resolve', '--retry',
  '--write-out', '-w', '--interface', '--dns-servers', '--limit-rate', '--range', '-r',
])

/** Short flags that may attach their value directly. */
const SHORT_VALUE_FLAGS = new Set(['-X', '-H', '-d', '-F', '-u', '-A', '-e', '-b', '-o', '-x', '-m', '-w', '-r'])

/** Tokenize a shell-like curl command. */
export function tokenizeCurl(input: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let hasToken = false
  for (let index = 0; index < input.length; index += 1) {
    const char = input.charAt(index)
    if (quote !== null) {
      if (char === quote) {
        quote = null
        continue
      }
      if (quote === '"' && char === '\\') {
        const next = input.charAt(index + 1)
        if (next === '\n') {
          index += 1
          continue
        }
        if (next === '\r' && input.charAt(index + 2) === '\n') {
          index += 2
          continue
        }
        if (next !== '') {
          current += next
          index += 1
        }
        continue
      }
      current += char
      continue
    }
    if (char === "'" || char === '"') {
      quote = char
      hasToken = true
      continue
    }
    if (char === '\\') {
      const next = input.charAt(index + 1)
      if (next === '\n') {
        index += 1
        continue
      }
      if (next === '\r' && input.charAt(index + 2) === '\n') {
        index += 2
        continue
      }
      if (next !== '') {
        current += next
        index += 1
      }
      continue
    }
    if (/\s/u.test(char)) {
      if (hasToken) {
        tokens.push(current)
        current = ''
        hasToken = false
      }
      continue
    }
    current += char
    hasToken = true
  }
  if (quote !== null) throw new ImportError('The cURL command contains an unterminated quote')
  if (hasToken) tokens.push(current)
  return tokens
}

/** Expand --name=value tokens into --name and value. */
function expandEquals(tokens: string[]): string[] {
  const out: string[] = []
  for (const token of tokens) {
    if (token.startsWith('--') && token.includes('=')) {
      const eq = token.indexOf('=')
      out.push(token.slice(0, eq), token.slice(eq + 1))
      continue
    }
    out.push(token)
  }
  return out
}

/** Parse a curl command into a request definition. */
export function parseCurlCommand(command: string): RequestDefinition {
  const trimmed = command.trim()
  if (trimmed === '') throw new ImportError('Paste a cURL command to import')
  const rawTokens = tokenizeCurl(trimmed)
  if (rawTokens.length === 0) throw new ImportError('Paste a cURL command to import')
  const first = rawTokens[0] ?? ''
  if (!/^(?:\$\s*)?curl(?:\.exe)?$/iu.test(first)) {
    throw new ImportError('Only commands that start with curl can be imported')
  }
  const tokens = expandEquals(rawTokens.slice(1))
  let url: string | null = null
  let method: string | null = null
  let headMode = false
  let getMode = false
  let jsonFlag = false
  let insecure = false
  let timeoutMs = 0
  let auth: AuthConfig | null = null
  const headers: KeyValueRow[] = []
  const dataParts: string[] = []
  const urlencoded: KeyValueRow[] = []
  const formRows: FormDataRow[] = []
  let forceFormString = false
  let compressed = false
  let cookieValue: string | null = null

  for (let index = 0; index < tokens.length; index += 1) {
    let flag = tokens[index] ?? ''
    let attached: string | null = null
    if (flag.startsWith('-') && !flag.startsWith('--') && flag.length > 2 && SHORT_VALUE_FLAGS.has(flag.slice(0, 2))) {
      attached = flag.slice(2)
      flag = flag.slice(0, 2)
    }
    if (flag.startsWith('-')) {
      let value: string | null = null
      if (VALUE_FLAGS.has(flag)) {
        if (attached !== null) value = attached
        else {
          index += 1
          value = tokens[index] ?? null
        }
      }
      switch (flag) {
        case '-X':
        case '--request':
          if (value !== null) method = value.toUpperCase()
          break
        case '-H':
        case '--header':
          if (value !== null) addHeaderLine(headers, value)
          break
        case '-d':
        case '--data':
        case '--data-ascii':
        case '--data-raw':
        case '--data-binary':
          if (value !== null) {
            if (value.startsWith('@')) dataParts.push('')
            else dataParts.push(value)
          }
          break
        case '--data-urlencode':
          if (value !== null) pushUrlEncoded(urlencoded, value)
          break
        case '--json':
          if (value !== null) {
            jsonFlag = true
            dataParts.push(value.startsWith('@') ? '' : value)
          }
          break
        case '-F':
        case '--form':
        case '--form-string':
          forceFormString = flag === '--form-string'
          if (value !== null) pushFormRow(formRows, value, forceFormString)
          break
        case '-u':
        case '--user':
          if (value !== null) {
            const colon = value.indexOf(':')
            auth = colon === -1
              ? { type: 'basic', params: { username: value, password: '' } }
              : { type: 'basic', params: { username: value.slice(0, colon), password: value.slice(colon + 1) } }
          }
          break
        case '-A':
        case '--user-agent':
          if (value !== null) upsertHeader(headers, 'User-Agent', value)
          break
        case '-e':
        case '--referer':
          if (value !== null) upsertHeader(headers, 'Referer', value)
          break
        case '-b':
        case '--cookie':
          if (value !== null) cookieValue = value
          break
        case '--url':
          if (value !== null) url = value
          break
        case '-I':
        case '--head':
          headMode = true
          break
        case '-G':
        case '--get':
          getMode = true
          break
        case '-k':
        case '--insecure':
          insecure = true
          break
        case '--compressed':
          compressed = true
          break
        case '--max-time':
        case '-m':
          if (value !== null) {
            const seconds = Number(value)
            if (Number.isFinite(seconds) && seconds >= 0) timeoutMs = Math.min(600000, Math.round(seconds * 1000))
          }
          break
        case '-L':
        case '--location':
        case '-s':
        case '--silent':
        case '-S':
        case '--show-error':
        case '-i':
        case '--include':
        case '-v':
        case '--verbose':
        case '--http1.1':
        case '--http2':
        case '--globoff':
        case '-f':
        case '--fail':
          break
        default:
          break
      }
      continue
    }
    if (url === null) url = flag
  }

  if (url === null || url.trim() === '') throw new ImportError('No URL was found in the cURL command')
  let finalUrl = url.trim()
  // Move --data into the query string for -G/--get.
  if (getMode) {
    const queryParts: string[] = []
    if (dataParts.length > 0) queryParts.push(dataParts.join('&'))
    for (const row of urlencoded) queryParts.push(`${encodeURIComponent(row.key)}=${encodeURIComponent(row.value)}`)
    const query = queryParts.filter(part => part !== '').join('&')
    if (query !== '') finalUrl += (finalUrl.includes('?') ? '&' : '?') + query
    dataParts.length = 0
    urlencoded.length = 0
  }

  // Extract URI credentials and strip them from the stored URL.
  const parsedUrl = parseUrlOrNull(finalUrl)
  if (parsedUrl !== null && (parsedUrl.username !== '' || parsedUrl.password !== '')) {
    if (auth === null) {
      auth = {
        type: 'basic',
        params: {
          username: decodeURIComponent(parsedUrl.username),
          password: decodeURIComponent(parsedUrl.password),
        },
      }
    }
    parsedUrl.username = ''
    parsedUrl.password = ''
    finalUrl = parsedUrl.toString()
  }

  if (compressed && findHeader(headers, 'Accept-Encoding') === undefined) upsertHeader(headers, 'Accept-Encoding', 'gzip, deflate, br')
  if (cookieValue !== null && findHeader(headers, 'Cookie') === undefined) upsertHeader(headers, 'Cookie', cookieValue)

  const contentType = findHeader(headers, 'Content-Type')?.value
  let body: RequestBody = createEmptyRequest().body
  if (formRows.length > 0) {
    body = { ...body, mode: 'form-data', formData: formRows }
  }
  else if (urlencoded.length > 0) {
    body = { ...body, mode: 'urlencoded', urlencoded }
  }
  else if (dataParts.length > 0) {
    const rawText = dataParts.join('&')
    if (jsonFlag) {
      body = { ...body, mode: 'raw', raw: rawText, rawLanguage: 'json' }
      if (findHeader(headers, 'Content-Type') === undefined) upsertHeader(headers, 'Content-Type', 'application/json')
      if (findHeader(headers, 'Accept') === undefined) upsertHeader(headers, 'Accept', 'application/json')
    }
    else if (looksLikeJson(rawText)) {
      body = { ...body, mode: 'raw', raw: rawText, rawLanguage: 'json' }
      if (findHeader(headers, 'Content-Type') === undefined) upsertHeader(headers, 'Content-Type', 'application/json')
    }
    else if ((contentType ?? '').toLowerCase().includes('json')) {
      body = { ...body, mode: 'raw', raw: rawText, rawLanguage: 'json' }
    }
    else if ((contentType ?? '').toLowerCase().includes('xml')) {
      body = { ...body, mode: 'raw', raw: rawText, rawLanguage: 'xml' }
    }
    else if ((contentType ?? '').toLowerCase().includes('html')) {
      body = { ...body, mode: 'raw', raw: rawText, rawLanguage: 'html' }
    }
    else {
      const inferred = inferTextLanguage(contentType)
      body = { ...body, mode: 'raw', raw: rawText, rawLanguage: inferred }
    }
  }
  else if (jsonFlag) {
    body = { ...body, mode: 'raw', raw: '', rawLanguage: 'json' }
  }

  let finalMethod: string
  if (headMode) finalMethod = 'HEAD'
  else if (method !== null) finalMethod = method
  else if (getMode) finalMethod = 'GET'
  else if (dataParts.length > 0 || urlencoded.length > 0 || formRows.length > 0 || jsonFlag) finalMethod = 'POST'
  else finalMethod = 'GET'

  const params = parseQueryRows(finalUrl)
  const definition = createEmptyRequest(nameFromUrl(finalUrl, finalMethod))
  return {
    ...definition,
    method: finalMethod,
    url: finalUrl,
    params,
    headers,
    body,
    auth: auth ?? { type: 'inherit', params: {} },
    settings: { ...definition.settings, strictSSL: !insecure, timeoutMs },
  }
}

/** Add a header line from -H. */
function addHeaderLine(headers: KeyValueRow[], line: string): void {
  let text = line
  if (text.endsWith(';')) text = text.slice(0, -1)
  const colon = text.indexOf(':')
  if (colon <= 0) return
  const key = text.slice(0, colon).trim()
  const value = text.slice(colon + 1).trim()
  if (key !== '') upsertHeader(headers, key, value)
}

/** Find a header row without regard to case. */
function findHeader(headers: KeyValueRow[], name: string): KeyValueRow | undefined {
  const wanted = name.toLowerCase()
  return headers.find(header => header.key.toLowerCase() === wanted)
}

/** Insert or replace a header row. */
function upsertHeader(headers: KeyValueRow[], key: string, value: string): void {
  const existing = findHeader(headers, key)
  if (existing !== undefined) {
    existing.value = value
    existing.enabled = true
    return
  }
  headers.push(keyValueRowSchema.parse({ id: newId(), key, value }))
}

/** Parse --data-urlencode into a key/value row. */
function pushUrlEncoded(rows: KeyValueRow[], value: string): void {
  const eq = value.indexOf('=')
  if (eq === -1) {
    rows.push(keyValueRowSchema.parse({ id: newId(), key: '', value: safeDecode(value) }))
    return
  }
  const key = value.slice(0, eq)
  const rawValue = value.slice(eq + 1)
  rows.push(keyValueRowSchema.parse({ id: newId(), key: safeDecode(key), value: safeDecode(rawValue) }))
}

/** Parse one --form value into a form-data row. */
function pushFormRow(rows: FormDataRow[], value: string, forceString: boolean): void {
  const eq = value.indexOf('=')
  if (eq <= 0) return
  const key = value.slice(0, eq)
  let rawValue = value.slice(eq + 1)
  let type: 'text' | 'file' = 'text'
  if (!forceString && (rawValue.startsWith('@') || rawValue.startsWith('<'))) {
    type = 'file'
    rawValue = rawValue.slice(1)
    const semicolon = rawValue.indexOf(';')
    if (semicolon !== -1) rawValue = rawValue.slice(0, semicolon)
  }
  rows.push({
    id: newId(),
    key,
    type,
    value: type === 'text' ? rawValue : '',
    fileName: type === 'file' ? basename(rawValue) : '',
    contentType: '',
    contentBase64: '',
    description: '',
    enabled: true,
  })
}

/** Whether text looks like a JSON document. */
function looksLikeJson(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return typeof parsed === 'object' && parsed !== null
  }
  catch (_invalidJson) {
    return false
  }
}

/** Infer the raw body language from a content type. */
function inferTextLanguage(contentType: string | undefined): RawLanguage {
  const lowered = (contentType ?? '').toLowerCase()
  if (lowered.includes('json')) return 'json'
  if (lowered.includes('xml')) return 'xml'
  if (lowered.includes('html')) return 'html'
  if (lowered.includes('javascript')) return 'javascript'
  if (lowered.includes('graphql')) return 'graphql'
  if (lowered.includes('yaml')) return 'yaml'
  return 'text'
}

/** Decode a URL-encoded value leniently. */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/gu, ' '))
  }
  catch (_badEncoding) {
    return value
  }
}

/** Parse query string rows from a URL. */
function parseQueryRows(url: string): KeyValueRow[] {
  const rows: KeyValueRow[] = []
  try {
    const parsed = new URL(url)
    for (const [key, value] of parsed.searchParams.entries()) {
      rows.push(keyValueRowSchema.parse({ id: newId(), key, value }))
    }
  }
  catch (_invalidUrl) {
    const question = url.indexOf('?')
    if (question === -1) return rows
    for (const [key, value] of new URLSearchParams(url.slice(question + 1)).entries()) {
      rows.push(keyValueRowSchema.parse({ id: newId(), key, value }))
    }
  }
  return rows
}

/** Parse a URL without throwing. */
function parseUrlOrNull(value: string): URL | null {
  try {
    return new URL(value)
  }
  catch (_invalidUrl) {
    return null
  }
}

/** Derive a readable request name from the URL. */
function nameFromUrl(url: string, method: string): string {
  try {
    const parsed = new URL(url)
    const segments = parsed.pathname.split('/').filter(segment => segment !== '')
    const last = segments[segments.length - 1]
    const readable = last === undefined ? parsed.hostname : decodeURIComponent(last)
    return `${method} ${readable}`.slice(0, 100)
  }
  catch (_invalidUrl) {
    return 'Imported Request'
  }
}

/** Return the last path segment. */
function basename(value: string): string {
  const parts = value.replace(/[\\/]+$/u, '').split(/[\\/]/u)
  return parts[parts.length - 1] ?? ''
}
