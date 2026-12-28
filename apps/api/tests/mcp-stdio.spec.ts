import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { WorkspaceId } from '@postman-studio/shared'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/client/stdio'
import { createApplication, type Application } from '../src/application.js'
import { loadConfig } from '../src/config.js'
import { startEchoServer, type EchoServer } from './harness.js'

interface McpCallResult {
  content?: Array<{ type: string; text?: string }>
  isError?: boolean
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

function makeConfig(dir: string): ReturnType<typeof loadConfig> {
  return loadConfig({
    POSTMAN_STUDIO_DATA_DIR: dir,
    POSTMAN_STUDIO_STATIC_DIR: join(dir, 'web'),
  })
}

function openSetup(dir: string): Application {
  return createApplication(makeConfig(dir))
}

function stdioEnv(dir: string): Record<string, string> {
  return {
    ...getDefaultEnvironment(),
    POSTMAN_STUDIO_DATA_DIR: dir,
    POSTMAN_STUDIO_STATIC_DIR: join(dir, 'web'),
  }
}

const repoRoot = resolve(import.meta.dirname, '../../..')
const tsxCli = resolve(repoRoot, 'node_modules/tsx/dist/cli.mjs')
const entryPath = resolve(import.meta.dirname, '../src/mcp-stdio.ts')

describe('stdio MCP server', () => {
  let echo: EchoServer

  beforeAll(async () => {
    echo = await startEchoServer()
  })

  afterAll(async () => {
    await echo.close()
  })

  it('serves workspace tools over stdio and persists writes to the shared database', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postman-studio-mcp-stdio-'))
    const setup = openSetup(dir)
    const initialWorkspaceId = setup.services.workspaces.activeId()
    let workspaceId: WorkspaceId = initialWorkspaceId
    let otherWorkspaceId: WorkspaceId = initialWorkspaceId
    let precreatedId = ''
    try {
      workspaceId = setup.services.workspaces.activeId()
      const precreated = setup.services.collections.create({
        workspaceId,
        name: 'Precreated from Host',
        kind: 'folder',
        description: '',
        content: '',
        variables: [],
      })
      precreatedId = precreated.id
      const other = setup.services.workspaces.create({ name: 'Other Workspace', description: '' })
      otherWorkspaceId = other.id
      setup.services.workspaces.activate(other.id)
    }
    finally {
      await setup.close()
    }

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [tsxCli, entryPath, '--workspace', workspaceId],
      env: stdioEnv(dir),
      cwd: repoRoot,
    })
    const client = new Client({ name: 'postman-studio-stdio-test', version: '1.0.0' })
    try {
      await client.connect(transport)
      const listed = await client.listTools()
      const names = listed.tools.map(tool => tool.name)
      expect(names).toContain('get_workspace_overview')
      expect(names).toContain('create_collection')
      expect(names).toContain('send_request')
      expect(names).toContain('get_http_file')

      const overview = await callTool(client, 'get_workspace_overview') as {
        workspace: { id: string }
        collections: Array<{ id: string; name: string }>
      }
      expect(overview.workspace.id).toBe(workspaceId)
      expect(overview.workspace.id).not.toBe(otherWorkspaceId)
      expect(overview.collections.some(collection => collection.id === precreatedId)).toBe(true)

      const created = await callTool(client, 'create_collection', {
        name: 'Created over stdio',
        description: 'Created by direct stdio MCP',
        variables: [{ key: 'baseUrl', initialValue: echo.url, currentValue: echo.url }],
      }) as { id: string; workspaceId: string }
      expect(created.workspaceId).toBe(workspaceId)

      const sent = await callTool(client, 'send_request', {
        collectionId: created.id,
        request: { name: 'Stdio echo', method: 'GET', url: '{{baseUrl}}/echo?from=stdio' },
      }) as { status: number; body: string }
      expect(sent.status).toBe(200)
      expect((JSON.parse(sent.body) as { query: Record<string, string> }).query.from).toBe('stdio')

      const observer = openSetup(dir)
      try {
        expect(observer.services.collections.list(workspaceId).some(collection => collection.name === 'Created over stdio')).toBe(true)
      }
      finally {
        await observer.close()
      }
    }
    finally {
      try { await client.close() } catch (_closeClient) { /* transport may already be closed */ }
      try { await transport.close() } catch (_closeTransport) { /* already closed */ }
    }

    const verify = openSetup(dir)
    try {
      const collections = verify.services.collections.list(workspaceId)
      expect(collections.some(collection => collection.name === 'Precreated from Host')).toBe(true)
      expect(collections.some(collection => collection.name === 'Created over stdio')).toBe(true)
      expect(verify.services.workspaces.activeId()).toBe(otherWorkspaceId)
    }
    finally {
      await verify.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 20000)

  it('defaults to the database active workspace when no workspace flag is given', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postman-studio-mcp-stdio-default-'))
    const setup = openSetup(dir)
    let activeId = ''
    try {
      activeId = setup.services.workspaces.activeId()
    }
    finally {
      await setup.close()
    }
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [tsxCli, entryPath],
      env: stdioEnv(dir),
      cwd: repoRoot,
    })
    const client = new Client({ name: 'postman-studio-stdio-default-test', version: '1.0.0' })
    try {
      await client.connect(transport)
      const overview = await callTool(client, 'get_workspace_overview') as { workspace: { id: string } }
      expect(overview.workspace.id).toBe(activeId)
    }
    finally {
      try { await client.close() } catch (_closeClient) { /* transport may already be closed */ }
      try { await transport.close() } catch (_closeTransport) { /* already closed */ }
      rmSync(dir, { recursive: true, force: true })
    }
  }, 20000)

  it('uses POSTMAN_STUDIO_MCP_WORKSPACE_ID when no CLI workspace flag is given', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postman-studio-mcp-stdio-env-'))
    const setup = openSetup(dir)
    let targetId = ''
    try {
      const active = setup.services.workspaces.activeId()
      const target = setup.services.workspaces.create({ name: 'Env Target', description: '' })
      targetId = target.id
      expect(active).not.toBe(targetId)
    }
    finally {
      await setup.close()
    }
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [tsxCli, entryPath],
      env: { ...stdioEnv(dir), POSTMAN_STUDIO_MCP_WORKSPACE_ID: targetId },
      cwd: repoRoot,
    })
    const client = new Client({ name: 'postman-studio-stdio-env-test', version: '1.0.0' })
    try {
      await client.connect(transport)
      const overview = await callTool(client, 'get_workspace_overview') as { workspace: { id: string } }
      expect(overview.workspace.id).toBe(targetId)
    }
    finally {
      try { await client.close() } catch (_closeClient) { /* transport may already be closed */ }
      try { await transport.close() } catch (_closeTransport) { /* already closed */ }
      rmSync(dir, { recursive: true, force: true })
    }
  }, 20000)
})
