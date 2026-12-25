/**
 * Postman v2.1 collection and environment import/export.
 */

import { z } from 'zod'
import {
  AUTH_TYPES,
  BadRequestError,
  ImportError,
  RAW_LANGUAGES,
  authConfigSchema,
  keyValueRowSchema,
  newId,
  requestDefinitionSchema,
  type AuthConfig,
  type AuthType,
  type CollectionId,
  type CollectionImportInput,
  type CollectionImportResult,
  type Environment,
  type EnvironmentId,
  type EnvironmentImportInput,
  type KeyValueRow,
  type RawLanguage,
  type RequestBody,
  type RequestDefinition,
  type TextExport,
  type VariableRow,
} from '@postman-studio/shared'
import type { CollectionRepository } from '../repositories/collection-repository.js'
import type { EnvironmentRepository } from '../repositories/environment-repository.js'
import type { CollectionService } from './collection-service.js'
import type { EnvironmentService } from './environment-service.js'

/** Fallback request name used when imported content has no name. */
const FALLBACK_REQUEST_NAME = 'Imported Request'

/** Build a key/value row from imported data. */
function makeRow(input: { key?: string; value?: string; description?: string; enabled?: boolean }): KeyValueRow {
  return keyValueRowSchema.parse({
    id: newId(),
    key: input.key ?? '',
    value: input.value ?? '',
    description: input.description ?? '',
    enabled: input.enabled ?? true,
  })
}

/** Read a string property from an unknown object. */
function readString(value: unknown, key: string): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const entry = Object.entries(value).find(([name]) => name === key)
  return typeof entry?.[1] === 'string' ? entry[1] : undefined
}

/** Read an array property from an unknown object. */
function readArray(value: unknown, key: string): unknown[] | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const entry = Object.entries(value).find(([name]) => name === key)
  return Array.isArray(entry?.[1]) ? entry[1] : undefined
}

/** Read a record property from an unknown object. */
function readRecord(value: unknown, key: string): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const entry = Object.entries(value).find(([name]) => name === key)
  if (typeof entry?.[1] === 'object' && entry[1] !== null && !Array.isArray(entry[1])) {
    return entry[1] as Record<string, unknown>
  }
  return undefined
}

/** Whether a value is an allowed raw language. */
function toRawLanguage(value: string | undefined): RawLanguage | null {
  if (value !== undefined && (RAW_LANGUAGES as readonly string[]).includes(value)) return value as RawLanguage
  return null
}

/** Whether a value is an allowed auth type. */
function toAuthType(value: string | undefined): AuthType | null {
  if (value !== undefined && (AUTH_TYPES as readonly string[]).includes(value)) return value as AuthType
  return null
}

/** Normalize a Postman script event list into ours. */
function eventsToScripts(value: unknown): { preRequest: string; test: string } {
  let preRequest = ''
  let test = ''
  for (const event of Array.isArray(value) ? value : []) {
    const listen = readString(event, 'listen')
    const script = readRecord(event, 'script')
    const execValue = script === undefined ? undefined : readExec(script)
    if (listen === 'prerequest') preRequest = [preRequest, execValue ?? ''].filter(part => part !== '').join('\n')
    if (listen === 'test') test = [test, execValue ?? ''].filter(part => part !== '').join('\n')
  }
  return { preRequest, test }
}

/** Read Postman script.exec which may be a string or array of lines. */
function readExec(script: Record<string, unknown>): string {
  const exec = script.exec
  if (typeof exec === 'string') return exec
  if (Array.isArray(exec)) return exec.filter((line): line is string => typeof line === 'string').join('\n')
  return ''
}

/** Parse a URL without throwing so optional structured fields can be skipped. */
function parseUrlOrNull(value: string): URL | null {
  try {
    return new URL(value)
  }
  catch (_invalidUrl) {
    return null
  }
}

/** Convert our scripts into Postman event entries. */
function scriptsToEvents(scripts: { preRequest: string; test: string }): unknown[] {
  const events: unknown[] = []
  if (scripts.preRequest !== '') events.push({ listen: 'prerequest', script: { type: 'text/javascript', exec: scripts.preRequest.split('\n') } })
  if (scripts.test !== '') events.push({ listen: 'test', script: { type: 'text/javascript', exec: scripts.test.split('\n') } })
  return events
}

