import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer as createHttpsServer } from 'node:https'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type {
  AppSnapshot,
  Collection,
  Environment,
  HistoryRecord,
  SavedRequest,
  SendRequestResult,
} from '@postman-studio/shared'
import { apiOk, apiRaw, createHarness, startEchoServer, type EchoServer, type RawResponse, type TestHarness } from './harness.js'

interface EchoPayload {
  method: string
  path: string
  query: Record<string, string>
  headers: Record<string, string>
  bodyText: string
  bodyLength: number
}

interface ScriptedResponseBody {
  token: string
  direct: string
  payload: { token: string; appId: string; stamp: string }
}

function md5Hex(value: string): string {
  return createHash('md5').update(value).digest('hex')
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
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

  async function createHttpFile(workspaceId: AppSnapshot['activeWorkspaceId'], name: string, content: string): Promise<SavedRequest> {
    const collection = await apiOk<Collection>(harness, 'POST', '/api/collections', {
      workspaceId,
      name,
      description: '',
    })
    return apiOk<SavedRequest>(harness, 'POST', '/api/requests', {
      collectionId: collection.id,
      name,
      kind: 'http',
      content,
    })
  }

  it('creates, updates, duplicates and exports HTTP file requests inside collections', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const content = fileContent(echo.url)
    const collection = await apiOk<Collection>(harness, 'POST', '/api/collections', {
      workspaceId: ws,
      name: 'Npc API',
      description: 'Plain text requests',
    })
    const created = await apiOk<SavedRequest>(harness, 'POST', '/api/requests', {
      collectionId: collection.id,
      name: 'Npc API',
      kind: 'http',
      content,
    })
    expect(created.kind).toBe('http')
    expect(created.content).toBe(content)
    expect(created.collectionId).toBe(collection.id)

    const state = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    expect(state.requests.find(request => request.id === created.id)?.content).toBe(content)

    const updated = await apiOk<SavedRequest>(harness, 'PATCH', `/api/requests/${created.id}`, {
      definition: { ...created, name: created.name },
      content: fileContent(echo.url, '&edited=1'),
    })
    expect(updated.content).toContain('edited=1')

    const duplicate = await apiOk<SavedRequest>(harness, 'POST', `/api/requests/${created.id}/duplicate`)
    expect(duplicate.kind).toBe('http')
    expect(duplicate.content).toContain('edited=1')
    expect(duplicate.name).toBe('Npc API 副本')

    const exported = await apiOk<{ content: string }>(harness, 'GET', `/api/collections/${collection.id}/export`)
    expect(exported.content).not.toContain('from=file')

    const folder = await apiOk<{ id: string }>(harness, 'POST', '/api/folders', {
      collectionId: collection.id,
      name: 'Nested',
      description: '',
    })
    const inFolder = await apiOk<SavedRequest>(harness, 'PATCH', `/api/requests/${created.id}`, {
      definition: { ...updated },
      folderId: folder.id,
    })
    expect(inFolder.folderId).toBe(folder.id)
  })

  it('executes requests from the host-parsed file with file variables, auth and environment precedence', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const env = await apiOk<Environment>(harness, 'POST', '/api/environments', {
      workspaceId: ws,
      name: 'Env',
      variables: [{ key: 'Authorization', initialValue: 'env-token', currentValue: 'env-token', enabled: true }],
    })
    const created = await createHttpFile(ws, 'Npc API', fileContent(echo.url))
    const result = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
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
    expect(history.collectionId).toBe(created.collectionId)
    expect(history.url).toContain('/echo?from=file')

    const second = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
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
    const created = await createHttpFile(ws, 'Chained API', content)
    const first = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
      requestIndex: 0,
      environmentId: null,
    })
    const firstPayload = JSON.parse(first.response.body) as EchoPayload
    expect(firstPayload.query.step).toBe('first')

    const second = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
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
      requestId: created.id,
      requestIndex: 1,
      environmentId: null,
      content: changed,
    })
    expect(stale.status).toBe(400)
    expect(stale.envelope).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } })
    if (!stale.envelope.ok) expect(stale.envelope.error.message).toContain('已过期')

    await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
      requestIndex: 0,
      environmentId: null,
      content: changed,
    })
    const refreshed = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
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
    const created = await createHttpFile(ws, 'Broken Chain', content)
    const first = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
      requestIndex: 0,
      environmentId: null,
    })
    expect(first.response.status).toBe(200)
    const dependent = await apiRaw(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
      requestIndex: 1,
      environmentId: null,
    })
    expect(dependent.status).toBe(400)
    expect(dependent.envelope).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } })
    if (!dependent.envelope.ok) {
      expect(dependent.envelope.error.message).toContain('@token')
      expect(dependent.envelope.error.message).toContain('未找到属性 "data"')
    }
  })

  it('uses unsaved content overrides without mutating stored content and rejects invalid requests', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const stored = fileContent(echo.url)
    const created = await createHttpFile(ws, 'Npc API', stored)
    const override = fileContent(echo.url, '&override=1')
    const result = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
      requestIndex: 0,
      environmentId: null,
      content: override,
    })
    expect((JSON.parse(result.response.body) as EchoPayload).query.override).toBe('1')
    const state = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    expect(state.requests.find(request => request.id === created.id)?.content).toBe(stored)

    const badIndex = await apiRaw(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
      requestIndex: 99,
      environmentId: null,
    })
    expect(badIndex.status).toBe(400)

    const folder = await apiOk<Collection>(harness, 'POST', '/api/collections', { workspaceId: ws, name: 'Folder' })
    const normalRequest = await apiOk<SavedRequest>(harness, 'POST', '/api/requests', {
      collectionId: folder.id,
      name: 'Normal request',
      method: 'GET',
      url: echo.url + '/echo',
    })
    const notHttpFile = await apiRaw(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: normalRequest.id,
      requestIndex: 0,
      environmentId: null,
    })
    expect(notHttpFile.status).toBe(400)
  })

  it('evaluates embedded JavaScript modules per send with variables and crypto helpers', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const stamp = new Date(2026, 0, 2, 3, 4, 5, 6).getTime()
    const env = await apiOk<Environment>(harness, 'POST', '/api/environments', {
      workspaceId: ws,
      name: 'Script env',
      variables: [
        { key: 'seed', initialValue: 'alpha', currentValue: 'alpha', enabled: true },
        { key: 'stamp', initialValue: String(stamp), currentValue: String(stamp), enabled: true },
      ],
    })
    const content = [
      '# @script auth',
      "const crypto = require('node:crypto')",
      'const seed = variables.seed',
      'function token() {',
      "  return md5(seed + '|' + crypto.createHash('sha256').update(seed).digest('hex'))",
      '}',
      'function payload() {',
      "  return { token: token(), appId: 'app-' + seed, stamp: timeFormat(Number(variables.stamp), 'YYYY-MM-DD HH:mm:ss SSS') }",
      '}',
      'module.exports = { token, payload }',
      '# @end',
      '',
      "@baseUrl = '" + echo.url + "'",
      "@token = '{{@auth.token()}}'",
      '',
      'POST {{baseUrl}}/echo',
      'X-Token: {{@auth.token()}}',
      '',
      '{',
      '  "token": "{{token}}",',
      '  "direct": "{{@auth.token()}}",',
      '  "payload": {{@auth.payload()}}',
      '}',
    ].join('\n')
    const created = await createHttpFile(ws, 'Scripted API', content)
    const send = async (): Promise<{ payload: EchoPayload; body: ScriptedResponseBody }> => {
      const result = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
        workspaceId: ws,
        requestId: created.id,
        requestIndex: 0,
        environmentId: env.id,
      })
      expect(result.response.error).toBeNull()
      expect(result.response.status).toBe(200)
      const payload = JSON.parse(result.response.body) as EchoPayload
      return { payload, body: JSON.parse(payload.bodyText) as ScriptedResponseBody }
    }

    const expectedAlpha = md5Hex('alpha|' + sha256Hex('alpha'))
    const first = await send()
    expect(first.payload.headers['x-token']).toBe(expectedAlpha)
    expect(first.body.token).toBe(expectedAlpha)
    expect(first.body.direct).toBe(expectedAlpha)
    expect(first.body.payload).toEqual({ token: expectedAlpha, appId: 'app-alpha', stamp: '2026-01-02 03:04:05 006' })

    await apiOk<Environment>(harness, 'PATCH', `/api/environments/${env.id}`, {
      variables: [
        { key: 'seed', initialValue: 'alpha', currentValue: 'beta', enabled: true },
        { key: 'stamp', initialValue: String(stamp), currentValue: String(stamp), enabled: true },
      ],
    })
    const expectedBeta = md5Hex('beta|' + sha256Hex('beta'))
    const second = await send()
    expect(second.payload.headers['x-token']).toBe(expectedBeta)
    expect(second.body.token).toBe(expectedBeta)
    expect(second.body.direct).toBe(expectedBeta)
  })

  it('exposes the exact request body text to scripts as request.body', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const content = [
      '# @script auth',
      'function sign() {',
      "  return md5('secret|' + request.body)",
      '}',
      'module.exports = { sign }',
      '# @end',
      '',
      "@name = '世界'",
      '',
      'POST ' + echo.url + '/echo',
      'X-Sign: {{@auth.sign()}}',
      'Content-Type: application/json',
      '',
      '{',
      '  "name": "{{name}}",',
      '  "nested": {',
      '    "n": 1',
      '  }',
      '}',
    ].join('\n')
    const created = await createHttpFile(ws, 'Script request body', content)
    const result = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
      requestIndex: 0,
      environmentId: null,
    })
    expect(result.response.error).toBeNull()
    expect(result.response.status).toBe(200)
    const payload = JSON.parse(result.response.body) as EchoPayload
    expect(payload.bodyText).toBe([
      '{',
      '  "name": "世界",',
      '  "nested": {',
      '    "n": 1',
      '  }',
      '}',
    ].join('\n'))
    expect(payload.headers['x-sign']).toBe(md5Hex('secret|' + payload.bodyText))
  })

  it('rejects reading request.body from a script used inside the request body', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const content = [
      '# @script auth',
      'module.exports = { sign() { return md5(request.body) } }',
      '# @end',
      '',
      'POST ' + echo.url + '/echo',
      'X-Sign: {{@auth.sign()}}',
      '',
      '{"sig":"{{@auth.sign()}}"}',
    ].join('\n')
    const created = await createHttpFile(ws, 'Script request body cycle', content)
    const response = await apiRaw(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
      requestIndex: 0,
      environmentId: null,
    })
    expect(response.status).toBe(400)
    if (!response.envelope.ok) {
      expect(response.envelope.error.message).toContain('request.body')
      expect(response.envelope.error.message).toContain('循环引用')
    }
  })

  it('rejects unknown modules and failing script expressions before sending', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const sendContent = async (content: string): Promise<RawResponse> => {
      const created = await createHttpFile(ws, 'Scripted failure', content)
      return apiRaw(harness, 'POST', '/api/http-file/send', {
        workspaceId: ws,
        requestId: created.id,
        requestIndex: 0,
        environmentId: null,
      })
    }
    const unknown = await sendContent('GET ' + echo.url + '/echo?x={{@missing.value()}}')
    expect(unknown.status).toBe(400)
    expect(unknown.envelope).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } })
    if (!unknown.envelope.ok) expect(unknown.envelope.error.message).toContain('missing')

    const runtime = await sendContent([
      '# @script auth',
      "module.exports = { boom() { throw new Error('boom-now') } }",
      '# @end',
      '',
      'GET ' + echo.url + '/echo?x={{@auth.boom()}}',
    ].join('\n'))
    expect(runtime.status).toBe(400)
    if (!runtime.envelope.ok) {
      expect(runtime.envelope.error.message).toContain('boom-now')
      expect(runtime.envelope.error.message).toContain('第 5 行')
    }

    const undefinedResult = await sendContent([
      '# @script auth',
      'module.exports = { nothing() {} }',
      '# @end',
      '',
      'GET ' + echo.url + '/echo?x={{@auth.nothing()}}',
    ].join('\n'))
    expect(undefinedResult.status).toBe(400)
    if (!undefinedResult.envelope.ok) expect(undefinedResult.envelope.error.message).toContain('undefined')

    const asyncResult = await sendContent([
      '# @script auth',
      "module.exports = { later() { return Promise.resolve('x') } }",
      '# @end',
      '',
      'GET ' + echo.url + '/echo?x={{@auth.later()}}',
    ].join('\n'))
    expect(asyncResult.status).toBe(400)
    if (!asyncResult.envelope.ok) expect(asyncResult.envelope.error.message).toContain('同步')
  })

  it('enforces the configured script timeout for HTTP file scripts', async () => {
    await harness.close()
    harness = await createHarness({ POSTMAN_STUDIO_SCRIPT_TIMEOUT_MS: '100' })
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const created = await createHttpFile(ws, 'Script timeout', [
      '# @script auth',
      'module.exports = { hang() { while (true) {} } }',
      '# @end',
      '',
      'GET ' + echo.url + '/echo?x={{@auth.hang()}}',
    ].join('\n'))
    const stuck = await apiRaw(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
      requestIndex: 0,
      environmentId: null,
    })
    expect(stuck.status).toBe(408)
    expect(stuck.envelope).toMatchObject({ ok: false, error: { code: 'SCRIPT_TIMEOUT' } })
  })

  it('marks response captures stale when a referenced script module changes', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const withSeed = (seed: string): string => [
      '# @script auth',
      "module.exports = { seed() { return '" + seed + "' } }",
      '# @end',
      '',
      "@baseUrl = '" + echo.url + "'",
      '',
      '# @name login',
      'GET {{baseUrl}}/echo?seed={{@auth.seed()}}',
      '',
      '@seed = #login.query.seed',
      '',
      'GET {{baseUrl}}/echo?from={{seed}}',
    ].join('\n')
    const created = await createHttpFile(ws, 'Script chain', withSeed('one'))
    const first = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
      requestIndex: 0,
      environmentId: null,
    })
    expect((JSON.parse(first.response.body) as EchoPayload).query.seed).toBe('one')
    const second = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
      requestIndex: 1,
      environmentId: null,
    })
    expect((JSON.parse(second.response.body) as EchoPayload).query.from).toBe('one')
    const stale = await apiRaw(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
      requestIndex: 1,
      environmentId: null,
      content: withSeed('two'),
    })
    expect(stale.status).toBe(400)
    if (!stale.envelope.ok) expect(stale.envelope.error.message).toContain('已过期')
  })

  it('honors # @strictSSL false for one self-signed HTTPS request only', async () => {
    const key = readFileSync(new URL('./fixtures/self-signed-key.pem', import.meta.url))
    const cert = readFileSync(new URL('./fixtures/self-signed-cert.pem', import.meta.url))
    const secure = createHttpsServer({ key, cert }, (request, response) => {
      request.resume()
      request.on('end', () => {
        response.setHeader('Content-Type', 'application/json')
        response.end(JSON.stringify({ secure: true, url: request.url ?? '' }))
      })
    })
    await new Promise<void>((resolve) => { secure.listen(0, '127.0.0.1', () => { resolve() }) })
    try {
      const address = secure.address()
      if (address === null || typeof address === 'string') throw new Error('missing HTTPS server address')
      const base = 'https://127.0.0.1:' + String(address.port)
      const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
      const created = await createHttpFile(ws, 'Self-signed API', [
        '# @strictSSL false',
        'GET ' + base + '/insecure',
        '',
        '### Verified request',
        'GET ' + base + '/verified',
      ].join('\n'))
      const insecure = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
        workspaceId: ws,
        requestId: created.id,
        requestIndex: 0,
        environmentId: null,
      })
      expect(insecure.response.error).toBeNull()
      expect(insecure.response.status).toBe(200)
      expect(JSON.parse(insecure.response.body)).toEqual({ secure: true, url: '/insecure' })
      const verified = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
        workspaceId: ws,
        requestId: created.id,
        requestIndex: 1,
        environmentId: null,
      })
      expect(verified.response.status).toBe(0)
      expect(verified.response.error).toContain('DEPTH_ZERO_SELF_SIGNED_CERT')
      await apiOk(harness, 'PUT', '/api/settings', { strictSSL: false })
      const globallyDisabled = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
        workspaceId: ws,
        requestId: created.id,
        requestIndex: 1,
        environmentId: null,
      })
      expect(globallyDisabled.response.error).toBeNull()
      expect(globallyDisabled.response.status).toBe(200)
    }
    finally {
      secure.closeAllConnections()
      await new Promise<void>((resolve) => { secure.close(() => { resolve() }) })
    }
  })

  it('exposes window.btoa and window.atob to HTTP file scripts for Base64 headers', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const content = [
      '# @script encode',
      'function authHeader() {',
      "  const head = { APP_ID: 'APP3948371', TIMESTAMP: '2019-06-22 15:06:06 100', TRANS_ID: '1571742971864431', TOKEN: '39e5237c28db1f157720bd19155d3e4d' }",
      '  return window.btoa(JSON.stringify(head))',
      '}',
      "function utf8Header() { return Buffer.from(JSON.stringify({ text: '中文' }), 'utf8').toString('base64') }",
      'function decode(value) { return window.atob(value) }',
      'module.exports = { authHeader, utf8Header, decode }',
      '# @end',
      '',
      'GET ' + echo.url + '/echo?decoded={{@encode.decode(window.btoa("hello"))}}',
      'Authentication: {{@encode.authHeader()}}',
      'X-Utf8: {{@encode.utf8Header()}}',
    ].join('\n')
    const created = await createHttpFile(ws, 'Base64 script API', content)
    const result = await apiOk<SendRequestResult>(harness, 'POST', '/api/http-file/send', {
      workspaceId: ws,
      requestId: created.id,
      requestIndex: 0,
      environmentId: null,
    })
    expect(result.response.error).toBeNull()
    const payload = JSON.parse(result.response.body) as EchoPayload
    expect(payload.headers.authentication).toBe(
      'eyJBUFBfSUQiOiJBUFAzOTQ4MzcxIiwiVElNRVNUQU1QIjoiMjAxOS0wNi0yMiAxNTowNjowNiAxMDAiLCJUUkFOU19JRCI6IjE1NzE3NDI5NzE4NjQ0MzEiLCJUT0tFTiI6IjM5ZTUyMzdjMjhkYjFmMTU3NzIwYmQxOTE1NWQzZTRkIn0=',
    )
    expect(payload.headers['x-utf8']).toBe(Buffer.from('{"text":"中文"}', 'utf8').toString('base64'))
    expect(payload.query.decoded).toBe('hello')
  })
})
