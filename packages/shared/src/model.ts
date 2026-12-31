/**
 * Domain model and runtime validation schemas shared by host and client.
 *
 * Schemas in this module are the single source for wire-format validation and for the defaults of
 * new requests, bodies, settings and variable rows.
 */

import { z } from 'zod'
import { newId } from './brand.js'
import type {
  CollectionId,
  CookieId,
  EnvironmentId,
  FolderId,
  HistoryId,
  RequestId,
  WorkspaceId,
} from './brand.js'

/** Methods offered by the request method selector, in Postman order. */
export const HTTP_METHODS = [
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

export type HttpMethod = (typeof HTTP_METHODS)[number]

/** Authentication modes offered by the Authorization tab. */
export const AUTH_TYPES = [
  'inherit',
  'none',
  'bearer',
  'basic',
  'apikey',
  'oauth2',
  'oauth1',
  'digest',
  'hawk',
  'awsv4',
  'ntlm',
  'edgegrid',
  'asap',
] as const

export type AuthType = (typeof AUTH_TYPES)[number]

/** Body editor modes offered by the Body tab. */
export const BODY_MODES = ['none', 'raw', 'form-data', 'urlencoded', 'binary', 'graphql'] as const
export type BodyMode = (typeof BODY_MODES)[number]

/** Raw body syntaxes offered by the raw body language selector. */
export const RAW_LANGUAGES = ['text', 'json', 'xml', 'html', 'javascript', 'graphql', 'yaml'] as const
export type RawLanguage = (typeof RAW_LANGUAGES)[number]

/** Variable visibility in the environment editor. */
export const VARIABLE_TYPES = ['default', 'secret'] as const
export type VariableType = (typeof VARIABLE_TYPES)[number]

/** Workspace theme preference. */
export const THEMES = ['light', 'dark', 'system'] as const
export type ThemePreference = (typeof THEMES)[number]

/** UI language. */
export const LANGUAGES = ['en', 'zh-CN'] as const
export type UiLanguage = (typeof LANGUAGES)[number]

/** Validated use of the default UUID generator in row schemas. */
const rowIdSchema = z.string().min(1).default(() => newId())

/** One key/value row in Params, Headers, Path Variables or form fields. */
export const keyValueRowSchema = z.object({
  id: rowIdSchema,
  key: z.string().default(''),
  value: z.string().default(''),
  description: z.string().default(''),
  enabled: z.boolean().default(true),
})

export type KeyValueRow = z.infer<typeof keyValueRowSchema>

/** One row of a multipart form-data body. */
export const formDataRowSchema = z.object({
  id: rowIdSchema,
  key: z.string().default(''),
  type: z.enum(['text', 'file']).default('text'),
  value: z.string().default(''),
  fileName: z.string().default(''),
  contentType: z.string().default(''),
  contentBase64: z.string().default(''),
  description: z.string().default(''),
  enabled: z.boolean().default(true),
})

export type FormDataRow = z.infer<typeof formDataRowSchema>

/** One environment, collection or global variable row. */
export const variableRowSchema = z.object({
  id: rowIdSchema,
  key: z.string().default(''),
  initialValue: z.string().default(''),
  currentValue: z.string().default(''),
  type: z.enum(VARIABLE_TYPES).default('default'),
  enabled: z.boolean().default(true),
})

export type VariableRow = z.infer<typeof variableRowSchema>

/** Authentication selection and its parameter map. */
export const authConfigSchema = z.object({
  type: z.enum(AUTH_TYPES).default('none'),
  params: z.record(z.string(), z.string()).default({}),
})

export type AuthConfig = z.infer<typeof authConfigSchema>

/** Request body configuration for every editor mode. */
export const requestBodySchema = z.object({
  mode: z.enum(BODY_MODES).default('none'),
  raw: z.string().default(''),
  rawLanguage: z.enum(RAW_LANGUAGES).default('json'),
  formData: z.array(formDataRowSchema).default([]),
  urlencoded: z.array(keyValueRowSchema).default([]),
  graphql: z
    .object({
      query: z.string().default(''),
      variables: z.string().default(''),
    })
    .default({ query: '', variables: '' }),
  binary: z
    .object({
      fileName: z.string().default(''),
      contentType: z.string().default('application/octet-stream'),
      dataBase64: z.string().default(''),
    })
    .nullable()
    .default(null),
})

export type RequestBody = z.infer<typeof requestBodySchema>

/** Pre-request and test script source for a request or collection. */
export const requestScriptsSchema = z.object({
  preRequest: z.string().default(''),
  test: z.string().default(''),
})

export type RequestScripts = z.infer<typeof requestScriptsSchema>

/** Per-request execution settings shown in the Settings tab. */
export const requestSettingsSchema = z.object({
  followRedirects: z.boolean().default(true),
  followOriginalHttpMethod: z.boolean().default(false),
  removeRefererHeaderOnRedirect: z.boolean().default(false),
  strictSSL: z.boolean().default(true),
  sendCookies: z.boolean().default(true),
  encodeUrl: z.boolean().default(true),
  maxRedirects: z.number().int().min(0).max(50).default(10),
  timeoutMs: z.number().int().min(0).max(600000).default(0),
})

export type RequestSettings = z.infer<typeof requestSettingsSchema>

/** Complete editable definition of one HTTP request. */
export const requestDefinitionSchema = z.object({
  name: z.string().trim().min(1).max(200).default('未命名请求'),
  description: z.string().default(''),
  method: z
    .string()
    .trim()
    .min(1)
    .max(24)
    .regex(/^[A-Za-z][A-Za-z0-9!#$%&'*+.^_`|~-]*$/u, 'Method must be a valid HTTP token')
    .transform(value => value.toUpperCase())
    .default('GET'),
  url: z.string().default(''),
  params: z.array(keyValueRowSchema).default([]),
  pathVariables: z.array(keyValueRowSchema).default([]),
  headers: z.array(keyValueRowSchema).default([]),
  body: requestBodySchema.default({
    mode: 'none',
    raw: '',
    rawLanguage: 'json',
    formData: [],
    urlencoded: [],
    graphql: { query: '', variables: '' },
    binary: null,
  }),
  auth: authConfigSchema.default({ type: 'inherit', params: {} }),
  scripts: requestScriptsSchema.default({ preRequest: '', test: '' }),
  settings: requestSettingsSchema.default({
    followRedirects: true,
    followOriginalHttpMethod: false,
    removeRefererHeaderOnRedirect: false,
    strictSSL: true,
    sendCookies: true,
    encodeUrl: true,
    maxRedirects: 10,
    timeoutMs: 0,
  }),
})

export type RequestDefinition = z.infer<typeof requestDefinitionSchema>

/** Branded id schemas used by write payloads. */
export const workspaceIdSchema = z.string().min(1).transform((value): WorkspaceId => value as WorkspaceId)
export const collectionIdSchema = z.string().min(1).transform((value): CollectionId => value as CollectionId)
export const folderIdSchema = z.string().min(1).transform((value): FolderId => value as FolderId)
export const requestIdSchema = z.string().min(1).transform((value): RequestId => value as RequestId)
export const environmentIdSchema = z.string().min(1).transform((value): EnvironmentId => value as EnvironmentId)
export const historyIdSchema = z.string().min(1).transform((value): HistoryId => value as HistoryId)
export const cookieIdSchema = z.string().min(1).transform((value): CookieId => value as CookieId)

/** A local Postman-style workspace. */
export interface Workspace {
  id: WorkspaceId
  name: string
  description: string
  createdAt: string
  updatedAt: string
}

/** A collection groups folders, requests, collection variables and scripts. */
export interface Collection {
  id: CollectionId
  workspaceId: WorkspaceId
  name: string
  description: string
  auth: AuthConfig
  variables: VariableRow[]
  scripts: RequestScripts
  sortOrder: number
  createdAt: string
  updatedAt: string
}

/** A folder nested inside a collection. */
export interface Folder {
  id: FolderId
  collectionId: CollectionId
  parentFolderId: FolderId | null
  name: string
  description: string
  sortOrder: number
  createdAt: string
  updatedAt: string
}

/** A saved item in the collection tree: a regular HTTP request or a text-based HTTP file. */
export type RequestKind = 'request' | 'http'

/** A saved request with collection placement; HTTP files use kind='http' and store their text in content. */
export interface SavedRequest extends RequestDefinition {
  id: RequestId
  kind: RequestKind
  content: string
  collectionId: CollectionId
  folderId: FolderId | null
  sortOrder: number
  createdAt: string
  updatedAt: string
}

/** An environment or the reserved Globals row. */
export interface Environment {
  id: EnvironmentId
  workspaceId: WorkspaceId
  kind: 'environment' | 'global'
  name: string
  variables: VariableRow[]
  sortOrder: number
  createdAt: string
  updatedAt: string
}

/** A cookie stored in the host cookie jar. */
export interface CookieRecord {
  id: CookieId
  workspaceId: WorkspaceId
  name: string
  value: string
  domain: string
  path: string
  expires: string | null
  httpOnly: boolean
  secure: boolean
  sameSite: 'Strict' | 'Lax' | 'None' | null
  hostOnly: boolean
  createdAt: string
  updatedAt: string
}

/** A set-cookie entry parsed from one response. */
export interface ResponseCookie {
  name: string
  value: string
  domain: string
  path: string
  expires: string | null
  httpOnly: boolean
  secure: boolean
  sameSite: 'Strict' | 'Lax' | 'None' | null
  hostOnly: boolean
}

/** One recorded redirect step. */
export interface RedirectStep {
  status: number
  statusText: string
  url: string
  location: string | null
}

/** One assertion executed by a test script. */
export interface TestResult {
  name: string
  passed: boolean
  error: string | null
}

/** One console line emitted by a script. */
export interface ScriptConsoleEntry {
  level: 'log' | 'info' | 'warn' | 'error'
  message: string
  timestamp: string
}

/** A header pair preserved in original order. */
export interface HeaderPair {
  key: string
  value: string
}

/** Wire-level view of the HTTP request the host sent or will send. */
export interface RawHttpRequest {
  requestLine: string
  headers: HeaderPair[]
  body: string
  bodyEncoding: 'utf8' | 'base64' | 'none'
  text: string
}

/** Wire-level view of the HTTP response received by the host. */
export interface RawHttpResponse {
  statusLine: string
  headers: HeaderPair[]
  body: string
  bodyEncoding: 'utf8' | 'base64' | 'none'
  truncated: boolean
  text: string
}

/** Response returned by the host for one executed request. */
export interface HttpResponseData {
  request: {
    method: string
    url: string
    headers: HeaderPair[]
    bodyBytes: number
  }
  rawRequest: RawHttpRequest | null
  rawResponse: RawHttpResponse | null
  status: number
  statusText: string
  protocol: string | null
  headers: HeaderPair[]
  cookies: ResponseCookie[]
  body: string
  bodyEncoding: 'utf8' | 'base64'
  sizeBytes: number
  durationMs: number
  redirects: RedirectStep[]
  error: string | null
  testResults: TestResult[]
  consoleLogs: ScriptConsoleEntry[]
  scriptError: string | null
  variablesChanged: boolean
  truncated: boolean
  executedAt: string
}

/** History list item without request and response bodies. */
export interface HistorySummary {
  id: HistoryId
  workspaceId: WorkspaceId
  requestId: RequestId | null
  collectionId: CollectionId | null
  name: string
  method: string
  url: string
  status: number | null
  statusText: string
  durationMs: number
  sizeBytes: number
  error: string | null
  sentAt: string
}

/** Full history record, including the request and response. */
export interface HistoryRecord extends HistorySummary {
  request: RequestDefinition
  response: HttpResponseData | null
}

/** Application-wide preferences stored by the host. */
export const appSettingsSchema = z.object({
  theme: z.enum(THEMES).default('light'),
  language: z.enum(LANGUAGES).default('zh-CN'),
  editorFontSize: z.number().int().min(10).max(24).default(12),
  editorWordWrap: z.boolean().default(true),
  defaultTimeoutMs: z.number().int().min(0).max(600000).default(30000),
  maxResponseBytes: z.number().int().min(1024).max(100 * 1024 * 1024).default(20 * 1024 * 1024),
  strictSSL: z.boolean().default(true),
  proxyUrl: z.string().default(''),
})

export type AppSettings = z.infer<typeof appSettingsSchema>

/** A tab restored from workspace UI state. */
export interface RequestTabState {
  id: string
  kind: 'request'
  title: string
  requestId: RequestId | null
  collectionId: CollectionId | null
  folderId: FolderId | null
  draft: RequestDefinition
  dirty: boolean
}

/** A non-request tab restored from workspace UI state. */
export interface ViewTabState {
  id: string
  kind: 'home' | 'collection' | 'environment' | 'runner' | 'settings'
  title: string
  collectionId: CollectionId | null
  environmentId: EnvironmentId | null
}

/** Tab holding an editable HTTP-file request. */
export interface HttpFileTabState {
  id: string
  kind: 'httpFile'
  title: string
  /** Saved HTTP-file request id; null only for tabs created before HTTP files became requests. */
  requestId: RequestId | null
  collectionId: CollectionId
  draft: string
  dirty: boolean
}

/** Tab persisted in workspace UI state. */
export type WorkspaceTab = RequestTabState | ViewTabState | HttpFileTabState

/** One tool activity surfaced from an ACP session update. */
export interface AcpToolCallView {
  toolCallId: string
  title: string
  kind: string | null
  status: string
  detail: string | null
}

/** One user prompt in an ACP conversation. */
export interface AcpUserMessage {
  id: string
  role: 'user'
  text: string
  at: string
}

/** One assistant turn in an ACP conversation, including thoughts and tool activity. */
export interface AcpAssistantMessage {
  id: string
  role: 'assistant'
  text: string
  thought: string
  status: 'streaming' | 'complete' | 'cancelled' | 'error'
  stopReason: string | null
  error: string | null
  toolCalls: AcpToolCallView[]
  at: string
}

/** One message shown by the ACP assistant panel. */
export type AcpMessage = AcpUserMessage | AcpAssistantMessage

/** One choice in an ACP select configuration option. */
export interface AcpConfigChoice {
  value: string
  name: string
  description: string | null
}

/** One provider group (or ungrouped fallback) in an ACP select configuration option. */
export interface AcpConfigGroup {
  group: string
  name: string
  options: AcpConfigChoice[]
}

/** One ACP session configuration option projected for the assistant panel. */
export interface AcpConfigOptionView {
  id: string
  name: string
  description: string | null
  category: string | null
  type: 'select' | 'boolean'
  currentValue: string | boolean
  groups: AcpConfigGroup[]
}

/** ACP assistant state for one Postman Studio workspace. */
export interface AcpWorkspaceState {
  workspaceId: WorkspaceId
  status: 'idle' | 'starting' | 'running' | 'error'
  running: boolean
  sessionId: string | null
  agentName: string | null
  agentVersion: string | null
  configOptions: AcpConfigOptionView[]
  messages: AcpMessage[]
  error: string | null
}

/** Persisted layout and tab state for one workspace. */
export interface WorkspaceUiState {
  activeEnvironmentId: EnvironmentId | null
  activeTabId: string | null
  tabs: WorkspaceTab[]
  sidebarWidth: number
  sidebarCollapsed: boolean
  responseSplit: number
  responseLayout: 'vertical' | 'horizontal'
  sidebarView: 'collections' | 'environments' | 'history'
}

/** Default UI state for a fresh workspace. */
export function defaultUiState(): WorkspaceUiState {
  return {
    activeEnvironmentId: null,
    activeTabId: null,
    tabs: [],
    sidebarWidth: 320,
    sidebarCollapsed: false,
    responseSplit: 50,
    responseLayout: 'vertical',
    sidebarView: 'collections',
  }
}

/** Full state loaded by the client at boot. */
export interface AppSnapshot {
  activeWorkspaceId: WorkspaceId
  workspaces: Workspace[]
  collections: Collection[]
  folders: Folder[]
  requests: SavedRequest[]
  environments: Environment[]
  history: HistorySummary[]
  cookies: CookieRecord[]
  settings: AppSettings
  ui: WorkspaceUiState
}

/** A collection import/export identifier. */
export interface CollectionExport {
  filename: string
  content: string
}

/** Language identifiers supported by the code snippet generator. */
export const CODE_LANGUAGES = [
  'curl',
  'http',
  'javascript-fetch',
  'javascript-axios',
  'javascript-xhr',
  'node-fetch',
  'python-requests',
  'go',
  'java-okhttp',
  'csharp-restsharp',
  'php-curl',
  'ruby',
  'swift',
  'kotlin',
] as const

export type CodeLanguage = (typeof CODE_LANGUAGES)[number]
