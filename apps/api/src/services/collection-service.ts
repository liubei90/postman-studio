/**
 * Collection, folder and saved-request business operations.
 */

import type { DatabaseSync } from 'node:sqlite'
import {
  BadRequestError,
  NotFoundError,
  authConfigSchema,
  newId,
  requestDefinitionSchema,
  requestScriptsSchema,
  type Collection,
  type CollectionCreateInput,
  type CollectionId,
  type CollectionUpdateInput,
  type EnvironmentId,
  type Folder,
  type FolderCreateInput,
  type FolderId,
  type FolderUpdateInput,
  type RequestCreateInput,
  type RequestId,
  type RequestMoveInput,
  type RequestUpdateInput,
  type SavedRequest,
  type WorkspaceId,
  brand,
} from '@postman-studio/shared'
import { inTransaction } from '../db/database.js'
import type { CollectionRepository } from '../repositories/collection-repository.js'
import { toSavedRequest } from '../repositories/collection-repository.js'
import type { WorkspaceRepository } from '../repositories/workspace-repository.js'

type ScopeNode =
  | { kind: 'folder'; folder: Folder }
  | { kind: 'request'; request: SavedRequest }

/** Application service coordinating collection writes and moves. */
export class CollectionService {
  readonly #repo: CollectionRepository
  readonly #workspaces: WorkspaceRepository
  readonly #db: DatabaseSync

  constructor(repo: CollectionRepository, workspaces: WorkspaceRepository, db: DatabaseSync) {
    this.#repo = repo
    this.#workspaces = workspaces
    this.#db = db
  }

  /** List collections in a workspace after confirming it exists. */
  list(workspaceId: WorkspaceId): Collection[] {
    this.#workspaces.get(workspaceId)
    return this.#repo.listCollections(workspaceId)
  }

  /** Load a collection. */
  get(id: CollectionId): Collection {
    return this.#repo.getCollection(id)
  }

  /** Create a collection with default auth, scripts and ordering. */
  create(input: CollectionCreateInput): Collection {
    this.#workspaces.get(input.workspaceId)
    const now = new Date().toISOString()
    const collection: Collection = {
      id: brand<string, 'CollectionId'>(newId()),
      workspaceId: input.workspaceId,
      name: input.name,
      description: input.description,
      auth: input.auth ?? authConfigSchema.parse({}),
      variables: input.variables,
      scripts: input.scripts ?? requestScriptsSchema.parse({}),
      sortOrder: this.#repo.nextCollectionSortOrder(input.workspaceId),
      createdAt: now,
      updatedAt: now,
    }
    return this.#repo.createCollection(collection)
  }

  /** Update collection metadata, auth, variables or scripts. */
  update(id: CollectionId, input: CollectionUpdateInput): Collection {
    const current = this.#repo.getCollection(id)
    const next: Collection = {
      ...current,
      name: input.name ?? current.name,
      description: input.description ?? current.description,
      auth: input.auth ?? current.auth,
      variables: input.variables ?? current.variables,
      scripts: input.scripts ?? current.scripts,
      updatedAt: new Date().toISOString(),
    }
    return this.#repo.updateCollection(next)
  }

  /** Delete a collection and all contents. */
  delete(id: CollectionId): void {
    this.#repo.deleteCollection(id)
  }

