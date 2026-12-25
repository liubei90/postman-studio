import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createEmptyRequest,
  type Environment,
  type SavedRequest,
  type SendRequestResult,
  type AppSnapshot,
  type HistoryRecord,
  type RawHttpRequest,
} from '@postman-studio/shared'
import { apiOk, apiRaw, createHarness, startEchoServer, type EchoServer, type TestHarness } from './harness.js'

interface EchoPayload {
  method: string
  path: string
  query: Record<string, string>
  headers: Record<string, string>
  bodyText: string
  bodyBase64: string
  bodyLength: number
}

describe('host HTTP execution', () => {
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

  async function workspaceId(): Promise<string> {
    const state = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    return state.activeWorkspaceId
  }

  async function send(request: Partial<ReturnType<typeof createEmptyRequest>>, extras?: {
    environmentId?: string | null
    collectionId?: string | null
    requestId?: string | null
  }): Promise<SendRequestResult> {
    const base = createEmptyRequest('Test request')
    const ws = await workspaceId()
    return apiOk<SendRequestResult>(harness, 'POST', '/api/http/send', {
      workspaceId: ws,
      request: { ...base, ...request },
      collectionId: extras?.collectionId ?? null,
      environmentId: extras?.environmentId ?? null,
      requestId: extras?.requestId ?? null,
    })
  }

  function echoOf(result: SendRequestResult): EchoPayload {
    return JSON.parse(result.response.body) as EchoPayload
  }

  it('resolves variables, auth, headers and raw body, and records history', async () => {
    const ws = await workspaceId()
    const env = await apiOk<Environment>(harness, 'POST', '/api/environments', {
      workspaceId: ws,
      name: 'Dev',
      variables: [
        { key: 'baseUrl', initialValue: echo.url, currentValue: echo.url, enabled: true },
        { key: 'who', initialValue: 'tester', currentValue: 'tester', enabled: true },
        { key: 'token', initialValue: 'sekret', currentValue: 'sekret', enabled: true },
      ],
    })
    const base = createEmptyRequest('Echo with auth')
    const result = await send({
      ...base,
      method: 'post',
      url: '{{baseUrl}}/echo?from={{who}}&x=1',
      headers: [{ id: 'h1', key: 'X-Token', value: '{{token}}', description: '', enabled: true }],
      auth: { type: 'basic', params: { username: 'alice', password: 'pw' } },
      body: { ...base.body, mode: 'raw', raw: '{"hello":"world"}', rawLanguage: 'json' },
    }, { environmentId: env.id })

    expect(result.response.status).toBe(200)
    expect(result.response.error).toBeNull()
    const payload = echoOf(result)
    expect(payload.method).toBe('POST')
    expect(payload.query.from).toBe('tester')
    expect(payload.headers['x-token']).toBe('sekret')
    expect(payload.headers.authorization).toBe(`Basic ${Buffer.from('alice:pw').toString('base64')}`)
    expect(payload.headers['content-type']).toBe('application/json')
    expect(payload.bodyText).toBe('{"hello":"world"}')
    const raw = result.response.rawRequest
    expect(raw?.requestLine).toBe('POST /echo?from=tester&x=1 HTTP/1.1')
    expect(raw?.headers.some(header => header.key === 'Host' && header.value === new URL(echo.url).host)).toBe(true)
    expect(raw?.headers.some(header => header.key === 'X-Token' && header.value === 'sekret')).toBe(true)
    expect(raw?.headers.some(header => header.key === 'Authorization' && header.value.startsWith('Basic '))).toBe(true)
    expect(raw?.body).toBe('{"hello":"world"}')
    expect(raw?.bodyEncoding).toBe('utf8')
    expect(raw?.text).toContain('POST /echo?from=tester&x=1 HTTP/1.1')
    const rawResponse = result.response.rawResponse
    expect(rawResponse?.statusLine).toBe('HTTP/1.1 200 OK')
    expect(rawResponse?.headers.some(header => header.key.toLowerCase() === 'x-echo' && header.value === 'yes')).toBe(true)
    expect(rawResponse?.bodyEncoding).toBe('utf8')
    expect(rawResponse?.truncated).toBe(false)
    expect(rawResponse?.body).toContain('"method":"POST"')
    expect(rawResponse?.text.startsWith('HTTP/1.1 200 OK\r\n')).toBe(true)
    expect(rawResponse?.text).toContain('"method":"POST"')
    expect(result.response.headers.some(header => header.key.toLowerCase() === 'x-echo' && header.value === 'yes')).toBe(true)

    const history = await apiOk<HistoryRecord>(harness, 'GET', `/api/history/${result.historyId ?? ''}`)
    expect(history.name).toBe('Echo with auth')
    expect(history.status).toBe(200)
    expect(history.response?.status).toBe(200)
    expect(history.response?.rawResponse?.statusLine).toBe('HTTP/1.1 200 OK')

    const apiKeyResult = await send({
      ...base,
      name: 'API key',
      method: 'GET',
      url: `${echo.url}/echo`,
      auth: { type: 'apikey', params: { key: 'api_key', value: 'key-123', in: 'query' } },
    })
    expect(echoOf(apiKeyResult).query.api_key).toBe('key-123')

    const bearer = await send({
      ...base,
      name: 'Bearer',
      method: 'GET',
      url: `${echo.url}/echo`,
      auth: { type: 'bearer', params: { token: 'bearer-token' } },
    })
    expect(echoOf(bearer).headers.authorization).toBe('Bearer bearer-token')
  })

  it('runs pre-request and test scripts, persists environment values and uses the cookie jar', async () => {
    const ws = await workspaceId()
    const env = await apiOk<Environment>(harness, 'POST', '/api/environments', {
      workspaceId: ws,
      name: 'Scripts',
      variables: [{ key: 'baseUrl', initialValue: echo.url, currentValue: echo.url, enabled: true }],
    })
    const base = createEmptyRequest('Scripted request')
    const result = await send({
      ...base,
      url: '{{baseUrl}}/echo',
      scripts: {
        preRequest: "pm.environment.set('trace', 'abc');\npm.request.headers.add({ key: 'X-Trace', value: pm.environment.get('trace') });",
        test: "pm.test('status is 200', () => { pm.response.to.have.status(200); });\npm.test('trace reached server', () => { const j = pm.response.json(); pm.expect(j.headers['x-trace']).to.eql('abc'); });\nconsole.log('script log');",
      },
    }, { environmentId: env.id })

    const payload = echoOf(result)
    expect(payload.headers['x-trace']).toBe('abc')
    expect(result.response.testResults).toHaveLength(2)
    expect(result.response.testResults.every(test => test.passed)).toBe(true)
    expect(result.response.consoleLogs.some(entry => entry.message === 'script log')).toBe(true)
    expect(result.response.variablesChanged).toBe(true)

    const state = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    const savedEnv = state.environments.find(item => item.id === env.id)
    const trace = savedEnv?.variables.find(variable => variable.key === 'trace')
    expect(trace?.currentValue).toBe('abc')

    const cookiesResult = await send({ ...base, name: 'Set cookies', url: `${echo.url}/cookies/set` })
    expect(cookiesResult.response.cookies).toHaveLength(2)
    const stateWithCookies = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    expect(stateWithCookies.cookies.map(cookie => cookie.name).sort()).toEqual(['sid', 'theme'])

    const followUp = await send({ ...base, name: 'Send cookies', url: `${echo.url}/echo` })
    expect(echoOf(followUp).headers.cookie).toContain('sid=xyz')
    expect(echoOf(followUp).headers.cookie).toContain('theme=dark')

    await apiOk(harness, 'POST', '/api/cookies/clear', { workspaceId: ws })
    expect((await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).cookies).toHaveLength(0)
  })

  it('follows redirects manually, honors timeout and supports every body mode and path variables', async () => {
    const base = createEmptyRequest('Redirect')
    const followed = await send({ ...base, url: `${echo.url}/redirect/2` })
    expect(followed.response.status).toBe(200)
    expect(followed.response.redirects).toHaveLength(2)
    expect(echoOf(followed).query.redirected).toBe('1')

    const notFollowed = await send({
      ...base,
      name: 'No redirect',
      url: `${echo.url}/redirect/2`,
      settings: { ...base.settings, followRedirects: false },
    })
    expect(notFollowed.response.status).toBe(302)
    expect(notFollowed.response.redirects).toHaveLength(0)
    expect(notFollowed.response.headers.some(header => header.key.toLowerCase() === 'location' && header.value === '/redirect/1')).toBe(true)

    const timedOut = await send({
      ...base,
      name: 'Slow',
      url: `${echo.url}/slow`,
      settings: { ...base.settings, timeoutMs: 40 },
    })
    expect(timedOut.response.error).toContain('timed out')
    expect(timedOut.response.status).toBe(0)
    expect(timedOut.response.rawResponse).toBeNull()

    const urlencoded = await send({
      ...base,
      name: 'Form encoded',
      method: 'POST',
      url: `${echo.url}/echo`,
      body: {
        ...base.body,
        mode: 'urlencoded',
        urlencoded: [
          { ...base.body.urlencoded[0], id: 'u1', key: 'a', value: '1', enabled: true, description: '' },
          { ...base.body.urlencoded[0], id: 'u2', key: 'b', value: 'two words', enabled: true, description: '' },
        ],
      },
    })
    expect(echoOf(urlencoded).bodyText).toBe('a=1&b=two+words')
    expect(echoOf(urlencoded).headers['content-type']).toBe('application/x-www-form-urlencoded')

    const form = await send({
      ...base,
      name: 'Multipart',
      method: 'POST',
      url: `${echo.url}/echo`,
      body: {
        ...base.body,
        mode: 'form-data',
        formData: [{
          id: 'f1',
          key: 'field',
          type: 'text',
          value: 'value',
          fileName: '',
          contentType: '',
          contentBase64: '',
          description: '',
          enabled: true,
        }],
      },
    })
    expect(echoOf(form).headers['content-type']).toContain('multipart/form-data')
    expect(echoOf(form).bodyText).toContain('name="field"')
    expect(echoOf(form).bodyText).toContain('value')
    expect(form.response.rawRequest?.bodyEncoding).toBe('utf8')
    expect(form.response.rawRequest?.text).toContain('multipart/form-data; boundary=')
    expect(form.response.rawRequest?.body).toContain('name="field"')

    const binaryPayload = Buffer.from('binary-bytes').toString('base64')
    const binary = await send({
      ...base,
      name: 'Binary',
      method: 'POST',
      url: `${echo.url}/echo`,
      body: { ...base.body, mode: 'binary', binary: { fileName: 'data.bin', contentType: 'application/octet-stream', dataBase64: binaryPayload } },
    })
    expect(echoOf(binary).bodyBase64).toBe(binaryPayload)
    expect(echoOf(binary).headers['content-type']).toBe('application/octet-stream')

    const graphql = await send({
      ...base,
      name: 'GraphQL',
      method: 'POST',
      url: `${echo.url}/echo`,
      body: { ...base.body, mode: 'graphql', graphql: { query: 'query { ping }', variables: '{"a":1}' } },
    })
    const graphqlBody = JSON.parse(echoOf(graphql).bodyText) as { query: string; variables: Record<string, number> }
    expect(graphqlBody.query).toBe('query { ping }')
    expect(graphqlBody.variables.a).toBe(1)

    const pathResult = await send({
      ...base,
      name: 'Path variables',
      url: `${echo.url}/items/:id`,
      pathVariables: [{ id: 'p1', key: 'id', value: '42', description: '', enabled: true }],
    })
    expect(echoOf(pathResult).path).toBe('/items/42')
  })

  it('reports pre-request script failures, test failures and response truncation', async () => {
    const base = createEmptyRequest('Failures')
    const preError = await send({
      ...base,
      name: 'Pre error',
      url: `${echo.url}/echo`,
      scripts: { preRequest: "throw new Error('boom')", test: '' },
    })
    expect(preError.response.error).toContain('Pre-request script error')
    expect(preError.response.status).toBe(0)

    const testFailure = await send({
      ...base,
      name: 'Test failure',
      url: `${echo.url}/echo`,
      scripts: { preRequest: '', test: "pm.test('fails', () => { pm.expect(1).to.eql(2); });" },
    })
    expect(testFailure.response.status).toBe(200)
    expect(testFailure.response.testResults[0]?.passed).toBe(false)
    expect(testFailure.response.testResults[0]?.error).not.toBeNull()

    const ws = await workspaceId()
    await apiOk(harness, 'PUT', '/api/settings', { maxResponseBytes: 1024 })
    const truncated = await send({ ...base, name: 'Large', url: `${echo.url}/large` })
    expect(truncated.response.truncated).toBe(true)
    expect(truncated.response.body).toHaveLength(1024)
    expect(truncated.response.sizeBytes).toBe(1024)
    expect(truncated.response.rawResponse?.truncated).toBe(true)
    expect(truncated.response.rawResponse?.body).toHaveLength(1024)
    void ws

    const httpError = await send({ ...base, name: 'Teapot', url: `${echo.url}/status/418` })
    expect(httpError.response.status).toBe(418)
    expect(httpError.response.error).toBeNull()
    expect(httpError.response.body).toBe('teapot')
  })

  it('previews the raw HTTP request without sending it', async () => {
    const ws = await workspaceId()
    const env = await apiOk<Environment>(harness, 'POST', '/api/environments', {
      workspaceId: ws,
      name: 'Preview',
      variables: [
        { key: 'base', initialValue: echo.url, currentValue: echo.url, enabled: true },
        { key: 'name', initialValue: 'world', currentValue: 'world', enabled: true },
      ],
    })
    const base = createEmptyRequest('Preview request')
    const preview = await apiOk<RawHttpRequest>(harness, 'POST', '/api/http/raw-request', {
      workspaceId: ws,
      request: {
        ...base,
        method: 'POST',
        url: '{{base}}/echo?name={{name}}',
        headers: [{ id: 'h1', key: 'X-Test', value: 'preview', description: '', enabled: true }],
        auth: { type: 'bearer', params: { token: 'peek-token' } },
        body: { ...base.body, mode: 'raw', raw: '{"name":"{{name}}"}', rawLanguage: 'json' },
      },
      collectionId: null,
      environmentId: env.id,
      requestId: null,
    })
    expect(preview.requestLine).toBe('POST /echo?name=world HTTP/1.1')
    expect(preview.headers.some(header => header.key === 'Host' && header.value === new URL(echo.url).host)).toBe(true)
    expect(preview.headers.some(header => header.key === 'X-Test' && header.value === 'preview')).toBe(true)
    expect(preview.headers.some(header => header.key === 'Authorization' && header.value === 'Bearer peek-token')).toBe(true)
    expect(preview.headers.some(header => header.key === 'Content-Length' && header.value === String(Buffer.byteLength('{"name":"world"}')))).toBe(true)
    expect(preview.body).toBe('{"name":"world"}')
    expect(preview.bodyEncoding).toBe('utf8')
    expect(preview.text).toContain('POST /echo?name=world HTTP/1.1')

    const state = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    expect(state.history).toHaveLength(0)

    const invalid = await apiRaw(harness, 'POST', '/api/http/raw-request', {
      workspaceId: ws,
      request: { ...base, url: '' },
      collectionId: null,
      environmentId: null,
      requestId: null,
    })
    expect(invalid.status).toBe(400)
  })

  it('allows saving requests and running them from collections', async () => {
    const ws = await workspaceId()
    const collection = await apiOk<{ id: string }>(harness, 'POST', '/api/collections', { workspaceId: ws, name: 'Saved' })
    const saved = await apiOk<SavedRequest>(harness, 'POST', '/api/requests', {
      collectionId: collection.id,
      name: 'Saved echo',
      url: `${echo.url}/echo`,
      method: 'GET',
    })
    const result = await send({ ...saved, name: 'Saved echo' }, { collectionId: collection.id, requestId: saved.id })
    expect(result.response.status).toBe(200)
    const history = await apiOk<HistoryRecord>(harness, 'GET', `/api/history/${result.historyId ?? ''}`)
    expect(history.requestId).toBe(saved.id)
    expect(history.collectionId).toBe(collection.id)

    const invalid = await apiRaw(harness, 'POST', '/api/http/send', { workspaceId: ws, request: { name: '' } })
    expect(invalid.status).toBe(400)
  })
})
