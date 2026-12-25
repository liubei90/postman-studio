/**
 * Sandboxed Postman-compatible pre-request and test script runner.
 *
 * Scripts execute in a fresh Node vm context with an explicit pm/postman API surface. Host state
 * (variable rows, working request, cookies) is mutated through scoped accessors and reported back
 * to the caller for persistence.
 */

import { Script, createContext } from 'node:vm'
import { expect as chaiExpect } from 'chai'
import {
  BadRequestError,
  AppError,
  BODY_MODES,
  newId,
  type AuthConfig,
  type HeaderPair,
  type HttpResponseData,
  type RequestDefinition,
  type ScriptConsoleEntry,
  type TestResult,
  type VariableRow,
} from '@postman-studio/shared'
import { ScriptTimeoutError } from '../errors.js'
import { lookupVariable, resolveVariables, variableRowsToMap, type VariableScopes } from './variables.js'

/** A simple request passed to pm.sendRequest. */
export interface ScriptSendRequest {
  url: string
  method: string
  headers: HeaderPair[]
  body: string | null
}

/** Response data exposed to pm.sendRequest callbacks and pm.response. */
export interface ScriptResponseData {
  status: number
  statusText: string
  headers: HeaderPair[]
  body: string
  responseTime: number
  sizeBytes: number
  cookies?: HttpResponseData['cookies']
}

/** Cookie operations available as pm.cookies inside scripts. */
export interface ScriptCookieJar {
  get: (name: string) => string | undefined
  set: (name: string, value: string) => void
  unset: (name: string) => void
  has: (name: string) => boolean
  clear: () => void
}

/** Inputs for one script execution. */
export interface ScriptRunInput {
  event: 'prerequest' | 'test'
  script: string
  requestName: string
  requestId: string | null
  iteration: number
  iterationCount: number
  request: RequestDefinition
  response: ScriptResponseData | null
  environmentRows: VariableRow[]
  environmentAvailable: boolean
  globalRows: VariableRow[]
  collectionRows: VariableRow[]
  collectionAvailable: boolean
  iterationData: Record<string, string>
  localVariables: Map<string, string>
  sendRequest?: ((request: ScriptSendRequest) => Promise<ScriptResponseData>) | undefined
  cookieJar?: ScriptCookieJar | undefined
  timeoutMs: number
}

/** Outputs from one script execution. */
export interface ScriptRunResult {
  error: string | null
  testResults: TestResult[]
  consoleLogs: ScriptConsoleEntry[]
  nextRequest: string | null
  nextRequestSet: boolean
  environmentChanged: boolean
  globalChanged: boolean
  collectionChanged: boolean
  variablesChanged: boolean
}

/** Common shape of scope accessors exposed to scripts. */
interface ScriptScopeAccessor {
  get: (key: string) => string | undefined
  set: (key: string, value: string) => void
  unset: (key: string) => void
  has: (key: string) => boolean
  clear: () => void
  toObject: () => Record<string, string>
}

/** Runtime guard for unknown arrays without the any[] narrowing of Array.isArray. */
function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value)
}

/** Runtime guard for a pm.test callback. */
function isScriptFunction(value: unknown): value is () => unknown {
  return typeof value === 'function'
}

/** Runtime guard for a pm.sendRequest callback. */
function isScriptCallback(value: unknown): value is (error: unknown, response?: ResponseAccessor) => void {
  return typeof value === 'function'
}

/** A read/write scope backed by mutable variable rows. */
class RowScope {
  readonly #rows: VariableRow[]
  readonly #available: boolean
  readonly #unavailableMessage: string
  changed = false

  constructor(rows: VariableRow[], available: boolean, unavailableMessage: string) {
    this.#rows = rows
    this.#available = available
    this.#unavailableMessage = unavailableMessage
  }

  get(key: string): string | undefined {
    for (const row of this.#rows) {
      if (!row.enabled || row.key !== key) continue
      return row.currentValue !== '' ? row.currentValue : row.initialValue
    }
    return undefined
  }