  /** Duplicate a collection with fresh ids for folders and requests. */
  duplicate(id: CollectionId): Collection {
    const source = this.#repo.getCollection(id)
    const sourceFolders = this.#repo.listFolders(id)
    const sourceRequests = this.#repo.listRequestsByCollection(id)
    return inTransaction(this.#db, () => {
      const now = new Date().toISOString()
      const clone: Collection = {
        ...source,
        id: brand<string, 'CollectionId'>(newId()),
        name: `${source.name} 副本`,
        sortOrder: this.#repo.nextCollectionSortOrder(source.workspaceId),
        createdAt: now,
        updatedAt: now,
      }
      this.#repo.createCollection(clone)
      const folderMap = new Map<string, FolderId>()
      const remaining = [...sourceFolders]
      while (remaining.length > 0) {
        let progressed = false
        for (let index = 0; index < remaining.length; index += 1) {
          const folder = remaining[index]
          if (folder === undefined) continue
          const parent = folder.parentFolderId
          if (parent !== null && !folderMap.has(parent)) continue
          const cloned: Folder = {
            ...folder,
            id: brand<string, 'FolderId'>(newId()),
            collectionId: clone.id,
            parentFolderId: parent === null ? null : (folderMap.get(parent) ?? null),
            createdAt: now,
            updatedAt: now,
          }
          this.#repo.createFolder(cloned)
          folderMap.set(folder.id, cloned.id)
          remaining.splice(index, 1)
          index -= 1
          progressed = true
        }
        if (!progressed) throw new BadRequestError('Collection folders contain a parent cycle and cannot be duplicated')
      }
      for (const request of sourceRequests) {
        const cloned = toSavedRequest(
          structuredClone(request),
          {
            collectionId: clone.id,
            folderId: request.folderId === null ? null : (folderMap.get(request.folderId) ?? null),
            sortOrder: request.sortOrder,
          },
          now,
        )
        this.#repo.createRequest({ ...cloned, name: request.name })
      }
      return clone
    })
  }

  /** Create a folder inside a collection or under another folder of the same collection. */
  createFolder(input: FolderCreateInput): Folder {
    this.#repo.getCollection(input.collectionId)
    if (input.parentFolderId !== null) this.#assertFolderInCollection(input.parentFolderId, input.collectionId)
    const now = new Date().toISOString()
    const folder: Folder = {
      id: brand<string, 'FolderId'>(newId()),
      collectionId: input.collectionId,
      parentFolderId: input.parentFolderId,
      name: input.name,
      description: input.description,
      sortOrder: this.#repo.nextFolderSortOrder(input.collectionId, input.parentFolderId),
      createdAt: now,
      updatedAt: now,
    }
    return this.#repo.createFolder(folder)
  }

  /** Update a folder's name/description or move it under another folder in the same collection. */
  updateFolder(id: FolderId, input: FolderUpdateInput): Folder {
    const current = this.#repo.getFolder(id)
    let parentFolderId = current.parentFolderId
    if (input.parentFolderId !== undefined && input.parentFolderId !== current.parentFolderId) {
      if (input.parentFolderId === id) throw new BadRequestError('A folder cannot be its own parent')
      if (input.parentFolderId !== null) {
        this.#assertFolderInCollection(input.parentFolderId, current.collectionId)
        this.#assertNoCycle(id, input.parentFolderId)
      }
      parentFolderId = input.parentFolderId
    }
    const next: Folder = {
      ...current,
      name: input.name ?? current.name,
      description: input.description ?? current.description,
      parentFolderId,
      sortOrder: input.parentFolderId !== undefined && input.parentFolderId !== current.parentFolderId
        ? this.#repo.nextFolderSortOrder(current.collectionId, parentFolderId)
        : current.sortOrder,
      updatedAt: new Date().toISOString(),
    }
    return this.#repo.updateFolder(next)
  }

  /** Delete a folder tree and its requests. */
  deleteFolder(id: FolderId): void {
    this.#repo.deleteFolderTree(id)
  }

  /** Deep-copy a folder subtree into its current parent. */
  duplicateFolder(id: FolderId): Folder {
    const source = this.#repo.getFolder(id)
    const allFolders = this.#repo.listFolders(source.collectionId)
    const allRequests = this.#repo.listRequestsByCollection(source.collectionId)
    const descendants = new Set<FolderId>([id])
    let changed = true
    while (changed) {
      changed = false
      for (const folder of allFolders) {
        if (folder.parentFolderId !== null && descendants.has(folder.parentFolderId) && !descendants.has(folder.id)) {
          descendants.add(folder.id)
          changed = true
        }
      }
    }
    return inTransaction(this.#db, () => {
      const now = new Date().toISOString()
      const map = new Map<FolderId, FolderId>()
      const roots = allFolders.filter(folder => descendants.has(folder.id))
      const created: Folder[] = []
      while (created.length < roots.length) {
        let progressed = false
        for (const folder of roots) {
          if (map.has(folder.id)) continue
          const isRoot = folder.id === id
          const parentSource = folder.parentFolderId
          if (!isRoot && parentSource !== null && descendants.has(parentSource) && !map.has(parentSource)) continue
          let parentFolderId: FolderId | null
          if (isRoot) {
            parentFolderId = source.parentFolderId
          }
          else {
            parentFolderId = parentSource === null ? null : map.get(parentSource) ?? null
          }
          const cloned: Folder = {
            ...folder,
            id: brand<string, 'FolderId'>(newId()),
            parentFolderId,
            name: isRoot ? `${folder.name} 副本` : folder.name,
            sortOrder: isRoot
              ? this.#repo.nextFolderSortOrder(source.collectionId, parentFolderId)
              : folder.sortOrder,
            createdAt: now,
            updatedAt: now,
          }
          this.#repo.createFolder(cloned)
          map.set(folder.id, cloned.id)
          created.push(cloned)
          progressed = true
        }
        if (!progressed) throw new BadRequestError('Folder tree contains a parent cycle and cannot be duplicated')
      }
      for (const request of allRequests) {
        if (request.folderId === null || !descendants.has(request.folderId)) continue
        const cloned = toSavedRequest(
          structuredClone(request),
          {
            collectionId: source.collectionId,
            folderId: map.get(request.folderId) ?? null,
            sortOrder: request.sortOrder,
          },
          now,
        )
        this.#repo.createRequest(cloned)
      }
      const rootClone = map.get(id)
      if (rootClone === undefined) throw new BadRequestError('Folder duplication failed to create the root folder')
      return this.#repo.getFolder(rootClone)
    })
  }

  /** Create a saved request or HTTP file in a collection or folder. */
  createRequest(input: RequestCreateInput): SavedRequest {
    this.#repo.getCollection(input.collectionId)
    if (input.folderId !== null) this.#assertFolderInCollection(input.folderId, input.collectionId)
    const definition = requestDefinitionSchema.parse(input)
    const placement = {
      collectionId: input.collectionId,
      folderId: input.folderId,
      sortOrder: input.sortOrder ?? this.#repo.nextRequestSortOrder(input.collectionId, input.folderId),
    }
    const kind = input.kind
    const content = kind === 'http' ? input.content : ''
    return this.#repo.createRequest(toSavedRequest({ ...definition, kind, content }, placement))
  }

  /** Update a saved request's definition and optional placement. */
  updateRequest(id: RequestId, input: RequestUpdateInput): SavedRequest {
    const current = this.#repo.getRequest(id)
    if (current.kind !== 'http' && input.content !== undefined) {
      throw new BadRequestError('只有 HTTP 文件请求可以保存文本内容')
    }
    const definition = requestDefinitionSchema.parse(input.definition)
    const nextFolderId = input.folderId === undefined ? current.folderId : input.folderId
    if (nextFolderId !== null) this.#assertFolderInCollection(nextFolderId, current.collectionId)
    const moved = nextFolderId !== current.folderId
    const next: SavedRequest = {
      ...definition,
      id: current.id,
      kind: current.kind,
      content: current.kind === 'http' ? (input.content ?? current.content) : '',
      collectionId: current.collectionId,
      folderId: nextFolderId,
      sortOrder: input.sortOrder ?? (moved ? this.#repo.nextRequestSortOrder(current.collectionId, nextFolderId) : current.sortOrder),
      createdAt: current.createdAt,
      updatedAt: new Date().toISOString(),
    }
    return this.#repo.updateRequest(next)
  }

  /** Move or reorder one request inside or across collections and folders. */
  moveRequest(id: RequestId, input: RequestMoveInput): SavedRequest {
    const request = this.#repo.getRequest(id)
    this.#repo.getCollection(input.collectionId)
    if (input.folderId !== null) this.#assertFolderInCollection(input.folderId, input.collectionId)
    if ((input.beforeRequestId ?? null) !== null && (input.afterRequestId ?? null) !== null) {
      throw new BadRequestError('beforeRequestId 与 afterRequestId 只能指定一个')
    }
    return inTransaction(this.#db, () => {
      const now = new Date().toISOString()
      const sameScope = request.collectionId === input.collectionId && request.folderId === input.folderId
      if (!sameScope) {
        const remaining = this.#scopeNodes(request.collectionId, request.folderId)
          .filter(node => !(node.kind === 'request' && node.request.id === request.id))
        this.#applyScopeOrder(remaining, null, now)
      }
      const targets = this.#scopeNodes(input.collectionId, input.folderId)
        .filter(node => !(node.kind === 'request' && node.request.id === request.id))
      let insertAt = targets.length
      const beforeId = input.beforeRequestId ?? null
      const afterId = input.afterRequestId ?? null
      const anchorId = beforeId !== null ? beforeId : afterId
      if (anchorId !== null) {
        const index = targets.findIndex(node => node.kind === 'request' && node.request.id === anchorId)
        if (index < 0) throw new BadRequestError('参考请求不在目标集合或文件夹中')
        insertAt = beforeId !== null ? index : index + 1
      }
      const moved: SavedRequest = {
        ...request,
        collectionId: input.collectionId,
        folderId: input.folderId,
        updatedAt: now,
      }
      const ordered: ScopeNode[] = [
        ...targets.slice(0, insertAt),
        { kind: 'request', request: moved },
        ...targets.slice(insertAt),
      ]
      this.#applyScopeOrder(ordered, request.id, now)
      return this.#repo.getRequest(id)
    })
  }

  /** Sorted folder/request siblings in one collection scope, matching the client tree order. */
  #scopeNodes(collectionId: CollectionId, folderId: FolderId | null): ScopeNode[] {
    const nodes: ScopeNode[] = [
      ...this.#repo.listFolders(collectionId)
        .filter(folder => folder.parentFolderId === folderId)
        .map((folder): ScopeNode => ({ kind: 'folder', folder })),
      ...this.#repo.listRequestsByCollection(collectionId)
        .filter(request => request.folderId === folderId)
        .map((request): ScopeNode => ({ kind: 'request', request })),
    ]
    nodes.sort((left, right) => {
      const leftOrder = left.kind === 'folder' ? left.folder.sortOrder : left.request.sortOrder
      const rightOrder = right.kind === 'folder' ? right.folder.sortOrder : right.request.sortOrder
      if (leftOrder !== rightOrder) return leftOrder - rightOrder
      const leftName = left.kind === 'folder' ? left.folder.name : left.request.name
      const rightName = right.kind === 'folder' ? right.folder.name : right.request.name
      return leftName.localeCompare(rightName)
    })
    return nodes
  }

  /** Persist sequential sort orders for a scope; the moved request receives a fresh timestamp. */
  #applyScopeOrder(nodes: readonly ScopeNode[], movedRequestId: RequestId | null, now: string): void {
    nodes.forEach((node, index) => {
      if (node.kind === 'folder') {
        if (node.folder.sortOrder !== index) this.#repo.updateFolder({ ...node.folder, sortOrder: index })
        return
      }
      const isMoved = node.request.id === movedRequestId
      if (node.request.sortOrder === index && !isMoved) return
      this.#repo.updateRequest({
        ...node.request,
        sortOrder: index,
        updatedAt: isMoved ? now : node.request.updatedAt,
      })
    })
  }

  /** Delete a saved request and detach its history rows. */
  deleteRequest(id: RequestId): void {
    this.#repo.deleteRequest(id)
  }

  /** Duplicate a saved request next to the original. */
  duplicateRequest(id: RequestId): SavedRequest {
    const source = this.#repo.getRequest(id)
    const now = new Date().toISOString()
    const clone = toSavedRequest(
      { ...structuredClone(source), name: `${source.name} 副本` },
      {
        collectionId: source.collectionId,
        folderId: source.folderId,
        sortOrder: this.#repo.nextRequestSortOrder(source.collectionId, source.folderId),
      },
      now,
    )
    return this.#repo.createRequest(clone)
  }

  /** Assert a folder exists and belongs to the given collection. */
  #assertFolderInCollection(folderId: FolderId, collectionId: CollectionId): Folder {
    const folder = this.#repo.getFolder(folderId)
    if (folder.collectionId !== collectionId) {
      throw new BadRequestError('Folder does not belong to the target collection')
    }
    return folder
  }

  /** Reject moving a folder under one of its own descendants. */
  #assertNoCycle(folderId: FolderId, newParentId: FolderId): void {
    const folders = this.#repo.listFolders(this.#repo.getFolder(folderId).collectionId)
    const byId = new Map(folders.map(folder => [folder.id, folder]))
    let cursor: FolderId | null = newParentId
    while (cursor !== null) {
      if (cursor === folderId) throw new BadRequestError('A folder cannot be moved under its own descendant')
      cursor = byId.get(cursor)?.parentFolderId ?? null
    }
  }
}

/** Unused import guard retained for typed environment references in future APIs. */
export type { EnvironmentId, NotFoundError }
