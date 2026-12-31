/**
 * Persistence for collections, folders and saved requests.
 */

import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  authConfigSchema,
  brand,
  keyValueRowSchema,
  newId,
  NotFoundError,
  requestBodySchema,
  requestDefinitionSchema,
  requestScriptsSchema,
  requestSettingsSchema,
  variableRowSchema,
  type AuthConfig,
  type Collection,
  type CollectionId,
  type Folder,
  type FolderId,
  type RequestDefinition,
  type RequestId,
  type RequestKind,
  type RequestScripts,
  type SavedRequest,
  type VariableRow,
  type WorkspaceId,
} from '@postman-studio/shared'
import { inTransaction } from '../db/database.js'
import { parseJsonValue, stringifyJson } from '../db/json.js'

const collectionRowSchema = z.object({
  id: z.string(),
  workspace_id: z.string(),
  name: z.string(),
  description: z.string(),
  auth_json: z.string(),
  variables_json: z.string(),
  scripts_json: z.string(),
  sort_order: z.number(),
  created_at: z.string(),
  updated_at: z.string(),
})

const folderRowSchema = z.object({
  id: z.string(),
  collection_id: z.string(),
  parent_folder_id: z.string().nullable(),
  name: z.string(),
  description: z.string(),
  sort_order: z.number(),
  created_at: z.string(),
  updated_at: z.string(),
})

const requestRowSchema = z.object({
  id: z.string(),
  collection_id: z.string(),
  folder_id: z.string().nullable(),
  kind: z.enum(['request', 'http']),
  content: z.string(),
  name: z.string(),
  description: z.string(),
  method: z.string(),
  url: z.string(),
  params_json: z.string(),
  path_variables_json: z.string(),
  headers_json: z.string(),
  body_json: z.string(),
  auth_json: z.string(),
  scripts_json: z.string(),
  settings_json: z.string(),
  sort_order: z.number(),
  created_at: z.string(),
  updated_at: z.string(),
})

const idRowSchema = z.object({ id: z.string() })
const maxOrderRowSchema = z.object({ max_order: z.number().nullable() })

const COLLECTION_COLUMNS = 'id, workspace_id, name, description, auth_json, variables_json, scripts_json, sort_order, created_at, updated_at'
const FOLDER_COLUMNS = 'id, collection_id, parent_folder_id, name, description, sort_order, created_at, updated_at'
const REQUEST_COLUMNS = 'id, collection_id, folder_id, kind, content, name, description, method, url, params_json, path_variables_json, headers_json, body_json, auth_json, scripts_json, settings_json, sort_order, created_at, updated_at'

