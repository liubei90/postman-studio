import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createEmptyRequest,
  type Collection,
  type CollectionImportResult,
  type CurlImportResult,
  type Environment,
  type RunnerResult,
  type SavedRequest,
  type TextExport,
  type AppSnapshot,
} from '@postman-studio/shared'
import { apiOk, apiRaw, createHarness, startEchoServer, type EchoServer, type TestHarness } from './harness.js'

describe('import, export, codegen and runner', () => {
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

  it('imports cURL commands into request definitions', async () => {
    const command = `curl -X POST '${echo.url}/echo' -u alice:pw -H 'Content-Type: application/json' -H 'X-Test: yes' -d '{"a":1}'`
    const result = await apiOk<CurlImportResult>(harness, 'POST', '/api/curl/import', { text: command })
    expect(result.request.method).toBe('POST')
    expect(result.request.url).toBe(`${echo.url}/echo`)
    expect(result.request.body.mode).toBe('raw')
    expect(result.request.body.raw).toBe('{"a":1}')
    expect(result.request.body.rawLanguage).toBe('json')
    expect(result.request.auth).toMatchObject({ type: 'basic', params: { username: 'alice', password: 'pw' } })
    expect(result.request.headers.some(header => header.key === 'X-Test' && header.value === 'yes')).toBe(true)
    expect(result.request.headers.some(header => header.key === 'Content-Type' && header.value === 'application/json')).toBe(true)

    const invalid = await apiRaw(harness, 'POST', '/api/curl/import', { text: 'wget https://example.com' })
    expect(invalid.status).toBe(400)
    expect(invalid.envelope).toMatchObject({ ok: false, error: { code: 'IMPORT_FAILED' } })
  })

  it('exports and re-imports Postman collections and environments', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const collection = await apiOk<Collection>(harness, 'POST', '/api/collections', {
      workspaceId: ws,
      name: 'Orders',
      description: 'Order APIs',
      variables: [{ key: 'base', initialValue: 'https://api.example.test', currentValue: 'https://api.example.test', enabled: true }],
    })
    const folder = await apiOk<{ id: string }>(harness, 'POST', '/api/folders', { collectionId: collection.id, name: 'Admin', parentFolderId: null })
    const saved = await apiOk<SavedRequest>(harness, 'POST', '/api/requests', {
      collectionId: collection.id,
      folderId: folder.id,
      name: 'List orders',
      method: 'GET',
      url: '{{base}}/orders',
      headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
      scripts: { preRequest: "console.log('pre');", test: "pm.test('ok', () => {});" },
    })
    expect(saved.name).toBe('List orders')

    const exported = await apiOk<TextExport>(harness, 'GET', `/api/collections/${collection.id}/export`)
    expect(exported.filename).toContain('Orders')
    const parsed = JSON.parse(exported.content) as {
      info: { name: string; schema: string }
      item: Array<{ name: string; item?: unknown[] }>
    }
    expect(parsed.info.name).toBe('Orders')
    expect(parsed.info.schema).toContain('v2.1.0')
    expect(parsed.item[0]?.name).toBe('Admin')
    expect(parsed.item[0]?.item?.length).toBe(1)

    const imported = await apiOk<CollectionImportResult>(harness, 'POST', '/api/import/collection', { workspaceId: ws, content: exported.content })
    expect(imported.name).toBe('Orders')
    expect(imported.requestCount).toBe(1)
    expect(imported.folderCount).toBe(1)
    const state = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    const importedRequests = state.requests.filter(request => request.collectionId === imported.collectionId)
    expect(importedRequests).toHaveLength(1)
    expect(importedRequests[0]?.url).toBe('{{base}}/orders')
    expect(importedRequests[0]?.scripts.test).toContain('pm.test')
    expect(state.collections).toHaveLength(2)

    const environment = await apiOk<Environment>(harness, 'POST', '/api/environments', {
      workspaceId: ws,
      name: 'Stage',
      variables: [{ key: 'token', initialValue: 'abc', currentValue: 'secret-value', enabled: true, type: 'secret' }],
    })
    const envExport = await apiOk<TextExport>(harness, 'GET', `/api/environments/${environment.id}/export`)
    const envParsed = JSON.parse(envExport.content) as {
      name: string
      values: Array<{ key: string; value: string }>
      _postman_variable_scope: string
    }
    expect(envParsed.name).toBe('Stage')
    expect(envParsed._postman_variable_scope).toBe('environment')
    expect(envParsed.values[0]?.key).toBe('token')
    expect(envParsed.values[0]?.value).toBe('secret-value')

    const envImported = await apiOk<Environment>(harness, 'POST', '/api/import/environment', { workspaceId: ws, content: envExport.content })
    expect(envImported.name).toBe('Stage')
    expect(envImported.variables[0]?.currentValue).toBe('secret-value')
    expect(envImported.variables[0]?.type).toBe('secret')

    const bad = await apiRaw(harness, 'POST', '/api/import/collection', { workspaceId: ws, content: 'not json' })
    expect(bad.status).toBe(400)
    expect(bad.envelope).toMatchObject({ ok: false, error: { code: 'IMPORT_FAILED' } })
    const badShape = await apiRaw(harness, 'POST', '/api/import/collection', { workspaceId: ws, content: '{"hello":1}' })
    expect(badShape.status).toBe(400)
  })

  it('generates code snippets from resolved requests', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const request = createEmptyRequest('Codegen')
    const code = await apiOk<{ language: string; code: string }>(harness, 'POST', '/api/codegen', {
      workspaceId: ws,
      request: {
        ...request,
        method: 'POST',
        url: `${echo.url}/echo`,
        headers: [{ id: 'h1', key: 'X-Test', value: 'yes', description: '', enabled: true }],
        body: { ...request.body, mode: 'raw', raw: '{"a":1}', rawLanguage: 'json' },
      },
      collectionId: null,
      environmentId: null,
      language: 'curl',
    })
    expect(code.code).toContain('curl')
    expect(code.code).toContain(`${echo.url}/echo`)
    expect(code.code).toContain('X-Test: yes')
    expect(code.code).toContain('--data-raw')

    const python = await apiOk<{ code: string }>(harness, 'POST', '/api/codegen', {
      workspaceId: ws,
      request: { ...createEmptyRequest('Simple'), url: `${echo.url}/echo` },
      collectionId: null,
      environmentId: null,
      language: 'python-requests',
    })
    expect(python.code).toContain('import requests')

    const unsupported = await apiRaw(harness, 'POST', '/api/codegen', {
      workspaceId: ws,
      request: createEmptyRequest('Simple'),
      collectionId: null,
      environmentId: null,
      language: 'cobol',
    })
    expect(unsupported.status).toBe(400)
  })

  it('runs collections with iteration data, selection and next-request control', async () => {
    const ws = (await apiOk<AppSnapshot>(harness, 'GET', '/api/state')).activeWorkspaceId
    const collection = await apiOk<Collection>(harness, 'POST', '/api/collections', { workspaceId: ws, name: 'Runner' })
    const first = await apiOk<SavedRequest>(harness, 'POST', '/api/requests', {
      collectionId: collection.id,
      name: 'Echo n',
      method: 'GET',
      url: `${echo.url}/echo?n={{n}}`,
      scripts: {
        preRequest: '',
        test: "pm.test('n matches data', () => { const j = pm.response.json(); pm.expect(j.query.n).to.eql(pm.iterationData.get('n')); });",
      },
    })
    const second = await apiOk<SavedRequest>(harness, 'POST', '/api/requests', {
      collectionId: collection.id,
      name: 'Second',
      method: 'GET',
      url: `${echo.url}/echo?which=second`,
    })

    const run = await apiOk<RunnerResult>(harness, 'POST', '/api/runner/run', {
      workspaceId: ws,
      collectionId: collection.id,
      environmentId: null,
      requestIds: null,
      iterations: 2,
      delayMs: 0,
      dataRows: [{ n: '1' }, { n: '2' }],
      stopOnError: false,
      saveResponses: false,
    })
    expect(run.iterations).toBe(2)
    expect(run.results).toHaveLength(4)
    expect(run.summary).toEqual({ total: 4, passed: 4, failed: 0, errors: 0 })
    expect(run.results.filter(result => result.name === 'Echo n')).toHaveLength(2)
    expect(run.results.find(result => result.name === 'Echo n' && result.iteration === 1)?.tests[0]?.passed).toBe(true)

    const selected = await apiOk<RunnerResult>(harness, 'POST', '/api/runner/run', {
      workspaceId: ws,
      collectionId: collection.id,
      environmentId: null,
      requestIds: [second.id],
      iterations: 1,
      delayMs: 0,
      dataRows: [],
      stopOnError: false,
      saveResponses: false,
    })
    expect(selected.results).toHaveLength(1)
    expect(selected.results[0]?.requestId).toBe(second.id)

    await apiOk(harness, 'PATCH', `/api/requests/${first.id}`, {
      definition: {
        ...first,
        scripts: { preRequest: '', test: 'pm.execution.setNextRequest(null);' },
      },
      folderId: null,
    })
    const stopped = await apiOk<RunnerResult>(harness, 'POST', '/api/runner/run', {
      workspaceId: ws,
      collectionId: collection.id,
      environmentId: null,
      requestIds: null,
      iterations: 1,
      delayMs: 0,
      dataRows: [],
      stopOnError: false,
      saveResponses: false,
    })
    expect(stopped.stopped).toBe(true)
    expect(stopped.results).toHaveLength(1)
  })
})