/** Convert one auth config into a Postman auth object. */
function authToPostman(auth: AuthConfig): Record<string, unknown> | undefined {
  if (auth.type === 'none' || auth.type === 'inherit') return undefined
  const entries = Object.entries(auth.params).map(([key, value]) => ({ key, value, type: 'string' }))
  if (auth.type === 'basic') {
    const wanted = ['username', 'password']
    const present = wanted.filter(key => auth.params[key] !== undefined)
    const fields = present.length > 0 ? wanted : entries.map(entry => entry.key)
    return { type: 'basic', basic: fields.map(key => ({ key, value: auth.params[key] ?? '', type: 'string' })) }
  }
  if (auth.type === 'bearer') return { type: 'bearer', bearer: [{ key: 'token', value: auth.params.token ?? '', type: 'string' }] }
  if (auth.type === 'apikey') {
    return {
      type: 'apikey',
      apikey: ['key', 'value', 'in'].map(key => ({ key, value: auth.params[key] ?? (key === 'in' ? 'header' : ''), type: 'string' })),
    }
  }
  if (auth.type === 'oauth2') {
    const defaults: Record<string, string> = { tokenType: 'Bearer', headerPrefix: 'Bearer', addTokenTo: 'header' }
    return {
      type: 'oauth2',
      oauth2: ['accessToken', 'tokenType', 'headerPrefix', 'addTokenTo'].map(key => ({
        key,
        value: auth.params[key] ?? defaults[key] ?? '',
        type: 'string',
      })),
    }
  }
  return { type: auth.type, [auth.type]: entries }
}

/** Convert Postman auth object into our schema. */
function authFromPostman(value: unknown): AuthConfig | null {
  if (value === undefined || value === null) return null
  const typeRaw = readString(value, 'type')
  if (typeRaw === undefined) return null
  if (typeRaw === 'noauth') return { type: 'none', params: {} }
  const mapped = toAuthType(typeRaw)
  if (mapped === null) return { type: 'none', params: {} }
  const params: Record<string, string> = {}
  const list = readArray(value, typeRaw)
  if (list !== undefined) {
    for (const entry of list) {
      const key = readString(entry, 'key')
      if (key === undefined) continue
      const rawValue = readString(entry, 'value') ?? ''
      params[key] = rawValue
    }
  }
  else {
    const record = readRecord(value, typeRaw)
    if (record !== undefined) {
      for (const [key, entryValue] of Object.entries(record)) {
        if (typeof entryValue === 'string') params[key] = entryValue
        else if (typeof entryValue === 'number' || typeof entryValue === 'boolean') params[key] = String(entryValue)
      }
    }
  }
  return authConfigSchema.parse({ type: mapped, params })
}

/** Convert our body into a Postman request body object. */
function bodyToPostman(body: RequestBody): Record<string, unknown> | undefined {
  if (body.mode === 'none') return undefined
  if (body.mode === 'raw') {
    return { mode: 'raw', raw: body.raw, options: { raw: { language: body.rawLanguage } } }
  }
  if (body.mode === 'urlencoded') {
    return {
      mode: 'urlencoded',
      urlencoded: body.urlencoded.filter(row => row.key !== '').map(row => ({
        key: row.key,
        value: row.value,
        ...(row.description === '' ? {} : { description: row.description }),
        ...(row.enabled ? {} : { disabled: true }),
      })),
    }
  }
  if (body.mode === 'form-data') {
    return {
      mode: 'formdata',
      formdata: body.formData.filter(row => row.key !== '').map((row) => {
        if (row.type === 'file') {
          return {
            key: row.key,
            type: 'file',
            src: row.fileName,
            ...(row.description === '' ? {} : { description: row.description }),
            ...(row.enabled ? {} : { disabled: true }),
          }
        }
        return {
          key: row.key,
          value: row.value,
          type: 'text',
          ...(row.description === '' ? {} : { description: row.description }),
          ...(row.enabled ? {} : { disabled: true }),
        }
      }),
    }
  }
  if (body.mode === 'binary') {
    return { mode: 'file', file: { src: body.binary?.fileName ?? '' } }
  }
  return { mode: 'graphql', graphql: { query: body.graphql.query, variables: body.graphql.variables } }
}

