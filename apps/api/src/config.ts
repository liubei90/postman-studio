/**
 * Host configuration loaded from environment variables and validated at startup.
 */

import { readFileSync } from 'node:fs'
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