  set(key: string, value: string): void {
    if (!this.#available) throw new BadRequestError(this.#unavailableMessage)
    this.changed = true
    const existing = this.#rows.find(row => row.key === key)
    if (existing !== undefined) {
      existing.currentValue = value
      existing.enabled = true
      return
    }
    this.#rows.push({
      id: newId(),
      key,
      initialValue: value,
      currentValue: value,
      type: 'default',
      enabled: true,
    })
  }

  unset(key: string): void {
    if (!this.#available) throw new BadRequestError(this.#unavailableMessage)
    const before = this.#rows.length
    for (let index = this.#rows.length - 1; index >= 0; index -= 1) {
      if (this.#rows[index]?.key === key) this.#rows.splice(index, 1)
    }
    if (this.#rows.length !== before) this.changed = true
  }

  has(key: string): boolean {
    return this.#rows.some(row => row.enabled && row.key === key)
  }

  clear(): void {
    if (!this.#available) throw new BadRequestError(this.#unavailableMessage)
    if (this.#rows.length > 0) {
      this.#rows.length = 0
      this.changed = true
    }
  }

  toObject(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const row of this.#rows) {
      if (!row.enabled || row.key.trim() === '') continue
      out[row.key] = row.currentValue !== '' ? row.currentValue : row.initialValue
    }
    return out
  }
}

/** In-memory scope used by pm.variables. */
class MapScope {
  readonly #map: Map<string, string>
  readonly #onChange: () => void

  constructor(map: Map<string, string>, onChange: () => void) {
    this.#map = map
    this.#onChange = onChange
  }

  get(key: string): string | undefined {
    return this.#map.get(key)
  }

  set(key: string, value: string): void {
    this.#map.set(key, value)
    this.#onChange()
  }

  unset(key: string): void {
    if (this.#map.delete(key)) this.#onChange()
  }

  has(key: string): boolean {
    return this.#map.has(key)
  }

  clear(): void {
    if (this.#map.size > 0) {
      this.#map.clear()
      this.#onChange()
    }
  }

  toObject(): Record<string, string> {
    return Object.fromEntries(this.#map)
  }
}

/** Header list exposed as pm.request.headers and response headers. */
interface MutableHeaderRow {
  id?: string
  key: string
  value: string
  description?: string
  enabled?: boolean
}

class HeaderAccessor {
  readonly #rows: MutableHeaderRow[]

  constructor(rows: MutableHeaderRow[]) {
    this.#rows = rows
  }

  get(key: string): string | undefined {
    const wanted = key.toLowerCase()
    return this.#rows.find(row => row.key.toLowerCase() === wanted)?.value
  }

  has(key: string): boolean {
    return this.get(key) !== undefined
  }

  add(header: { key: string; value: string } | string, value?: string): void {
    const pair = normalizeHeaderPair(header, value)
    if (pair === null) return
    this.#rows.push({ id: newId(), key: pair.key, value: pair.value, description: '', enabled: true })
  }

  upsert(header: { key: string; value: string } | string, value?: string): void {
    const pair = normalizeHeaderPair(header, value)
    if (pair === null) return
    this.remove(pair.key)
    this.#rows.push({ id: newId(), key: pair.key, value: pair.value, description: '', enabled: true })
  }

  remove(key: string): void {
    const wanted = key.toLowerCase()
    for (let index = this.#rows.length - 1; index >= 0; index -= 1) {
      if (this.#rows[index]?.key.toLowerCase() === wanted) this.#rows.splice(index, 1)
    }
  }

  all(): HeaderPair[] {
    return this.#rows.map(row => ({ key: row.key, value: row.value }))
  }

  toObject(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const row of this.#rows) out[row.key] = row.value
    return out
  }

  each(callback: (header: HeaderPair, context?: unknown) => void): void {
    for (const row of this.#rows) callback({ key: row.key, value: row.value })
  }

  count(): number {
    return this.#rows.length
  }
}

/** Writable view of pm.request.url. */
class RequestUrlAccessor {
  readonly #request: RequestDefinition

  constructor(request: RequestDefinition) {
    this.#request = request
  }

  toString(): string {
    return this.#request.url
  }

  update(url: string): void {
    this.#request.url = toScriptString(url)
  }

  getHost(): string {
    return safeUrl(this.#request.url)?.host ?? ''
  }

  getPath(): string {
    return safeUrl(this.#request.url)?.pathname ?? ''
  }

  getQueryString(): string {
    return safeUrl(this.#request.url)?.search.replace(/^\?/u, '') ?? ''
  }

  get raw(): string {
    return this.#request.url
  }

  addQueryParams(params: unknown): void {
    const list: unknown[] = isUnknownArray(params) ? params : [params]
    const parsed = safeUrl(this.#request.url)
    if (parsed === null) return
    for (const item of list) {
      if (typeof item === 'string') {
        const [key, ...rest] = item.split('=')
        if (key !== undefined) parsed.searchParams.append(key, rest.join('='))
        continue
      }
      if (typeof item !== 'object' || item === null) continue
      if (!('key' in item) || typeof item.key !== 'string') continue
      if ('disabled' in item && item.disabled === true) continue
      const value = 'value' in item ? toScriptString(item.value) : ''
      parsed.searchParams.append(item.key, value)
    }
    this.#request.url = parsed.toString()
  }

  removeQueryParams(keys: unknown): void {
    const parsed = safeUrl(this.#request.url)
    if (parsed === null) return
    const list: unknown[] = isUnknownArray(keys) ? keys : [keys]
    for (const key of list) {
      if (typeof key === 'string') parsed.searchParams.delete(key)
    }
    this.#request.url = parsed.toString()
  }
}

/** Writable view of pm.request.body. */
class RequestBodyAccessor {
  readonly #request: RequestDefinition

  constructor(request: RequestDefinition) {
    this.#request = request
  }

  get mode(): string {
    return this.#request.body.mode
  }

  get raw(): string {
    return this.#request.body.raw
  }

  set raw(value: string) {
    this.#request.body.raw = toScriptString(value)
  }

  update(content: string | { mode?: string; raw?: string }): void {
    if (typeof content === 'string') {
      this.#request.body.mode = 'raw'
      this.#request.body.raw = content
      return
    }
    if (typeof content === 'object') {
      if (typeof content.raw === 'string') {
        this.#request.body.raw = content.raw
        this.#request.body.mode = 'raw'
      }
      if (typeof content.mode === 'string' && (BODY_MODES as readonly string[]).includes(content.mode)) {
        this.#request.body.mode = content.mode as RequestDefinition['body']['mode']
      }
    }
  }
}

/** Script-facing request wrapper. */
class RequestAccessor {
  readonly #request: RequestDefinition
  readonly headers: HeaderAccessor
  readonly url: RequestUrlAccessor
  readonly body: RequestBodyAccessor

  constructor(request: RequestDefinition) {
    this.#request = request
    this.headers = new HeaderAccessor(request.headers)
    this.url = new RequestUrlAccessor(request)
    this.body = new RequestBodyAccessor(request)
  }

  get method(): string {
    return this.#request.method
  }

  set method(value: string) {
    this.#request.method = toScriptString(value).toUpperCase()
  }

  get name(): string {
    return this.#request.name
  }

  get auth(): AuthConfig {
    return this.#request.auth
  }
}

/** Read-only response view with assertion helpers. */
class ResponseAccessor {
  readonly #data: ScriptResponseData
  readonly headers: HeaderAccessor

  constructor(data: ScriptResponseData) {
    this.#data = data
    this.headers = new HeaderAccessor(data.headers)
  }

  get code(): number {
    return this.#data.status
  }

  get status(): string {
    return this.#data.statusText
  }

  get responseTime(): number {
    return this.#data.responseTime
  }

  get responseSize(): number {
    return this.#data.sizeBytes
  }

  text(): string {
    return this.#data.body
  }

  json(): unknown {
    return JSON.parse(this.#data.body)
  }

  get to(): ResponseToChain {
    return new ResponseToChain(this.#data)
  }
}

/** Assertion chain exposed on response.to. */
class ResponseToChain {
  readonly #data: ScriptResponseData
  readonly have: ResponseHave

  constructor(data: ScriptResponseData) {
    this.#data = data
    this.have = new ResponseHave(data)
  }

  get be(): { get ok(): boolean; get successful(): boolean } {
    const data = this.#data
    return {
      get ok(): boolean {
        chaiExpect(data.status).to.be.within(200, 399)
        return true
      },
      get successful(): boolean {
        chaiExpect(data.status).to.be.within(200, 299)
        return true
      },
    }
  }

  get not(): { get ok(): boolean } {
    const data = this.#data
    return {
      get ok(): boolean {
        chaiExpect(data.status).to.not.be.within(200, 399)
        return true
      },
    }
  }
}

/** Positive response assertions. */
class ResponseHave {
  readonly #data: ScriptResponseData

  constructor(data: ScriptResponseData) {
    this.#data = data
  }

  status(expected: number): boolean {
    chaiExpect(this.#data.status).to.equal(expected)
    return true
  }

  header(name: string, value?: string): boolean {
    const header = new HeaderAccessor(this.#data.headers).get(name)
    chaiExpect(header).to.not.equal(undefined)
    if (value !== undefined) chaiExpect(header).to.equal(value)
    return true
  }

  jsonBody(path?: string, value?: unknown): boolean {
    const body: unknown = JSON.parse(this.#data.body)
    if (path === undefined) {
      chaiExpect(body).to.deep.equal(value)
      return true
    }
    const found = readPath(body, path)
    if (arguments.length >= 2) chaiExpect(found).to.deep.equal(value)
    else chaiExpect(found).to.not.equal(undefined)
    return true
  }
}

/** Execute one Postman script and return captured results and changed scopes. */
export async function runPostmanScript(input: ScriptRunInput): Promise<ScriptRunResult> {
  const result: ScriptRunResult = {
    error: null,
    testResults: [],
    consoleLogs: [],
    nextRequest: null,
    nextRequestSet: false,
    environmentChanged: false,
    globalChanged: false,
    collectionChanged: false,
    variablesChanged: false,
  }
  if (input.script.trim() === '') return result

  const environmentScope = new RowScope(input.environmentRows, input.environmentAvailable, 'No active environment is selected')
  const globalScope = new RowScope(input.globalRows, true, 'Globals are unavailable')
  const collectionScope = new RowScope(input.collectionRows, input.collectionAvailable, 'No collection is associated with this request')
  const localScope = new MapScope(input.localVariables, () => { result.variablesChanged = true })
  const localMap = input.localVariables
  const dataMap = new Map(Object.entries(input.iterationData))
  const dataScope = new MapScope(dataMap, () => undefined)
  let settled = false
  const pending: Promise<void>[] = []

  const scopeSet = (): VariableScopes => ({
    local: localMap,
    iterationData: dataMap,
    environment: input.environmentAvailable ? variableRowsToMap(input.environmentRows) : new Map<string, string>(),
    collection: input.collectionAvailable ? variableRowsToMap(input.collectionRows) : new Map<string, string>(),
    global: variableRowsToMap(input.globalRows),
    dynamic: true,
  })

  const addTest = (name: string, passed: boolean, error: string | null): void => {
    if (settled) return
    result.testResults.push({ name, passed, error })
  }

  const requestAccessor = new RequestAccessor(input.request)
  const runTest = (name: unknown, callback: unknown): void => {
    const testName = toScriptString(name)
    if (!isScriptFunction(callback)) {
      addTest(testName, false, 'pm.test requires a callback function')
      return
    }
    try {
      const returned: unknown = callback()
      if (isPromiseLike(returned)) {
        pending.push(
          Promise.resolve(returned).then(
            () => { addTest(testName, true, null) },
            (error: unknown) => { addTest(testName, false, describeError(error)) },
          ),
        )
      }
      else {
        addTest(testName, true, null)
      }
    }
    catch (error) {
      addTest(testName, false, describeError(error))
    }
  }

  const testApi = { test: runTest }

  const variableApi = {
    get(key: unknown): string | undefined {
      return lookupVariable(toScriptString(key), scopeSet())
    },
    set(key: unknown, value: unknown): void {
      localScope.set(toScriptString(key), toScriptString(value))
    },
    unset(key: unknown): void {
      localScope.unset(toScriptString(key))
    },
    has(key: unknown): boolean {
      return lookupVariable(toScriptString(key), scopeSet()) !== undefined
    },
    replaceIn(template: unknown): string {
      return resolveVariables(toScriptString(template), scopeSet())
    },
    toObject(): Record<string, string> {
      return {
        ...globalScope.toObject(),
        ...collectionScope.toObject(),
        ...environmentScope.toObject(),
        ...Object.fromEntries(dataMap),
        ...localScope.toObject(),
      }
    },
  }

  const scopeApi = (scope: ScriptScopeAccessor) => ({
    get: (key: unknown) => scope.get(toScriptString(key)),
    set: (key: unknown, value: unknown) => { scope.set(toScriptString(key), toScriptString(value)) },
    unset: (key: unknown) => { scope.unset(toScriptString(key)) },
    has: (key: unknown) => scope.has(toScriptString(key)),
    clear: () => { scope.clear() },
    toObject: () => scope.toObject(),
  })

  const responseAccessor = input.response === null ? undefined : new ResponseAccessor(input.response)
  const cookieMap = new Map<string, string>()
  const cookieJar: ScriptCookieJar = input.cookieJar ?? {
    get: name => cookieMap.get(name),
    set: (name, value) => { cookieMap.set(name, value) },
    unset: (name) => { cookieMap.delete(name) },
    has: name => cookieMap.has(name),
    clear: () => { cookieMap.clear() },
  }

  const sendRequest = (request: unknown, callback?: unknown): Promise<ResponseAccessor> | undefined => {
    if (input.sendRequest === undefined) {
      const rejected = Promise.reject(new AppError('SEND_REQUEST_UNAVAILABLE', 'pm.sendRequest is unavailable for this execution', 400))
      if (isScriptCallback(callback)) {
        rejected.catch((error: unknown) => { callback(error) })
        return undefined
      }
      return rejected
    }
    const normalized = normalizeScriptSendRequest(request)
    const promise = input.sendRequest(normalized).then(data => new ResponseAccessor(data))
    if (isScriptCallback(callback)) {
      promise.then(
        (response) => { callback(null, response) },
        (error: unknown) => { callback(error) },
      )
      return undefined
    }
    return promise
  }

  const setNextRequest = (name: unknown): void => {
    result.nextRequestSet = true
    if (name === null || name === undefined) {
      result.nextRequest = null
      return
    }
    result.nextRequest = toScriptString(name)
  }

  const pm = {
    info: {
      eventName: input.event === 'prerequest' ? 'prerequest' : 'test',
      requestName: input.requestName,
      requestId: input.requestId ?? undefined,
      iteration: input.iteration,
      iterationCount: input.iterationCount,
    },
    environment: scopeApi(environmentScope),
    globals: scopeApi(globalScope),
    collectionVariables: scopeApi(collectionScope),
    variables: variableApi,
    iterationData: scopeApi(dataScope),
    request: requestAccessor,
    response: responseAccessor,
    cookies: {
      get: (name: unknown) => cookieJar.get(toScriptString(name)) ?? null,
      set: (name: unknown, value: unknown) => { cookieJar.set(toScriptString(name), toScriptString(value)) },
      unset: (name: unknown) => { cookieJar.unset(toScriptString(name)) },
      has: (name: unknown) => cookieJar.has(toScriptString(name)),
      clear: () => { cookieJar.clear() },
    },
    test: testApi.test,
    expect: chaiExpect,
    sendRequest,
    execution: { setNextRequest },
  }

  const consoleApi = {
    log: (...args: unknown[]) =>{  captureConsole('log', args) },
    info: (...args: unknown[]) =>{  captureConsole('info', args) },
    warn: (...args: unknown[]) =>{  captureConsole('warn', args) },
    error: (...args: unknown[]) =>{  captureConsole('error', args) },
  }

  function captureConsole(level: ScriptConsoleEntry['level'], args: unknown[]): void {
    if (settled) return
    result.consoleLogs.push({
      level,
      message: args.map(value => formatConsoleValue(value)).join(' '),
      timestamp: new Date().toISOString(),
    })
  }

  const sandbox: Record<string, unknown> = {
    pm,
    postman: { setNextRequest },
    console: consoleApi,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  }
  const context = createContext(sandbox)
  const wrapped = `(async () => {\n${input.script}\n})()`
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const script = new Script(wrapped, { filename: input.event === 'prerequest' ? 'pre-request-script.js' : 'test-script.js' })
    const execution: unknown = script.runInContext(context, { timeout: input.timeoutMs })
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new ScriptTimeoutError(input.timeoutMs))
      }, input.timeoutMs)
    })
    await Promise.race([Promise.resolve(execution), timeoutPromise])
    const timeoutAfter = new Promise<never>((_resolve, reject) => {
      const remaining = setTimeout(() => { reject(new ScriptTimeoutError(input.timeoutMs)) }, input.timeoutMs)
      pending.push(Promise.resolve().then(() => { clearTimeout(remaining) }))
    })
    if (pending.length > 0) {
      await Promise.race([Promise.all(pending), timeoutAfter])
    }
  }
  catch (error) {
    result.error = describeError(error)
  }
  finally {
    settled = true
    if (timer !== undefined) clearTimeout(timer)
  }
  result.environmentChanged = environmentScope.changed
  result.globalChanged = globalScope.changed
  result.collectionChanged = collectionScope.changed
  return result
}

/** Convert a script-supplied header shape into a header pair. */
function normalizeHeaderPair(header: unknown, value?: string): HeaderPair | null {
  if (typeof header === 'string') {
    if (value === undefined) {
      const colon = header.indexOf(':')
      if (colon <= 0) return null
      return { key: header.slice(0, colon).trim(), value: header.slice(colon + 1).trim() }
    }
    return { key: header, value }
  }
  if (typeof header !== 'object' || header === null) return null
  if (!('key' in header) || typeof header.key !== 'string') return null
  const rawValue = 'value' in header ? header.value : ''
  return { key: header.key, value: toScriptString(rawValue) }
}

/** Normalize the argument accepted by pm.sendRequest. */
function normalizeScriptSendRequest(raw: unknown): ScriptSendRequest {
  if (typeof raw === 'string') return { url: raw, method: 'GET', headers: [], body: null }
  if (typeof raw !== 'object' || raw === null) throw new BadRequestError('pm.sendRequest expects a URL string or request object')
  const url = readUrlField('url' in raw ? raw.url : undefined)
  if (url === null) throw new BadRequestError('pm.sendRequest requires a url')
  const method = 'method' in raw && typeof raw.method === 'string' ? raw.method.toUpperCase() : 'GET'
  const headers: HeaderPair[] = []
  if ('header' in raw && typeof raw.header === 'object' && raw.header !== null) {
    if (isUnknownArray(raw.header)) {
      for (const item of raw.header) {
        const pair = normalizeHeaderPair(item)
        if (pair !== null) headers.push(pair)
      }
    }
    else {
      for (const [key, value] of Object.entries(raw.header)) headers.push({ key, value: toScriptString(value) })
    }
  }
  if ('headers' in raw && typeof raw.headers === 'object' && raw.headers !== null && !Array.isArray(raw.headers)) {
    for (const [key, value] of Object.entries(raw.headers)) headers.push({ key, value: toScriptString(value) })
  }
  let body: string | null = null
  if ('body' in raw) {
    const rawBody = raw.body
    if (typeof rawBody === 'string') body = rawBody
    else if (typeof rawBody === 'object' && rawBody !== null) {
      if ('raw' in rawBody && typeof rawBody.raw === 'string') body = rawBody.raw
      else if ('mode' in rawBody && rawBody.mode === 'urlencoded' && 'urlencoded' in rawBody && isUnknownArray(rawBody.urlencoded)) {
        const params = new URLSearchParams()
        for (const item of rawBody.urlencoded) {
          if (typeof item === 'object' && item !== null && 'key' in item && typeof item.key === 'string' && 'value' in item) {
            params.append(item.key, toScriptString(item.value))
          }
        }
        body = params.toString()
      }
    }
  }
  if ('auth' in raw && typeof raw.auth === 'object' && raw.auth !== null) {
    applyScriptAuth(raw.auth, url, headers)
  }
  return { url, method, headers, body }
}

/** Apply basic/bearer auth declared on a pm.sendRequest object. */
function applyScriptAuth(auth: object, url: string, headers: HeaderPair[]): void {
  if (!('type' in auth) || typeof auth.type !== 'string') return
  if (auth.type === 'basic' && 'basic' in auth && isUnknownArray(auth.basic)) {
    let username = ''
    let password = ''
    for (const item of auth.basic) {
      if (typeof item === 'object' && item !== null && 'key' in item && 'value' in item) {
        if (item.key === 'username') username = toScriptString(item.value)
        if (item.key === 'password') password = toScriptString(item.value)
      }
    }
    headers.push({ key: 'Authorization', value: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}` })
  }
  else if (auth.type === 'bearer' && 'bearer' in auth && isUnknownArray(auth.bearer)) {
    for (const item of auth.bearer) {
      if (typeof item === 'object' && item !== null && 'key' in item && 'value' in item && item.key === 'token') {
        headers.push({ key: 'Authorization', value: `Bearer ${toScriptString(item.value)}` })
      }
    }
  }
  else if (auth.type === 'oauth2' && 'oauth2' in auth && isUnknownArray(auth.oauth2)) {
    for (const item of auth.oauth2) {
      if (typeof item === 'object' && item !== null && 'key' in item && 'value' in item && item.key === 'accessToken') {
        headers.push({ key: 'Authorization', value: `Bearer ${toScriptString(item.value)}` })
      }
    }
  }
  void url
}

/** Read a URL field that may be a string or a URL-like object. */
function readUrlField(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (typeof value === 'object' && value !== null) {
    if ('raw' in value && typeof value.raw === 'string') return value.raw
  }
  return null
}

/** Resolve a dotted JSON path against a parsed body. */
function readPath(value: unknown, path: string): unknown {
  const parts = path.replace(/^\$/u, '').split('.').filter(part => part !== '')
  let cursor: unknown = value
  for (const part of parts) {
    if (isUnknownArray(cursor)) {
      const index = Number(part)
      cursor = Number.isInteger(index) ? cursor[index] : undefined
      continue
    }
    if (typeof cursor === 'object' && cursor !== null && part in cursor) {
      const record = cursor as Record<string, unknown>
      cursor = record[part]
      continue
    }
    return undefined
  }
  return cursor
}

/** Parse a URL without throwing on malformed input. */
function safeUrl(value: string): URL | null {
  try {
    return new URL(value)
  }
  catch (_invalidUrl) {
    return null
  }
}

/** Convert a script value to text without throwing for objects. */
function toScriptString(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === null || value === undefined) return ''
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  const json = tryJson(value)
  if (json !== undefined) return json
  return Object.prototype.toString.call(value)
}

/** Format a console argument. */
function formatConsoleValue(value: unknown): string {
  if (typeof value === 'string') return value
  const json = tryJson(value)
  if (json !== undefined) return json
  return Object.prototype.toString.call(value)
}

/** JSON.stringify without throwing. */
function tryJson(value: unknown): string | undefined {
  try {
    const text = JSON.stringify(value)
    return typeof text === 'string' ? text : undefined
  }
  catch (_circular) {
    return undefined
  }
}

/** Describe a thrown value as one line. */
function describeError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return error.message
  }
  if (typeof error === 'string') return error
  return formatConsoleValue(error)
}

/** Whether a value is Promise-like. */
function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return typeof value === 'object' && value !== null && 'then' in value && typeof value.then === 'function'
}
