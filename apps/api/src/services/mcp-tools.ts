/**
 * Workspace-bound MCP tools exposed to ACP agents. Every tool validates that the target
 * collection, request, environment, history entry or cookie belongs to the selected workspace.
 */

import { z } from 'zod'
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server'
import {
  AppError,
  BadRequestError,
  HTTP_FILE_TEMPLATE,
  NotFoundError,
  collectionCreateSchema,
  collectionUpdateSchema,
  createEmptyRequest,
  environmentCreateSchema,
  environmentUpdateSchema,
  folderCreateSchema,
  folderUpdateSchema,
  newId,
  parseHttpFile,
  requestBodySchema,
  requestCreateSchema,
  requestDefinitionSchema,
  requestSettingsSchema,
  requestUpdateSchema,
  type Collection,
  type CollectionId,
  type Environment,
  type EnvironmentId,
  type FolderId,
  type KeyValueRow,
  type RequestBody,
  type RequestDefinition,
  type RequestId,
  type RequestScripts,
  type RequestSettings,
  type SavedRequest,
  type SendRequestResult,
  type VariableRow,
  type WorkspaceId,
  collectionIdSchema,
  cookieIdSchema,
  environmentIdSchema,
  folderIdSchema,
  historyIdSchema,
  requestIdSchema,
} from '@postman-studio/shared'
import type { HostConfig } from '../config.js'
import type { CollectionRepository } from '../repositories/collection-repository.js'
import type { CookieRepository } from '../repositories/cookie-repository.js'
import type { EnvironmentRepository } from '../repositories/environment-repository.js'
import type { HistoryRepository } from '../repositories/history-repository.js'
import type { WorkspaceRepository } from '../repositories/workspace-repository.js'
import type { CodegenService } from './codegen-service.js'
import type { CollectionService } from './collection-service.js'
import type { EnvironmentService } from './environment-service.js'
import type { HttpFileService } from './http-file-service.js'
import type { HttpService } from './http-service.js'
import type { RunnerService } from './runner-service.js'
import type { TransferService } from './transfer-service.js'
import type { WorkspaceService } from './workspace-service.js'

/** Dependencies available to MCP tool handlers. */
export interface McpToolDeps {
  config: HostConfig
  workspaces: WorkspaceRepository
  collections: CollectionRepository
  environments: EnvironmentRepository
  history: HistoryRepository
  cookies: CookieRepository
  collectionService: CollectionService
  environmentService: EnvironmentService
  workspaceService: WorkspaceService
  httpService: HttpService
  httpFileService: HttpFileService
  runnerService: RunnerService
  transferService: TransferService
  codegenService: CodegenService
}

// ---------------------------------------------------------------------------
// Input schemas shared by MCP tools
// ---------------------------------------------------------------------------

const rowInputSchema = z.object({
  id: z.string().min(1).optional(),
  key: z.string().default(''),
  value: z.string().default(''),
  description: z.string().default(''),
  enabled: z.boolean().default(true),
})

const formDataRowInputSchema = z.object({
  id: z.string().min(1).optional(),
  key: z.string().default(''),
  type: z.enum(['text', 'file']).default('text'),
  value: z.string().default(''),
  fileName: z.string().default(''),
  contentType: z.string().default(''),
  contentBase64: z.string().default(''),
  description: z.string().default(''),
  enabled: z.boolean().default(true),
})

const variableInputSchema = z.object({
  id: z.string().min(1).optional(),
  key: z.string().default(''),
  initialValue: z.string().optional(),
  currentValue: z.string().optional(),
  type: z.enum(['default', 'secret']).default('default'),
  enabled: z.boolean().default(true),
})

const bodyInputSchema = z.object({
  mode: z.enum(['none', 'raw', 'form-data', 'urlencoded', 'binary', 'graphql']).optional(),
  raw: z.string().optional(),
  rawLanguage: z.enum(['text', 'json', 'xml', 'html', 'javascript']).optional(),
  formData: z.array(formDataRowInputSchema).optional(),
  urlencoded: z.array(rowInputSchema).optional(),
  graphql: z.object({
    query: z.string().optional(),
    variables: z.string().optional(),
  }).optional(),
  binary: z.object({
    fileName: z.string().optional(),
    contentType: z.string().optional(),
    dataBase64: z.string().optional(),
  }).nullable().optional(),
})

