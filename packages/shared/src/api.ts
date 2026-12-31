/**
 * HTTP API request and response contracts for the Postman Studio host.
 *
 * Route handlers parse request bodies with these schemas; the browser client imports the inferred
 * types so a contract change updates both sides together.
 */

import { z } from 'zod'
import {
  appSettingsSchema,
  authConfigSchema,
  collectionIdSchema,
  environmentIdSchema,
  folderIdSchema,
  requestDefinitionSchema,
  requestIdSchema,
  requestScriptsSchema,
  variableRowSchema,
  workspaceIdSchema,
  type AppSettings,
  type AuthConfig,
  type HttpMethod,
  type HttpResponseData,
  type RequestDefinition,
  type RequestScripts,
  type TestResult,
  type VariableRow,
  type WorkspaceUiState,
  type RequestTabState,
  type ViewTabState,
} from './model.js'
import type { CollectionId, EnvironmentId, FolderId, HistoryId, RequestId } from './brand.js'
import type { Workspace, Collection, Folder, SavedRequest, Environment, HistoryRecord, HistorySummary, CookieRecord, WorkspaceTab, HttpFileTabState, AppSnapshot } from './model.js'

/** Uniform response envelope for every JSON endpoint. */
export type ApiEnvelope<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } }

/** Create workspace payload. */
export const workspaceCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).default(''),
})
export type WorkspaceCreateInput = z.infer<typeof workspaceCreateSchema>

/** Update workspace payload. */
export const workspaceUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(2000).optional(),
})
export type WorkspaceUpdateInput = z.infer<typeof workspaceUpdateSchema>

/** Create collection payload. */
export const collectionCreateSchema = z.object({
  workspaceId: workspaceIdSchema,
  name: z.string().trim().min(1).max(200),
  description: z.string().max(20000).default(''),
  auth: authConfigSchema.optional(),
  variables: z.array(variableRowSchema).default([]),
  scripts: requestScriptsSchema.optional(),
})
export type CollectionCreateInput = z.infer<typeof collectionCreateSchema>

/** Update collection payload. */
export const collectionUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(20000).optional(),
  auth: authConfigSchema.optional(),
  variables: z.array(variableRowSchema).optional(),
  scripts: requestScriptsSchema.optional(),
})
export type CollectionUpdateInput = z.infer<typeof collectionUpdateSchema>

/** Create folder payload. */
export const folderCreateSchema = z.object({
  collectionId: collectionIdSchema,
  parentFolderId: folderIdSchema.nullable().default(null),
  name: z.string().trim().min(1).max(200),
  description: z.string().max(20000).default(''),
})
export type FolderCreateInput = z.infer<typeof folderCreateSchema>

/** Update or move a folder payload. */
export const folderUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(20000).optional(),
  parentFolderId: folderIdSchema.nullable().optional(),
})
export type FolderUpdateInput = z.infer<typeof folderUpdateSchema>

/** Create request payload: a request definition placed in a collection/folder. */
export const requestCreateSchema = requestDefinitionSchema.extend({
  collectionId: collectionIdSchema,
  folderId: folderIdSchema.nullable().default(null),
  sortOrder: z.number().int().min(0).optional(),
  kind: z.enum(['request', 'http']).default('request'),
  content: z.string().max(2_000_000).default(''),
})
export type RequestCreateInput = z.infer<typeof requestCreateSchema>

/** Update request payload: full definition plus optional placement. */
export const requestUpdateSchema = z.object({
  definition: requestDefinitionSchema,
  folderId: folderIdSchema.nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
  content: z.string().max(2_000_000).optional(),
})
export type RequestUpdateInput = z.infer<typeof requestUpdateSchema>

/** Move one request (or HTTP file) to a collection/folder, optionally before or after a sibling request. */
export const requestMoveSchema = z.object({
  collectionId: collectionIdSchema,
  folderId: folderIdSchema.nullable().default(null),
  beforeRequestId: requestIdSchema.nullable().optional(),
  afterRequestId: requestIdSchema.nullable().optional(),
}).refine(input => (input.beforeRequestId ?? null) === null || (input.afterRequestId ?? null) === null, {
  message: 'beforeRequestId 与 afterRequestId 只能指定一个',
})
export type RequestMoveInput = z.infer<typeof requestMoveSchema>

