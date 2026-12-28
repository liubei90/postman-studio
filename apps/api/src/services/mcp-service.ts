/**
 * Host MCP endpoint (Streamable HTTP at /mcp). ACP agents mount this server per session and
 * receive workspace-scoped tools; requests authenticate with a per-process token.
 */

import { randomUUID, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { serveStdio, type StdioServerHandle } from '@modelcontextprotocol/server/stdio'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { brand, type WorkspaceId } from '@postman-studio/shared'
import { registerWorkspaceTools, type McpToolDeps } from './mcp-tools.js'

/** Dependencies required by the MCP endpoint. */
export type McpServiceDeps = McpToolDeps

/** Authenticated workspace-scoped MCP server for the local host. */
export class McpService {
  readonly #deps: McpServiceDeps
  readonly #token: string
  readonly #handler: ReturnType<typeof createMcpHandler>
  readonly #nodeHandler: (request: IncomingMessage, response: ServerResponse) => Promise<void>
  #baseUrl: string | null = null

  constructor(deps: McpServiceDeps) {
    this.#deps = deps
    this.#token = randomUUID()
    this.#handler = createMcpHandler((context) => {
      return this.#createServer(this.#workspaceFromWebRequest(context.requestInfo))
    }, {
      onerror: (error) => {
        console.error('[postman-studio] MCP request failed:', error.message)
      },
    })
    this.#nodeHandler = toNodeHandler(this.#handler) as (request: IncomingMessage, response: ServerResponse) => Promise<void>
  }

  /**
   * Record the actual bound origin once the HTTP server is listening.
   * @param url - Connectable base URL without trailing slash.
   */
  setBaseUrl(url: string): void {
    this.#baseUrl = url.replace(/\/$/u, '')
  }

  /**
   * Build the tokenized MCP URL for one workspace.
   * @param workspaceId - Workspace the MCP tools operate on.
   * @returns Authenticated Streamable HTTP MCP endpoint URL.
   */
  endpointFor(workspaceId: WorkspaceId): string {
    return this.#baseOrigin() + '/mcp?token=' + encodeURIComponent(this.#token) + '&workspaceId=' + encodeURIComponent(workspaceId)
  }

  /**
   * Serve the workspace MCP tools over a standalone stdio connection.
   * @param workspaceId - Workspace bound to every tool registered on this connection.
   * @returns Handle whose close tears down the stdio connection.
   */
  createStdioHandle(workspaceId: WorkspaceId): StdioServerHandle {
    return serveStdio(() => this.#createServer(workspaceId), {
      onerror: (error) => {
        console.error('[postman-studio] MCP stdio request failed:', error.message)
      },
    })
  }

  /**
   * Handle one HTTP request for /mcp after authenticating its token and workspace.
   * @param request - Incoming HTTP request.
   * @param response - HTTP response.
   * @returns Resolves after the MCP adapter finishes the response.
   */
  async handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    let url: URL
    try {
      url = new URL(request.url ?? '/', 'http://localhost')
    }
    catch (_badUrl) {
      writeJsonRpcError(response, 400, -32700, 'Invalid request URL')
      return
    }
    const header = request.headers.authorization
    const bearer = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : null
    const candidate = url.searchParams.get('token') ?? bearer
    if (!this.#tokenMatches(candidate)) {
      writeJsonRpcError(response, 401, -32001, 'Invalid MCP token')
      return
    }
    const workspaceParam = url.searchParams.get('workspaceId')
    if (workspaceParam !== null) {
      try {
        this.#deps.workspaces.get(brand<string, 'WorkspaceId'>(workspaceParam))
      }
      catch (_unknownWorkspace) {
        writeJsonRpcError(response, 404, -32004, 'Workspace not found')
        return
      }
    }
    await this.#nodeHandler(request, response)
  }

  /** Close modern MCP exchanges. */
  async close(): Promise<void> {
    await this.#handler.close()
  }

  #baseOrigin(): string {
    if (this.#baseUrl !== null) return this.#baseUrl
    const rawHost = this.#deps.config.host
    let host = rawHost
    if (rawHost === '0.0.0.0') host = '127.0.0.1'
    else if (rawHost === '::') host = '[::1]'
    else if (rawHost.includes(':') && !rawHost.startsWith('[')) host = '[' + rawHost + ']'
    return 'http://' + host + ':' + String(this.#deps.config.port)
  }

  #tokenMatches(candidate: string | null): boolean {
    if (candidate === null) return false
    const expected = Buffer.from(this.#token)
    const actual = Buffer.from(candidate)
    if (expected.length !== actual.length) return false
    return timingSafeEqual(expected, actual)
  }

  #workspaceFromWebRequest(request: Request | undefined): WorkspaceId {
    return workspaceIdFromRequest(request) ?? this.#deps.workspaceService.activeId()
  }

  #createServer(workspaceId: WorkspaceId): McpServer {
    const server = new McpServer(
      { name: 'postman-studio', version: this.#deps.config.version },
      { capabilities: { tools: {} } },
    )
    registerWorkspaceTools(server, this.#deps, workspaceId)
    return server
  }
}

/** Read the workspace query parameter from an adapter-exposed web request. */
function workspaceIdFromRequest(request: Request | undefined): WorkspaceId | null {
  if (request === undefined) return null
  let parsed: URL
  try {
    parsed = new URL(request.url)
  }
  catch (_invalidRequestUrl) {
    // Fall through to the active workspace when the adapter did not expose a parseable URL.
    return null
  }
  const value = parsed.searchParams.get('workspaceId')
  if (value !== null && value !== '') return brand<string, 'WorkspaceId'>(value)
  return null
}

function writeJsonRpcError(response: ServerResponse, status: number, code: number, message: string): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code, message } }))
}