const authInputSchema = z.object({
  type: z.enum(['inherit', 'none', 'bearer', 'basic', 'apikey', 'oauth2', 'oauth1', 'digest', 'hawk', 'awsv4', 'ntlm', 'edgegrid', 'asap']).default('none'),
  params: z.record(z.string(), z.string()).optional(),
})

const scriptsInputSchema = z.object({
  preRequest: z.string().optional(),
  test: z.string().optional(),
})

const settingsInputSchema = z.object({
  followRedirects: z.boolean().optional(),
  followOriginalHttpMethod: z.boolean().optional(),
  removeRefererHeaderOnRedirect: z.boolean().optional(),
  strictSSL: z.boolean().optional(),
  sendCookies: z.boolean().optional(),
  encodeUrl: z.boolean().optional(),
  maxRedirects: z.number().int().min(0).max(50).optional(),
  timeoutMs: z.number().int().min(0).max(600000).optional(),
})

const requestFieldsInputSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().optional(),
  method: z.string().optional(),
  url: z.string().optional(),
  params: z.array(rowInputSchema).optional(),
  pathVariables: z.array(rowInputSchema).optional(),
  headers: z.array(rowInputSchema).optional(),
  body: bodyInputSchema.optional(),
  auth: authInputSchema.optional(),
  scripts: scriptsInputSchema.optional(),
  settings: settingsInputSchema.optional(),
})

type RowInput = z.infer<typeof rowInputSchema>
type FormDataRowInput = z.infer<typeof formDataRowInputSchema>
type VariableInput = z.infer<typeof variableInputSchema>
type BodyInput = z.infer<typeof bodyInputSchema>
type AuthInput = z.infer<typeof authInputSchema>
type ScriptsInput = z.infer<typeof scriptsInputSchema>
type SettingsInput = z.infer<typeof settingsInputSchema>
type RequestFieldsInput = z.infer<typeof requestFieldsInputSchema>

// ---------------------------------------------------------------------------
// Normalizers
// ---------------------------------------------------------------------------

function toKeyValueRows(rows: readonly RowInput[]): KeyValueRow[] {
  return rows.map(row => ({
    id: row.id === undefined ? newId() : row.id,
    key: row.key,
    value: row.value,
    description: row.description,
    enabled: row.enabled,
  }))
}

function toFormDataRows(rows: readonly FormDataRowInput[]) {
  return rows.map(row => ({
    id: row.id === undefined ? newId() : row.id,
    key: row.key,
    type: row.type,
    value: row.value,
    fileName: row.fileName,
    contentType: row.contentType,
    contentBase64: row.contentBase64,
    description: row.description,
    enabled: row.enabled,
  }))
}

function toVariableRows(rows: readonly VariableInput[]): VariableRow[] {
  return rows.map((row) => {
    const initialValue = row.initialValue ?? row.currentValue ?? ''
    const currentValue = row.currentValue ?? row.initialValue ?? ''
    return {
      id: row.id === undefined ? newId() : row.id,
      key: row.key,
      initialValue,
      currentValue,
      type: row.type,
      enabled: row.enabled,
    }
  })
}

function toAuth(input: AuthInput) {
  return { type: input.type, params: input.params ?? {} }
}

function toScripts(input: ScriptsInput): RequestScripts {
  return { preRequest: input.preRequest ?? '', test: input.test ?? '' }
}

function applySettings(base: RequestSettings, input: SettingsInput): RequestSettings {
  return requestSettingsSchema.parse({ ...base, ...input })
}

function applyBody(base: RequestBody, input: BodyInput): RequestBody {
  const next: Record<string, unknown> = { ...base }
  if (input.mode !== undefined) next.mode = input.mode
  if (input.raw !== undefined) next.raw = input.raw
  if (input.rawLanguage !== undefined) next.rawLanguage = input.rawLanguage
  if (input.formData !== undefined) next.formData = toFormDataRows(input.formData)
  if (input.urlencoded !== undefined) next.urlencoded = toKeyValueRows(input.urlencoded)
  if (input.graphql !== undefined) {
    next.graphql = {
      query: input.graphql.query ?? base.graphql.query,
      variables: input.graphql.variables ?? base.graphql.variables,
    }
  }
  if (input.binary !== undefined) {
    next.binary = input.binary === null
      ? null
      : {
        fileName: input.binary.fileName ?? base.binary?.fileName ?? '',
        contentType: input.binary.contentType ?? base.binary?.contentType ?? 'application/octet-stream',
        dataBase64: input.binary.dataBase64 ?? base.binary?.dataBase64 ?? '',
      }
  }
  return requestBodySchema.parse(next)
}

