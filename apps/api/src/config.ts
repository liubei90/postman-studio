/**
 * Host configuration loaded from environment variables and validated at startup.
 */

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { ConfigError } from './errors.js'

/** Effective host runtime configuration. */
export interface HostConfig {
  host: string
  port: number
  dbPath: string
  staticDir: string
  version: string
  maxJsonBodyBytes: number
  shutdownGraceMs: number
  scriptTimeoutMs: number
  historyLimit: number
  acpEnabled: boolean
  acpCommand: string
  acpArgs: string[]
  acpCwd: string
  acpAutoApprove: boolean
  acpPromptTimeoutMs: number
  acpUseDshProviderPatch: boolean
  acpSourceProfile: string | null
  dshHome: string
  mcpMaxResponseChars: number
  mcpWorkspaceId: string | null
}

/**
 * Read and validate the host configuration from the process environment.
 * @param env - Environment source, defaults to process.env.
 * @returns Validated host configuration.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): HostConfig {
  const port = parseInteger(env.PORT ?? env.POSTMAN_STUDIO_PORT ?? '4810', 'PORT', 1, 65535)
  const host = env.HOST?.trim() || '127.0.0.1'
  const dataDir = resolve(env.POSTMAN_STUDIO_DATA_DIR?.trim() || join(homedir(), '.local', 'share', 'postman-studio'))
  const dbPath = env.POSTMAN_STUDIO_DB?.trim() || join(dataDir, 'postman-studio.db')
  const staticDir = resolve(env.POSTMAN_STUDIO_STATIC_DIR?.trim() || resolve(import.meta.dirname, '../../web/dist'))
  const maxJsonBodyBytes = parseInteger(env.POSTMAN_STUDIO_MAX_JSON_BYTES ?? String(32 * 1024 * 1024), 'POSTMAN_STUDIO_MAX_JSON_BYTES', 1024, 256 * 1024 * 1024)
  const shutdownGraceMs = parseInteger(env.POSTMAN_STUDIO_SHUTDOWN_GRACE_MS ?? '5000', 'POSTMAN_STUDIO_SHUTDOWN_GRACE_MS', 100, 60000)
  const scriptTimeoutMs = parseInteger(env.POSTMAN_STUDIO_SCRIPT_TIMEOUT_MS ?? '10000', 'POSTMAN_STUDIO_SCRIPT_TIMEOUT_MS', 100, 300000)
  const historyLimit = parseInteger(env.POSTMAN_STUDIO_HISTORY_LIMIT ?? '500', 'POSTMAN_STUDIO_HISTORY_LIMIT', 10, 100000)
  const acp = resolveAcpCommand(env)
  const acpSourceProfile = resolveAcpSourceProfile(env)
  const acpEnabled = parseBoolean(env.POSTMAN_STUDIO_ACP ?? '1', 'POSTMAN_STUDIO_ACP')
  const acpCwd = resolve(env.POSTMAN_STUDIO_ACP_CWD?.trim() || join(dataDir, 'acp-workspace'))
  const acpAutoApprove = parseBoolean(env.POSTMAN_STUDIO_ACP_AUTO_APPROVE ?? '1', 'POSTMAN_STUDIO_ACP_AUTO_APPROVE')
  const acpPromptTimeoutMs = parseInteger(env.POSTMAN_STUDIO_ACP_TIMEOUT_MS ?? '600000', 'POSTMAN_STUDIO_ACP_TIMEOUT_MS', 1000, 3600000)
  const mcpMaxResponseChars = parseInteger(env.POSTMAN_STUDIO_MCP_MAX_CHARS ?? '200000', 'POSTMAN_STUDIO_MCP_MAX_CHARS', 1000, 2000000)
  const mcpWorkspaceId = env.POSTMAN_STUDIO_MCP_WORKSPACE_ID?.trim() || null
  return {
    host,
    port,
    dbPath,
    staticDir,
    version: readVersion(),
    maxJsonBodyBytes,
    shutdownGraceMs,
    scriptTimeoutMs,
    historyLimit,
    acpEnabled,
    acpCommand: acp.command,
    acpArgs: acp.args,
    acpCwd,
    acpAutoApprove,
    acpPromptTimeoutMs,
    acpUseDshProviderPatch: acp.useDshProviderPatch && acpSourceProfile !== null,
    acpSourceProfile,
    dshHome: resolve(env.DSH_HOME?.trim() || join(homedir(), '.dsh')),
    mcpMaxResponseChars,
    mcpWorkspaceId,
  }
}

/** Parse a bounded integer environment value. */
function parseInteger(raw: string, name: string, min: number, max: number): number {
  const value = Number(raw.trim())
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be an integer between ${String(min)} and ${String(max)}, received "${raw}"`)
  }
  return value
}

/** Read the host package version for the health endpoint. */
function readVersion(): string {
  try {
    const pkg = readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8')
    const parsed: unknown = JSON.parse(pkg)
    if (typeof parsed === 'object' && parsed !== null && 'version' in parsed && typeof parsed.version === 'string') {
      return parsed.version
    }
  }
  catch (error) {
    throw new ConfigError(`Cannot read host package metadata: ${error instanceof Error ? error.message : String(error)}`)
  }
  return '0.0.0'
}

/** Parse a boolean environment value. */
function parseBoolean(raw: string, name: string): boolean {
  const value = raw.trim().toLowerCase()
  if (value === '1' || value === 'true' || value === 'yes' || value === 'on') return true
  if (value === '0' || value === 'false' || value === 'no' || value === 'off') return false
  throw new ConfigError(`${name} must be a boolean (1/0), received "${raw}"`)
}

/** Resolve the ACP server command and whether it is a DSH CLI invocation that accepts --patch. */
function resolveAcpCommand(env: NodeJS.ProcessEnv): { command: string; args: string[]; useDshProviderPatch: boolean } {
  const configuredArgs = env.POSTMAN_STUDIO_ACP_ARGS?.trim()
  const explicit = env.POSTMAN_STUDIO_ACP_COMMAND?.trim()
  if (explicit !== undefined && explicit !== '') {
    if (configuredArgs === undefined || configuredArgs === '') {
      return { command: explicit, args: ['--profile', 'acp'], useDshProviderPatch: true }
    }
    const args = parseStringArray(configuredArgs)
    return { command: explicit, args, useDshProviderPatch: args.includes('--profile') }
  }
  const fallbackArgs = configuredArgs === undefined || configuredArgs === '' ? ['--profile', 'acp'] : parseStringArray(configuredArgs)
  const installDir = env.DSH_INSTALL_DIR?.trim()
  if (installDir !== undefined && installDir !== '') {
    const bin = join(installDir, 'lib', 'bin.js')
    if (existsSync(bin)) {
      const node = env.DSH_NODE_EXECUTABLE?.trim() || process.execPath
      return { command: node, args: configuredArgs === undefined || configuredArgs === '' ? [bin, '--profile', 'acp'] : fallbackArgs, useDshProviderPatch: true }
    }
  }
  return { command: 'dsh', args: fallbackArgs, useDshProviderPatch: true }
}

/** Resolve the DSH profile whose provider rows are mirrored into the ACP overlay. */
function resolveAcpSourceProfile(env: NodeJS.ProcessEnv): string | null {
  const explicit = env.POSTMAN_STUDIO_ACP_SOURCE_PROFILE?.trim()
  const fallback = env.DSH_PROFILE?.trim() || 'web'
  const value = explicit !== undefined && explicit !== '' ? explicit : fallback
  if (value === 'none' || value === 'off' || value === '0' || value === 'acp') return null
  if (!/^[A-Za-z0-9._-]+$/u.test(value) || value === '.' || value === '..') {
    throw new ConfigError('POSTMAN_STUDIO_ACP_SOURCE_PROFILE must be a profile name, "none", or "acp", received "' + value + '"')
  }
  return value
}

/** Parse a JSON array of command arguments. */
function parseStringArray(raw: string): string[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  }
  catch (error) {
    throw new ConfigError(`POSTMAN_STUDIO_ACP_ARGS must be a JSON string array: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!Array.isArray(parsed) || parsed.some((item: unknown) => typeof item !== 'string')) {
    throw new ConfigError('POSTMAN_STUDIO_ACP_ARGS must be a JSON string array')
  }
  return parsed as string[]
}
