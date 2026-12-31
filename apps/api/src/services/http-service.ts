/**
 * Host HTTP execution: variable resolution, authentication, body encoding, redirects, cookies,
 * scripts and history. All network traffic for the product originates here.
 */

import { STATUS_CODES } from 'node:http'
import {
  Agent,
  Headers as UndiciHeaders,
  ProxyAgent,
  fetch as undiciFetch,
  type Dispatcher,
} from 'undici'
import {
  AppError,
  BadRequestError,
  NotFoundError,
  brand,
  contentTypeForRawLanguage,
  createEmptyRequest,
  headerValue,
  isTextContentType,
  newId,
  type AppSettings,
  type AuthConfig,
  type CodegenInput,
  type CollectionId,
  type EnvironmentId,
  type Collection,
  type Environment,
  type HeaderPair,
  type HistoryRecord,
  type HttpResponseData,
  type RedirectStep,
  type RequestBody,
  type RequestDefinition,
  type RawHttpRequest,
  type RawHttpResponse,
  type RequestId,
  type ResponseCookie,
  type ScriptConsoleEntry,
  type SendRequestInput,
  type SendRequestResult,
  type TestResult,
  type WorkspaceId,
} from '@postman-studio/shared'
import type { HostConfig } from '../config.js'
import type { CollectionRepository } from '../repositories/collection-repository.js'
import { newHistoryId } from '../repositories/history-repository.js'
import type { CookieRepository } from '../repositories/cookie-repository.js'
import type { EnvironmentRepository } from '../repositories/environment-repository.js'
import type { HistoryRepository } from '../repositories/history-repository.js'
import type { WorkspaceRepository } from '../repositories/workspace-repository.js'
import { cookieHeaderForUrl, cookieMatchesUrl, defaultCookiePath, parseSetCookie, storeResponseCookies } from './cookies.js'
import { runPostmanScript, type ScriptCookieJar, type ScriptResponseData, type ScriptRunResult, type ScriptSendRequest } from './script-runner.js'
import { createEmptyScopes, flattenVariableScopes, resolveVariables, variableRowsToMap, type VariableScopes } from './variables.js'

/** Dependencies required to execute requests. */
export interface HttpServiceDeps {
  config: HostConfig
  workspaces: WorkspaceRepository
  collections: CollectionRepository
  environments: EnvironmentRepository
  history: HistoryRepository
  cookies: CookieRepository
}

/** One resolved multipart form-data part. */
export interface ResolvedFormPart {
  key: string
  value: string
  fileName: string | null
  contentType: string | null
  bytes: Uint8Array | null
}

/** Resolved body ready to be converted into an HTTP request body. */
export type ResolvedBody =
  | { kind: 'none' }
  | { kind: 'text'; text: string }
  | { kind: 'binary'; bytes: Uint8Array }
  | { kind: 'form-data'; parts: ResolvedFormPart[]; boundary: string }

/** A fully variable-resolved outgoing request; also consumed by the code generator. */
export interface ResolvedRequest {
  method: string
  url: string
  headers: HeaderPair[]
  body: ResolvedBody
  bodyBytes: number
  contentType: string | null
  bodyFileName: string | null
}

/** Options used by the collection runner for one execution. */
export interface ExecutionOptions {
  iteration?: number
  iterationCount?: number
  iterationData?: Record<string, string>
  saveHistory?: boolean
}

/** Execution result with optional next-request control. */
export interface ExecuteResult extends SendRequestResult {
  nextRequest: string | null
  nextRequestSet: boolean
}

/** Mutable execution context shared by scripts and request building. */
interface RequestContext {
  workspaceId: WorkspaceId
  collection: Collection | null
  environment: Environment | null
  globals: Environment
  appSettings: AppSettings
  workRequest: RequestDefinition
  localVariables: Map<string, string>
  iterationData: Record<string, string>
  iteration: number
  iterationCount: number
  scopes: VariableScopes
  changed: { environment: boolean; global: boolean; collection: boolean; local: boolean }
  nextRequest: string | null
  nextRequestSet: boolean
}

/** Outcome of the network phase, including transport failures. */
interface FetchOutcome {
  status: number
  statusText: string
  headers: HeaderPair[]
  cookies: ResponseCookie[]
  body: string
  bodyEncoding: 'utf8' | 'base64'
  truncated: boolean
  sizeBytes: number
  durationMs: number
  redirects: RedirectStep[]
  sent: { method: string; url: string; headers: HeaderPair[]; bodyBytes: number }
  rawRequest: RawHttpRequest | null
  error: string | null
}

/** Per-script phase aggregate. */
interface ScriptPhaseResult {
  testResults: TestResult[]
  consoleLogs: ScriptConsoleEntry[]
  error: string | null
  nextRequest: string | null
  nextRequestSet: boolean
  variablesChanged: boolean
}

/**
 * Execute HTTP requests and coordinate scripts, cookies and history for them.
 */
export class HttpService {
  readonly #config: HostConfig
  readonly #workspaces: WorkspaceRepository
  readonly #collections: CollectionRepository
  readonly #environments: EnvironmentRepository
  readonly #history: HistoryRepository
  readonly #cookies: CookieRepository

  constructor(deps: HttpServiceDeps) {
    this.#config = deps.config
    this.#workspaces = deps.workspaces
    this.#collections = deps.collections
    this.#environments = deps.environments
    this.#history = deps.history
    this.#cookies = deps.cookies
  }

  /**
   * Send one request and return the response plus the history id.
   * Transport, URL, body or script failures are returned in the response error field, not thrown.
   * @param input - Request to send and its scope ids.
   * @returns Response and the id of the persisted history entry.
   */
  async sendRequest(input: SendRequestInput): Promise<SendRequestResult> {
    const result = await this.executeForRunner(input)
    return { response: result.response, historyId: result.historyId }
  }