/** Convert a Postman body object into our schema. */
function bodyFromPostman(value: unknown, contentType: string | undefined): RequestBody {
  const empty = requestDefinitionSchema.parse({}).body
  if (value === undefined || value === null) return empty
  const mode = readString(value, 'mode')
  if (mode === 'raw') {
    const raw = readString(value, 'raw') ?? ''
    const options = readRecord(value, 'options')
    const rawOptions = options === undefined ? undefined : readRecord(options, 'raw')
    let language = toRawLanguage(rawOptions === undefined ? undefined : readString(rawOptions, 'language'))
    if (language === null) {
      if (contentType?.toLowerCase().includes('json') === true) language = 'json'
      else if (contentType?.toLowerCase().includes('xml') === true) language = 'xml'
      else if (contentType?.toLowerCase().includes('html') === true) language = 'html'
      else language = 'text'
    }
    return { ...empty, mode: 'raw', raw, rawLanguage: language }
  }
  if (mode === 'urlencoded') {
    const rows: KeyValueRow[] = []
    for (const entry of readArray(value, 'urlencoded') ?? []) {
      const key = readString(entry, 'key')
      if (key === undefined) continue
      rows.push(makeRow({
        key,
        value: readString(entry, 'value') ?? '',
        description: readString(entry, 'description') ?? '',
        enabled: !isDisabled(entry),
      }))
    }
    return { ...empty, mode: 'urlencoded', urlencoded: rows }
  }
  if (mode === 'formdata') {
    const rows: RequestBody['formData'] = []
    const list = readArray(value, 'formdata') ?? []
    for (const entry of list) {
      const key = readString(entry, 'key')
      if (key === undefined) continue
      const type: 'file' | 'text' = readString(entry, 'type') === 'file' ? 'file' : 'text'
      let src = ''
      if (typeof entry === 'object' && entry !== null) {
        const srcValue = (entry as Record<string, unknown>).src
        if (typeof srcValue === 'string') src = srcValue
        else if (Array.isArray(srcValue)) {
          const found = srcValue.find((part): part is string => typeof part === 'string')
          if (found !== undefined) src = found
        }
      }
      rows.push({
        id: newId(),
        key,
        type,
        value: readString(entry, 'value') ?? '',
        fileName: type === 'file' ? basename(src) : '',
        contentType: '',
        contentBase64: '',
        description: readString(entry, 'description') ?? '',
        enabled: !isDisabled(entry),
      })
    }
    return { ...empty, mode: 'form-data', formData: rows }
  }
  if (mode === 'file') {
    const file = readRecord(value, 'file')
    const src = file === undefined ? undefined : file.src
    const fileName = typeof src === 'string' ? basename(src) : ''
    return { ...empty, mode: 'binary', binary: { fileName, contentType: 'application/octet-stream', dataBase64: '' } }
  }
  if (mode === 'graphql') {
    const graphql = readRecord(value, 'graphql')
    let query = ''
    let variables = ''
    if (graphql !== undefined) {
      query = readString(graphql, 'query') ?? ''
      if (typeof graphql.variables === 'string') variables = graphql.variables
      else if (graphql.variables !== undefined) variables = JSON.stringify(graphql.variables)
    }
    return { ...empty, mode: 'graphql', graphql: { query, variables } }
  }
  if (mode === 'none') return empty
  return empty
}

/** Whether a Postman item entry is disabled. */
function isDisabled(entry: unknown): boolean {
  if (typeof entry !== 'object' || entry === null) return false
  const record = entry as Record<string, unknown>
  return record.disabled === true
}

/** Return the last path segment. */
function basename(value: string): string {
  const cleaned = value.replace(/[\\/]+$/u, '')
  const parts = cleaned.split(/[\\/]/u)
  return parts[parts.length - 1] ?? ''
}

/** Convert our request URL and params into a Postman URL object. */
function urlToPostman(request: RequestDefinition): Record<string, unknown> {
  const query: unknown[] = []
  const rows = request.params.filter(row => row.key !== '')
  if (rows.length > 0) {
    for (const row of rows) {
      query.push({
        key: row.key,
        value: row.value,
        ...(row.description === '' ? {} : { description: row.description }),
        ...(row.enabled ? {} : { disabled: true }),
      })
    }
  }
  else {
    const parsed = parseUrlOrNull(request.url)
    if (parsed !== null) {
      for (const [key, value] of parsed.searchParams.entries()) query.push({ key, value })
    }
  }
  const result: Record<string, unknown> = { raw: request.url, query }
  const parsedUrl = parseUrlOrNull(request.url)
  if (parsedUrl !== null) {
    result.protocol = parsedUrl.protocol.replace(/:$/u, '')
    result.host = parsedUrl.hostname.split('.')
    if (parsedUrl.port !== '') result.port = parsedUrl.port
    result.path = parsedUrl.pathname.split('/').filter(segment => segment !== '').map(segment => decodeURIComponent(segment))
  }
  if (request.pathVariables.length > 0) {
    result.variable = request.pathVariables.filter(row => row.key !== '').map(row => ({
      key: row.key,
      value: row.value,
      ...(row.description === '' ? {} : { description: row.description }),
    }))
  }
  return result
}

