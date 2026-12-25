/**
 * HTTP file collection execution: parse the stored text file on the host and send one request
 * using the regular HttpService, with file-level variables as local scope values.
 */

import {
  BadRequestError,
  httpFileRequestToDefinition,
  parseHttpFile,
  type HttpFileSendInput,
  type SendRequestResult,
} from '@postman-studio/shared'
import type { CollectionRepository } from '../repositories/collection-repository.js'
import type { HttpService } from './http-service.js'

/** Execute requests defined in HTTP-file collections. */
export class HttpFileService {
  readonly #collections: CollectionRepository
  readonly #http: HttpService

  constructor(collections: CollectionRepository, http: HttpService) {
    this.#collections = collections
    this.#http = http
  }

  /**
   * Parse and send one request from an HTTP file collection.
   * @param input - Workspace, collection, request index and optional unsaved content.
   * @returns The regular send result, including history id and raw response.
   */
  async send(input: HttpFileSendInput): Promise<SendRequestResult> {
    const collection = this.#collections.getCollection(input.collectionId)
    if (collection.workspaceId !== input.workspaceId) {
      throw new BadRequestError('Collection does not belong to the selected workspace')
    }
    if (collection.kind !== 'http') {
      throw new BadRequestError('Collection is not an HTTP file collection')
    }
    const parsed = parseHttpFile(input.content ?? collection.content)
    const request = parsed.requests.find(candidate => candidate.index === input.requestIndex)
    if (request === undefined) {
      throw new BadRequestError('Request is not present in the HTTP file')
    }
    const definition = httpFileRequestToDefinition(request)
    return this.#http.sendRequest({
      workspaceId: input.workspaceId,
      request: definition,
      collectionId: collection.id,
      environmentId: input.environmentId,
      requestId: null,
      localVariables: parsed.parameters,
    })
  }
}
