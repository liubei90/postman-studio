/**
 * Postman Studio host entry point.
 */

import { pathToFileURL } from 'node:url'
import { AppError } from '@postman-studio/shared'
import { createApplication, type Application } from './application.js'
import { loadConfig } from './config.js'
import { listen, type RunningServer } from './server.js'

export { createApplication, type Application } from './application.js'
export { loadConfig } from './config.js'
export { createHttpServer, listen, type RunningServer } from './server.js'

/**
 * Start the host HTTP server and install signal handlers for graceful shutdown.
 * @returns Running application and server handles.
 */
export async function startHost(): Promise<{ app: Application; running: RunningServer }> {
  const config = loadConfig()
  const app = createApplication(config)
  let running: RunningServer
  try {
    running = await listen(app)
  }
  catch (error) {
    await app.close()
    throw error
  }
  let stopping = false
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return
    stopping = true
    console.log(`[postman-studio] received ${signal}; closing host`)
    const forceTimer = setTimeout(() => {
      console.error('[postman-studio] shutdown exceeded grace period; exiting')
      process.exit(1)
    }, config.shutdownGraceMs)
    forceTimer.unref()
    try {
      await running.close()
    }
    finally {
      await app.close()
      clearTimeout(forceTimer)
    }
  }
  const onSigint = (): void => { void shutdown('SIGINT') }
  const onSigterm = (): void => { void shutdown('SIGTERM') }
  process.once('SIGINT', onSigint)
  process.once('SIGTERM', onSigterm)
  running.server.once('close', () => {
    process.off('SIGINT', onSigint)
    process.off('SIGTERM', onSigterm)
  })
  return { app, running }
}

/** CLI entry that reports fatal startup errors and exits non-zero. */
async function main(): Promise<void> {
  try {
    const { running } = await startHost()
    console.log(`Postman Studio host listening on ${running.url}`)
  }
  catch (error) {
    const message = error instanceof AppError ? `${error.code}: ${error.message}` : 'Failed to start host'
    console.error(`[postman-studio] ${message}`)
    if (!(error instanceof AppError)) console.error(error)
    process.exitCode = 1
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main()
}