/** Parse a Postman URL into raw text, query rows and path variable rows. */
function urlFromPostman(value: unknown): { url: string; params: KeyValueRow[]; pathVariables: KeyValueRow[] } {
  let raw = ''
  if (typeof value === 'string') raw = value
  else if (typeof value === 'object' && value !== null) {
    raw = readString(value, 'raw') ?? ''
    if (raw === '') {
      const protocol = readString(value, 'protocol') ?? 'http'
      const hostArray = readArray(value, 'host')
      const host = hostArray !== undefined ? hostArray.filter((part): part is string => typeof part === 'string').join('.') : readString(value, 'host') ?? ''
      const port = readString(value, 'port')
      const pathArray = readArray(value, 'path')
      let path = ''
      if (pathArray !== undefined) path = '/' + pathArray.filter((part): part is string => typeof part === 'string').join('/')
      else {
        const pathString = readString(value, 'path')
        if (pathString !== undefined) path = '/' + pathString
      }
      raw = `${protocol}://${host}${port === undefined || port === '' ? '' : `:${port}`}${path}`
    }
  }
  const params: KeyValueRow[] = []
  const query = typeof value === 'object' && value !== null ? readArray(value, 'query') : undefined
  if (query !== undefined) {
    for (const entry of query) {
      const key = readString(entry, 'key')
      if (key === undefined) continue
      params.push(makeRow({
        key,
        value: readString(entry, 'value') ?? '',
        description: readString(entry, 'description') ?? '',
        enabled: !isDisabled(entry),
      }))
    }
  }
  else if (raw !== '') {
    const parsed = parseUrlOrNull(raw)
    if (parsed !== null) {
      for (const [key, val] of parsed.searchParams.entries()) params.push(makeRow({ key, value: val }))
    }
  }
  const pathVariables: KeyValueRow[] = []
  const variables = typeof value === 'object' && value !== null ? readArray(value, 'variable') : undefined
  if (variables !== undefined) {
    for (const entry of variables) {
      const key = readString(entry, 'key')
      if (key === undefined) continue
      pathVariables.push(makeRow({ key, value: readString(entry, 'value') ?? '', description: readString(entry, 'description') ?? '' }))
    }
  }
  return { url: raw, params, pathVariables }
}

/** Convert one saved request into a Postman collection item. */
function requestToPostman(request: RequestDefinition): Record<string, unknown> {
  const headers = request.headers.filter(row => row.key !== '').map(row => ({
    key: row.key,
    value: row.value,
    type: 'text',
    ...(row.description === '' ? {} : { description: row.description }),
    ...(row.enabled ? {} : { disabled: true }),
  }))
  const auth = authToPostman(request.auth)
  const body = bodyToPostman(request.body)
  const url = urlToPostman(request)
  const requestObject: Record<string, unknown> = {
    method: request.method,
    header: headers,
    url,
    ...(body === undefined ? {} : { body }),
    ...(auth === undefined ? {} : { auth }),
    ...(request.description === '' ? {} : { description: request.description }),
  }
  const events = scriptsToEvents(request.scripts)
  return {
    name: request.name,
    request: requestObject,
    response: [],
    ...(events.length === 0 ? {} : { event: events }),
  }
}

/** Parse one Postman request item into our request definition. */
function requestFromPostman(item: Record<string, unknown>, inheritedAuth: AuthConfig | null): RequestDefinition {
  const requestPart = readRecord(item, 'request') ?? item
  const method = readString(requestPart, 'method') ?? 'GET'
  const urlInfo = urlFromPostman(requestPart.url)
  const headersValue = readArray(requestPart, 'header') ?? []
  const headers: KeyValueRow[] = []
  for (const entry of headersValue) {
    const key = readString(entry, 'key')
    if (key === undefined) continue
    headers.push(makeRow({
      key,
      value: readString(entry, 'value') ?? '',
      description: readString(entry, 'description') ?? '',
      enabled: !isDisabled(entry),
    }))
  }
  const contentType = headers.find(row => row.enabled && row.key.toLowerCase() === 'content-type')?.value
  const body = bodyFromPostman(requestPart.body, contentType)
  const parsedAuth = authFromPostman(requestPart.auth)
  const auth: AuthConfig = parsedAuth ?? inheritedAuth ?? { type: 'inherit', params: {} }
  const scripts = eventsToScripts(item.event)
  const name = readString(item, 'name')?.trim() || readString(requestPart, 'name')?.trim() || FALLBACK_REQUEST_NAME
  const description = readString(requestPart, 'description') ?? ''
  return requestDefinitionSchema.parse({
    name,
    description,
    method,
    url: urlInfo.url,
    params: urlInfo.params,
    pathVariables: urlInfo.pathVariables,
    headers,
    body,
    auth,
    scripts,
  })
}

