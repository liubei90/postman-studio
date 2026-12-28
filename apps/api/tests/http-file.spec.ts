import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type {
  AppSnapshot,
  Collection,
  Environment,
  HistoryRecord,
  SendRequestResult,
} from '@postman-studio/shared'
import { apiOk, apiRaw, createHarness, startEchoServer, type EchoServer, type TestHarness } from './harness.js'

interface EchoPayload {
  method: string
  path: string
  query: Record<string, string>
  headers: Record<string, string>
  bodyText: string
  bodyLength: number
}

describe('HTTP file collections', () => {
  let harness: TestHarness
  let echo: EchoServer

  beforeAll(async () => {
    echo = await startEchoServer()
  })

  afterAll(async () => {
    await echo.close()
  })

  beforeEach(async () => {
    harness = await createHarness()
  })

  afterEach(async () => {
    await harness.close()
  })

  function fileContent(base: string, suffix = ''): string {
    return [
      "@baseUrl = '" + base + "'",
      "@Authorization = 'file-token'",
      '@name = world',
      '',
      'POST {{baseUrl}}/echo?from=file' + suffix,
      'Authorization: Bearer {{Authorization }}',
      '{',
      '  "hello": "{{name}}"',
      '}',
      '',
      '### Second request',
      'GET {{baseUrl}}/echo?second=1',
      '',
    ].join('\n')
  }

  it('creates, updates, duplicates and restricts HTTP file collections', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const content = fileContent(echo.url)
    const created = await apiOk<Collection>(harness, 'POST', '/api/collections', {
      workspaceId: ws,
      name: 'Npc API',
      description: 'Plain text requests',
      kind: 'http',
      content,
    })
    expect(created.kind).toBe('http')
    expect(created.content).toBe(content)

    const state = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    expect(state.collections.find(collection => collection.id === created.id)?.content).toBe(content)

    const updated = await apiOk<Collection>(harness, 'PATCH', `/api/collections/${created.id}`, {
      content: fileContent(echo.url, '&edited=1'),
    })
    expect(updated.content).toContain('edited=1')

    const duplicate = await apiOk<Collection>(harness, 'POST', `/api/collections/${created.id}/duplicate`)
    expect(duplicate.kind).toBe('http')
    expect(duplicate.content).toContain('edited=1')
    expect(duplicate.name).toBe('Npc API Copy')

    const folder = await apiRaw(harness, 'POST', '/api/folders', { collectionId: created.id, name: 'Nope', description: '' })
    expect(folder.status).toBe(400)
    const request = await apiRaw(harness, 'POST', '/api/requests', {
      collectionId: created.id,
      name: 'Nope',
      method: 'GET',
      url: 'https://example.test',
    })
    expect(request.status).toBe(400)
    const exportResult = await apiRaw(harness, 'GET', `/api/collections/${created.id}/export`)
    expect(exportResult.status).toBe(400)

    const folderCollection = await apiOk<Collection>(harness, 'POST', '/api/collections', {
      workspaceId: ws,
      name: 'Folder Collection',
    })
    expect(folderCollection.kind).toBe('folder')
    const contentOnFolder = await apiRaw(harness, 'PATCH', `/api/collections/${folderCollection.id}`, { content: 'x' })
    expect(contentOnFolder.status).toBe(400)
  })

  it('executes requests from the host-parsed file with file variables, auth and environment precedence', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const env = await apiOk<Environment>(harness, 'POST', '/api/environments', {
      workspaceId: ws,
      name: 'Env',
      variables: [{ key: 'Authorization', initialValue: 'env-token', currentValue: 'env-token', enabled: true }],
    })
    const created = await apiOk<Collection>(harness, 'POST', '/api/collections', {
      workspaceId: ws,
      name: 'Npc API',
      kind: 'http',
      content: fileContent(echo.url),
    })
    const result = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      collectionId: created.id,
      requestIndex: 0,
      environmentId: env.id,
    })
    expect(result.response.status).toBe(200)
    expect(result.response.error).toBeNull()
    const payload = JSON.parse(result.response.body) as EchoPayload
    expect(payload.method).toBe('POST')
    expect(payload.query.from).toBe('file')
    expect(payload.headers.authorization).toBe('Bearer file-token')
    expect(payload.headers['content-type']).toBe('application/json')
    expect(JSON.parse(payload.bodyText)).toEqual({ hello: 'world' })

    const history = await apiOk<HistoryRecord>(harness, 'GET', `/api/history/${result.historyId ?? ''}`)
    expect(history.collectionId).toBe(created.id)
    expect(history.url).toContain('/echo?from=file')

    const second = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      collectionId: created.id,
      requestIndex: 1,
      environmentId: null,
    })
    expect((JSON.parse(second.response.body) as EchoPayload).query.second).toBe('1')
  })

  it('captures named responses and resolves response variables across chained requests', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const content = [
      "@baseUrl = '" + echo.url + "'",
      '',
      '# @name login',
      'GET {{baseUrl}}/echo?step=first',
      'X-Seed: seed-value',
      '',
      '@step = #res1.query.step',
      '@seed = #login.headers["x-seed"]',
      '@total = #res1.bodyLength',
      '',
      'GET {{baseUrl}}/echo?step={{step}}&total={{total}}',
      'Authorization: Bearer {{seed}}',
    ].join('\n')
    const created = await apiOk<Collection>(harness, 'POST', '/api/collections', {
      workspaceId: ws,
      name: 'Chained API',
      kind: 'http',
      content,
    })
    const first = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      collectionId: created.id,
      requestIndex: 0,
      environmentId: null,
    })
    const firstPayload = JSON.parse(first.response.body) as EchoPayload
    expect(firstPayload.query.step).toBe('first')

    const second = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      collectionId: created.id,
      requestIndex: 1,
      environmentId: null,
    })
    const secondPayload = JSON.parse(second.response.body) as EchoPayload
    expect(secondPayload.query.step).toBe('first')
    expect(secondPayload.query.total).toBe(String(firstPayload.bodyLength))
    expect(secondPayload.headers.authorization).toBe('Bearer seed-value')

    const changed = content.replace('X-Seed: seed-value', 'X-Seed: changed-seed')
    const stale = await apiRaw(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      collectionId: created.id,
      requestIndex: 1,
      environmentId: null,
      content: changed,
    })
    expect(stale.status).toBe(400)
    expect(stale.envelope).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } })
    if (!stale.envelope.ok) expect(stale.envelope.error.message).toContain('stale')

    await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      collectionId: created.id,
      requestIndex: 0,
      environmentId: null,
      content: changed,
    })
    const refreshed = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      collectionId: created.id,
      requestIndex: 1,
      environmentId: null,
      content: changed,
    })
    expect((JSON.parse(refreshed.response.body) as EchoPayload).headers.authorization).toBe('Bearer changed-seed')
  })

  it('reports missing response paths clearly without sending the dependent request', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const content = [
      "@baseUrl = '" + echo.url + "'",
      '',
      'GET {{baseUrl}}/echo?step=first',
      '',
      '@token = #res1.data.missing',
      '',
      'GET {{baseUrl}}/echo?token={{token}}',
    ].join('\n')
    const created = await apiOk<Collection>(harness, 'POST', '/api/collections', {
      workspaceId: ws,
      name: 'Broken Chain',
      kind: 'http',
      content,
    })
    const first = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      collectionId: created.id,
      requestIndex: 0,
      environmentId: null,
    })
    expect(first.response.status).toBe(200)
    const dependent = await apiRaw(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      collectionId: created.id,
      requestIndex: 1,
      environmentId: null,
    })
    expect(dependent.status).toBe(400)
    expect(dependent.envelope).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } })
    if (!dependent.envelope.ok) {
      expect(dependent.envelope.error.message).toContain('@token')
      expect(dependent.envelope.error.message).toContain('Property "data" was not found')
    }
  })

  it('uses unsaved content overrides without mutating stored content and rejects invalid requests', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const stored = fileContent(echo.url)
    const created = await apiOk<Collection>(harness, 'POST', '/api/collections', {
      workspaceId: ws,
      name: 'Npc API',
      kind: 'http',
      content: stored,
    })
    const override = fileContent(echo.url, '&override=1')
    const result = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      collectionId: created.id,
      requestIndex: 0,
      environmentId: null,
      content: override,
    })
    expect((JSON.parse(result.response.body) as EchoPayload).query.override).toBe('1')
    const state = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    expect(state.collections.find(collection => collection.id === created.id)?.content).toBe(stored)

    const badIndex = await apiRaw(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      collectionId: created.id,
      requestIndex: 99,
      environmentId: null,
    })
    expect(badIndex.status).toBe(400)

    const folder = await apiOk<Collection>(harness, 'POST', '/api/collections', { workspaceId: ws, name: 'Folder' })
    const folderSend = await apiRaw(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      collectionId: folder.id,
      requestIndex: 0,
      environmentId: null,
    })
    expect(folderSend.status).toBe(400)
  })
})
