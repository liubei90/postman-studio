#!/usr/bin/env node
/**
 * Postman Studio desktop main process for the Weststar shell.
 *
 * Starts the Postman Studio HTTP host in-process on an ephemeral loopback port,
 * opens it in a Weststar --app window, and shuts the host down when the window
 * exits. Also supports a headless smoke mode used by packaging checks.
 */

import { spawn } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const IS_WIN = process.platform === 'win32'
const SMOKE = process.env.POSTMAN_STUDIO_DESKTOP_SMOKE === '1'
const DEBUG = process.env.POSTMAN_STUDIO_DEBUG === '1'

function firstExisting(candidates) {
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return resolve(candidate)
  }
  return null
}

function fail(message) {
  console.error('[postman-studio-desktop] ' + message)
  process.exit(1)
}

const API_ENTRY = process.env.POSTMAN_STUDIO_DESKTOP_API_ENTRY || firstExisting([
  resolve(HERE, 'api/lib/index.js'),
  resolve(HERE, '../../apps/api/lib/index.js'),
])
const WEB_DIST = process.env.POSTMAN_STUDIO_STATIC_DIR || firstExisting([
  resolve(HERE, 'web'),
  resolve(HERE, '../../apps/web/dist'),
])
const WESTSTAR_BIN = process.env.POSTMAN_STUDIO_WESTSTAR_BIN || firstExisting([
  resolve(HERE, '../weststar', IS_WIN ? 'weststar.exe' : 'weststar'),
  resolve(HERE, 'weststar', IS_WIN ? 'weststar.exe' : 'weststar'),
])

if (API_ENTRY === null) fail('Postman Studio API build not found (run pnpm run build first)')
if (WEB_DIST === null) fail('Postman Studio web dist not found (run pnpm run build first)')
if (WESTSTAR_BIN === null) fail('Weststar binary not found (set POSTMAN_STUDIO_WESTSTAR_BIN or package it in ../weststar)')

process.env.POSTMAN_STUDIO_STATIC_DIR = WEB_DIST

const api = await import(pathToFileURL(API_ENTRY).href)
const config = api.loadConfig()
const logFile = process.env.POSTMAN_STUDIO_DESKTOP_LOG || join(dirname(config.dbPath), 'desktop.log')

function log(message) {
  const line = '[' + new Date().toISOString() + '] ' + message + '\n'
  try {
    mkdirSync(dirname(logFile), { recursive: true, mode: 0o700 })
    appendFileSync(logFile, line)
  }
  catch (_logFailed) {
    // Logging must never prevent the desktop window from starting.
  }
  if (DEBUG) console.error(line.trimEnd())
}

const LOCK_PATH = join(dirname(config.dbPath), 'desktop.lock')

function tryCreateLock() {
  try {
    mkdirSync(dirname(LOCK_PATH), { recursive: true, mode: 0o700 })
    const fd = openSync(LOCK_PATH, 'wx', 0o600)
    writeSync(fd, String(process.pid))
    closeSync(fd)
    return true
  }
  catch (error) {
    if (error && error.code === 'EEXIST') return false
    throw error
  }
}

function acquireLock() {
  if (tryCreateLock()) return true
  let owner = Number.NaN
  try {
    owner = Number.parseInt(readFileSync(LOCK_PATH, 'utf8').trim(), 10)
  }
  catch (_readFailed) {
    owner = Number.NaN
  }
  if (Number.isSafeInteger(owner) && owner > 0 && owner !== process.pid) {
    try {
      process.kill(owner, 0)
      return false
    }
    catch (error) {
      if (error && error.code === 'EPERM') return false
    }
  }
  try { rmSync(LOCK_PATH, { force: true }) } catch (_staleLockFailed) { /* ignore stale lock cleanup */ }
  return tryCreateLock()
}

function releaseLock() {
  try {
    const owner = Number.parseInt(readFileSync(LOCK_PATH, 'utf8').trim(), 10)
    if (owner === process.pid) rmSync(LOCK_PATH, { force: true })
  }
  catch (_releaseFailed) {
    // Lock cleanup is best-effort.
  }
}

if (!acquireLock()) {
  log('another Postman Studio desktop instance is already running')
  process.exit(0)
}

let app = null
let server = null
let weststar = null
let stopping = false

async function stop(exitCode) {
  if (stopping) return
  stopping = true
  if (weststar !== null && weststar.exitCode === null && !weststar.killed) {
    try { weststar.kill() } catch (_killFailed) { /* ignore */ }
  }
  try { if (server !== null) await server.close() } catch (_serverCloseFailed) { /* ignore */ }
  try { if (app !== null) await app.close() } catch (_appCloseFailed) { /* ignore */ }
  releaseLock()
  process.exit(exitCode)
}

function runWeststar(url) {
  return new Promise((resolvePromise, rejectPromise) => {
    const args = SMOKE
      ? ['--headless', '--url=' + url, '--dump=text', '--settle-ms=1800']
      : ['--app', '--window-size=' + (process.env.POSTMAN_STUDIO_DESKTOP_WINDOW_SIZE || '1400x900'), url]
    log('launching ' + WESTSTAR_BIN + ' ' + args.join(' '))
    weststar = spawn(WESTSTAR_BIN, args, {
      cwd: dirname(WESTSTAR_BIN),
      env: process.env,
      stdio: SMOKE ? ['ignore', 'pipe', 'pipe'] : 'ignore',
    })
    let stdout = ''
    let stderr = ''
    if (SMOKE) {
      weststar.stdout.on('data', chunk => { stdout += String(chunk) })
      weststar.stderr.on('data', chunk => { stderr += String(chunk) })
      const timer = setTimeout(() => {
        log('smoke run timed out; terminating Weststar')
        try { weststar.kill() } catch (_killFailed) { /* ignore */ }
      }, 30000)
      weststar.on('close', () => { clearTimeout(timer) })
    }
    weststar.once('error', rejectPromise)
    weststar.once('close', (code, signal) => {
      if (SMOKE) {
        const outPath = process.env.POSTMAN_STUDIO_DESKTOP_SMOKE_OUT || join(dirname(config.dbPath), 'desktop-smoke.txt')
        const text = stdout + (stderr !== '' ? '\n[stderr]\n' + stderr : '')
        try {
          mkdirSync(dirname(outPath), { recursive: true, mode: 0o700 })
          writeFileSync(outPath, text)
          log('smoke output written to ' + outPath + ' (' + String(text.length) + ' chars)')
        }
        catch (error) {
          log('smoke output write failed: ' + String(error))
        }
      }
      resolvePromise({ code: code ?? 1, signal })
    })
  })
}

async function main() {
  log('starting desktop shell; api=' + API_ENTRY + ' web=' + WEB_DIST + ' weststar=' + WESTSTAR_BIN)
  app = api.createApplication(config)
  server = await api.listen(app, 0, '127.0.0.1')
  log('host listening on ' + server.url)
  const launchedAt = Date.now()
  const result = await runWeststar(server.url)
  const elapsedMs = Date.now() - launchedAt
  log('weststar exited code=' + String(result.code) + (result.signal ? ' signal=' + String(result.signal) : '') + ' after ' + String(elapsedMs) + 'ms')
  let exitCode = 0
  if (!SMOKE && result.code !== 0 && elapsedMs < 3000) exitCode = result.code
  await stop(exitCode)
}

process.once('SIGINT', () => { void stop(0) })
process.once('SIGTERM', () => { void stop(0) })

main().catch(async (error) => {
  log('desktop startup failed: ' + (error && error.stack ? error.stack : String(error)))
  await stop(1)
})
