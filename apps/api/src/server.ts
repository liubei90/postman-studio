/**
 * HTTP server: API routing, error envelopes, static frontend delivery and SPA fallback.
 */

import { readFile, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { AppError } from '@postman-studio/shared'
import type { Application } from './application.js'
import { ConfigError, RouteNotFoundError, MethodNotAllowedError } from './errors.js'
import { sendJson } from './http-error.js'
import { createApiRouter } from './routes.js'
import type { Router } from './router.js'

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
}

const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'"

/** A server listening on a bound address. */
export interface RunningServer {
  server: Server
  url: string
  close: () => Promise<void>
}

/**
 * Create the HTTP server for one application instance.
 * @param app - Application instance.
 * @param router - Optional prebuilt router for tests.
 * @returns An unlistened Node HTTP server.
 */
export function createHttpServer(app: Application, router: Router = createApiRouter(app)): Server {
  const server = createServer((request, response) => {
    void handleRequest(app, router, request, response).catch((error: unknown) => {
      handleError(request, response, error)
    })
  })
  server.on('clientError', (_error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
  })
  return server
}

/**
 * Start the HTTP server on a host and port.
 * @param app - Application instance.
 * @param port - Port to bind; 0 requests an ephemeral port.
 * @param host - Interface to bind.
 * @returns Running server with its base URL and idempotent close function.
 */
export async function listen(app: Application, port = app.config.port, host = app.config.host): Promise<RunningServer> {
  const server = createHttpServer(app)
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const onError = (error: NodeJS.ErrnoException): void => {
      rejectPromise(new ConfigError(`Cannot listen on ${host}:${String(port)}: ${error.message}`))
    }
    server.once('error', onError)
    server.listen(port, host, () => {
      server.off('error', onError)
      server.on('error', (error: NodeJS.ErrnoException) => {
        console.error('[postman-studio] server error:', error.message)
      })
      resolvePromise()
    })
  })
  const address = server.address()
  if (address === null || typeof address === 'string') {
    server.close()
    throw new ConfigError('Server started without a TCP address')
  }
  const url = `http://${host}:${String(address.port)}`
  let connectHost = host
  if (host === '0.0.0.0') connectHost = '127.0.0.1'
  else if (host === '::') connectHost = '[::1]'
  else if (host.includes(':') && !host.startsWith('[')) connectHost = `[${host}]`
  app.services.mcp.setBaseUrl(`http://${connectHost}:${String(address.port)}`)
  let closed = false
  return {
    server,
    url,
    close: async () => {
      if (closed) return
      closed = true
      server.closeAllConnections()
      await new Promise<void>((resolvePromise) => {
        server.close(() => { resolvePromise() })
      })
    },
  }
}

/** Dispatch one HTTP request. */
async function handleRequest(app: Application, router: Router, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const method = (request.method ?? 'GET').toUpperCase()
  let url: URL
  try {
    url = new URL(request.url ?? '/', 'http://localhost')
  }
  catch (_badUrl) {
    sendJson(response, 400, { ok: false, error: { code: 'BAD_REQUEST', message: 'Malformed request URL' } })
    return
  }
  const pathname = url.pathname
  if (pathname === '/mcp') {
    await app.services.mcp.handleRequest(request, response)
    return
  }
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    const outcome = router.match(method, pathname)
    if (outcome.match === null) {
      if (outcome.pathExists) throw new MethodNotAllowedError(method, pathname)
      throw new RouteNotFoundError(method, pathname)
    }
    await outcome.match.handler(outcome.match.params, request, response)
    return
  }
  await serveStatic(app, method, pathname, response)
}

/** Convert failures into the uniform ApiEnvelope without leaking internals. */
function handleError(request: IncomingMessage, response: ServerResponse, error: unknown): void {
  const requestId = randomUUID()
  if (error instanceof AppError) {
    if (response.headersSent) {
      response.end()
      return
    }
    if (error.status >= 500) {
      console.error(`[postman-studio] ${requestId} ${request.method ?? 'GET'} ${request.url ?? ''}: ${error.name} ${error.code}`, error)
    }
    sendJson(response, error.status, { ok: false, error: { code: error.code, message: error.message } })
    return
  }
  console.error(`[postman-studio] ${requestId} ${request.method ?? 'GET'} ${request.url ?? ''}: unexpected failure`, error)
  if (!response.headersSent) {
    sendJson(response, 500, {
      ok: false,
      error: { code: 'INTERNAL_ERROR', message: 'The host could not complete the request. Check host logs for details.' },
    })
  }
  else {
    response.end()
  }
}

/** Serve the built frontend with SPA fallback. */
async function serveStatic(app: Application, method: string, pathname: string, response: ServerResponse): Promise<void> {
  if (method !== 'GET' && method !== 'HEAD') {
    sendJson(response, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: `Method ${method} is not allowed for ${pathname}` } })
    return
  }
  const root = resolve(app.config.staticDir)
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  }
  catch (_badEncoding) {
    sendJson(response, 400, { ok: false, error: { code: 'BAD_REQUEST', message: 'Malformed path' } })
    return
  }
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '')
  const candidate = resolve(root, relative)
  if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) {
    sendJson(response, 403, { ok: false, error: { code: 'FORBIDDEN', message: 'Path is outside the web root' } })
    return
  }
  let filePath: string | null = null
  try {
    const info = await stat(candidate)
    if (info.isFile()) filePath = candidate
  }
  catch (_missing) {
    filePath = null
  }
  if (filePath === null) {
    const looksLikeAsset = extname(decoded) !== ''
    if (!looksLikeAsset) {
      const indexPath = resolve(root, 'index.html')
      try {
        const info = await stat(indexPath)
        if (info.isFile()) filePath = indexPath
      }
      catch (_missingIndex) {
        filePath = null
      }
    }
  }
  if (filePath === null) {
    if (decoded === '/' || !extname(decoded)) {
      const message = 'Frontend build not found. Run pnpm --filter @postman-studio/web build before starting the host.'
      response.statusCode = 404
      response.setHeader('Content-Type', 'text/plain; charset=utf-8')
      response.setHeader('Cache-Control', 'no-store')
      response.end(message)
      return
    }
    sendJson(response, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'Static asset not found' } })
    return
  }
  let content: Buffer
  try {
    content = await readFile(filePath)
  }
  catch (error) {
    console.error('[postman-studio] cannot read static file:', error)
    sendJson(response, 500, { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Could not read the web asset' } })
    return
  }
  const extension = extname(filePath).toLowerCase()
  response.statusCode = 200
  response.setHeader('Content-Type', CONTENT_TYPES[extension] ?? 'application/octet-stream')
  response.setHeader('Cache-Control', decoded.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  if (extension === '.html') response.setHeader('Content-Security-Policy', CSP)
  response.setHeader('Content-Length', content.byteLength)
  if (method === 'HEAD') response.end()
  else response.end(content)
}
