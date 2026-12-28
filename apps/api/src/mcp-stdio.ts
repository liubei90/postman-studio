/**
 * Standalone Postman Studio MCP server over stdio.
 * DSH or other MCP clients can launch this script directly with Node; stdout carries only
 * MCP JSON-RPC frames and diagnostics go to stderr.
 */

import { pathToFileURL } from 'node:url'
import { AppError, brand, type WorkspaceId } from '@postman-studio/shared'
import type { StdioServerHandle } from '@modelcontextprotocol/server/stdio'
import { createApplication, type Application } from './application.js'
import { loadConfig } from './config.js'
import { ConfigError } from './errors.js'

/** Running stdio MCP host with its bound workspace and teardown. */
export interface StdioMcpHost {
  app: Application
  handle: StdioServerHandle
  workspaceId: WorkspaceId
  close: () => Promise<void>
}

/** Options for {@link startStdioMcp}; defaults read process arguments and environment. */
export interface StdioMcpOptions {
  env?: NodeJS.ProcessEnv
  args?: readonly string[]
}

/** Parse supported CLI flags for the stdio entry point. */
function parseStdioArgs(args: readonly string[]): { workspaceId: string | null } {
  let workspaceId: string | null = null
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? ''
    if (arg === '--workspace' || arg === '--workspace-id') {
      const value = args[index + 1]
      if (value === undefined || value.trim() === '' || value.startsWith('-')) {
        throw new ConfigError(arg + ' requires a workspace id')
      }
      workspaceId = value.trim()
      index += 1
      continue
    }
    if (arg.startsWith('--workspace=') || arg.startsWith('--workspace-id=')) {
      const value = arg.slice(arg.indexOf('=') + 1).trim()
      if (value === '') throw new ConfigError(arg.slice(0, arg.indexOf('=')) + ' requires a workspace id')
      workspaceId = value
      continue
    }
    throw new ConfigError('Unknown stdio MCP argument "' + arg + '". Supported: --workspace <id>.')
  }
  return { workspaceId }
}

/** Bind explicitly requested workspace or fall back to the database active workspace. */
function resolveWorkspaceId(app: Application, explicit: string | null, envWorkspace: string | null): WorkspaceId {
  const requested = explicit ?? envWorkspace
  if (requested !== null && requested !== '') {
    return app.repos.workspaces.get(brand<string, 'WorkspaceId'>(requested)).id
  }
  return app.services.workspaces.activeId()
}

/**
 * Open the shared Postman Studio database and start the stdio MCP transport.
 * @param options - Optional environment and argument overrides for tests or embedding.
 * @returns Running host handle; close it to detach stdio and release SQLite.
 */
export async function startStdioMcp(options: StdioMcpOptions = {}): Promise<StdioMcpHost> {
  const env = options.env ?? process.env
  const config = loadConfig(env)
  const parsed = parseStdioArgs(options.args ?? process.argv.slice(2))
  const app = createApplication(config)
  try {
    const workspaceId = resolveWorkspaceId(app, parsed.workspaceId, config.mcpWorkspaceId)
    const handle = app.services.mcp.createStdioHandle(workspaceId)
    let closePromise: Promise<void> | null = null
    return {
      app,
      handle,
      workspaceId,
      close(): Promise<void> {
        if (closePromise !== null) return closePromise
        closePromise = (async () => {
          try {
            await handle.close()
          }
          finally {
            await app.close()
          }
        })()
        return closePromise
      },
    }
  }
  catch (error) {
    await app.close()
    throw error
  }
}

function reportStartupError(error: unknown): void {
  if (error instanceof AppError) {
    console.error('[postman-studio-mcp] ' + error.code + ': ' + error.message)
    return
  }
  console.error('[postman-studio-mcp] Failed to start stdio MCP server:', error instanceof Error ? error.message : String(error))
}

/** CLI entry; stdout is reserved for MCP protocol frames. */
async function main(): Promise<void> {
  let running: StdioMcpHost
  try {
    running = await startStdioMcp()
  }
  catch (error) {
    reportStartupError(error)
    process.exitCode = 1
    return
  }
  let stopping = false
  const shutdown = async (): Promise<void> => {
    if (stopping) return
    stopping = true
    try {
      await running.close()
    }
    catch (error) {
      console.error('[postman-studio-mcp] Shutdown failed:', error instanceof Error ? error.message : String(error))
    }
    process.exit(0)
  }
  process.stdin.once('end', () => { void shutdown() })
  process.stdin.once('close', () => { void shutdown() })
  process.once('SIGINT', () => { void shutdown() })
  process.once('SIGTERM', () => { void shutdown() })
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main()
}