/** Create environment payload. */
export const environmentCreateSchema = z.object({
  workspaceId: workspaceIdSchema,
  name: z.string().trim().min(1).max(200),
  variables: z.array(variableRowSchema).default([]),
})
export type EnvironmentCreateInput = z.infer<typeof environmentCreateSchema>

/** Update environment payload. */
export const environmentUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  variables: z.array(variableRowSchema).optional(),
})
export type EnvironmentUpdateInput = z.infer<typeof environmentUpdateSchema>

/** Host settings payload. */
export const settingsUpdateSchema = appSettingsSchema.partial()
export type SettingsUpdateInput = z.infer<typeof settingsUpdateSchema>

/** Request tab schema used inside saved UI state. */
export const requestTabStateSchema: z.ZodType<RequestTabState> = z.object({
  id: z.string().min(1),
  kind: z.literal('request'),
  title: z.string(),
  requestId: z.string().min(1).transform(value => value as RequestId).nullable(),
  collectionId: z.string().min(1).transform(value => value as CollectionId).nullable(),
  folderId: z.string().min(1).transform(value => value as FolderId).nullable(),
  draft: requestDefinitionSchema,
  dirty: z.boolean(),
})

/** Non-request tab schema used inside saved UI state. */
export const viewTabStateSchema: z.ZodType<ViewTabState> = z.object({
  id: z.string().min(1),
  kind: z.enum(['home', 'collection', 'environment', 'runner', 'settings']),
  title: z.string(),
  collectionId: z.string().min(1).transform(value => value as CollectionId).nullable(),
  environmentId: z.string().min(1).transform(value => value as EnvironmentId).nullable(),
})

/** HTTP-file collection tab schema used inside saved UI state. */
export const httpFileTabStateSchema: z.ZodType<HttpFileTabState> = z.object({
  id: z.string().min(1),
  kind: z.literal('httpFile'),
  title: z.string(),
  requestId: z.string().min(1).transform(value => value as RequestId).nullable().default(null),
  collectionId: z.string().min(1).transform(value => value as CollectionId),
  draft: z.string(),
  dirty: z.boolean(),
})

/** Saved UI state schema. */
export const workspaceUiStateSchema: z.ZodType<WorkspaceUiState> = z.object({
  activeEnvironmentId: z.string().min(1).transform(value => value as EnvironmentId).nullable(),
  activeTabId: z.string().nullable(),
  tabs: z.array(z.union([requestTabStateSchema, viewTabStateSchema, httpFileTabStateSchema])),
  sidebarWidth: z.number().min(180).max(800),
  sidebarCollapsed: z.boolean().default(false),
  responseSplit: z.number().min(10).max(90),
  responseLayout: z.enum(['vertical', 'horizontal']),
  sidebarView: z.enum(['collections', 'environments', 'history']),
})

/** Send-request payload. */
export const sendRequestSchema = z.object({
  workspaceId: workspaceIdSchema,
  request: requestDefinitionSchema,
  collectionId: collectionIdSchema.nullable().default(null),
  environmentId: environmentIdSchema.nullable().default(null),
  requestId: z.string().min(1).transform(value => value as RequestId).nullable().default(null),
  localVariables: z.record(z.string(), z.string()).optional(),
})
export type SendRequestInput = z.infer<typeof sendRequestSchema>

/** Send one request parsed from an HTTP-file request. */
export const httpFileSendSchema = z.object({
  workspaceId: workspaceIdSchema,
  requestId: z.string().min(1).transform(value => value as RequestId),
  requestIndex: z.number().int().min(0),
  environmentId: environmentIdSchema.nullable().default(null),
  content: z.string().max(2_000_000).optional(),
})
export type HttpFileSendInput = z.infer<typeof httpFileSendSchema>

/** Send-request response. */
export interface SendRequestResult {
  response: HttpResponseData
  historyId: HistoryId | null
}

/** Code snippet request payload. */
export const codegenSchema = z.object({
  workspaceId: workspaceIdSchema,
  request: requestDefinitionSchema,
  collectionId: collectionIdSchema.nullable().default(null),
  environmentId: environmentIdSchema.nullable().default(null),
  language: z.string().min(1),
})
export type CodegenInput = z.infer<typeof codegenSchema>

/** ACP assistant request carrying a workspace id. */
export const acpWorkspaceRequestSchema = z.object({
  workspaceId: workspaceIdSchema,
})