/** Parse one Postman collection variable entry into our variable row. */
function variableFromPostman(entry: unknown): VariableRow | null {
  const key = readString(entry, 'key')
  if (key === undefined) return null
  const value = readString(entry, 'value') ?? ''
  return {
    id: newId(),
    key,
    initialValue: value,
    currentValue: value,
    type: readString(entry, 'type') === 'secret' ? 'secret' : 'default',
    enabled: !isDisabled(entry),
  }
}

/** Postman collection top-level schema. */
const collectionFileSchema = z.object({
  info: z.object({ name: z.string().trim().min(1) }),
  item: z.array(z.record(z.string(), z.unknown())).default([]),
  auth: z.unknown().optional(),
  variable: z.array(z.unknown()).default([]),
  event: z.array(z.unknown()).default([]),
  description: z.unknown().optional(),
})

/** Import one Postman v2.1 collection into a workspace. */
export class TransferService {
  readonly #collections: CollectionService
  readonly #collectionRepo: CollectionRepository
  readonly #environments: EnvironmentService
  readonly #environmentRepo: EnvironmentRepository

  constructor(
    collections: CollectionService,
    collectionRepo: CollectionRepository,
    environments: EnvironmentService,
    environmentRepo: EnvironmentRepository,
  ) {
    this.#collections = collections
    this.#collectionRepo = collectionRepo
    this.#environments = environments
    this.#environmentRepo = environmentRepo
  }

  /** Export one collection in Postman v2.1 JSON format. */
  exportCollection(collectionId: CollectionId): TextExport {
    const collection = this.#collectionRepo.getCollection(collectionId)
    if (collection.kind !== 'folder') {
      throw new BadRequestError('Only folder collections can be exported as Postman collections')
    }
    const folders = this.#collectionRepo.listFolders(collection.id)
    const requests = this.#collectionRepo.listRequestsByCollection(collection.id)
    const buildItems = (parentFolderId: string | null): unknown[] => {
      const nodes: Array<{ sortOrder: number; item: Record<string, unknown> }> = []
      for (const folder of folders) {
        if (folder.parentFolderId !== parentFolderId) continue
        nodes.push({
          sortOrder: folder.sortOrder,
          item: {
            name: folder.name,
            description: folder.description,
            item: buildItems(folder.id),
          },
        })
      }
      for (const request of requests) {
        if (request.folderId !== parentFolderId) continue
        nodes.push({ sortOrder: request.sortOrder, item: requestToPostman(request) })
      }
      nodes.sort((left, right) => left.sortOrder - right.sortOrder)
      return nodes.map(node => node.item)
    }
    const auth = authToPostman(collection.auth)
    const events = scriptsToEvents(collection.scripts)
    const variables = collection.variables.filter(variable => variable.key !== '').map(variable => ({
      key: variable.key,
      value: variable.currentValue !== '' ? variable.currentValue : variable.initialValue,
      type: variable.type === 'secret' ? 'secret' : 'default',
      ...(variable.enabled ? {} : { disabled: true }),
    }))
    const document = {
      info: {
        _postman_id: collection.id,
        name: collection.name,
        description: collection.description,
        schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      },
      item: buildItems(null),
      ...(auth === undefined ? {} : { auth }),
      ...(events.length === 0 ? {} : { event: events }),
      ...(variables.length === 0 ? {} : { variable: variables }),
      ...(collection.description === '' ? {} : { description: collection.description }),
    }
    return {
      filename: `${safeFilename(collection.name)}.postman_collection.json`,
      content: `${JSON.stringify(document, null, 2)}\n`,
    }
  }