/** Repository owning collections, folders and requests. */
export class CollectionRepository {
  readonly #db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.#db = db
  }

  /** List collections in a workspace. */
  listCollections(workspaceId: WorkspaceId): Collection[] {
    return this.#db
      .prepare(`SELECT ${COLLECTION_COLUMNS} FROM collections WHERE workspace_id = ? ORDER BY sort_order, created_at, id`)
      .all(workspaceId)
      .map(row => this.#mapCollection(collectionRowSchema.parse(row)))
  }

  /** Load one collection. */
  getCollection(id: CollectionId): Collection {
    const row = this.#db
      .prepare(`SELECT ${COLLECTION_COLUMNS} FROM collections WHERE id = ?`)
      .get(id)
    if (row === undefined) throw new NotFoundError('Collection', id)
    return this.#mapCollection(collectionRowSchema.parse(row))
  }

  /** Insert a collection row. */
  createCollection(collection: Collection): Collection {
    this.#db
      .prepare(`INSERT INTO collections (${COLLECTION_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        collection.id,
        collection.workspaceId,
        collection.name,
        collection.description,
        stringifyJson(collection.auth),
        stringifyJson(collection.variables),
        stringifyJson(collection.scripts),
        collection.sortOrder,
        collection.createdAt,
        collection.updatedAt,
      )
    return collection
  }

  /** Replace mutable collection fields. */
  updateCollection(collection: Collection): Collection {
    this.#db
      .prepare('UPDATE collections SET name = ?, description = ?, auth_json = ?, variables_json = ?, scripts_json = ?, sort_order = ?, updated_at = ? WHERE id = ?')
      .run(
        collection.name,
        collection.description,
        stringifyJson(collection.auth),
        stringifyJson(collection.variables),
        stringifyJson(collection.scripts),
        collection.sortOrder,
        collection.updatedAt,
        collection.id,
      )
    return collection
  }

  /** Compute the next sort order for a new collection in a workspace. */
  nextCollectionSortOrder(workspaceId: WorkspaceId): number {
    const row = this.#db
      .prepare('SELECT MAX(sort_order) AS max_order FROM collections WHERE workspace_id = ?')
      .get(workspaceId)
    const parsed = maxOrderRowSchema.parse(row)
    return parsed.max_order === null ? 0 : parsed.max_order + 1
  }

  /** Delete a collection and all of its folders and requests. */
  deleteCollection(id: CollectionId): void {
    this.getCollection(id)
    inTransaction(this.#db, () => {
      this.#db.prepare('UPDATE history SET request_id = NULL WHERE collection_id = ?').run(id)
      this.#db.prepare('UPDATE history SET collection_id = NULL WHERE collection_id = ?').run(id)
      this.#db.prepare('DELETE FROM requests WHERE collection_id = ?').run(id)
      this.#db.prepare('UPDATE folders SET parent_folder_id = NULL WHERE collection_id = ?').run(id)
      this.#db.prepare('DELETE FROM folders WHERE collection_id = ?').run(id)
      this.#db.prepare('DELETE FROM collections WHERE id = ?').run(id)
    })
  }

  /** List every folder belonging to a workspace. */
  listFoldersByWorkspace(workspaceId: WorkspaceId): Folder[] {
    return this.#db
      .prepare(
        `SELECT f.id, f.collection_id, f.parent_folder_id, f.name, f.description, f.sort_order, f.created_at, f.updated_at
         FROM folders f JOIN collections c ON c.id = f.collection_id
         WHERE c.workspace_id = ? ORDER BY f.sort_order, f.created_at, f.id`,
      )
      .all(workspaceId)
      .map(row => this.#mapFolder(folderRowSchema.parse(row)))
  }

  /** List folders in one collection. */
  listFolders(collectionId: CollectionId): Folder[] {
    return this.#db
      .prepare(`SELECT ${FOLDER_COLUMNS} FROM folders WHERE collection_id = ? ORDER BY sort_order, created_at, id`)
      .all(collectionId)
      .map(row => this.#mapFolder(folderRowSchema.parse(row)))
  }

  /** Load one folder. */
  getFolder(id: FolderId): Folder {
    const row = this.#db.prepare(`SELECT ${FOLDER_COLUMNS} FROM folders WHERE id = ?`).get(id)
    if (row === undefined) throw new NotFoundError('Folder', id)
    return this.#mapFolder(folderRowSchema.parse(row))
  }

  /** Insert a folder. */
  createFolder(folder: Folder): Folder {
    this.#db
      .prepare(`INSERT INTO folders (${FOLDER_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        folder.id,
        folder.collectionId,
        folder.parentFolderId,
        folder.name,
        folder.description,
        folder.sortOrder,
        folder.createdAt,
        folder.updatedAt,
      )
    return folder
  }

  /** Replace mutable folder fields. */
  updateFolder(folder: Folder): Folder {
    this.#db
      .prepare(
        `UPDATE folders
         SET parent_folder_id = ?, name = ?, description = ?, sort_order = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(folder.parentFolderId, folder.name, folder.description, folder.sortOrder, folder.updatedAt, folder.id)
    return folder
  }

  /** Compute the next sort order for a new folder within a collection and parent. */
  nextFolderSortOrder(collectionId: CollectionId, parentFolderId: FolderId | null): number {
    const row = parentFolderId === null
      ? this.#db
        .prepare('SELECT MAX(sort_order) AS max_order FROM folders WHERE collection_id = ? AND parent_folder_id IS NULL')
        .get(collectionId)
      : this.#db
        .prepare('SELECT MAX(sort_order) AS max_order FROM folders WHERE collection_id = ? AND parent_folder_id = ?')
        .get(collectionId, parentFolderId)
    const parsed = maxOrderRowSchema.parse(row)
    return parsed.max_order === null ? 0 : parsed.max_order + 1
  }

  /**
   * Delete a folder and every descendant folder and request inside it.
   * @param id - Root folder to delete.
   */
  deleteFolderTree(id: FolderId): void {
    const root = this.getFolder(id)
    const all = this.listFolders(root.collectionId)
    const children = new Map<string, Folder[]>()
    for (const folder of all) {
      const key = folder.parentFolderId ?? ''
      const list = children.get(key) ?? []
      list.push(folder)
      children.set(key, list)
    }
    const subtree: Folder[] = []
    const stack: Folder[] = [root]
    while (stack.length > 0) {
      const current = stack.pop()
      if (current === undefined) break
      subtree.push(current)
      for (const child of children.get(current.id) ?? []) stack.push(child)
    }
    const folderIds = subtree.map(folder => folder.id)
    const requestIds = this.#requestIdsInFolders(folderIds)
    inTransaction(this.#db, () => {
      for (const requestId of requestIds) {
        this.#db.prepare('UPDATE history SET request_id = NULL WHERE request_id = ?').run(requestId)
      }
      if (folderIds.length > 0) {
        for (const folderId of folderIds) {
          this.#db.prepare('DELETE FROM requests WHERE folder_id = ?').run(folderId)
        }
        for (const folder of subtree) {
          this.#db.prepare('UPDATE folders SET parent_folder_id = NULL WHERE id = ?').run(folder.id)
        }
        for (const folder of subtree.reverse()) {
          this.#db.prepare('DELETE FROM folders WHERE id = ?').run(folder.id)
        }
      }
    })
  }

  /** List all saved requests in a workspace. */
  listRequestsByWorkspace(workspaceId: WorkspaceId): SavedRequest[] {
    return this.#db
      .prepare(
        `SELECT r.id, r.collection_id, r.folder_id, r.name, r.description, r.method, r.url, r.params_json,
                r.kind, r.content, r.path_variables_json, r.headers_json, r.body_json, r.auth_json, r.scripts_json, r.settings_json,
                r.sort_order, r.created_at, r.updated_at
         FROM requests r JOIN collections c ON c.id = r.collection_id
         WHERE c.workspace_id = ? ORDER BY r.sort_order, r.created_at, r.id`,
      )
      .all(workspaceId)
      .map(row => this.#mapRequest(requestRowSchema.parse(row)))
  }

  /** List saved requests in one collection. */
  listRequestsByCollection(collectionId: CollectionId): SavedRequest[] {
    return this.#db
      .prepare(`SELECT ${REQUEST_COLUMNS} FROM requests WHERE collection_id = ? ORDER BY sort_order, created_at, id`)
      .all(collectionId)
      .map(row => this.#mapRequest(requestRowSchema.parse(row)))
  }

  /** Load one saved request. */
  getRequest(id: RequestId): SavedRequest {
    const row = this.#db.prepare(`SELECT ${REQUEST_COLUMNS} FROM requests WHERE id = ?`).get(id)
    if (row === undefined) throw new NotFoundError('Request', id)
    return this.#mapRequest(requestRowSchema.parse(row))
  }

  /** Insert a saved request. */
  createRequest(request: SavedRequest): SavedRequest {
    this.#db
      .prepare(`INSERT INTO requests (${REQUEST_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        request.id,
        request.collectionId,
        request.folderId,
        request.kind,
        request.content,
        request.name,
        request.description,
        request.method,
        request.url,
        stringifyJson(request.params),
        stringifyJson(request.pathVariables),
        stringifyJson(request.headers),
        stringifyJson(request.body),
        stringifyJson(request.auth),
        stringifyJson(request.scripts),
        stringifyJson(request.settings),
        request.sortOrder,
        request.createdAt,
        request.updatedAt,
      )
    return request
  }

  /** Replace mutable request fields. */
  updateRequest(request: SavedRequest): SavedRequest {
    this.#db
      .prepare(
        `UPDATE requests SET collection_id = ?, folder_id = ?, name = ?, description = ?, method = ?, url = ?, params_json = ?,
           path_variables_json = ?, headers_json = ?, body_json = ?, auth_json = ?, scripts_json = ?, settings_json = ?,
           content = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        request.collectionId,
        request.folderId,
        request.name,
        request.description,
        request.method,
        request.url,
        stringifyJson(request.params),
        stringifyJson(request.pathVariables),
        stringifyJson(request.headers),
        stringifyJson(request.body),
        stringifyJson(request.auth),
        stringifyJson(request.scripts),
        stringifyJson(request.settings),
        request.content,
        request.sortOrder,
        request.updatedAt,
        request.id,
      )
    return request
  }

  /** Compute the next sort order for a request within a collection/folder scope. */
  nextRequestSortOrder(collectionId: CollectionId, folderId: FolderId | null): number {
    const row = folderId === null
      ? this.#db
        .prepare('SELECT MAX(sort_order) AS max_order FROM requests WHERE collection_id = ? AND folder_id IS NULL')
        .get(collectionId)
      : this.#db
        .prepare('SELECT MAX(sort_order) AS max_order FROM requests WHERE collection_id = ? AND folder_id = ?')
        .get(collectionId, folderId)
    const parsed = maxOrderRowSchema.parse(row)
    return parsed.max_order === null ? 0 : parsed.max_order + 1
  }

  /** Delete one saved request and detach it from history. */
  deleteRequest(id: RequestId): void {
    this.getRequest(id)
    inTransaction(this.#db, () => {
      this.#db.prepare('UPDATE history SET request_id = NULL WHERE request_id = ?').run(id)
      this.#db.prepare('DELETE FROM requests WHERE id = ?').run(id)
    })
  }

  /** Find request ids stored directly in any of the given folders. */
  #requestIdsInFolders(folderIds: readonly string[]): string[] {
    const ids: string[] = []
    for (const folderId of folderIds) {
      const rows = this.#db.prepare('SELECT id FROM requests WHERE folder_id = ?').all(folderId)
      for (const row of rows) ids.push(idRowSchema.parse(row).id)
    }
    return ids
  }

  /** Map a collection row into the public shape. */
  #mapCollection(row: z.infer<typeof collectionRowSchema>): Collection {
    return {
      id: brand<string, 'CollectionId'>(row.id),
      workspaceId: brand<string, 'WorkspaceId'>(row.workspace_id),
      name: row.name,
      description: row.description,
      auth: parseJsonValue<AuthConfig>(row.auth_json, authConfigSchema, 'collections.auth_json'),
      variables: parseJsonValue<VariableRow[]>(row.variables_json, z.array(variableRowSchema), 'collections.variables_json'),
      scripts: parseJsonValue<RequestScripts>(row.scripts_json, requestScriptsSchema, 'collections.scripts_json'),
      sortOrder: row.sort_order,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  /** Map a folder row into the public shape. */
  #mapFolder(row: z.infer<typeof folderRowSchema>): Folder {
    return {
      id: brand<string, 'FolderId'>(row.id),
      collectionId: brand<string, 'CollectionId'>(row.collection_id),
      parentFolderId: row.parent_folder_id === null ? null : brand<string, 'FolderId'>(row.parent_folder_id),
      name: row.name,
      description: row.description,
      sortOrder: row.sort_order,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  /** Map a request row and validate its JSON columns into a saved request. */
  #mapRequest(row: z.infer<typeof requestRowSchema>): SavedRequest {
    const definition = requestDefinitionSchema.parse({
      name: row.name,
      description: row.description,
      method: row.method,
      url: row.url,
      params: parseJsonValue(row.params_json, z.array(keyValueRowSchema), 'requests.params_json'),
      pathVariables: parseJsonValue(row.path_variables_json, z.array(keyValueRowSchema), 'requests.path_variables_json'),
      headers: parseJsonValue(row.headers_json, z.array(keyValueRowSchema), 'requests.headers_json'),
      body: parseJsonValue(row.body_json, requestBodySchema, 'requests.body_json'),
      auth: parseJsonValue(row.auth_json, authConfigSchema, 'requests.auth_json'),
      scripts: parseJsonValue(row.scripts_json, requestScriptsSchema, 'requests.scripts_json'),
      settings: parseJsonValue(row.settings_json, requestSettingsSchema, 'requests.settings_json'),
    })
    return {
      ...definition,
      id: brand<string, 'RequestId'>(row.id),
      kind: row.kind,
      content: row.content,
      collectionId: brand<string, 'CollectionId'>(row.collection_id),
      folderId: row.folder_id === null ? null : brand<string, 'FolderId'>(row.folder_id),
      sortOrder: row.sort_order,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }
}

/**
 * Create a blank saved-request shell from a definition.
 * @param definition - Validated request definition.
 * @param placement - Collection, folder and ordering fields.
 * @param now - Creation timestamp.
 * @returns Saved request with a fresh id.
 */
export function toSavedRequest(
  definition: RequestDefinition & { kind?: RequestKind; content?: string },
  placement: { collectionId: CollectionId; folderId: FolderId | null; sortOrder: number },
  now = new Date().toISOString(),
): SavedRequest {
  return {
    ...definition,
    kind: definition.kind ?? 'request',
    content: definition.content ?? '',
    id: brand<string, 'RequestId'>(newId()),
    collectionId: placement.collectionId,
    folderId: placement.folderId,
    sortOrder: placement.sortOrder,
    createdAt: now,
    updatedAt: now,
  }
}
