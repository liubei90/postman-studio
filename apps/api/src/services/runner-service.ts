/**
 * Collection runner: executes a collection or selected requests repeatedly with iteration data.
 */

import {
  requestDefinitionSchema,
  type CollectionId,
  type Folder,
  type FolderId,
  type RunnerInput,
  type RunnerRequestResult,
  type RunnerResult,
  type SavedRequest,
} from '@postman-studio/shared'
import type { CollectionRepository } from '../repositories/collection-repository.js'
import type { HttpService } from './http-service.js'

type TreeNode =
  | { sortOrder: number; name: string; kind: 'folder'; folder: Folder }
  | { sortOrder: number; name: string; kind: 'request'; request: SavedRequest }

/** Execute collections sequentially with Postman runner semantics. */
export class RunnerService {
  readonly #collections: CollectionRepository
  readonly #http: HttpService

  constructor(collections: CollectionRepository, http: HttpService) {
    this.#collections = collections
    this.#http = http
  }

  /**
   * Run a collection or a selected list of requests.
   * @param input - Runner configuration.
   * @returns Per-request results and summary counts.
   */
  async run(input: RunnerInput): Promise<RunnerResult> {
    const startedAt = Date.now()
    const collection = this.#collections.getCollection(input.collectionId)
    const queue = this.#selectQueue(collection.id, input)
    const results: RunnerRequestResult[] = []
    let stopped = false
    let completedIterations = 0
    for (let iteration = 1; iteration <= input.iterations; iteration += 1) {
      completedIterations = iteration
      const dataRow = input.dataRows.length === 0 ? {} : input.dataRows[(iteration - 1) % input.dataRows.length] ?? {}
      let index = 0
      let steps = 0
      const maxSteps = Math.max(100, queue.length * 10)
      let iterationStopped = false
      while (index < queue.length && steps < maxSteps) {
        steps += 1
        const request = queue[index]
        if (request === undefined) break
        const definition = requestDefinitionSchema.parse(request)
        const execution = await this.#http.executeForRunner(
          {
            workspaceId: input.workspaceId,
            request: definition,
            collectionId: input.collectionId,
            environmentId: input.environmentId,
            requestId: request.id,
          },
          {
            iteration: iteration - 1,
            iterationCount: input.iterations,
            iterationData: dataRow,
            saveHistory: false,
          },
        )
        const response = execution.response
        const error = response.error ?? response.scriptError
        const testFailed = response.testResults.some(result => !result.passed)
        results.push({
          iteration,
          requestId: request.id,
          name: request.name,
          method: response.request.method === '' ? definition.method : response.request.method,
          url: response.request.url === '' ? definition.url : response.request.url,
          status: response.error !== null && response.status === 0 ? null : response.status,
          durationMs: response.durationMs,
          sizeBytes: response.sizeBytes,
          error,
          tests: response.testResults,
          skipped: false,
        })
        if (input.stopOnError && (error !== null || testFailed)) {
          stopped = true
          iterationStopped = true
          break
        }
        if (execution.nextRequestSet) {
          if (execution.nextRequest === null) {
            stopped = true
            iterationStopped = true
            break
          }
          const target = queue.find(candidate => candidate.id === execution.nextRequest || candidate.name === execution.nextRequest)
          if (target === undefined) {
            stopped = true
            iterationStopped = true
            break
          }
          index = queue.indexOf(target)
          continue
        }
        index += 1
        if (input.delayMs > 0 && index < queue.length) await delay(input.delayMs)
      }
      if (iterationStopped) break
      if (iteration < input.iterations && input.delayMs > 0) await delay(input.delayMs)
    }
    const errors = results.filter(result => result.error !== null).length
    const failed = results.filter(result => result.error === null && result.tests.some(test => !test.passed)).length
    const passed = results.length - errors - failed
    return {
      runId: globalThis.crypto.randomUUID(),
      startedAt: new Date(startedAt).toISOString(),
      durationMs: Date.now() - startedAt,
      iterations: completedIterations,
      results,
      stopped,
      summary: { total: results.length, passed, failed, errors },
    }
  }

  /** Select the ordered request queue from the collection tree or explicit ids. */
  #selectQueue(collectionId: CollectionId, input: RunnerInput): SavedRequest[] {
    const all = this.#flatten(collectionId)
    if (input.requestIds === null) return all
    const byId = new Map(all.map(request => [request.id as string, request]))
    const selected: SavedRequest[] = []
    for (const id of input.requestIds) {
      const request = byId.get(id)
      if (request !== undefined && !selected.includes(request)) selected.push(request)
    }
    return selected
  }

  /** Flatten collection items in tree order (mixed folder/request ordering). */
  #flatten(collectionId: CollectionId): SavedRequest[] {
    const folders = this.#collections.listFolders(collectionId)
    const requests = this.#collections.listRequestsByCollection(collectionId)
    const collect = (parentFolderId: FolderId | null): SavedRequest[] => {
      const nodes: TreeNode[] = []
      for (const folder of folders) {
        if (folder.parentFolderId !== parentFolderId) continue
        nodes.push({ sortOrder: folder.sortOrder, name: folder.name, kind: 'folder', folder })
      }
      for (const request of requests) {
        if (request.kind !== 'request') continue
        if (request.folderId !== parentFolderId) continue
        nodes.push({ sortOrder: request.sortOrder, name: request.name, kind: 'request', request })
      }
      nodes.sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name))
      const out: SavedRequest[] = []
      for (const node of nodes) {
        if (node.kind === 'folder') out.push(...collect(node.folder.id))
        else out.push(node.request)
      }
      return out
    }
    return collect(null)
  }
}

/** Wait between requests in a run. */
function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}