/** Send one prompt to the ACP assistant bound to a workspace. */
export const acpSendSchema = z.object({
  workspaceId: workspaceIdSchema,
  text: z.string().trim().min(1).max(20000),
})
export type AcpSendInput = z.infer<typeof acpSendSchema>

/** Change one advertised ACP session configuration option for a workspace. */
export const acpConfigSchema = z.object({
  workspaceId: workspaceIdSchema,
  configId: z.string().trim().min(1).max(128),
  value: z.union([z.string().max(2048), z.boolean()]),
})
export type AcpConfigInput = z.infer<typeof acpConfigSchema>

/** Parsed cURL import request. */
export const curlImportSchema = z.object({
  text: z.string().trim().min(1).max(200000),
})
export type CurlImportInput = z.infer<typeof curlImportSchema>

/** Collection import request. */
export const collectionImportSchema = z.object({
  workspaceId: workspaceIdSchema,
  content: z.string().trim().min(1).max(20_000_000),
})
export type CollectionImportInput = z.infer<typeof collectionImportSchema>

/** Environment import request. */
export const environmentImportSchema = z.object({
  workspaceId: workspaceIdSchema,
  content: z.string().trim().min(1).max(5_000_000),
})
export type EnvironmentImportInput = z.infer<typeof environmentImportSchema>

/** History clear payload. */
export const historyClearSchema = z.object({ workspaceId: workspaceIdSchema })
export type HistoryClearInput = z.infer<typeof historyClearSchema>

/** Cookie clear payload. */
export const cookieClearSchema = z.object({ workspaceId: workspaceIdSchema })
export type CookieClearInput = z.infer<typeof cookieClearSchema>

/** Runner request payload. */
export const runnerInputSchema = z.object({
  workspaceId: workspaceIdSchema,
  collectionId: collectionIdSchema,
  environmentId: environmentIdSchema.nullable().default(null),
  requestIds: z.array(z.string().min(1)).nullable().default(null),
  iterations: z.number().int().min(1).max(1000).default(1),
  delayMs: z.number().int().min(0).max(60000).default(0),
  dataRows: z.array(z.record(z.string(), z.string())).default([]),
  stopOnError: z.boolean().default(false),
  saveResponses: z.boolean().default(false),
})
export type RunnerInput = z.infer<typeof runnerInputSchema>

/** One request result inside a collection run. */
export interface RunnerRequestResult {
  iteration: number
  requestId: RequestId | null
  name: string
  method: string
  url: string
  status: number | null
  durationMs: number
  sizeBytes: number
  error: string | null
  tests: TestResult[]
  skipped: boolean
}

/** Summary of a collection run. */
export interface RunnerResult {
  runId: string
  startedAt: string
  durationMs: number
  iterations: number
  results: RunnerRequestResult[]
  stopped: boolean
  summary: {
    total: number
    passed: number
    failed: number
    errors: number
  }
}

/** Import result for a collection import. */
export interface CollectionImportResult {
  collectionId: CollectionId
  name: string
  requestCount: number
  folderCount: number
}

/** Export payload for collections and environments. */
export interface TextExport {
  filename: string
  content: string
}

/** Code snippet response. */
export interface CodegenResult {
  language: string
  code: string
}

/** Curl import response. */
export interface CurlImportResult {
  request: RequestDefinition
}

/** Host health report. */
export interface HealthReport {
  status: 'ok'
  version: string
  databasePath: string
  uptimeSeconds: number
}

/** Request body parse helper used by both host and tests. */
export function isApiEnvelope(value: unknown): value is ApiEnvelope<unknown> {
  if (typeof value !== 'object' || value === null) return false
  if (!('ok' in value)) return false
  const ok = value.ok
  if (ok === true) return 'data' in value
  if (ok === false) {
    if (!('error' in value)) return false
    const error = value.error
    return typeof error === 'object' && error !== null && 'code' in error && 'message' in error
  }
  return false
}

/** Re-exported entities for API consumers. */
export type {
  AppSettings,
  AppSnapshot,
  AuthConfig,
  Collection,
  CookieRecord,
  Environment,
  Folder,
  HistoryRecord,
  HistorySummary,
  HttpMethod,
  RequestScripts,
  SavedRequest,
  VariableRow,
  Workspace,
  WorkspaceTab,
  WorkspaceUiState,
}