  /** Import one Postman v2.1 collection JSON string. */
  importCollection(input: CollectionImportInput): CollectionImportResult {
    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(input.content)
    }
    catch (_invalidJson) {
      throw new ImportError('The selected collection file is not valid JSON')
    }
    const parsed = collectionFileSchema.safeParse(parsedJson)
    if (!parsed.success) {
      throw new ImportError('The selected file is not a Postman collection (missing info.name or item list)')
    }
    const collectionData = parsed.data
    const inheritedCollectionAuth = authFromPostman(collectionData.auth)
    const collectionScripts = eventsToScripts(collectionData.event)
    const variables = collectionData.variable.map(variableFromPostman).filter((row): row is VariableRow => row !== null)
    let collectionId: ReturnType<CollectionService['create']>['id'] | null = null
    let requestCount = 0
    let folderCount = 0
    try {
      const collection = this.#collections.create({
        workspaceId: input.workspaceId,
        name: collectionData.info.name,
        description: typeof collectionData.description === 'string' ? collectionData.description : '',
        kind: 'folder',
        content: '',
        auth: inheritedCollectionAuth ?? { type: 'none', params: {} },
        variables,
        scripts: collectionScripts,
      })
      collectionId = collection.id
      const importItems = (items: Record<string, unknown>[], parentFolderId: string | null): void => {
        for (const item of items) {
          const children = readArray(item, 'item')
          if (children !== undefined) {
            const folder = this.#collections.createFolder({
              collectionId: collection.id,
              parentFolderId: parentFolderId as Parameters<CollectionService['createFolder']>[0]['parentFolderId'],
              name: readString(item, 'name')?.trim() || 'New Folder',
              description: readString(item, 'description') ?? '',
            })
            folderCount += 1
            importItems(children.filter((child): child is Record<string, unknown> => typeof child === 'object' && child !== null), folder.id)
            continue
          }
          if (readRecord(item, 'request') === undefined) continue
          const definition = requestFromPostman(item, inheritedCollectionAuth)
          this.#collections.createRequest({
            ...definition,
            collectionId: collection.id,
            folderId: parentFolderId as Parameters<CollectionService['createRequest']>[0]['folderId'],
          })
          requestCount += 1
        }
      }
      importItems(collectionData.item, null)
      return { collectionId: collection.id, name: collection.name, requestCount, folderCount }
    }
    catch (error) {
      if (collectionId !== null) {
        try {
          this.#collections.delete(collectionId)
        }
        catch (_cleanupFailed) {
          // The original import failure is reported; a leftover partial collection can be deleted by the user.
        }
      }
      if (error instanceof ImportError) throw error
      throw new ImportError(`Collection import failed: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error })
    }
  }

  /** Export one environment in Postman environment format. */
  exportEnvironment(environmentId: EnvironmentId): TextExport {
    const environment = this.#environmentRepo.get(environmentId)
    const document = {
      id: environment.id,
      name: environment.name,
      values: environment.variables.map(variable => ({
        key: variable.key,
        value: variable.currentValue !== '' ? variable.currentValue : variable.initialValue,
        type: variable.type,
        enabled: variable.enabled,
      })),
      _postman_variable_scope: 'environment',
      _postman_exported_at: new Date().toISOString(),
      _postman_exported_using: 'PostmanStudio/0.1.0',
    }
    return {
      filename: `${safeFilename(environment.name)}.postman_environment.json`,
      content: `${JSON.stringify(document, null, 2)}\n`,
    }
  }

  /** Import one Postman environment JSON string. */
  importEnvironment(input: EnvironmentImportInput): Environment {
    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(input.content)
    }
    catch (_invalidJson) {
      throw new ImportError('The selected environment file is not valid JSON')
    }
    const schema = z.object({
      name: z.string().trim().min(1),
      values: z.array(z.unknown()).default([]),
    })
    const parsed = schema.safeParse(parsedJson)
    if (!parsed.success) throw new ImportError('The selected file is not a Postman environment (missing name or values)')
    const variables: VariableRow[] = []
    for (const entry of parsed.data.values) {
      const key = readString(entry, 'key')
      if (key === undefined) continue
      const value = readString(entry, 'value') ?? ''
      const type = readString(entry, 'type') === 'secret' ? 'secret' : 'default'
      const enabled = typeof entry === 'object' && entry !== null && 'enabled' in entry ? entry.enabled !== false : true
      variables.push({
        id: newId(),
        key,
        initialValue: value,
        currentValue: value,
        type,
        enabled,
      })
    }
    return this.#environments.create({ workspaceId: input.workspaceId, name: parsed.data.name, variables })
  }
}

/** Produce a filesystem-friendly filename stem. */
function safeFilename(name: string): string {
  const cleaned = name.trim().replace(/[^A-Za-z0-9._-]+/gu, '_').replace(/^_+|_+$/gu, '')
  return cleaned === '' ? 'export' : cleaned
}
