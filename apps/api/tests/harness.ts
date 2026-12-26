/**
 * Test harness: temporary SQLite-backed application plus a local echo HTTP server.
 */

import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import {
  isApiEnvelope,
  type ApiEnvelope,
} from '@postman-studio/shared'
import { createApplication, type Application } from '../src/application.js'
import { loadConfig } from '../src/config.js'
import { listen, type RunningServer } from '../src/server.js'

/** Running test application bound to an ephemeral port. */
export interface TestHarness {
  app: Application
  server: RunningServer
  url: string
  close: () => Promise<void>
}

/**
 * Create a fresh temporary host instance.
 * @returns Running harness; callers must close it in teardown.
 */
export async function createHarness(env: Record<string, string> = {}): Promise<TestHarness> {
  const dir = mkdtempSync(join(tmpdir(), 'postman-studio-test-'))
  const config = loadConfig({
    POSTMAN_STUDIO_DATA_DIR: dir,
    POSTMAN_STUDIO_STATIC_DIR: join(dir, 'web'),
    ...env,
  })
  const app = createApplication(config)
  let server: RunningServer
  try {
    server = await listen(app, 0, '127.0.0.1')
  }
  catch (error) {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
  let closed = false
  return {
    app,
    server,
    url: server.url,
    close: async () => {
      if (closed) return
      closed = true
      await server.close()
      await app.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

/** Raw envelope response. */
export interface RawResponse {
  status: number
  envelope: ApiEnvelope<unknown>
}

/**
 * Call one API endpoint and return status plus envelope.
 * @param harness - Test harness.
 * @param method - HTTP method.
 * @param path - API path.
 * @param body - Optional JSON body.
 * @returns Status and parsed envelope.
 */
export async function apiRaw(harness: TestHarness, method: string, path: string, body?: unknown): Promise<RawResponse> {
  const init: RequestInit = { method }
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' }
    init.body = JSON.stringify(body)
  }
  const response = await fetch(`${harness.url}${path}`, init)
  const payload: unknown = await response.json()
  if (!isApiEnvelope(payload)) throw new Error('Unexpected response envelope')
  return { status: response.status, envelope: payload }
}

/**
 * Call one API endpoint and unwrap a successful data value.
 * @param harness - Test harness.
 * @param method - HTTP method.
 * @param path - API path.
 * @param body - Optional JSON body.
 * @returns The data field.
 */
export async function apiOk<T>(harness: TestHarness, method: string, path: string, body?: unknown): Promise<T> {
  const { envelope } = await apiRaw(harness, method, path, body)
  if (!envelope.ok) throw new Error(`${envelope.error.code}: ${envelope.error.message}`)
  return envelope.data as T
}

/** Local echo server handle. */
export interface EchoServer {
  url: string
  close: () => Promise<void>
}

/**
 * Start a configurable local HTTP server used as a deterministic target.
 * @returns Echo server URL and close function.
 */
export async function startEchoServer(): Promise<EchoServer> {
  const server: Server = createServer((request, response) => {
    const chunks: Uint8Array[] = []
    request.on('data', (chunk: Uint8Array) => { chunks.push(chunk) })
    request.on('end', () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      const rawBody = Buffer.concat(chunks).toString('utf8')
      if (url.pathname === '/cookies/set') {
        response.statusCode = 200
        response.setHeader('Set-Cookie', ['sid=xyz; Path=/; HttpOnly', 'theme=dark; Path=/; SameSite=Lax'])
        response.setHeader('Content-Type', 'application/json')
        response.end(JSON.stringify({ set: true }))
        return
      }
      if (url.pathname === '/redirect/2') {
        response.statusCode = 302
        response.setHeader('Location', '/redirect/1')
        response.end()
        return
      }
      if (url.pathname === '/redirect/1') {
        response.statusCode = 302
        response.setHeader('Location', '/echo?redirected=1')
        response.end()
        return
      }
      if (url.pathname === '/slow') {
        setTimeout(() => {
          if (!response.writableEnded) {
            response.statusCode = 200
            response.setHeader('Content-Type', 'application/json')
            response.end(JSON.stringify({ slow: true }))
          }
        }, 300)
        return
      }
      if (url.pathname === '/status/418') {
        response.statusCode = 418
        response.setHeader('Content-Type', 'text/plain')
        response.end('teapot')
        return
      }
      if (url.pathname === '/html') {
        response.statusCode = 200
        response.setHeader('Content-Type', 'text/html')
        response.end('<h1>Hello</h1>')
        return
      }
      if (url.pathname === '/large') {
        response.statusCode = 200
        response.setHeader('Content-Type', 'text/plain')
        response.end('x'.repeat(4096))
        return
      }
      const payload = {
        method: request.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams.entries()),
        headers: request.headers,
        bodyText: rawBody,
        bodyBase64: Buffer.from(rawBody).toString('base64'),
        bodyLength: Buffer.byteLength(rawBody),
      }
      response.statusCode = 200
      response.setHeader('Content-Type', 'application/json')
      response.setHeader('X-Echo', 'yes')
      response.end(JSON.stringify(payload))
    })
  })
  await new Promise<void>((resolvePromise) => {
    server.listen(0, '127.0.0.1', () => { resolvePromise() })
  })
  const address = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${String(address.port)}`,
    close: async () => {
      server.closeAllConnections()
      await new Promise<void>((resolvePromise) => { server.close(() => { resolvePromise() }) })
    },
  }
}
