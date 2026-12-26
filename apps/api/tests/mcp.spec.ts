import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { AppSnapshot } from '@postman-studio/shared'
import { apiOk, createHarness, startEchoServer, type EchoServer, type TestHarness } from './harness.js'

interface McpCallResult {
  content?: Array<{ type: string; text?: string }>
  isError?: boolean
}

async function connectMcp(url: string): Promise<{ client: Client; close: () => Promise<void> }> {
  const client = new Client({ name: 'postman-studio-test', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(url))
  await client.connect(transport)
  return {
    client,
    close: async () => {
      try { await client.close() } catch (_closeClient) { /* transport may already be closed */ }
      try { await transport.close() } catch (_closeTransport) { /* already closed */ }
    },
  }
}

async function callTool(client: Client, name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const result = await client.callTool({ name, arguments: args }) as McpCallResult
  const text = result.content?.find(block => block.type === 'text')?.text ?? ''
  if (result.isError === true) throw new Error(text)
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed
  }
  catch (_notJson) {
    return text
  }
}

describe('MCP workspace controls', () => {
  let harness: TestHarness
  let echo: EchoServer

  beforeAll(async () => {
    echo = await startEchoServer()
  })

  afterAll(async () => {
    await echo.close()
  })

  beforeEach(async () => {
    harness = await createHarness({ POSTMAN_STUDIO_MCP_MAX_CHARS: '200000' })
  })

  afterEach(async () => {
    await harness.close()
  })

  it('requires the process token on /mcp', async () => {
    const response = await fetch(harness.url + '/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    })
    expect(response.status).toBe(401)
  })

  it('lists workspace tools and controls collections, requests, environments, HTTP files, history and runner', async () => {
    const ws = harness.app.services.workspaces.activeId()
    const mcp = await connectMcp(harness.app.services.mcp.endpointFor(ws))
    try {
      const listed = await mcp.client.listTools()
      const names = listed.tools.map(tool => tool.name)
      expect(names).toContain('get_workspace_overview')
      expect(names).toContain('create_collection')
      expect(names).toContain('send_request')
      expect(names).toContain('send_http_file_request')
      expect(names).toContain('run_collection')
      expect(names).toContain('update_collection')

      const overview = await callTool(mcp.client, 'get_workspace_overview') as {
        workspace: { id: string }
        requestCount: number
        collections: unknown[]
      }
      expect(overview.workspace.id).toBe(ws)
      expect(overview.requestCount).toBe(0)
      expect(overview.collections).toHaveLength(0)

      const folder = await callTool(mcp.client, 'create_collection', {
        name: 'ACP API Tests',
        description: 'Created through MCP',
        variables: [
          { key: 'baseUrl', initialValue: echo.url, currentValue: echo.url },
          { key: 'who', initialValue: 'collection-who', currentValue: 'collection-who' },
        ],
      }) as { id: string; name: string; kind: string }
      expect(folder.kind).toBe('folder')
      expect(folder.name).toBe('ACP API Tests')

      const created = await callTool(mcp.client, 'create_request', {
        collectionId: folder.id,
        name: 'Post Echo',
        method: 'post',
        url: '{{baseUrl}}/echo?from=mcp',
        headers: [{ key: 'x-test-header', value: 'hello' }],
        body: { mode: 'raw', raw: '{"message":"from mcp"}', rawLanguage: 'json' },
        scripts: { test: 'pm.test("status is 200", function () { pm.response.to.have.status(200); })' },
      }) as { id: string; method: string; name: string }
      expect(created.method).toBe('POST')

      const sent = await callTool(mcp.client, 'send_request', { requestId: created.id }) as {
        historyId: string | null
        status: number
        body: string
        testResults: Array<{ passed: boolean }>
      }
      expect(sent.status).toBe(200)
      expect(sent.historyId).not.toBeNull()
      const sentPayload = JSON.parse(sent.body) as {
        method: string
        path: string
        query: Record<string, string>
        headers: Record<string, string>
        bodyText: string
      }
      expect(sentPayload.method).toBe('POST')
      expect(sentPayload.path).toBe('/echo')
      expect(sentPayload.query.from).toBe('mcp')
      expect(sentPayload.headers['x-test-header']).toBe('hello')
      expect(sentPayload.bodyText).toBe('{"message":"from mcp"}')
      expect(sent.testResults.some(result => result.passed)).toBe(true)

      const adHoc = await callTool(mcp.client, 'send_request', {
        collectionId: folder.id,
        request: { name: 'Ad hoc', method: 'GET', url: '{{baseUrl}}/echo?ad=1' },
      }) as { status: number; body: string }
      expect(adHoc.status).toBe(200)
      expect((JSON.parse(adHoc.body) as { query: Record<string, string> }).query.ad).toBe('1')

      const env = await callTool(mcp.client, 'create_environment', {
        name: 'ACP Env',
        variables: [{ key: 'who', currentValue: 'environment-who' }],
      }) as { id: string }
      await callTool(mcp.client, 'set_active_environment', { environmentId: env.id })
      const envRequest = await callTool(mcp.client, 'send_request', {
        collectionId: folder.id,
        request: { name: 'Env request', method: 'GET', url: '{{baseUrl}}/echo?who={{who}}' },
      }) as { body: string }
      expect((JSON.parse(envRequest.body) as { query: Record<string, string> }).query.who).toBe('environment-who')
      const environment = await callTool(mcp.client, 'get_environment', { environmentId: env.id }) as { id: string; kind: string }
      expect(environment.id).toBe(env.id)

      await callTool(mcp.client, 'update_request', {
        requestId: created.id,
        url: '{{baseUrl}}/status/418',
        scripts: { test: '' },
      })
      const teapot = await callTool(mcp.client, 'send_request', { requestId: created.id }) as { status: number; body: string }
      expect(teapot.status).toBe(418)
      expect(teapot.body).toBe('teapot')

      const history = await callTool(mcp.client, 'list_history', { limit: 10 }) as Array<{ id: string }>
      expect(history.length).toBeGreaterThanOrEqual(3)
      const entry = await callTool(mcp.client, 'get_history_entry', { historyId: history[0]?.id }) as { id: string }
      expect(entry.id).toBe(history[0]?.id)

      const files = await callTool(mcp.client, 'create_collection', {
        name: 'ACP HTTP File',
        kind: 'http',
        content: "@baseUrl = '" + echo.url + "'\n\nGET {{baseUrl}}/echo?httpfile=1\n",
      }) as { id: string; kind: string; content: string }
      expect(files.kind).toBe('http')
      const parsed = await callTool(mcp.client, 'get_http_file', { collectionId: files.id }) as {
        requests: Array<{ method: string; url: string }>
      }
      expect(parsed.requests).toHaveLength(1)
      const updatedFile = await callTool(mcp.client, 'update_http_file', {
        collectionId: files.id,
        content: "@baseUrl = '" + echo.url + "'\n\nGET {{baseUrl}}/echo?httpfile=2\n\n### Two\nGET {{baseUrl}}/echo?second=1\n",
      }) as { requestCount: number }
      expect(updatedFile.requestCount).toBe(2)
      const fileSent = await callTool(mcp.client, 'send_http_file_request', {
        collectionId: files.id,
        requestIndex: 1,
      }) as { status: number; body: string }
      expect(fileSent.status).toBe(200)
      expect((JSON.parse(fileSent.body) as { query: Record<string, string> }).query.second).toBe('1')

      const run = await callTool(mcp.client, 'run_collection', {
        collectionId: folder.id,
        iterations: 1,
      }) as { summary: { total: number; errors: number; failed: number } }
      expect(run.summary.total).toBe(1)
      expect(run.summary.errors).toBe(0)

      const exported = await callTool(mcp.client, 'export_collection', { collectionId: folder.id }) as { content: string }
      expect(exported.content).toContain('ACP API Tests')
      const imported = await callTool(mcp.client, 'import_collection', { content: exported.content }) as { id: string }
      expect(imported.id).not.toBe(folder.id)

      const snapshot = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
      expect(snapshot.collections.some(collection => collection.id === folder.id)).toBe(true)
      expect(snapshot.requests.some(request => request.id === created.id)).toBe(true)
      expect(snapshot.environments.some(item => item.id === env.id)).toBe(true)

      await callTool(mcp.client, 'delete_history_entry', { historyId: entry.id })
      await callTool(mcp.client, 'clear_cookies')
      await callTool(mcp.client, 'delete_request', { requestId: created.id })
      await callTool(mcp.client, 'delete_environment', { environmentId: env.id })
      await callTool(mcp.client, 'delete_collection', { collectionId: files.id })
      await callTool(mcp.client, 'delete_collection', { collectionId: folder.id })
    }
    finally {
      await mcp.close()
    }
  })

  it('scopes tools to the bound workspace', async () => {
    const active = harness.app.services.workspaces.activeId()
    const other = harness.app.services.workspaces.create({ name: 'Other Workspace', description: '' })
    const collection = harness.app.services.collections.create({
      workspaceId: active,
      name: 'Active Only',
      kind: 'folder',
      description: '',
      content: '',
      variables: [],
    })
    const mcp = await connectMcp(harness.app.services.mcp.endpointFor(other.id))
    try {
      const direct = await callTool(mcp.client, 'create_collection', { name: 'Other Collection' }) as { id: string }
      const hidden = harness.app.repos.collections.getCollection(collection.id)
      expect(hidden.workspaceId).toBe(active)
      const result = await mcp.client.callTool({ name: 'get_collection', arguments: { collectionId: collection.id } }) as McpCallResult
      expect(result.isError).toBe(true)
      expect(result.content?.[0]?.text).toContain('NOT_FOUND')
      const wrongHistory = await mcp.client.callTool({ name: 'get_collection', arguments: { collectionId: direct.id } }) as McpCallResult
      expect(wrongHistory.isError).not.toBe(true)
    }
    finally {
      await mcp.close()
    }
  })
})