function applyRequestFields(base: RequestDefinition, input: RequestFieldsInput): RequestDefinition {
  const next: Record<string, unknown> = { ...base }
  if (input.name !== undefined) next.name = input.name
  if (input.description !== undefined) next.description = input.description
  if (input.method !== undefined) next.method = input.method
  if (input.url !== undefined) next.url = input.url
  if (input.params !== undefined) next.params = toKeyValueRows(input.params)
  if (input.pathVariables !== undefined) next.pathVariables = toKeyValueRows(input.pathVariables)
  if (input.headers !== undefined) next.headers = toKeyValueRows(input.headers)
  if (input.body !== undefined) next.body = applyBody(base.body, input.body)
  if (input.auth !== undefined) next.auth = toAuth(input.auth)
  if (input.scripts !== undefined) next.scripts = toScripts(input.scripts)
  if (input.settings !== undefined) next.settings = applySettings(base.settings, input.settings)
  return requestDefinitionSchema.parse(next)
}

function errorText(error: unknown): string {
  if (error instanceof AppError) return error.code + ': ' + error.message
  if (error instanceof Error) return error.message
  return String(error)
}

function limitOutput(value: unknown, maxChars: number): string {
  let text: string
  try {
    text = JSON.stringify(value, null, 2)
  }
  catch (error) {
    text = String(error)
  }
  if (text.length <= maxChars) return text
  return text.slice(0, maxChars) + '\n\n[Output truncated at ' + String(maxChars) + ' characters. Configure POSTMAN_STUDIO_MCP_MAX_CHARS to raise the limit.]'
}

interface ToolContext {
  deps: McpToolDeps
  workspaceId: WorkspaceId
  sendResult(result: SendRequestResult, includeRaw: boolean): Record<string, unknown>
}

function getWorkspace(ctx: ToolContext) {
  return ctx.deps.workspaces.get(ctx.workspaceId)
}

function getCollection(ctx: ToolContext, collectionId: CollectionId): Collection {
  const collection = ctx.deps.collections.getCollection(collectionId)
  if (collection.workspaceId !== ctx.workspaceId) throw new NotFoundError('Collection', collectionId)
  return collection
}

function getFolder(ctx: ToolContext, folderId: FolderId) {
  const folder = ctx.deps.collections.getFolder(folderId)
  getCollection(ctx, folder.collectionId)
  return folder
}

function getSavedRequest(ctx: ToolContext, requestId: RequestId): SavedRequest {
  const request = ctx.deps.collections.getRequest(requestId)
  getCollection(ctx, request.collectionId)
  return request
}

function getEnvironment(ctx: ToolContext, environmentId: EnvironmentId): Environment {
  const environment = ctx.deps.environments.get(environmentId)
  if (environment.workspaceId !== ctx.workspaceId) throw new NotFoundError('Environment', environmentId)
  return environment
}

function resolveEnvironmentId(ctx: ToolContext, input: EnvironmentId | null | undefined): EnvironmentId | null {
  if (input === undefined) return ctx.deps.workspaceService.uiState(ctx.workspaceId).activeEnvironmentId
  if (input === null) return null
  const environment = getEnvironment(ctx, input)
  if (environment.kind === 'global') throw new BadRequestError('Select an environment, not Globals')
  return environment.id
}

function summarizeBody(response: SendRequestResult, includeRaw: boolean): Record<string, unknown> {
  const data = response.response
  const result: Record<string, unknown> = {
    historyId: response.historyId,
    executedAt: data.executedAt,
    status: data.status,
    statusText: data.statusText,
    durationMs: data.durationMs,
    sizeBytes: data.sizeBytes,
    bodyEncoding: data.bodyEncoding,
    truncated: data.truncated,
    error: data.error,
    scriptError: data.scriptError,
    request: data.request,
    headers: data.headers,
    cookies: data.cookies,
    redirects: data.redirects,
    testResults: data.testResults,
    consoleLogs: data.consoleLogs,
    variablesChanged: data.variablesChanged,
    body: data.body,
  }
  if (includeRaw) {
    result.rawRequest = data.rawRequest
    result.rawResponse = data.rawResponse
  }
  return result
}

function folderInCollection(ctx: ToolContext, folderId: FolderId, collectionId: CollectionId) {
  const folder = getFolder(ctx, folderId)
  if (folder.collectionId !== collectionId) throw new BadRequestError('Folder does not belong to the collection')
  return folder
}