  /**
   * Execute one request with runner iteration context.
   * @param input - Request and scope ids.
   * @param options - Iteration counters, data row and history switch.
   * @returns Response, history id and next-request control.
   */
  async executeForRunner(input: SendRequestInput, options: ExecutionOptions = {}): Promise<ExecuteResult> {
    const appSettings = this.#workspaces.getSettings()
    const ctx = this.#loadContext(input.workspaceId, input.request, input.collectionId, input.environmentId, appSettings, {
      iteration: options.iteration ?? 0,
      iterationCount: options.iterationCount ?? 1,
      iterationData: options.iterationData ?? {},
    }, input.localVariables)
    const startedAt = Date.now()
    let variablesChanged = false
    let consoleLogs: ScriptConsoleEntry[] = []
    let testResults: TestResult[] = []
    const scriptErrors: string[] = []

    const prePhase = await this.#runScripts(ctx, 'prerequest', null)
    consoleLogs = [...prePhase.consoleLogs]
    testResults = [...prePhase.testResults]
    variablesChanged = prePhase.variablesChanged
    if (prePhase.nextRequestSet) {
      ctx.nextRequestSet = true
      ctx.nextRequest = prePhase.nextRequest
    }
    if (prePhase.error !== null) {
      scriptErrors.push(prePhase.error)
      this.#persistScopeChanges(ctx)
      const response = this.#errorResponse(`Pre-request script error: ${prePhase.error}`, ctx, startedAt, {
        consoleLogs,
        testResults,
        scriptError: prePhase.error,
        variablesChanged,
      })
      return this.#withControl(this.#recordAndReturn(input, ctx, response, options.saveHistory ?? true), ctx)
    }

    let resolved: ResolvedRequest | null = null
    try {
      resolved = this.#buildResolvedRequest(ctx)
    }
    catch (error) {
      const message = error instanceof AppError ? error.message : describeUnexpected(error)
      this.#persistScopeChanges(ctx)
      const response = this.#errorResponse(message, ctx, startedAt, {
        consoleLogs,
        testResults,
        scriptError: null,
        variablesChanged,
      })
      return this.#withControl(this.#recordAndReturn(input, ctx, response, options.saveHistory ?? true), ctx)
    }

    const outcome = await this.#performFetch(resolved, ctx, input.workspaceId, appSettings)
    const now = new Date().toISOString()
    const response: HttpResponseData = {
      request: {
        method: resolved.method,
        url: outcome.sent.url,
        headers: outcome.sent.headers,
        bodyBytes: outcome.sent.bodyBytes,
      },
      rawRequest: outcome.rawRequest,
      rawResponse: buildRawHttpResponse(outcome),
      status: outcome.status,
      statusText: outcome.statusText,
      protocol: null,
      headers: outcome.headers,
      cookies: outcome.cookies,
      body: outcome.body,
      bodyEncoding: outcome.bodyEncoding,
      sizeBytes: outcome.sizeBytes,
      durationMs: outcome.durationMs,
      redirects: outcome.redirects,
      error: outcome.error,
      testResults: [],
      consoleLogs: [],
      scriptError: null,
      variablesChanged: false,
      truncated: outcome.truncated,
      executedAt: now,
    }

    if (outcome.error === null) {
      const testPhase = await this.#runScripts(ctx, 'test', toScriptResponse(response))
      consoleLogs = [...consoleLogs, ...testPhase.consoleLogs]
      testResults = [...testResults, ...testPhase.testResults]
      variablesChanged = variablesChanged || testPhase.variablesChanged
      if (testPhase.error !== null) scriptErrors.push(testPhase.error)
      if (testPhase.nextRequestSet) {
        ctx.nextRequestSet = true
        ctx.nextRequest = testPhase.nextRequest
      }
    }
    this.#persistScopeChanges(ctx)
    response.consoleLogs = consoleLogs
    response.testResults = testResults
    response.scriptError = scriptErrors.length > 0 ? scriptErrors.join('\n') : null
    response.variablesChanged = variablesChanged
    // When fetch failed, status 0 is not a real HTTP status; expose it consistently in the response.
    return this.#withControl(this.#recordAndReturn(input, ctx, response, options.saveHistory ?? true), ctx)
  }

  /** Attach next-request control to an execution result. */
  #withControl(result: SendRequestResult, ctx: RequestContext): ExecuteResult {
    return { ...result, nextRequest: ctx.nextRequest, nextRequestSet: ctx.nextRequestSet }
  }

  /**
   * Resolve a request with variables and auth for code snippet generation without sending it.
   * @param input - Request and scope ids.
   * @returns The resolved request.
   */
  resolveForCodegen(input: CodegenInput): ResolvedRequest {
    const appSettings = this.#workspaces.getSettings()
    const ctx = this.#loadContext(input.workspaceId, input.request, input.collectionId, input.environmentId, appSettings, {
      iteration: 0,
      iterationCount: 0,
      iterationData: {},
    })
    return this.#buildResolvedRequest(ctx)
  }

  /**
   * Collect the non-dynamic variable values visible to a request for HTTP-file script evaluation.
   * @param input - Workspace, collection, environment and local variable overrides.
   * @returns Merged values with local overrides taking precedence; dynamic `$...` variables are omitted.
   */
  variableSnapshot(input: {
    workspaceId: WorkspaceId
    collectionId: CollectionId | null
    environmentId: EnvironmentId | null
    localVariables?: Record<string, string>
  }): Record<string, string> {
    return flattenVariableScopes(this.#loadVariableContext(input).scopes)
  }

  /**
   * Resolve ordinary `{{name}}` placeholders in an HTTP-file body with the same scopes a send uses.
   * @param input - Workspace, collection, environment, local overrides and template text.
   * @returns Template text with resolvable placeholders replaced; dynamic variables are generated here.
   */
  resolveHttpFileTemplate(input: {
    workspaceId: WorkspaceId
    collectionId: CollectionId | null
    environmentId: EnvironmentId | null
    localVariables?: Record<string, string>
    template: string
  }): string {
    const ctx = this.#loadVariableContext(input)
    return resolveVariables(input.template, ctx.scopes)
  }

  /** Load the variable scope context shared by HTTP-file template helpers. */
  #loadVariableContext(input: {
    workspaceId: WorkspaceId
    collectionId: CollectionId | null
    environmentId: EnvironmentId | null
    localVariables?: Record<string, string>
  }): RequestContext {
    const appSettings = this.#workspaces.getSettings()
    return this.#loadContext(
      input.workspaceId,
      createEmptyRequest('HTTP file script variables'),
      input.collectionId,
      input.environmentId,
      appSettings,
      { iteration: 0, iterationCount: 1, iterationData: {} },
      input.localVariables,
    )
  }

  /**
   * Build the wire-level request preview for the current request without sending it or running
   * scripts. Variables, collection/request auth and the active cookie jar are resolved.
   * @param input - Request and scope ids.
   * @returns The raw HTTP request preview.
   */
  previewRawRequest(input: SendRequestInput): RawHttpRequest {
    const appSettings = this.#workspaces.getSettings()
    const ctx = this.#loadContext(input.workspaceId, input.request, input.collectionId, input.environmentId, appSettings, {
      iteration: 0,
      iterationCount: 0,
      iterationData: {},
    })
    const resolved = this.#buildResolvedRequest(ctx)
    const headers = resolved.headers.map(header => ({ ...header }))
    if (headerValue(headers, 'cookie') === undefined && ctx.workRequest.settings.sendCookies) {
      const jarHeader = cookieHeaderForUrl(this.#cookies.list(ctx.workspaceId), new URL(resolved.url))
      if (jarHeader !== undefined) upsertHeader(headers, 'Cookie', jarHeader)
    }
    return buildRawHttpRequest(resolved.method, resolved.url, headers, resolved.body)
  }

  /** Load repositories into a mutable execution context. */
  #loadContext(
    workspaceId: WorkspaceId,
    request: RequestDefinition,
    collectionId: CollectionId | null,
    environmentId: EnvironmentId | null,
    appSettings: AppSettings,
    iteration: { iteration: number; iterationCount: number; iterationData: Record<string, string> },
    localVariables?: Record<string, string>,
  ): RequestContext {
    this.#workspaces.get(workspaceId)
    const collection = collectionId === null ? null : this.#collections.getCollection(collectionId)
    if (collection !== null && collection.workspaceId !== workspaceId) {
      throw new BadRequestError('Collection does not belong to the selected workspace')
    }
    const globals = this.#environments.ensureGlobal(workspaceId)
    let environment: Environment | null = null
    if (environmentId !== null) {
      environment = this.#environments.get(environmentId)
      if (environment.workspaceId !== workspaceId) throw new BadRequestError('Environment does not belong to the selected workspace')
      if (environment.kind === 'global') throw new BadRequestError('Select an environment, not Globals')
    }
    const ctx: RequestContext = {
      workspaceId,
      collection,
      environment,
      globals,
      appSettings,
      workRequest: structuredClone(request),
      localVariables: new Map(Object.entries(localVariables ?? {})),
      iterationData: { ...iteration.iterationData },
      iteration: iteration.iteration,
      iterationCount: iteration.iterationCount,
      scopes: createEmptyScopes(),
      changed: { environment: false, global: false, collection: false, local: false },
      nextRequest: null,
      nextRequestSet: false,
    }
    ctx.scopes = this.#scopesFor(ctx)
    return ctx
  }

  /** Build the variable scope map from the context's current rows. */
  #scopesFor(ctx: RequestContext): VariableScopes {
    const scopes = createEmptyScopes()
    scopes.local = ctx.localVariables
    scopes.iterationData = new Map<string, string>(Object.entries(ctx.iterationData))
    scopes.environment = ctx.environment === null ? new Map<string, string>() : variableRowsToMap(ctx.environment.variables)
    scopes.collection = ctx.collection === null ? new Map<string, string>() : variableRowsToMap(ctx.collection.variables)
    scopes.global = variableRowsToMap(ctx.globals.variables)
    scopes.dynamic = true
    return scopes
  }

  /** Rebuild scopes after a script mutation. */
  #refreshScopes(ctx: RequestContext): void {
    ctx.scopes = this.#scopesFor(ctx)
  }

  /** Run the scripts for one lifecycle phase. */
  async #runScripts(ctx: RequestContext, event: 'prerequest' | 'test', response: ScriptResponseData | null): Promise<ScriptPhaseResult> {
    const aggregate: ScriptPhaseResult = {
      testResults: [],
      consoleLogs: [],
      error: null,
      nextRequest: null,
      nextRequestSet: false,
      variablesChanged: false,
    }
    const scripts: Array<{ owner: 'request' | 'collection'; source: string }> = []
    if (event === 'prerequest') {
      if (ctx.collection !== null && ctx.collection.scripts.preRequest.trim() !== '') {
        scripts.push({ owner: 'collection', source: ctx.collection.scripts.preRequest })
      }
      if (ctx.workRequest.scripts.preRequest.trim() !== '') {
        scripts.push({ owner: 'request', source: ctx.workRequest.scripts.preRequest })
      }
    }
    else {
      if (ctx.workRequest.scripts.test.trim() !== '') {
        scripts.push({ owner: 'request', source: ctx.workRequest.scripts.test })
      }
      if (ctx.collection !== null && ctx.collection.scripts.test.trim() !== '') {
        scripts.push({ owner: 'collection', source: ctx.collection.scripts.test })
      }
    }
    for (const item of scripts) {
      const thisUrl = safeUrlOrNull(resolveVariables(ctx.workRequest.url, ctx.scopes))
      const cookieJar = thisUrl === null ? undefined : this.#cookieJar(ctx.workspaceId, thisUrl)
      const result: ScriptRunResult = await runPostmanScript({
        event,
        script: item.source,
        requestName: ctx.workRequest.name,
        requestId: null,
        iteration: ctx.iteration,
        iterationCount: ctx.iterationCount,
        request: ctx.workRequest,
        response,
        environmentRows: ctx.environment?.variables ?? [],
        environmentAvailable: ctx.environment !== null,
        globalRows: ctx.globals.variables,
        collectionRows: ctx.collection?.variables ?? [],
        collectionAvailable: ctx.collection !== null,
        iterationData: ctx.iterationData,
        localVariables: ctx.localVariables,
        sendRequest: async request => this.#sendSimpleRequest(ctx.workspaceId, request, ctx.appSettings),
        cookieJar,
        timeoutMs: this.#config.scriptTimeoutMs,
      })
      aggregate.testResults.push(...result.testResults)
      aggregate.consoleLogs.push(...result.consoleLogs)
      if (result.environmentChanged) ctx.changed.environment = true
      if (result.globalChanged) ctx.changed.global = true
      if (result.collectionChanged) ctx.changed.collection = true
      if (result.variablesChanged) {
        ctx.changed.local = true
        aggregate.variablesChanged = true
      }
      if (result.environmentChanged || result.globalChanged || result.collectionChanged) aggregate.variablesChanged = true
      if (result.nextRequestSet) {
        aggregate.nextRequestSet = true
        aggregate.nextRequest = result.nextRequest
      }
      if (result.error !== null) {
        aggregate.error = aggregate.error === null ? result.error : `${aggregate.error}\n${result.error}`
        if (event === 'prerequest') break
      }
      this.#refreshScopes(ctx)
    }
    return aggregate
  }

  /** Persist variable row changes made by scripts. */
  #persistScopeChanges(ctx: RequestContext): void {
    const now = new Date().toISOString()
    if (ctx.changed.environment && ctx.environment !== null) {
      ctx.environment = this.#environments.update({ ...ctx.environment, variables: ctx.environment.variables, updatedAt: now })
    }
    if (ctx.changed.global) {
      ctx.globals = this.#environments.update({ ...ctx.globals, variables: ctx.globals.variables, updatedAt: now })
    }
    if (ctx.changed.collection && ctx.collection !== null) {
      ctx.collection = this.#collections.updateCollection({ ...ctx.collection, variables: ctx.collection.variables, updatedAt: now })
    }
    if (ctx.changed.environment || ctx.changed.global || ctx.changed.collection || ctx.changed.local) {
      ctx.changed = { environment: false, global: false, collection: false, local: false }
    }
    this.#refreshScopes(ctx)
  }

  /** Build a resolved HTTP request from the working definition and current scopes. */
  #buildResolvedRequest(ctx: RequestContext): ResolvedRequest {
    const request = ctx.workRequest
    const effectiveAuth = resolveEffectiveAuth(request.auth, ctx.collection)
    const url = resolveRequestUrl(request.url, request.pathVariables, ctx.scopes)
    const headers: HeaderPair[] = []
    for (const row of request.headers) {
      if (!row.enabled || row.key.trim() === '') continue
      const key = resolveVariables(row.key, ctx.scopes).trim()
      const lower = key.toLowerCase()
      if (key === '' || lower === 'content-length') continue
      const value = resolveVariables(row.value, ctx.scopes)
      upsertHeader(headers, key, value)
    }
    const builtBody = buildResolvedBody(request.body, ctx.scopes)
    if (builtBody.contentType !== null && headerValue(headers, 'content-type') === undefined) {
      upsertHeader(headers, 'Content-Type', builtBody.contentType)
    }
    applyAuth(effectiveAuth, url, headers, ctx.scopes)
    if (headerValue(headers, 'user-agent') === undefined) upsertHeader(headers, 'User-Agent', 'PostmanRuntime/7.43.0')
    if (headerValue(headers, 'accept') === undefined) upsertHeader(headers, 'Accept', '*/*')
    if (headerValue(headers, 'accept-encoding') === undefined) upsertHeader(headers, 'Accept-Encoding', 'gzip, deflate')
    return {
      method: request.method.toUpperCase(),
      url: url.toString(),
      headers,
      body: builtBody.body,
      bodyBytes: builtBody.contentLength,
      contentType: builtBody.contentType,
      bodyFileName: request.body.mode === 'binary' ? request.body.binary?.fileName ?? null : null,
    }
  }

  /** Perform the network exchange with redirects, body size caps, cookies and timeout. */
  async #performFetch(
    resolved: ResolvedRequest,
    ctx: RequestContext,
    workspaceId: WorkspaceId,
    appSettings: AppSettings,
  ): Promise<FetchOutcome> {
    const request = ctx.workRequest
    const settings = request.settings
    const startedAt = Date.now()
    const maxBytes = appSettings.maxResponseBytes
    const timeoutMs = settings.timeoutMs > 0 ? settings.timeoutMs : appSettings.defaultTimeoutMs
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    if (timeoutMs > 0) {
      timer = setTimeout(() => { controller.abort() }, timeoutMs)
    }
    let dispatcher: Dispatcher | undefined
    const redirects: RedirectStep[] = []
    let sentHeaders: HeaderPair[] = []
    const initialUrl = resolved.url
    const cookieJar = this.#cookies.list(workspaceId)
    const hasExplicitCookie = headerValue(resolved.headers, 'cookie') !== undefined
    let explicitCookieAllowed = hasExplicitCookie
    const initialHeaders = resolved.headers
      .filter(header => header.key.toLowerCase() !== 'cookie' || hasExplicitCookie)
      .map(header => ({ ...header }))
    const initialCookie = headerValue(initialHeaders, 'cookie')
    if (initialCookie !== undefined) {
      upsertHeader(initialHeaders, 'Cookie', initialCookie)
    }
    else if (settings.sendCookies) {
      const jarHeader = cookieHeaderForUrl(cookieJar, new URL(initialUrl))
      if (jarHeader !== undefined) upsertHeader(initialHeaders, 'Cookie', jarHeader)
    }
    let rawRequest: RawHttpRequest | null = null
    try {
      rawRequest = buildRawHttpRequest(resolved.method, initialUrl, initialHeaders, resolved.body)
    }
    catch (_invalidUrl) {
      rawRequest = null
    }
    try {
      dispatcher = createDispatcher(appSettings.strictSSL && settings.strictSSL, appSettings.proxyUrl)
      let currentUrl = new URL(resolved.url)
      let method = resolved.method
      let body = resolved.body
      let baseHeaders = resolved.headers.filter(header => header.key.toLowerCase() !== 'cookie' || hasExplicitCookie)
      const explicitCookie = headerValue(baseHeaders, 'cookie')
      let sent = false
      for (let hop = 0; hop <= settings.maxRedirects; hop += 1) {
        const hopHeaders: HeaderPair[] = baseHeaders.map(header => ({ ...header }))
        if (explicitCookieAllowed && explicitCookie !== undefined) {
          upsertHeader(hopHeaders, 'Cookie', explicitCookie)
        }
        else if (settings.sendCookies) {
          const jarHeader = cookieHeaderForUrl(cookieJar, currentUrl)
          if (jarHeader !== undefined) upsertHeader(hopHeaders, 'Cookie', jarHeader)
        }
        const hopBody = createFetchBody(body)
        const fetchHeaders = new UndiciHeaders()
        for (const header of hopHeaders) fetchHeaders.append(header.key, header.value)
        if (hop === 0 && !sent) {
          sentHeaders = hopHeaders.map(header => ({ ...header }))
          sent = true
        }
        const response = await undiciFetch(currentUrl.toString(), {
          method,
          headers: fetchHeaders,
          body: hopBody ?? null,
          redirect: 'manual',
          signal: controller.signal,
          dispatcher,
        })
        const status = response.status
        const location = response.headers.get('location')
        if (settings.followRedirects && isRedirect(status) && location !== null) {
          if (hop >= settings.maxRedirects) {
            await response.body?.cancel()
            const message = `Exceeded maximum redirects (${String(settings.maxRedirects)})`
            return this.#errorOutcome(
              message, method, initialUrl, sentHeaders, resolved.bodyBytes, Date.now() - startedAt, redirects, rawRequest,
            )
          }
          redirects.push({ status, statusText: response.statusText, url: currentUrl.toString(), location })
          await response.body?.cancel()
          let nextUrl: URL
          try {
            nextUrl = new URL(location, currentUrl)
          }
          catch (_badLocation) {
            return this.#errorOutcome(`Invalid redirect location: ${location}`, method, initialUrl, sentHeaders, resolved.bodyBytes, Date.now() - startedAt, redirects, rawRequest)
          }
          const crossOrigin = nextUrl.origin !== currentUrl.origin
          const rewritesToGet = shouldRewriteToGet(status, method, settings.followOriginalHttpMethod)
          if (rewritesToGet) {
            method = 'GET'
            body = { kind: 'none' }
            baseHeaders = baseHeaders.filter(header => !['content-type', 'content-length', 'transfer-encoding'].includes(header.key.toLowerCase()))
          }
          if (crossOrigin) {
            baseHeaders = baseHeaders.filter(header => !['authorization', 'cookie', 'proxy-authorization'].includes(header.key.toLowerCase()))
            explicitCookieAllowed = false
          }
          if (settings.removeRefererHeaderOnRedirect) {
            baseHeaders = baseHeaders.filter(header => header.key.toLowerCase() !== 'referer')
          }
          currentUrl = nextUrl
          continue
        }

        const buffers = await readResponseBody(response, maxBytes)
        const responseContentType = response.headers.get('content-type') ?? undefined
        const isText = isTextContentType(responseContentType)
        const bodyText = isText ? Buffer.from(buffers.bytes).toString('utf8') : Buffer.from(buffers.bytes).toString('base64')
        const responseHeaders = headersFromResponse(response)
        const setCookies = response.headers.getSetCookie()
        const parsedCookies: ResponseCookie[] = []
        for (const header of setCookies) {
          const parsed = parseSetCookie(header, currentUrl)
          if (parsed !== null) parsedCookies.push(parsed)
        }
        if (parsedCookies.length > 0) {
          storeResponseCookies(this.#cookies, workspaceId, parsedCookies, new Date().toISOString())
        }
        return {
          status,
          statusText: response.statusText,
          headers: responseHeaders,
          cookies: parsedCookies,
          body: bodyText,
          bodyEncoding: isText ? 'utf8' : 'base64',
          truncated: buffers.truncated,
          sizeBytes: buffers.sizeBytes,
          durationMs: Date.now() - startedAt,
          redirects,
          sent: { method: resolved.method, url: initialUrl, headers: sentHeaders, bodyBytes: resolved.bodyBytes },
          rawRequest,
          error: null,
        }
      }
      return this.#errorOutcome(
        'Redirect loop ended unexpectedly', method, initialUrl, sentHeaders, resolved.bodyBytes, Date.now() - startedAt, redirects, rawRequest,
      )
    }
    catch (error) {
      const message = describeFetchError(error, timeoutMs)
      return this.#errorOutcome(
        message, resolved.method, initialUrl, sentHeaders, resolved.bodyBytes, Date.now() - startedAt, redirects, rawRequest,
      )
    }
    finally {
      if (timer !== undefined) clearTimeout(timer)
      if (dispatcher !== undefined) {
        try {
          await dispatcher.close()
        }
        catch (_closeFailed) {
          // Socket teardown errors after the response has been read do not change request results.
        }
      }
    }
  }

  /** Build an outcome for transport or pre-send failure. */
  #errorOutcome(
    message: string,
    method: string,
    url: string,
    headers: HeaderPair[],
    bodyBytes: number,
    durationMs: number,
    redirects: RedirectStep[],
    rawRequest: RawHttpRequest | null,
  ): FetchOutcome {
    return {
      status: 0,
      statusText: '',
      headers: [],
      cookies: [],
      body: '',
      bodyEncoding: 'utf8',
      truncated: false,
      sizeBytes: 0,
      durationMs,
      redirects,
      sent: { method, url, headers, bodyBytes },
      rawRequest,
      error: message,
    }
  }

  /** Build a response object for a failure before any HTTP exchange happened. */
  #errorResponse(
    message: string,
    ctx: RequestContext,
    startedAt: number,
    extras: { consoleLogs: ScriptConsoleEntry[]; testResults: TestResult[]; scriptError: string | null; variablesChanged: boolean },
  ): HttpResponseData {
    return {
      request: {
        method: ctx.workRequest.method,
        url: ctx.workRequest.url,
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
      durationMs: Date.now() - startedAt,
      redirects: [],
      error: message,
      testResults: extras.testResults,
      consoleLogs: extras.consoleLogs,
      scriptError: extras.scriptError,
      variablesChanged: extras.variablesChanged,
      truncated: false,
      executedAt: new Date().toISOString(),
    }
  }

  /** Persist a history entry and return the send result. */
  #recordAndReturn(input: SendRequestInput, ctx: RequestContext, response: HttpResponseData, saveHistory: boolean): SendRequestResult {
    if (!saveHistory) return { response, historyId: null }
    const historyId = newHistoryId()
    let savedRequestId: RequestId | null = null
    if (input.requestId !== null) {
      try {
        const saved = this.#collections.getRequest(input.requestId)
        savedRequestId = saved.id
      }
      catch (error) {
        if (!(error instanceof NotFoundError)) throw error
      }
    }
    const collectionId = ctx.collection?.id ?? null
    const record: HistoryRecord = {
      id: historyId,
      workspaceId: input.workspaceId,
      requestId: savedRequestId,
      collectionId,
      name: input.request.name,
      method: response.request.method,
      url: response.request.url === '' ? input.request.url : response.request.url,
      status: response.error !== null && response.status === 0 ? null : response.status,
      statusText: response.statusText,
      durationMs: response.durationMs,
      sizeBytes: response.sizeBytes,
      error: response.error,
      sentAt: response.executedAt,
      request: input.request,
      response,
    }
    this.#history.create(record)
    this.#history.trim(input.workspaceId, this.#config.historyLimit)
    return { response, historyId }
  }

  /** Execute a pm.sendRequest call from a script. */
  async #sendSimpleRequest(workspaceId: WorkspaceId, request: ScriptSendRequest, appSettings: AppSettings): Promise<ScriptResponseData> {
    const startedAt = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort() }, appSettings.defaultTimeoutMs > 0 ? appSettings.defaultTimeoutMs : 30000)
    let dispatcher: Dispatcher | undefined
    try {
      const url = new URL(request.url)
      const headers = new UndiciHeaders()
      const jarHeader = cookieHeaderForUrl(this.#cookies.list(workspaceId), url)
      const supplied = request.headers.filter(header => header.key.toLowerCase() !== 'host')
      let hasCookie = false
      for (const header of supplied) {
        if (header.key.toLowerCase() === 'cookie') hasCookie = true
        headers.append(header.key, header.value)
      }
      if (!hasCookie && jarHeader !== undefined) headers.append('Cookie', jarHeader)
      dispatcher = createDispatcher(appSettings.strictSSL, appSettings.proxyUrl)
      const response = await undiciFetch(url.toString(), {
        method: request.method,
        headers,
        body: request.body,
        redirect: 'follow',
        signal: controller.signal,
        dispatcher,
      })
      const buffers = await readResponseBody(response, appSettings.maxResponseBytes)
      const contentType = response.headers.get('content-type') ?? undefined
      const isText = isTextContentType(contentType)
      const body = isText ? Buffer.from(buffers.bytes).toString('utf8') : Buffer.from(buffers.bytes).toString('base64')
      const setCookies = response.headers.getSetCookie()
      const parsedCookies: ResponseCookie[] = []
      for (const header of setCookies) {
        const parsed = parseSetCookie(header, url)
        if (parsed !== null) parsedCookies.push(parsed)
      }
      if (parsedCookies.length > 0) storeResponseCookies(this.#cookies, workspaceId, parsedCookies, new Date().toISOString())
      return {
        status: response.status,
        statusText: response.statusText,
        headers: headersFromResponse(response),
        body,
        responseTime: Date.now() - startedAt,
        sizeBytes: buffers.sizeBytes,
        cookies: parsedCookies,
      }
    }
    catch (error) {
      throw new BadRequestError(`pm.sendRequest failed: ${describeFetchError(error, appSettings.defaultTimeoutMs)}`)
    }
    finally {
      clearTimeout(timer)
      if (dispatcher !== undefined) {
        try {
          await dispatcher.close()
        }
        catch (_closeFailed) {
          // Closing a finished dispatcher is best-effort.
        }
      }
    }
  }

  /** Create a cookie accessor scoped to one URL for pm.cookies. */
  #cookieJar(workspaceId: WorkspaceId, url: URL): ScriptCookieJar {
    const matching = (): ReturnType<CookieRepository['list']> => this.#cookies.list(workspaceId).filter(cookie => cookieMatchesUrl(cookie, url))
    return {
      get: (name: string) => matching().find(cookie => cookie.name === name)?.value,
      set: (name: string, value: string) => {
        const now = new Date().toISOString()
        const existing = matching().find(cookie => cookie.name === name && cookie.domain === url.hostname.toLowerCase())
        this.#cookies.upsert({
          id: existing?.id ?? brand<string, 'CookieId'>(newId()),
          workspaceId,
          name,
          value,
          domain: url.hostname.toLowerCase(),
          path: existing?.path ?? defaultCookiePath(url.pathname),
          expires: null,
          httpOnly: false,
          secure: url.protocol === 'https:',
          sameSite: null,
          hostOnly: true,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        })
      },
      unset: (name: string) => {
        for (const cookie of matching()) {
          if (cookie.name === name) this.#cookies.delete(cookie.id)
        }
      },
      has: (name: string) => matching().some(cookie => cookie.name === name),
      clear: () => {
        for (const cookie of matching()) this.#cookies.delete(cookie.id)
      },
    }
  }
}

