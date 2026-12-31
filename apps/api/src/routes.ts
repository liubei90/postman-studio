/**
 * API route table. Handlers parse and validate input, call one service, and return its result;
 * the wrapper serializes every success as an ApiEnvelope.
 */

import {
  acpConfigSchema,
  acpSendSchema,
  acpWorkspaceRequestSchema,
  codegenSchema,
  collectionCreateSchema,
  collectionIdSchema,
  collectionImportSchema,
  collectionUpdateSchema,
  cookieClearSchema,
  cookieIdSchema,
  curlImportSchema,
  environmentCreateSchema,
  environmentIdSchema,
  environmentImportSchema,
  environmentUpdateSchema,
  folderCreateSchema,
  folderIdSchema,
  folderUpdateSchema,
  historyClearSchema,
  historyIdSchema,
  httpFileSendSchema,
  requestCreateSchema,
  requestIdSchema,
  requestMoveSchema,
  requestUpdateSchema,
  runnerInputSchema,
  sendRequestSchema,
  settingsUpdateSchema,
  workspaceCreateSchema,
  workspaceIdSchema,
  workspaceUiStateSchema,
  workspaceUpdateSchema,
  type HealthReport,
} from '@postman-studio/shared'
import type { Application } from './application.js'
import { pathParam, readJsonBody, sendJson, validateInput } from './http-error.js'
import { Router } from './router.js'
import { parseCurlCommand } from './services/curl-import.js'

/** Route context passed to handlers. */
interface RouteContext {
  params: Record<string, string>
  query: URLSearchParams
  body: unknown
}

/** Handler receiving parsed request state. */
type Handler = (context: RouteContext) => unknown

/**
 * Build the router for all API endpoints.
 * @param app - Application instance.
 * @returns Configured router.
 */