/**
 * Register every workspace tool on one MCP server instance.
 * @param server - Fresh MCP server for one request.
 * @param deps - Host services and repositories.
 * @param workspaceId - Workspace bound to this MCP endpoint.
 */
export function registerWorkspaceTools(server: McpServer, deps: McpToolDeps, workspaceId: WorkspaceId): void {
  const ctx: ToolContext = {
    deps,
    workspaceId,
    sendResult: (result, includeRaw) => summarizeBody(result, includeRaw),
  }
  const maxChars = deps.config.mcpMaxResponseChars

  const add = <S extends z.ZodObject>(
    name: string,
    description: string,
    inputSchema: S,
    handler: (args: z.infer<S>) => unknown,
  ): void => {
    const schema = z.object(inputSchema.shape)
    server.registerTool(name, { description, inputSchema: schema }, async (args): Promise<CallToolResult> => {
      try {
        const value = await Promise.resolve(handler(inputSchema.parse(args)))
        return { content: [{ type: 'text', text: limitOutput(value, maxChars) }] }
      }
      catch (error) {
        return { content: [{ type: 'text', text: 'Error: ' + errorText(error) }], isError: true }
      }
    })
  }

  add('get_workspace_overview', 'Describe the current Postman Studio workspace: collections, folder/request counts, environments, active environment, cookies and recent history. Use this first.', z.object({}), () => {
    const workspace = getWorkspace(ctx)
    const collections = deps.collectionService.list(workspaceId)
    const requests = deps.collections.listRequestsByWorkspace(workspaceId)
    const folders = deps.collections.listFoldersByWorkspace(workspaceId)
    const environments = deps.environmentService.list(workspaceId)
    const history = deps.history.listSummaries(workspaceId, 20)
    const cookies = deps.cookies.list(workspaceId)
    const ui = deps.workspaceService.uiState(workspaceId)
    return {
      workspace,
      activeEnvironmentId: ui.activeEnvironmentId,
      collections: collections.map(collection => ({
        id: collection.id,
        name: collection.name,
        kind: collection.kind,
        description: collection.description,
        requestCount: requests.filter(request => request.collectionId === collection.id).length,
        folderCount: folders.filter(folder => folder.collectionId === collection.id).length,
      })),
      requestCount: requests.length,
      folderCount: folders.length,
      environments: environments.map(environment => ({
        id: environment.id,
        name: environment.name,
        kind: environment.kind,
        variableCount: environment.variables.length,
      })),
      historyCount: history.length,
      recentHistory: history.slice(0, 5).map(item => ({
        id: item.id,
        name: item.name,
        method: item.method,
        url: item.url,
        status: item.status,
        sentAt: item.sentAt,
      })),
      cookieCount: cookies.length,
      acpWorkspaceCwd: deps.config.acpCwd,
    }
  })

  add('list_collections', 'List collections in the current workspace with their ids, names, kinds (folder or http) and descriptions.', z.object({}), () => {
    const requests = deps.collections.listRequestsByWorkspace(workspaceId)
    return deps.collectionService.list(workspaceId).map(collection => ({
      id: collection.id,
      name: collection.name,
      kind: collection.kind,
      description: collection.description,
      requestCount: requests.filter(request => request.collectionId === collection.id).length,
      updatedAt: collection.updatedAt,
    }))
  })

  add('get_collection', 'Get one collection with full definition, its folders and requests (or HTTP file text content).', z.object({ collectionId: collectionIdSchema }), (args) => {
    const collection = getCollection(ctx, args.collectionId)
    return {
      collection,
      folders: deps.collections.listFolders(collection.id),
      requests: deps.collections.listRequestsByCollection(collection.id),
    }
  })

  add('create_collection', 'Create a folder collection (default) or an HTTP text-file collection (kind: "http"; content defaults to the sample HTTP template).', z.object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(20000).default(''),
    kind: z.enum(['folder', 'http']).default('folder'),
    content: z.string().max(2_000_000).optional(),
    auth: authInputSchema.optional(),
    variables: z.array(variableInputSchema).default([]),
    scripts: scriptsInputSchema.optional(),
  }), (args) => {
    const kind = args.kind
    const content = kind === 'http' ? (args.content ?? HTTP_FILE_TEMPLATE) : ''
    const input = collectionCreateSchema.parse({
      workspaceId,
      name: args.name,
      description: args.description,
      kind,
      content,
      ...(args.auth === undefined ? {} : { auth: toAuth(args.auth) }),
      variables: toVariableRows(args.variables),
      ...(args.scripts === undefined ? {} : { scripts: toScripts(args.scripts) }),
    })
    return deps.collectionService.create(input)
  })

  add('update_collection', 'Update a collection name, description, auth, variables, scripts, or (for HTTP file collections) text content.', z.object({
    collectionId: collectionIdSchema,
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(20000).optional(),
    content: z.string().max(2_000_000).optional(),
    auth: authInputSchema.optional(),
    variables: z.array(variableInputSchema).optional(),
    scripts: scriptsInputSchema.optional(),
  }), (args) => {
    getCollection(ctx, args.collectionId)
    const patch: Record<string, unknown> = {}
    if (args.name !== undefined) patch.name = args.name
    if (args.description !== undefined) patch.description = args.description
    if (args.content !== undefined) patch.content = args.content
    if (args.auth !== undefined) patch.auth = toAuth(args.auth)
    if (args.variables !== undefined) patch.variables = toVariableRows(args.variables)
    if (args.scripts !== undefined) patch.scripts = toScripts(args.scripts)
    return deps.collectionService.update(args.collectionId, collectionUpdateSchema.parse(patch))
  })

  add('delete_collection', 'Delete a collection in the current workspace and all folders/requests it contains.', z.object({ collectionId: collectionIdSchema }), (args) => {
    getCollection(ctx, args.collectionId)
    deps.collectionService.delete(args.collectionId)
    return { deleted: true, collectionId: args.collectionId }
  })

  add('duplicate_collection', 'Duplicate a collection and its folders/requests or HTTP file content.', z.object({ collectionId: collectionIdSchema }), (args) => {
    getCollection(ctx, args.collectionId)
    return deps.collectionService.duplicate(args.collectionId)
  })

  add('list_folders', 'List folders in the current workspace, optionally filtered to one collection.', z.object({ collectionId: collectionIdSchema.optional() }), (args) => {
    if (args.collectionId !== undefined) {
      getCollection(ctx, args.collectionId)
      return deps.collections.listFolders(args.collectionId)
    }
    return deps.collections.listFoldersByWorkspace(workspaceId)
  })

  add('create_folder', 'Create a folder inside a folder collection.', z.object({
    collectionId: collectionIdSchema,
    parentFolderId: folderIdSchema.nullable().default(null),
    name: z.string().trim().min(1).max(200),
    description: z.string().max(20000).default(''),
  }), (args) => {
    getCollection(ctx, args.collectionId)
    if (args.parentFolderId !== null) folderInCollection(ctx, args.parentFolderId, args.collectionId)
    return deps.collectionService.createFolder(folderCreateSchema.parse({
      collectionId: args.collectionId,
      parentFolderId: args.parentFolderId,
      name: args.name,
      description: args.description,
    }))
  })

  add('update_folder', 'Rename, describe or move a folder (parentFolderId: null moves to the collection root).', z.object({
    folderId: folderIdSchema,
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(20000).optional(),
    parentFolderId: folderIdSchema.nullable().optional(),
  }), (args) => {
    const folder = getFolder(ctx, args.folderId)
    if (args.parentFolderId !== undefined && args.parentFolderId !== null) {
      folderInCollection(ctx, args.parentFolderId, folder.collectionId)
    }
    return deps.collectionService.updateFolder(args.folderId, folderUpdateSchema.parse({
      ...(args.name === undefined ? {} : { name: args.name }),
      ...(args.description === undefined ? {} : { description: args.description }),
      ...(args.parentFolderId === undefined ? {} : { parentFolderId: args.parentFolderId }),
    }))
  })

  add('delete_folder', 'Delete a folder and every nested folder and request inside it.', z.object({ folderId: folderIdSchema }), (args) => {
    getFolder(ctx, args.folderId)
    deps.collectionService.deleteFolder(args.folderId)
    return { deleted: true, folderId: args.folderId }
  })

  add('list_requests', 'List saved requests in the current workspace, optionally filtered by collection, folder (null for collection root) or search text.', z.object({
    collectionId: collectionIdSchema.optional(),
    folderId: folderIdSchema.nullable().optional(),
    search: z.string().optional(),
  }), (args) => {
    if (args.collectionId !== undefined) getCollection(ctx, args.collectionId)
    if (args.folderId !== undefined && args.folderId !== null) getFolder(ctx, args.folderId)
    const needle = args.search?.trim().toLowerCase() ?? ''
    return deps.collections.listRequestsByWorkspace(workspaceId).filter((request) => {
      if (args.collectionId !== undefined && request.collectionId !== args.collectionId) return false
      if (args.folderId !== undefined && request.folderId !== args.folderId) return false
      if (needle === '') return true
      if (request.name.toLowerCase().includes(needle)) return true
      if (request.url.toLowerCase().includes(needle)) return true
      return request.method.toLowerCase().includes(needle)
    })
  })

  add('get_request', 'Get one saved request definition by id.', z.object({ requestId: requestIdSchema }), args => getSavedRequest(ctx, args.requestId))

  add('create_request', 'Create a saved request in a folder collection. Provide method, URL, headers, body and other request fields.', requestFieldsInputSchema.extend({
    collectionId: collectionIdSchema,
    folderId: folderIdSchema.nullable().default(null),
  }), (args) => {
    getCollection(ctx, args.collectionId)
    if (args.folderId !== null) folderInCollection(ctx, args.folderId, args.collectionId)
    const base = createEmptyRequest(args.name ?? 'Untitled Request')
    const definition = applyRequestFields(base, args)
    return deps.collectionService.createRequest(requestCreateSchema.parse({
      ...definition,
      collectionId: args.collectionId,
      folderId: args.folderId,
    }))
  })

  add('update_request', 'Update one saved request. Only supplied fields change; folderId moves the request (null for collection root).', requestFieldsInputSchema.extend({
    requestId: requestIdSchema,
    folderId: folderIdSchema.nullable().optional(),
  }), (args) => {
    const current = getSavedRequest(ctx, args.requestId)
    if (args.folderId !== undefined && args.folderId !== null) folderInCollection(ctx, args.folderId, current.collectionId)
    const base = requestDefinitionSchema.parse(current)
    const definition = applyRequestFields(base, args)
    return deps.collectionService.updateRequest(args.requestId, requestUpdateSchema.parse({
      definition,
      ...(args.folderId === undefined ? {} : { folderId: args.folderId }),
    }))
  })

  add('delete_request', 'Delete one saved request by id.', z.object({ requestId: requestIdSchema }), (args) => {
    getSavedRequest(ctx, args.requestId)
    deps.collectionService.deleteRequest(args.requestId)
    return { deleted: true, requestId: args.requestId }
  })

  add('list_environments', 'List environments and Globals variables in the current workspace.', z.object({}), () => deps.environmentService.list(workspaceId))

  add('get_environment', 'Get one environment or Globals variable table.', z.object({ environmentId: environmentIdSchema }), args => getEnvironment(ctx, args.environmentId))

  add('create_environment', 'Create an environment with variables in the current workspace.', z.object({
    name: z.string().trim().min(1).max(200),
    variables: z.array(variableInputSchema).default([]),
  }), args => deps.environmentService.create(environmentCreateSchema.parse({
    workspaceId,
    name: args.name,
    variables: toVariableRows(args.variables),
  })))

  add('update_environment', 'Update an environment name and/or replace its variables. Use currentValue or initialValue for values; secret type masks the value in the UI.', z.object({
    environmentId: environmentIdSchema,
    name: z.string().trim().min(1).max(200).optional(),
    variables: z.array(variableInputSchema).optional(),
  }), (args) => {
    getEnvironment(ctx, args.environmentId)
    const patch: Record<string, unknown> = {}
    if (args.name !== undefined) patch.name = args.name
    if (args.variables !== undefined) patch.variables = toVariableRows(args.variables)
    return deps.environmentService.update(args.environmentId, environmentUpdateSchema.parse(patch))
  })

  add('delete_environment', 'Delete an environment from the current workspace. Globals cannot be deleted.', z.object({ environmentId: environmentIdSchema }), (args) => {
    getEnvironment(ctx, args.environmentId)
    deps.environmentService.delete(args.environmentId)
    return { deleted: true, environmentId: args.environmentId }
  })

  add('set_active_environment', 'Set or clear the active environment for the current workspace.', z.object({ environmentId: environmentIdSchema.nullable() }), (args) => {
    if (args.environmentId !== null) {
      const environment = getEnvironment(ctx, args.environmentId)
      if (environment.kind === 'global') throw new BadRequestError('Globals cannot be the active environment')
    }
    const ui = deps.workspaceService.uiState(workspaceId)
    deps.workspaceService.saveUiState(workspaceId, { ...ui, activeEnvironmentId: args.environmentId })
    return { workspaceId, activeEnvironmentId: args.environmentId }
  })

  add('send_request', 'Send a saved request by requestId, or an ad-hoc request definition. Resolves variables/environment/auth/cookies through the host, persists history, and returns response status, headers, body and tests.', z.object({
    requestId: requestIdSchema.optional(),
    request: requestFieldsInputSchema.optional(),
    collectionId: collectionIdSchema.optional(),
    environmentId: environmentIdSchema.nullable().optional(),
    includeRaw: z.boolean().default(false),
  }), async (args) => {
    if (args.requestId === undefined && args.request === undefined) {
      throw new BadRequestError('Provide requestId or request')
    }
    let request: RequestDefinition
    let collectionId: CollectionId | null = null
    let requestId: RequestId | null = null
    if (args.requestId !== undefined) {
      const saved = getSavedRequest(ctx, args.requestId)
      request = requestDefinitionSchema.parse(saved)
      collectionId = saved.collectionId
      requestId = saved.id
    }
    else {
      request = applyRequestFields(createEmptyRequest(args.request?.name ?? 'Untitled Request'), args.request ?? {})
      if (args.collectionId !== undefined) {
        const collection = getCollection(ctx, args.collectionId)
        if (collection.kind !== 'folder') throw new BadRequestError('Use send_http_file_request for HTTP file collections')
        collectionId = collection.id
      }
    }
    const environmentId = resolveEnvironmentId(ctx, args.environmentId)
    const result = await deps.httpService.sendRequest({ workspaceId, request, collectionId, environmentId, requestId })
    return ctx.sendResult(result, args.includeRaw)
  })

  add('run_collection', 'Run a folder collection with optional iterations, data rows and selected requestIds. Returns per-request results and summary counts.', z.object({
    collectionId: collectionIdSchema,
    environmentId: environmentIdSchema.nullable().optional(),
    requestIds: z.array(z.string().min(1)).nullable().default(null),
    iterations: z.number().int().min(1).max(1000).default(1),
    delayMs: z.number().int().min(0).max(60000).default(0),
    dataRows: z.array(z.record(z.string(), z.string())).default([]),
    stopOnError: z.boolean().default(false),
  }), async (args) => {
    const collection = getCollection(ctx, args.collectionId)
    if (collection.kind !== 'folder') throw new BadRequestError('Only folder collections can be run as a collection')
    const environmentId = resolveEnvironmentId(ctx, args.environmentId)
    return deps.runnerService.run({
      workspaceId,
      collectionId: collection.id,
      environmentId,
      requestIds: args.requestIds,
      iterations: args.iterations,
      delayMs: args.delayMs,
      dataRows: args.dataRows,
      stopOnError: args.stopOnError,
      saveResponses: false,
    })
  })

  add('get_http_file', 'Read and parse an HTTP file collection: static and response variables, requests with line ranges, headers, bodies and parser diagnostics.', z.object({ collectionId: collectionIdSchema }), (args) => {
    const collection = getCollection(ctx, args.collectionId)
    if (collection.kind !== 'http') throw new BadRequestError('Collection is not an HTTP file collection')
    return {
      collectionId: collection.id,
      name: collection.name,
      content: collection.content,
      ...parseHttpFile(collection.content),
    }
  })

  add('update_http_file', 'Replace the full text content of an HTTP file collection. Parses immediately and returns parser diagnostics and request count.', z.object({
    collectionId: collectionIdSchema,
    content: z.string().max(2_000_000),
  }), (args) => {
    const collection = getCollection(ctx, args.collectionId)
    if (collection.kind !== 'http') throw new BadRequestError('Collection is not an HTTP file collection')
    const parsed = parseHttpFile(args.content)
    const updated = deps.collectionService.update(collection.id, collectionUpdateSchema.parse({ content: args.content }))
    return {
      collection: updated,
      requestCount: parsed.requests.length,
      variables: parsed.variables,
      errors: parsed.errors,
    }
  })

  add('send_http_file_request', 'Execute one request (0-based requestIndex) parsed from an HTTP file collection using the host HTTP runtime. Responses are captured by request name (# @name) or 1-based resN alias so later requests can resolve @var = #res1.data.token; run upstream requests first. Optionally pass unsaved content to parse instead of stored content.', z.object({
    collectionId: collectionIdSchema,
    requestIndex: z.number().int().min(0),
    environmentId: environmentIdSchema.nullable().optional(),
    content: z.string().max(2_000_000).optional(),
    includeRaw: z.boolean().default(false),
  }), async (args) => {
    const collection = getCollection(ctx, args.collectionId)
    if (collection.kind !== 'http') throw new BadRequestError('Collection is not an HTTP file collection')
    const environmentId = resolveEnvironmentId(ctx, args.environmentId)
    const result = await deps.httpFileService.send({
      workspaceId,
      collectionId: collection.id,
      requestIndex: args.requestIndex,
      environmentId,
      ...(args.content === undefined ? {} : { content: args.content }),
    })
    return ctx.sendResult(result, args.includeRaw)
  })

  add('list_history', 'List recent request history summaries in the current workspace, newest first.', z.object({
    limit: z.number().int().min(1).max(200).default(30),
  }), args => deps.history.listSummaries(workspaceId, args.limit))

  add('get_history_entry', 'Get the full stored request, response, headers, body and tests for one history entry.', z.object({ historyId: historyIdSchema }), (args) => {
    const record = deps.history.get(args.historyId)
    if (record.workspaceId !== workspaceId) throw new NotFoundError('History entry', args.historyId)
    return record
  })

  add('delete_history_entry', 'Delete one history entry from the current workspace.', z.object({ historyId: historyIdSchema }), (args) => {
    const record = deps.history.get(args.historyId)
    if (record.workspaceId !== workspaceId) throw new NotFoundError('History entry', args.historyId)
    deps.history.delete(args.historyId)
    return { deleted: true, historyId: args.historyId }
  })

  add('clear_history', 'Clear all request history in the current workspace.', z.object({}), () => {
    deps.history.clear(workspaceId)
    return { cleared: true, workspaceId }
  })

  add('list_cookies', 'List cookies in the current workspace cookie jar.', z.object({}), () => deps.cookies.list(workspaceId))

  add('delete_cookie', 'Delete one cookie from the current workspace cookie jar.', z.object({ cookieId: cookieIdSchema }), (args) => {
    const cookie = deps.cookies.list(workspaceId).find(item => item.id === args.cookieId)
    if (cookie === undefined) throw new NotFoundError('Cookie', args.cookieId)
    deps.cookies.delete(args.cookieId)
    return { deleted: true, cookieId: args.cookieId }
  })

  add('clear_cookies', 'Clear the cookie jar for the current workspace.', z.object({}), () => {
    deps.cookies.clear(workspaceId)
    return { cleared: true, workspaceId }
  })

  add('export_collection', 'Export a folder collection in Postman Collection v2.1 JSON format.', z.object({ collectionId: collectionIdSchema }), (args) => {
    getCollection(ctx, args.collectionId)
    return deps.transferService.exportCollection(args.collectionId)
  })

  add('export_environment', 'Export an environment as Postman environment JSON.', z.object({ environmentId: environmentIdSchema }), (args) => {
    getEnvironment(ctx, args.environmentId)
    return deps.transferService.exportEnvironment(args.environmentId)
  })

  add('import_collection', 'Import a Postman Collection v2.1 JSON document into the current workspace.', z.object({
    content: z.string().min(1).max(20_000_000),
  }), args => deps.transferService.importCollection({ workspaceId, content: args.content }))

  add('import_environment', 'Import a Postman environment JSON document into the current workspace.', z.object({
    content: z.string().min(1).max(5_000_000),
  }), args => deps.transferService.importEnvironment({ workspaceId, content: args.content }))

  add('generate_code', 'Generate a request code snippet for a saved or ad-hoc request in a supported language (curl, http, javascript-fetch, axios, xhr, node-fetch, python-requests, go, java-okhttp, csharp-restsharp, php-curl, ruby, swift, kotlin).', z.object({
    requestId: requestIdSchema.optional(),
    request: requestFieldsInputSchema.optional(),
    language: z.string().min(1),
    collectionId: collectionIdSchema.optional(),
    environmentId: environmentIdSchema.nullable().optional(),
  }), (args) => {
    if (args.requestId === undefined && args.request === undefined) {
      throw new BadRequestError('Provide requestId or request')
    }
    let request: RequestDefinition
    let collectionId: CollectionId | null = null
    if (args.requestId !== undefined) {
      const saved = getSavedRequest(ctx, args.requestId)
      request = requestDefinitionSchema.parse(saved)
      collectionId = saved.collectionId
    }
    else {
      request = applyRequestFields(createEmptyRequest(args.request?.name ?? 'Untitled Request'), args.request ?? {})
      if (args.collectionId !== undefined) collectionId = getCollection(ctx, args.collectionId).id
    }
    const environmentId = resolveEnvironmentId(ctx, args.environmentId)
    return deps.codegenService.generate({ workspaceId, request, collectionId, environmentId, language: args.language })
  })
}