/** Pick the auth config that applies to a request, resolving collection inheritance. */
function resolveEffectiveAuth(requestAuth: AuthConfig, collection: Collection | null): AuthConfig {
  if (requestAuth.type !== 'inherit') return requestAuth
  const collectionAuth = collection?.auth
  if (collectionAuth === undefined || collectionAuth.type === 'none' || collectionAuth.type === 'inherit') {
    return { type: 'none', params: {} }
  }
  return collectionAuth
}

/** Resolve variables, path variables and scheme validation into a URL object. */
function resolveRequestUrl(
  rawUrl: string,
  pathVariables: readonly { key: string; value: string; enabled: boolean }[],
  scopes: VariableScopes,
): URL {
  let text = resolveVariables(rawUrl, scopes).trim()
  if (text === '') throw new BadRequestError('Enter a URL to send the request')
  text = substitutePathVariables(text, pathVariables, scopes)
  if (!/^[A-Za-z][A-Za-z0-9+.-]*:\/\//u.test(text)) text = `http://${text}`
  let parsed: URL
  try {
    parsed = new URL(text)
  }
  catch (_invalidUrl) {
    throw new BadRequestError('Invalid URL. Check the address and any unresolved variables.')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BadRequestError(`Unsupported URL protocol "${parsed.protocol}". Postman Studio sends HTTP and HTTPS requests.`)
  }
  return parsed
}

/** Replace :name segments in the path portion using enabled path-variable rows. */
function substitutePathVariables(
  text: string,
  rows: readonly { key: string; value: string; enabled: boolean }[],
  scopes: VariableScopes,
): string {
  const values = new Map<string, string>()
  for (const row of rows) {
    if (!row.enabled || row.key.trim() === '') continue
    values.set(row.key.trim(), resolveVariables(row.value, scopes))
  }
  if (values.size === 0) return text
  const replace = (part: string): string => part.replace(/:([A-Za-z_][A-Za-z0-9_]*)/gu, (match, name: string) => values.get(name) ?? match)
  const match = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/[^/?#]*)([^?#]*)(.*)$/u.exec(text)
  if (match !== null) {
    const [, origin = '', path = '', rest = ''] = match
    return `${origin}${replace(path)}${rest}`
  }
  const suffixIndex = text.search(/[?#]/u)
  if (suffixIndex === -1) return replace(text)
  return replace(text.slice(0, suffixIndex)) + text.slice(suffixIndex)
}

/** Resolve a request body into a transport-ready representation. */
function buildResolvedBody(
  body: RequestBody,
  scopes: VariableScopes,
): { body: ResolvedBody; contentType: string | null; contentLength: number } {
  switch (body.mode) {
    case 'none':
      return { body: { kind: 'none' }, contentType: null, contentLength: 0 }
    case 'raw': {
      const text = resolveVariables(body.raw, scopes)
      return {
        body: { kind: 'text', text },
        contentType: contentTypeForRawLanguage(body.rawLanguage),
        contentLength: Buffer.byteLength(text, 'utf8'),
      }
    }
    case 'urlencoded': {
      const params = new URLSearchParams()
      for (const row of body.urlencoded) {
        if (!row.enabled || row.key.trim() === '') continue
        params.append(resolveVariables(row.key, scopes), resolveVariables(row.value, scopes))
      }
      const text = params.toString()
      return {
        body: { kind: 'text', text },
        contentType: 'application/x-www-form-urlencoded',
        contentLength: Buffer.byteLength(text, 'utf8'),
      }
    }
    case 'form-data': {
      const parts: ResolvedFormPart[] = []
      for (const row of body.formData) {
        if (!row.enabled || row.key.trim() === '') continue
        const key = resolveVariables(row.key, scopes)
        if (row.type === 'file') {
          const bytes = base64ToBytes(row.contentBase64)
          const fileName = row.fileName === '' ? 'file' : resolveVariables(row.fileName, scopes)
          const contentType = row.contentType === '' ? 'application/octet-stream' : row.contentType
          parts.push({ key, value: '', fileName, contentType, bytes })
        }
        else {
          const value = resolveVariables(row.value, scopes)
          parts.push({ key, value, fileName: null, contentType: null, bytes: null })
        }
      }
      const boundary = `----PostmanStudioBoundary${newId().replaceAll('-', '')}`
      const formBody: ResolvedBody = { kind: 'form-data', parts, boundary }
      return {
        body: formBody,
        contentType: `multipart/form-data; boundary=${boundary}`,
        contentLength: serializeMultipart(formBody).byteLength,
      }
    }
    case 'binary': {
      const binary = body.binary
      if (binary === null) return { body: { kind: 'none' }, contentType: null, contentLength: 0 }
      const bytes = base64ToBytes(binary.dataBase64)
      return {
        body: { kind: 'binary', bytes },
        contentType: binary.contentType.trim() === '' ? 'application/octet-stream' : binary.contentType.trim(),
        contentLength: bytes.byteLength,
      }
    }
    case 'graphql': {
      const query = resolveVariables(body.graphql.query, scopes)
      const variablesText = resolveVariables(body.graphql.variables, scopes).trim()
      let variables: unknown = {}
      if (variablesText !== '') {
        try {
          const parsed: unknown = JSON.parse(variablesText)
          variables = parsed
        }
        catch (_invalidJson) {
          throw new BadRequestError('GraphQL variables must be valid JSON')
        }
      }
      const text = JSON.stringify({ query, variables })
      return {
        body: { kind: 'text', text },
        contentType: 'application/json',
        contentLength: Buffer.byteLength(text, 'utf8'),
      }
    }
    default:
      return { body: { kind: 'none' }, contentType: null, contentLength: 0 }
  }
}

/** Decode base64 text into bytes. */
function base64ToBytes(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, 'base64'))
}

/** Apply an Authorization configuration to outgoing URL/headers. */
function applyAuth(auth: AuthConfig, url: URL, headers: HeaderPair[], scopes: VariableScopes): void {
  if (auth.type === 'none' || auth.type === 'inherit') return
  const param = (name: string): string => resolveVariables(auth.params[name] ?? '', scopes).trim()
  switch (auth.type) {
    case 'bearer': {
      const token = param('token')
      if (token === '') throw new BadRequestError('Bearer token is empty. Set a token in the Authorization tab.')
      upsertHeader(headers, 'Authorization', `Bearer ${token}`)
      return
    }
    case 'basic': {
      const username = param('username')
      const password = param('password')
      upsertHeader(headers, 'Authorization', `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`)
      return
    }
    case 'apikey': {
      const key = param('key')
      const value = param('value')
      if (key === '') throw new BadRequestError('API key name is empty. Set a key in the Authorization tab.')
      const where = param('in') === 'query' ? 'query' : 'header'
      if (where === 'query') url.searchParams.append(key, value)
      else upsertHeader(headers, key, value)
      return
    }
    case 'oauth2': {
      const token = param('accessToken') !== '' ? param('accessToken') : param('token')
      if (token === '') throw new BadRequestError('OAuth 2.0 access token is empty. Set a token in the Authorization tab.')
      if (param('addTokenTo') === 'query') {
        url.searchParams.append('access_token', token)
        return
      }
      const prefix = param('headerPrefix')
      const scheme = prefix === '' ? 'Bearer' : prefix
      const tokenType = param('tokenType')
      const finalScheme = scheme === 'Bearer' && tokenType !== '' ? tokenType : scheme
      upsertHeader(headers, 'Authorization', `${finalScheme} ${token}`.trim())
      return
    }
    default:
      throw new BadRequestError(`Authorization type "${auth.type}" is not supported by this host yet`)
  }
}

/** Insert or replace a header without changing other headers. */
function upsertHeader(headers: HeaderPair[], key: string, value: string): void {
  const wanted = key.toLowerCase()
  const existing = headers.find(header => header.key.toLowerCase() === wanted)
  if (existing !== undefined) {
    existing.value = value
    return
  }
  headers.push({ key, value })
}

/** Serialize multipart/form-data content with a deterministic boundary. */
function serializeMultipart(body: Extract<ResolvedBody, { kind: 'form-data' }>): Uint8Array {
  const chunks: Uint8Array[] = []
  const pushText = (text: string): void => { chunks.push(Buffer.from(text, 'utf8')) }
  const escapeQuotes = (value: string): string => value.replaceAll('"', '\\"')
  for (const part of body.parts) {
    pushText(`--${body.boundary}\r\n`)
    if (part.bytes !== null) {
      pushText(`Content-Disposition: form-data; name="${escapeQuotes(part.key)}"; filename="${escapeQuotes(part.fileName ?? 'file')}"\r\n`)
      pushText(`Content-Type: ${part.contentType ?? 'application/octet-stream'}\r\n\r\n`)
      chunks.push(part.bytes)
      pushText('\r\n')
    }
    else {
      pushText(`Content-Disposition: form-data; name="${escapeQuotes(part.key)}"\r\n\r\n`)
      pushText(part.value)
      pushText('\r\n')
    }
  }
  pushText(`--${body.boundary}--\r\n`)
  return new Uint8Array(Buffer.concat(chunks))
}

/** Convert a resolved body into a fetch body value. */
function createFetchBody(body: ResolvedBody): string | Uint8Array | undefined {
  switch (body.kind) {
    case 'none':
      return undefined
    case 'text':
      return body.text
    case 'binary':
      return body.bytes
    case 'form-data':
      return serializeMultipart(body)
    default:
      return undefined
  }
}

/** Build the wire-level text representation of an outgoing HTTP request. */
function buildRawHttpRequest(method: string, url: string, headers: HeaderPair[], body: ResolvedBody): RawHttpRequest {
  const parsed = new URL(url)
  const payload = createFetchBody(body)
  const headerNames = new Set(headers.map(header => header.key.toLowerCase()))
  const finalHeaders: HeaderPair[] = []
  if (!headerNames.has('host')) finalHeaders.push({ key: 'Host', value: parsed.host })
  for (const header of headers) finalHeaders.push({ key: header.key, value: header.value })
  let payloadLength = 0
  if (payload !== undefined) {
    payloadLength = typeof payload === 'string' ? Buffer.byteLength(payload, 'utf8') : payload.byteLength
  }
  if (payloadLength > 0 && !headerNames.has('content-length')) {
    finalHeaders.push({ key: 'Content-Length', value: String(payloadLength) })
  }
  let bodyText = ''
  let bodyEncoding: RawHttpRequest['bodyEncoding'] = 'none'
  if (payload !== undefined) {
    if (typeof payload === 'string') {
      bodyText = payload
      bodyEncoding = 'utf8'
    }
    else if (body.kind === 'form-data' && body.parts.every(part => part.bytes === null)) {
      bodyText = Buffer.from(payload).toString('utf8')
      bodyEncoding = 'utf8'
    }
    else {
      bodyText = Buffer.from(payload).toString('base64')
      bodyEncoding = 'base64'
    }
  }
  const requestLine = `${method.toUpperCase()} ${parsed.pathname}${parsed.search} HTTP/1.1`
  const headerText = finalHeaders.map(header => `${header.key}: ${header.value}`).join('\r\n')
  const text = `${requestLine}\r\n${headerText}\r\n\r\n${bodyText}`
  return { requestLine, headers: finalHeaders, body: bodyText, bodyEncoding, text }
}

/** Build the wire-level text representation of the final HTTP response. */
function buildRawHttpResponse(outcome: FetchOutcome): RawHttpResponse | null {
  if (outcome.status <= 0) return null
  const statusText = outcome.statusText === '' ? STATUS_CODES[outcome.status] ?? '' : outcome.statusText
  const statusLine = `HTTP/1.1 ${String(outcome.status)}${statusText === '' ? '' : ` ${statusText}`}`
  const bodyEncoding: RawHttpResponse['bodyEncoding'] = outcome.body === '' ? 'none' : outcome.bodyEncoding
  const headerText = outcome.headers.map(header => `${header.key}: ${header.value}`).join('\r\n')
  const text = `${statusLine}\r\n${headerText}\r\n\r\n${outcome.body}`
  return {
    statusLine,
    headers: outcome.headers,
    body: outcome.body,
    bodyEncoding,
    truncated: outcome.truncated,
    text,
  }
}

/** Read a response body while capping retained bytes. */
async function readResponseBody(
  response: Awaited<ReturnType<typeof undiciFetch>>,
  maxBytes: number,
): Promise<{ bytes: Uint8Array; truncated: boolean; sizeBytes: number }> {
  if (response.body === null) return { bytes: new Uint8Array(), truncated: false, sizeBytes: 0 }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  let truncated = false
  while (true) {
    const result: unknown = await reader.read()
    if (typeof result !== 'object' || result === null) break
    const done = 'done' in result ? result.done === true : false
    if (done) break
    if (!('value' in result) || !(result.value instanceof Uint8Array)) continue
    const value: Uint8Array = result.value
    const remaining = maxBytes - total
    if (value.byteLength > remaining) {
      if (remaining > 0) {
        chunks.push(value.subarray(0, remaining))
        total += remaining
      }
      truncated = true
      await reader.cancel()
      break
    }
    chunks.push(value)
    total += value.byteLength
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { bytes, truncated, sizeBytes: total }
}

/** Convert undici response headers into ordered pairs, preserving Set-Cookie lines. */
function headersFromResponse(response: Awaited<ReturnType<typeof undiciFetch>>): HeaderPair[] {
  const pairs: HeaderPair[] = []
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') return
    pairs.push({ key, value })
  })
  for (const cookie of response.headers.getSetCookie()) {
    pairs.push({ key: 'Set-Cookie', value: cookie })
  }
  return pairs
}

/** Whether a status code is a redirect status that can be followed. */
function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

/** Decide whether a redirect rewrites the request method to GET. */
function shouldRewriteToGet(status: number, method: string, followOriginalHttpMethod: boolean): boolean {
  if (status === 307 || status === 308) return false
  if (followOriginalHttpMethod) return false
  if (status === 303) return method !== 'HEAD'
  return method === 'POST'
}

/** Create an undici dispatcher honoring TLS and optional proxy settings. */
function createDispatcher(strictSSL: boolean, proxyUrl: string): Dispatcher {
  const proxy = proxyUrl.trim()
  if (proxy !== '') {
    return new ProxyAgent({
      uri: proxy,
      requestTls: { rejectUnauthorized: strictSSL },
    })
  }
  return new Agent({ connect: { rejectUnauthorized: strictSSL } })
}

/** Turn an undici/Node failure into an actionable response error. */
function describeFetchError(error: unknown, timeoutMs: number): string {
  const name = readStringProperty(error, 'name')
  if (name === 'AbortError' || name === 'TimeoutError') {
    return timeoutMs > 0 ? `Request timed out after ${String(timeoutMs)} ms` : 'Request was aborted'
  }
  const message = readStringProperty(error, 'message')
  if (typeof error === 'object' && error !== null && 'cause' in error) {
    const cause = error.cause
    const causeCode = readStringProperty(cause, 'code')
    const causeMessage = readStringProperty(cause, 'message')
    const detail = [causeCode, causeMessage].filter((part): part is string => part !== undefined && part !== '').join(' ')
    if (detail !== '') return message === undefined || message === '' ? detail : `${message}: ${detail}`
  }
  return message === undefined || message === '' ? 'Request failed before receiving a response' : message
}

/** Describe an unexpected thrown value without exposing internals. */
function describeUnexpected(error: unknown): string {
  if (error instanceof AppError) return error.message
  const message = readStringProperty(error, 'message')
  return message === undefined || message === '' ? 'Request could not be prepared' : message
}

/** Read a string property from an unknown object, including prototype getters such as DOMException.name. */
function readStringProperty(value: unknown, key: string): string | undefined {
  if (typeof value !== 'object' || value === null || !(key in value)) return undefined
  const record = value as Record<string, unknown>
  const candidate = record[key]
  return typeof candidate === 'string' ? candidate : undefined
}

/** Parse a URL without throwing. */
function safeUrlOrNull(value: string): URL | null {
  try {
    return new URL(value)
  }
  catch (_invalidUrl) {
    return null
  }
}

/** Convert a full response into the subset visible to scripts. */
function toScriptResponse(response: HttpResponseData): ScriptResponseData {
  return {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
    body: response.body,
    responseTime: response.durationMs,
    sizeBytes: response.sizeBytes,
    cookies: response.cookies,
  }
}