export function createApiRouter(app: Application): Router {
  const router = new Router()
  const register = (method: string, path: string, handler: Handler): void => {
    router.add(method, path, async (params, request, response) => {
      let body: unknown
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        body = await readJsonBody(request, { maxBytes: app.config.maxJsonBodyBytes })
      }
      const url = new URL(request.url ?? '/', 'http://localhost')
      const data = await handler({ params, query: url.searchParams, body })
      sendJson(response, 200, { ok: true, data })
    })
  }

  register('GET', '/api/health', (): HealthReport => ({
    status: 'ok',
    version: app.config.version,
    databasePath: app.config.dbPath,
    uptimeSeconds: Math.floor(process.uptime()),
  }))
  register('GET', '/api/state', () => app.snapshot())

  register('PUT', '/api/settings', ctx => app.services.workspaces.updateSettings(
    validateInput(settingsUpdateSchema, ctx.body, 'settings'),
  ))
  register('POST', '/api/workspaces', ctx => app.services.workspaces.create(
    validateInput(workspaceCreateSchema, ctx.body, 'workspace'),
  ))
  register('PATCH', '/api/workspaces/:id', ctx => app.services.workspaces.update(
    workspaceIdSchema.parse(pathParam(ctx.params, 'id')),
    validateInput(workspaceUpdateSchema, ctx.body, 'workspace'),
  ))
  register('DELETE', '/api/workspaces/:id', (ctx) => {
    app.services.workspaces.delete(workspaceIdSchema.parse(pathParam(ctx.params, 'id')))
    return { deleted: true }
  })
  register('POST', '/api/workspaces/:id/activate', ctx => app.services.workspaces.activate(
    workspaceIdSchema.parse(pathParam(ctx.params, 'id')),
  ))
  register('PUT', '/api/workspaces/:id/ui-state', ctx => app.services.workspaces.saveUiState(
    workspaceIdSchema.parse(pathParam(ctx.params, 'id')),
    validateInput(workspaceUiStateSchema, ctx.body, 'uiState'),
  ))

  register('POST', '/api/collections', ctx => app.services.collections.create(
    validateInput(collectionCreateSchema, ctx.body, 'collection'),
  ))
  register('PATCH', '/api/collections/:id', ctx => app.services.collections.update(
    collectionIdSchema.parse(pathParam(ctx.params, 'id')),
    validateInput(collectionUpdateSchema, ctx.body, 'collection'),
  ))
  register('DELETE', '/api/collections/:id', (ctx) => {
    app.services.collections.delete(collectionIdSchema.parse(pathParam(ctx.params, 'id')))
    return { deleted: true }
  })
  register('POST', '/api/collections/:id/duplicate', ctx => app.services.collections.duplicate(
    collectionIdSchema.parse(pathParam(ctx.params, 'id')),
  ))
  register('GET', '/api/collections/:id/export', ctx => app.services.transfer.exportCollection(
    collectionIdSchema.parse(pathParam(ctx.params, 'id')),
  ))
  register('POST', '/api/import/collection', ctx => app.services.transfer.importCollection(
    validateInput(collectionImportSchema, ctx.body, 'collectionImport'),
  ))

  register('POST', '/api/folders', ctx => app.services.collections.createFolder(
    validateInput(folderCreateSchema, ctx.body, 'folder'),
  ))
  register('PATCH', '/api/folders/:id', ctx => app.services.collections.updateFolder(
    folderIdSchema.parse(pathParam(ctx.params, 'id')),
    validateInput(folderUpdateSchema, ctx.body, 'folder'),
  ))
  register('DELETE', '/api/folders/:id', (ctx) => {
    app.services.collections.deleteFolder(folderIdSchema.parse(pathParam(ctx.params, 'id')))
    return { deleted: true }
  })
  register('POST', '/api/folders/:id/duplicate', ctx => app.services.collections.duplicateFolder(
    folderIdSchema.parse(pathParam(ctx.params, 'id')),
  ))

  register('POST', '/api/requests', ctx => app.services.collections.createRequest(
    validateInput(requestCreateSchema, ctx.body, 'request'),
  ))
  register('PATCH', '/api/requests/:id', ctx => app.services.collections.updateRequest(
    requestIdSchema.parse(pathParam(ctx.params, 'id')),
    validateInput(requestUpdateSchema, ctx.body, 'request'),
  ))
  register('DELETE', '/api/requests/:id', (ctx) => {
    app.services.collections.deleteRequest(requestIdSchema.parse(pathParam(ctx.params, 'id')))
    return { deleted: true }
  })
  register('POST', '/api/requests/:id/duplicate', ctx => app.services.collections.duplicateRequest(
    requestIdSchema.parse(pathParam(ctx.params, 'id')),
  ))
  register('POST', '/api/requests/:id/move', ctx => app.services.collections.moveRequest(
    requestIdSchema.parse(pathParam(ctx.params, 'id')),
    validateInput(requestMoveSchema, ctx.body, 'requestMove'),
  ))

  register('POST', '/api/environments', ctx => app.services.environments.create(
    validateInput(environmentCreateSchema, ctx.body, 'environment'),
  ))
  register('PATCH', '/api/environments/:id', ctx => app.services.environments.update(
    environmentIdSchema.parse(pathParam(ctx.params, 'id')),
    validateInput(environmentUpdateSchema, ctx.body, 'environment'),
  ))
  register('DELETE', '/api/environments/:id', (ctx) => {
    app.services.environments.delete(environmentIdSchema.parse(pathParam(ctx.params, 'id')))
    return { deleted: true }
  })
  register('POST', '/api/environments/:id/duplicate', ctx => app.services.environments.duplicate(
    environmentIdSchema.parse(pathParam(ctx.params, 'id')),
  ))
  register('GET', '/api/environments/:id/export', ctx => app.services.transfer.exportEnvironment(
    environmentIdSchema.parse(pathParam(ctx.params, 'id')),
  ))
  register('POST', '/api/import/environment', ctx => app.services.transfer.importEnvironment(
    validateInput(environmentImportSchema, ctx.body, 'environmentImport'),
  ))

  register('GET', '/api/history/:id', ctx => app.history(pathParam(ctx.params, 'id')))
  register('DELETE', '/api/history/:id', (ctx) => {
    app.repos.history.delete(historyIdSchema.parse(pathParam(ctx.params, 'id')))
    return { deleted: true }
  })
  register('POST', '/api/history/clear', (ctx) => {
    const input = validateInput(historyClearSchema, ctx.body, 'historyClear')
    app.repos.history.clear(input.workspaceId)
    return { cleared: true }
  })

  register('DELETE', '/api/cookies/:id', (ctx) => {
    app.repos.cookies.delete(cookieIdSchema.parse(pathParam(ctx.params, 'id')))
    return { deleted: true }
  })
  register('POST', '/api/cookies/clear', (ctx) => {
    const input = validateInput(cookieClearSchema, ctx.body, 'cookieClear')
    app.repos.cookies.clear(input.workspaceId)
    return { cleared: true }
  })

  register('POST', '/api/http/send', async ctx => app.services.http.sendRequest(
    validateInput(sendRequestSchema, ctx.body, 'request'),
  ))
  register('POST', '/api/http/raw-request', ctx => app.services.http.previewRawRequest(
    validateInput(sendRequestSchema, ctx.body, 'request'),
  ))
  register('POST', '/api/http-file/send', async ctx => app.services.httpFiles.send(
    validateInput(httpFileSendSchema, ctx.body, 'httpFileSend'),
  ))
  register('POST', '/api/codegen', ctx => app.services.codegen.generate(
    validateInput(codegenSchema, ctx.body, 'codegen'),
  ))
  register('POST', '/api/curl/import', (ctx) => {
    const input = validateInput(curlImportSchema, ctx.body, 'curlImport')
    return { request: parseCurlCommand(input.text) }
  })
  register('POST', '/api/runner/run', async ctx => app.services.runner.run(
    validateInput(runnerInputSchema, ctx.body, 'runner'),
  ))

  register('GET', '/api/acp/state', (ctx) => {
    const requested = ctx.query.get('workspaceId')
    if (requested === null) return app.services.acp.state(app.services.workspaces.activeId())
    return app.services.acp.state(workspaceIdSchema.parse(requested))
  })
  register('POST', '/api/acp/connect', async ctx => app.services.acp.connect(
    validateInput(acpWorkspaceRequestSchema, ctx.body, 'acp').workspaceId,
  ))
  register('POST', '/api/acp/send', ctx => app.services.acp.send(
    validateInput(acpSendSchema, ctx.body, 'acpSend'),
  ))
  register('POST', '/api/acp/config', async (ctx) => {
    const input = validateInput(acpConfigSchema, ctx.body, 'acpConfig')
    return app.services.acp.setConfig(input.workspaceId, input.configId, input.value)
  })
  register('POST', '/api/acp/cancel', ctx => app.services.acp.cancel(
    validateInput(acpWorkspaceRequestSchema, ctx.body, 'acp').workspaceId,
  ))
  register('POST', '/api/acp/reset', async ctx => app.services.acp.reset(
    validateInput(acpWorkspaceRequestSchema, ctx.body, 'acp').workspaceId,
  ))

  return router
}
