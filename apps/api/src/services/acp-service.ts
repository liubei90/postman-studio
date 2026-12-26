/**
 * DeepSeek Harness ACP client: owns one stdio ACP process, creates workspace-bound sessions
 * with the host MCP endpoint mounted, streams prompt/tool updates and exposes chat state.
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import * as acp from '@agentclientprotocol/sdk'
import type {
  ContentBlock,
  NewSessionResponse,
  PromptResponse,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionConfigOption,
  SessionConfigSelectOption,
  SetSessionConfigOptionResponse,
  SessionNotification,
  ToolCallContent,
} from '@agentclientprotocol/sdk'
import {
  BadRequestError,
  ConflictError,
  InternalError,
  newId,
  type AcpAssistantMessage,
  type AcpConfigChoice,
  type AcpConfigGroup,
  type AcpConfigOptionView,
  type AcpMessage,
  type AcpSendInput,
  type AcpUserMessage,
  type AcpWorkspaceState,
  type WorkspaceId,
} from '@postman-studio/shared'
import type { HostConfig } from '../config.js'
import type { WorkspaceRepository } from '../repositories/workspace-repository.js'
import { materializeDshProviderPatch, renderDshProviderPatch } from './dsh-provider-patch.js'
import type { McpService } from './mcp-service.js'

/** Dependencies required by the ACP assistant integration. */
export interface AcpServiceDeps {
  config: HostConfig
  workspaces: WorkspaceRepository
  mcp: McpService
}

interface AgentInfo {
  name: string
  version: string
}

interface ActiveConnection {
  connection: acp.ClientConnection
  child: ChildProcessWithoutNullStreams
  exited: Promise<void>
  stderr: () => string
  cleanupProviderPatch: () => void
}

interface WorkspaceRecord {
  workspaceId: WorkspaceId
  state: AcpWorkspaceState
  activeAssistantId: string | null
  pendingPrompt: Promise<void> | null
  cancelController: AbortController | null
  turnReject: ((error: Error) => void) | null
  turnSeq: number
  cancelRequested: boolean
  turnTimedOut: boolean
  cancelGraceExpired: boolean
  timeoutTimer: NodeJS.Timeout | null
  cancelTimer: NodeJS.Timeout | null
  desiredConfig: Map<string, string | boolean>
}

const INITIALIZE_TIMEOUT_MS = 15000
const SESSION_TIMEOUT_MS = 30000
const CANCEL_GRACE_MS = 5000
const RESET_WAIT_MS = 3000
const DETAIL_LIMIT = 4000
const CONFIG_TIMEOUT_MS = 15000

/** Convert a content block into a compact textual preview. */
function contentBlockText(block: ContentBlock): string | null {
  switch (block.type) {
    case 'text':
      return block.text
    case 'image':
      return '[image]'
    case 'audio':
      return '[audio]'
    case 'resource_link':
      return '[' + block.name + '](' + block.uri + ')'
    case 'resource': {
      const resource = block.resource
      if ('text' in resource && typeof resource.text === 'string') return resource.text
      return '[' + resource.uri + ']'
    }
  }
  return null
}

/** Convert tool-call content/raw output into a bounded text detail. */
function toolContentText(content: readonly ToolCallContent[] | null | undefined, rawOutput: unknown): string | null {
  const parts: string[] = []
  if (content !== undefined && content !== null) {
    for (const item of content) {
      switch (item.type) {
        case 'content': {
          const text = contentBlockText(item.content)
          if (text !== null) parts.push(text)
          break
        }
        case 'diff':
          parts.push('diff ' + item.path)
          break
        case 'terminal':
          parts.push('terminal ' + item.terminalId)
          break
      }
    }
  }
  if (parts.length === 0 && rawOutput !== undefined && rawOutput !== null) {
    if (typeof rawOutput === 'string') parts.push(rawOutput)
    else {
      try {
        parts.push(JSON.stringify(rawOutput))
      }
      catch (_unserializableOutput) {
        parts.push('[unserializable output]')
      }
    }
  }
  if (parts.length === 0) return null
  const joined = parts.join('\n')
  return joined.length > DETAIL_LIMIT ? joined.slice(0, DETAIL_LIMIT) + '…' : joined
}

/** Project one ACP select choice for the client panel. */
function configChoiceView(choice: SessionConfigSelectOption): AcpConfigChoice {
  return { value: choice.value, name: choice.name, description: choice.description ?? null }
}

/** Project one ACP session config option, normalizing flat and grouped selects. */
function configOptionView(option: SessionConfigOption): AcpConfigOptionView {
  const base = {
    id: option.id,
    name: option.name,
    description: option.description ?? null,
    category: option.category ?? null,
  }
  if (option.type === 'boolean') {
    return { ...base, type: 'boolean', currentValue: option.currentValue, groups: [] }
  }
  const groups: AcpConfigGroup[] = []
  const first = option.options[0]
  if (first !== undefined && 'group' in first) {
    for (const item of option.options) {
      if (!('group' in item)) continue
      groups.push({
        group: item.group,
        name: item.name,
        options: item.options.map(configChoiceView),
      })
    }
  }
  else {
    const choices: AcpConfigChoice[] = []
    for (const item of option.options) {
      if ('value' in item) choices.push(configChoiceView(item))
    }
    groups.push({ group: 'default', name: '', options: choices })
  }
  return { ...base, type: 'select', currentValue: option.currentValue, groups }
}

function normalizeConfigOptions(options: readonly SessionConfigOption[]): AcpConfigOptionView[] {
  return options.map(configOptionView)
}

function configOptionSupportsValue(option: AcpConfigOptionView, value: string | boolean): boolean {
  if (option.type === 'boolean') return typeof value === 'boolean'
  if (typeof value !== 'string') return false
  return option.groups.some(group => group.options.some(choice => choice.value === value))
}

function isAssistantMessage(message: AcpMessage): message is AcpAssistantMessage {
  return message.role === 'assistant'
}

function activeAssistantMessage(record: WorkspaceRecord): AcpAssistantMessage | undefined {
  const message = record.state.messages.find(item => item.id === record.activeAssistantId)
  return message !== undefined && isAssistantMessage(message) ? message : undefined
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message !== '') return error.message
  return String(error)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms) })
}

/** Await a child process exit with a bounded wait. */
async function waitForExit(child: ChildProcessWithoutNullStreams, ms: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return true
  return await new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (exited: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.off('exit', onExit)
      child.off('close', onExit)
      resolve(exited)
    }
    const onExit = (): void => { finish(true) }
    const timer = setTimeout(() => { finish(false) }, ms)
    timer.unref()
    child.once('exit', onExit)
    child.once('close', onExit)
  })
}

/** Race a protocol request against a local timeout. */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string, onTimeout?: () => void): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      if (onTimeout !== undefined) onTimeout()
      reject(new InternalError(message))
    }, timeoutMs)
    timer.unref()
  })
  try {
    return await Promise.race([promise, timeout])
  }
  finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Manage ACP chats for every workspace and the single DSH ACP child process.
 */
export class AcpService {
  readonly #config: HostConfig
  readonly #workspaces: WorkspaceRepository
  readonly #mcp: McpService
  readonly #records = new Map<WorkspaceId, WorkspaceRecord>()
  readonly #sessionWorkspace = new Map<string, WorkspaceId>()
  #active: ActiveConnection | null = null
  #connectPromise: Promise<ActiveConnection> | null = null
  #agentInfo: AgentInfo | null = null
  #closing = false

  constructor(deps: AcpServiceDeps) {
    this.#config = deps.config
    this.#workspaces = deps.workspaces
    this.#mcp = deps.mcp
  }

  /**
   * Read the ACP chat state for one workspace without starting the ACP process.
   * @param workspaceId - Workspace id.
   * @returns Snapshot of chat messages, status, session and assistant error.
   */
  state(workspaceId: WorkspaceId): AcpWorkspaceState {
    this.#workspaces.get(workspaceId)
    if (!this.#config.acpEnabled) {
      return this.#disabledState(workspaceId)
    }
    const record = this.#records.get(workspaceId)
    if (record === undefined) return this.#emptyState(workspaceId)
    return structuredClone(record.state)
  }

  /**
   * Ensure the ACP process and workspace session exist so model options are available before prompting.
   * @param workspaceId - Workspace id.
   * @returns State with advertised configuration options or a recorded startup error.
   */
  async connect(workspaceId: WorkspaceId): Promise<AcpWorkspaceState> {
    this.#workspaces.get(workspaceId)
    if (!this.#config.acpEnabled) throw new BadRequestError('ACP assistant is disabled on this host')
    if (this.#closing) throw new ConflictError('ACP assistant is shutting down')
    const record = this.#record(workspaceId)
    if (record.state.sessionId !== null || record.state.running) return structuredClone(record.state)
    try {
      const active = await this.#ensureConnection()
      await this.#ensureSession(record, active)
      record.state.status = 'idle'
      record.state.error = null
    }
    catch (error) {
      record.state.status = 'error'
      record.state.error = describeError(error)
    }
    return structuredClone(record.state)
  }

  /**
   * Change one advertised ACP session configuration option such as model or reasoning effort.
   * @param workspaceId - Workspace id.
   * @param configId - Advertised option id.
   * @param value - Advertised choice value.
   * @returns State with updated configuration options.
   */
  async setConfig(workspaceId: WorkspaceId, configId: string, value: string | boolean): Promise<AcpWorkspaceState> {
    this.#workspaces.get(workspaceId)
    if (!this.#config.acpEnabled) throw new BadRequestError('ACP assistant is disabled on this host')
    if (this.#closing) throw new ConflictError('ACP assistant is shutting down')
    const record = this.#record(workspaceId)
    if (record.state.running) throw new ConflictError('Wait for the current ACP turn to finish before changing configuration')
    const active = await this.#ensureConnection()
    await this.#ensureSession(record, active)
    if (record.state.sessionId === null) throw new InternalError('ACP session was not created')
    const option = record.state.configOptions.find(item => item.id === configId)
    if (option === undefined) throw new BadRequestError('Unknown ACP configuration option: ' + configId)
    if (!configOptionSupportsValue(option, value)) throw new BadRequestError('Invalid value for ACP configuration option: ' + configId)
    if (option.currentValue === value) return structuredClone(record.state)
    try {
      record.state.configOptions = await this.#requestConfigChange(active, record.state.sessionId, configId, value)
      record.desiredConfig.set(configId, value)
      record.state.error = null
      if (record.state.status === 'error') record.state.status = 'idle'
    }
    catch (error) {
      throw new InternalError('ACP configuration change failed: ' + describeError(error))
    }
    return structuredClone(record.state)
  }

  /**
   * Append a user prompt and start an ACP turn asynchronously.
   * @param input - Workspace id and prompt text.
   * @returns Immediate state showing the queued user message and streaming assistant placeholder.
   */
  send(input: AcpSendInput): AcpWorkspaceState {
    this.#workspaces.get(input.workspaceId)
    if (!this.#config.acpEnabled) throw new BadRequestError('ACP assistant is disabled on this host')
    if (this.#closing) throw new ConflictError('ACP assistant is shutting down')
    const record = this.#record(input.workspaceId)
    if (record.state.running) throw new ConflictError('An ACP prompt is already running for this workspace')
    const now = new Date().toISOString()
    const user: AcpUserMessage = { id: newId(), role: 'user', text: input.text, at: now }
    const assistant: AcpAssistantMessage = {
      id: newId(),
      role: 'assistant',
      text: '',
      thought: '',
      status: 'streaming',
      stopReason: null,
      error: null,
      toolCalls: [],
      at: now,
    }
    record.state.messages.push(user, assistant)
    record.state.running = true
    record.state.status = 'starting'
    record.state.error = null
    record.activeAssistantId = assistant.id
    record.cancelRequested = false
    record.turnTimedOut = false
    record.cancelGraceExpired = false
    const turnId = record.turnSeq + 1
    record.turnSeq = turnId
    const turn = this.#runTurn(record, input.text, turnId)
    record.pendingPrompt = turn
    void turn.finally(() => {
      if (record.pendingPrompt === turn) record.pendingPrompt = null
    })
    return structuredClone(record.state)
  }

  /**
   * Request cancellation of the running prompt for one workspace.
   * @param workspaceId - Workspace id.
   * @returns Current state.
   */
  cancel(workspaceId: WorkspaceId): AcpWorkspaceState {
    this.#workspaces.get(workspaceId)
    const record = this.#records.get(workspaceId)
    if (record !== undefined && record.state.running) {
      this.#requestCancel(record)
    }
    return this.state(workspaceId)
  }

  /**
   * Cancel running work, close the ACP session and clear the conversation for one workspace.
   * @param workspaceId - Workspace id.
   * @returns Cleared idle state.
   */
  async reset(workspaceId: WorkspaceId): Promise<AcpWorkspaceState> {
    this.#workspaces.get(workspaceId)
    const record = this.#records.get(workspaceId)
    if (record === undefined) return this.state(workspaceId)
    if (record.state.running) {
      this.#requestCancel(record)
    }
    if (record.pendingPrompt !== null) {
      await Promise.race([record.pendingPrompt, delay(RESET_WAIT_MS)])
    }
    record.turnSeq += 1
    this.#clearRecordTimers(record)
    record.cancelRequested = false
    record.turnTimedOut = false
    record.cancelGraceExpired = false
    record.cancelController = null
    record.turnReject = null
    record.activeAssistantId = null
    const sessionId = record.state.sessionId
    const active = this.#active
    if (sessionId !== null) {
      this.#sessionWorkspace.delete(sessionId)
      if (active !== null && !active.connection.signal.aborted) {
        try {
          await withTimeout(
            active.connection.agent.request(acp.methods.agent.session.close, { sessionId }),
            3000,
            'ACP session close timed out',
          )
        }
        catch (_closeFailed) {
          // A missing or already-gone session is harmless while clearing local chat state.
        }
      }
    }
    record.state = this.#emptyState(workspaceId)
    return structuredClone(record.state)
  }

  /** Close the ACP connection and the owned child process gracefully. */
  async close(): Promise<void> {
    if (this.#closing) return
    this.#closing = true
    for (const record of this.#records.values()) {
      this.#clearRecordTimers(record)
      record.cancelController?.abort()
    }
    const active = this.#active
    this.#active = null
    this.#connectPromise = null
    this.#sessionWorkspace.clear()
    if (active === null) return
    try {
      active.connection.close()
    }
    catch (_closeFailed) {
      // Connection teardown continues with stream/process cleanup below.
    }
    try {
      active.child.stdin.end()
    }
    catch (_stdinClosed) {
      // The child may already have closed stdin.
    }
    if (await waitForExit(active.child, Math.min(this.#config.shutdownGraceMs, 3000))) {
      active.cleanupProviderPatch()
      return
    }
    active.child.kill('SIGTERM')
    if (await waitForExit(active.child, 1000)) {
      active.cleanupProviderPatch()
      return
    }
    active.child.kill('SIGKILL')
    await waitForExit(active.child, 500)
    active.cleanupProviderPatch()
  }

  #prepareProviderPatch(): { extraArgs: string[]; cleanup: () => void } {
    if (!this.#config.acpUseDshProviderPatch) return { extraArgs: [], cleanup: () => undefined }
    try {
      const rendered = renderDshProviderPatch(this.#config.dshHome, this.#config.acpSourceProfile)
      if (rendered === null) return { extraArgs: [], cleanup: () => undefined }
      const materialized = materializeDshProviderPatch(rendered.content)
      return { extraArgs: ['--patch', materialized.path], cleanup: materialized.cleanup }
    }
    catch (error) {
      console.error('[postman-studio] ACP provider configuration overlay skipped:', describeError(error))
      return { extraArgs: [], cleanup: () => undefined }
    }
  }

  #emptyState(workspaceId: WorkspaceId): AcpWorkspaceState {
    return {
      workspaceId,
      status: 'idle',
      running: false,
      sessionId: null,
      agentName: this.#agentInfo?.name ?? null,
      agentVersion: this.#agentInfo?.version ?? null,
      configOptions: [],
      messages: [],
      error: null,
    }
  }

  #disabledState(workspaceId: WorkspaceId): AcpWorkspaceState {
    return {
      ...this.#emptyState(workspaceId),
      status: 'error',
      error: 'ACP assistant is disabled on this host. Start it with POSTMAN_STUDIO_ACP=1.',
    }
  }

  #record(workspaceId: WorkspaceId): WorkspaceRecord {
    const existing = this.#records.get(workspaceId)
    if (existing !== undefined) return existing
    const record: WorkspaceRecord = {
      workspaceId,
      state: this.#emptyState(workspaceId),
      activeAssistantId: null,
      pendingPrompt: null,
      cancelController: null,
      turnReject: null,
      turnSeq: 0,
      cancelRequested: false,
      turnTimedOut: false,
      cancelGraceExpired: false,
      timeoutTimer: null,
      cancelTimer: null,
      desiredConfig: new Map(),
    }
    this.#records.set(workspaceId, record)
    return record
  }

  #clearRecordTimers(record: WorkspaceRecord): void {
    if (record.timeoutTimer !== null) {
      clearTimeout(record.timeoutTimer)
      record.timeoutTimer = null
    }
    if (record.cancelTimer !== null) {
      clearTimeout(record.cancelTimer)
      record.cancelTimer = null
    }
  }

  async #runTurn(record: WorkspaceRecord, text: string, turnId: number): Promise<void> {
    try {
      const active = await this.#ensureConnection()
      if (record.turnSeq !== turnId) return
      await this.#ensureSession(record, active)
      if (record.turnSeq !== turnId) return
      if (record.cancelRequested) {
        this.#finishCancelled(record)
        return
      }
      record.state.status = 'running'
      if (record.state.sessionId === null) throw new InternalError('ACP session was not created')
      const controller = new AbortController()
      record.cancelController = controller
      const timeoutMs = this.#config.acpPromptTimeoutMs
      let rejectTurn: ((error: Error) => void) | null = null
      const failurePromise = new Promise<never>((_, reject) => { rejectTurn = reject })
      record.turnReject = rejectTurn
      const timeoutTimer = setTimeout(() => {
        if (record.turnSeq !== turnId) return
        record.turnTimedOut = true
        const error = new InternalError('ACP prompt timed out after ' + String(timeoutMs) + ' ms')
        if (record.turnReject !== null) record.turnReject(error)
        this.#requestCancel(record)
      }, timeoutMs)
      timeoutTimer.unref()
      record.timeoutTimer = timeoutTimer
      let response: PromptResponse
      try {
        response = await Promise.race([
          active.connection.agent.request(acp.methods.agent.session.prompt, {
            sessionId: record.state.sessionId,
            prompt: [{ type: 'text', text }],
          }, { cancellationSignal: controller.signal }),
          failurePromise,
        ])
      }
      finally {
        this.#clearRecordTimers(record)
        record.cancelController = null
        record.turnReject = null
      }
      if (record.turnSeq !== turnId) return
      const assistant = activeAssistantMessage(record)
      if (assistant !== undefined) {
        assistant.stopReason = response.stopReason
      }
      if (record.turnTimedOut) {
        const message = 'ACP prompt timed out after ' + String(timeoutMs) + ' ms'
        if (assistant !== undefined) {
          assistant.status = 'error'
          assistant.error = message
        }
        record.state.status = 'error'
        record.state.error = message
      }
      else if (this.#isCancelRequested(record) || response.stopReason === 'cancelled') {
        if (assistant !== undefined) assistant.status = 'cancelled'
        record.state.status = 'idle'
        record.state.error = null
      }
      else {
        if (assistant !== undefined) assistant.status = 'complete'
        record.state.status = 'idle'
        record.state.error = null
      }
    }
    catch (error) {
      if (record.turnSeq !== turnId) return
      const assistant = activeAssistantMessage(record)
      if (record.cancelRequested && !record.turnTimedOut && !record.cancelGraceExpired) {
        if (assistant !== undefined) {
          assistant.status = 'cancelled'
          assistant.error = null
        }
        record.state.status = 'idle'
        record.state.error = null
      }
      else {
        let message = describeError(error)
        if (record.turnTimedOut) message = 'ACP prompt timed out after ' + String(this.#config.acpPromptTimeoutMs) + ' ms'
        else if (record.cancelGraceExpired) message = 'ACP cancellation timed out; reset the conversation to continue.'
        if (assistant !== undefined) {
          assistant.status = 'error'
          assistant.error = message
        }
        record.state.status = 'error'
        record.state.error = message
      }
    }
    finally {
      if (record.turnSeq === turnId) {
        record.state.running = false
        record.activeAssistantId = null
        record.cancelController = null
        record.cancelRequested = false
        record.turnTimedOut = false
        record.cancelGraceExpired = false
        record.turnReject = null
        this.#clearRecordTimers(record)
      }
    }
  }

  #isCancelRequested(record: WorkspaceRecord): boolean {
    return record.cancelRequested
  }

  #finishCancelled(record: WorkspaceRecord): void {
    const assistant = activeAssistantMessage(record)
    if (assistant !== undefined) assistant.status = 'cancelled'
    record.state.status = 'idle'
    record.state.error = null
    record.state.running = false
    record.activeAssistantId = null
    record.cancelRequested = false
    record.turnTimedOut = false
    record.cancelController = null
    this.#clearRecordTimers(record)
  }

  #requestCancel(record: WorkspaceRecord): void {
    if (record.cancelRequested) return
    record.cancelRequested = true
    const active = this.#active
    const sessionId = record.state.sessionId
    if (active !== null && sessionId !== null && !active.connection.signal.aborted) {
      void active.connection.agent.notify(acp.methods.agent.session.cancel, { sessionId }).catch((_cancelFailed: unknown) => {
        // The prompt request or timeout will surface a useful error if cancellation cannot be delivered.
      })
    }
    record.cancelController?.abort()
    if (record.state.sessionId !== null) {
      if (record.cancelTimer !== null) clearTimeout(record.cancelTimer)
      const currentTurn = record.turnSeq
      record.cancelTimer = setTimeout(() => {
        if (record.turnSeq !== currentTurn) return
        record.cancelGraceExpired = true
        record.turnReject?.(new InternalError('ACP cancellation timed out; reset the conversation to continue.'))
      }, CANCEL_GRACE_MS)
      record.cancelTimer.unref()
    }
  }

  async #ensureConnection(): Promise<ActiveConnection> {
    if (this.#active !== null && !this.#active.connection.signal.aborted) return this.#active
    if (this.#connectPromise !== null) return this.#connectPromise
    const raw = this.#startConnection()
    const guarded = raw.then(
      (connection) => {
        if (this.#connectPromise === guarded) this.#connectPromise = null
        return connection
      },
      (error: unknown) => {
        if (this.#connectPromise === guarded) this.#connectPromise = null
        throw error
      },
    )
    this.#connectPromise = guarded
    return guarded
  }

  async #startConnection(): Promise<ActiveConnection> {
    if (this.#closing) throw new ConflictError('ACP assistant is shutting down')
    try {
      mkdirSync(this.#config.acpCwd, { recursive: true, mode: 0o700 })
    }
    catch (error) {
      throw new InternalError('Cannot create ACP working directory ' + this.#config.acpCwd + ': ' + describeError(error))
    }
    const providerPatch = this.#prepareProviderPatch()
    const child = spawn(this.#config.acpCommand, [...this.#config.acpArgs, ...providerPatch.extraArgs], {
      cwd: this.#config.acpCwd,
      env: process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-2000)
    })
    let resolveExited: () => void = () => undefined
    const exited = new Promise<void>((resolve) => { resolveExited = resolve })
    let rejectStartup: ((error: Error) => void) | null = null
    const startupFailure = new Promise<never>((_, reject) => { rejectStartup = reject })
    const input = new WritableStream<Uint8Array>({
      write(chunk) {
        return new Promise<void>((resolve, reject) => {
          child.stdin.write(chunk, (error) => {
            if (error !== null && error !== undefined) reject(error)
            else resolve()
          })
        })
      },
      close() { child.stdin.end() },
      abort() { child.stdin.destroy() },
    })
    const output = new ReadableStream<Uint8Array>({
      start(controller) {
        child.stdout.on('data', (chunk: Buffer) => { controller.enqueue(new Uint8Array(chunk)) })
        child.stdout.on('end', () => { controller.close() })
        child.stdout.on('error', (error) => { controller.error(error) })
      },
      cancel() { child.stdout.destroy() },
    })
    const app = acp.client({ name: 'postman-studio' })
      .onRequest(acp.methods.client.session.requestPermission, ({ params }) => this.#permissionResponse(params))
      .onNotification(acp.methods.client.session.update, ({ params }) => { this.#handleSessionUpdate(params) })
    const connection = app.connect(acp.ndJsonStream(input, output))
    const active: ActiveConnection = {
      connection,
      child,
      exited,
      stderr: () => stderr,
      cleanupProviderPatch: providerPatch.cleanup,
    }
    child.once('error', (error: Error) => {
      rejectStartup?.(error)
      resolveExited()
      active.cleanupProviderPatch()
      this.#handleDisconnect(active, 'ACP process error: ' + error.message)
    })
    child.once('exit', (code: number | null, signal: NodeJS.Signals | null) => {
      resolveExited()
      active.cleanupProviderPatch()
      let exitDetail = ''
      if (code !== null) exitDetail = ' with code ' + String(code)
      else if (signal !== null) exitDetail = ' from signal ' + signal
      let stderrSuffix = ''
      if (stderr.trim() !== '') stderrSuffix = ': ' + stderr.trim().slice(-400)
      const reason = 'ACP process exited' + exitDetail + stderrSuffix
      rejectStartup?.(new InternalError(reason))
      this.#handleDisconnect(active, reason)
    })
    connection.signal.addEventListener('abort', () => {
      this.#handleDisconnect(active, 'ACP connection closed unexpectedly')
    }, { once: true })
    this.#active = active
    try {
      const controller = new AbortController()
      const initialized = await withTimeout(
        Promise.race([
          connection.agent.request(acp.methods.agent.initialize, {
            protocolVersion: acp.PROTOCOL_VERSION,
            clientInfo: { name: 'postman-studio', version: this.#config.version },
            clientCapabilities: {},
          }, { cancellationSignal: controller.signal }),
          startupFailure,
        ]),
        INITIALIZE_TIMEOUT_MS,
        'ACP initialize timed out after ' + String(INITIALIZE_TIMEOUT_MS) + ' ms',
        () => { controller.abort() },
      )
      const info = initialized.agentInfo
      this.#agentInfo = {
        name: info?.name ?? 'deepseek-harness-acp',
        version: info?.version ?? '',
      }
      for (const record of this.#records.values()) {
        record.state.agentName = this.#agentInfo.name
        record.state.agentVersion = this.#agentInfo.version
      }
      return active
    }
    catch (error) {
      if (this.#active === active) this.#active = null
      active.cleanupProviderPatch()
      try { connection.close() } catch (_closeFailed) { /* startup cleanup */ }
      child.kill('SIGTERM')
      await waitForExit(child, 500)
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      const detail = describeError(error)
      if (detail.includes('ENOENT')) {
        throw new InternalError('ACP command not found (' + this.#config.acpCommand + '). Set POSTMAN_STUDIO_ACP_COMMAND or run from a host where dsh is on PATH.')
      }
      const stderrText = stderr.trim()
      throw new InternalError('ACP startup failed: ' + detail + (stderrText === '' ? '' : ' (' + stderrText.slice(-400) + ')'))
    }
  }

  async #ensureSession(record: WorkspaceRecord, active: ActiveConnection): Promise<void> {
    if (record.state.sessionId !== null) return
    const controller = new AbortController()
    let response: NewSessionResponse
    try {
      response = await withTimeout(
        active.connection.agent.request(acp.methods.agent.session.new, {
          cwd: this.#config.acpCwd,
          mcpServers: [{
            type: 'http',
            name: 'postman_studio',
            url: this.#mcp.endpointFor(record.workspaceId),
            headers: [],
          }],
        }, { cancellationSignal: controller.signal }),
        SESSION_TIMEOUT_MS,
        'ACP session/new timed out while connecting the Postman Studio MCP server',
        () => { controller.abort() },
      )
    }
    catch (error) {
      throw new InternalError('ACP session setup failed: ' + describeError(error))
    }
    if (this.#active !== active || active.connection.signal.aborted) {
      throw new InternalError('ACP connection closed while creating the session')
    }
    const sessionId = response.sessionId
    record.state.sessionId = sessionId
    this.#sessionWorkspace.set(sessionId, record.workspaceId)
    this.#applyConfigOptions(record, response.configOptions ?? [])
    await this.#applyDesiredConfigs(record, active, sessionId)
  }

  #applyConfigOptions(record: WorkspaceRecord, options: readonly SessionConfigOption[]): void {
    record.state.configOptions = normalizeConfigOptions(options)
  }

  async #requestConfigChange(
    active: ActiveConnection,
    sessionId: string,
    configId: string,
    value: string | boolean,
  ): Promise<AcpConfigOptionView[]> {
    const controller = new AbortController()
    const requestOptions = { cancellationSignal: controller.signal }
    const timeoutMessage = 'ACP session/set_config_option timed out after ' + String(CONFIG_TIMEOUT_MS) + ' ms'
    let response: SetSessionConfigOptionResponse
    if (typeof value === 'boolean') {
      response = await withTimeout(
        active.connection.agent.request(acp.methods.agent.session.setConfigOption, {
          sessionId,
          configId,
          value,
          type: 'boolean',
        }, requestOptions),
        CONFIG_TIMEOUT_MS,
        timeoutMessage,
        () => { controller.abort() },
      )
    }
    else {
      response = await withTimeout(
        active.connection.agent.request(acp.methods.agent.session.setConfigOption, { sessionId, configId, value }, requestOptions),
        CONFIG_TIMEOUT_MS,
        timeoutMessage,
        () => { controller.abort() },
      )
    }
    return normalizeConfigOptions(response.configOptions)
  }

  async #applyDesiredConfigs(record: WorkspaceRecord, active: ActiveConnection, sessionId: string): Promise<void> {
    for (const [configId, value] of [...record.desiredConfig.entries()]) {
      const option = record.state.configOptions.find(item => item.id === configId)
      if (option === undefined || !configOptionSupportsValue(option, value)) {
        record.desiredConfig.delete(configId)
        continue
      }
      if (option.currentValue === value) continue
      try {
        record.state.configOptions = await this.#requestConfigChange(active, sessionId, configId, value)
      }
      catch (_staleConfig) {
        // A provider catalog change made the remembered choice unavailable for this new session.
        record.desiredConfig.delete(configId)
      }
    }
  }

  #permissionResponse(params: RequestPermissionRequest): RequestPermissionResponse {
    if (!this.#config.acpAutoApprove) return { outcome: { outcome: 'cancelled' } }
    const options = params.options
    const selected = options.find(option => option.kind === 'allow_once') ?? options.find(option => option.kind === 'allow_always')
    if (selected === undefined) return { outcome: { outcome: 'cancelled' } }
    return { outcome: { outcome: 'selected', optionId: selected.optionId } }
  }

  #handleSessionUpdate(params: SessionNotification): void {
    const workspaceId = this.#sessionWorkspace.get(params.sessionId)
    if (workspaceId === undefined) return
    const record = this.#records.get(workspaceId)
    if (record === undefined) return
    const update = params.update
    if (update.sessionUpdate === 'config_option_update') {
      this.#applyConfigOptions(record, update.configOptions)
      return
    }
    const assistant = activeAssistantMessage(record)
    if (assistant === undefined) return
    if (update.sessionUpdate === 'agent_message_chunk') {
      const text = contentBlockText(update.content)
      if (text !== null) assistant.text += text
      return
    }
    if (update.sessionUpdate === 'agent_thought_chunk') {
      const text = contentBlockText(update.content)
      if (text !== null) assistant.thought += text
      return
    }
    if (update.sessionUpdate === 'tool_call') {
      const detail = toolContentText(update.content, update.rawOutput ?? update.rawInput)
      const existing = assistant.toolCalls.find(tool => tool.toolCallId === update.toolCallId)
      if (existing === undefined) {
        assistant.toolCalls.push({
          toolCallId: update.toolCallId,
          title: update.title,
          kind: update.kind ?? null,
          status: update.status ?? 'pending',
          detail,
        })
      }
      else {
        existing.title = update.title
        existing.kind = update.kind ?? existing.kind
        existing.status = update.status ?? existing.status
        existing.detail = detail ?? existing.detail
      }
      return
    }
    if (update.sessionUpdate === 'tool_call_update') {
      const existing = assistant.toolCalls.find(tool => tool.toolCallId === update.toolCallId)
      let detail: string | null
      if (update.content !== undefined) detail = toolContentText(update.content, update.rawOutput)
      else if (update.rawOutput !== undefined) detail = toolContentText(undefined, update.rawOutput)
      else detail = existing?.detail ?? null
      if (existing === undefined) {
        assistant.toolCalls.push({
          toolCallId: update.toolCallId,
          title: update.title ?? update.toolCallId,
          kind: update.kind ?? null,
          status: update.status ?? 'pending',
          detail,
        })
        return
      }
      if (update.title !== undefined && update.title !== null) existing.title = update.title
      if (update.kind !== undefined && update.kind !== null) existing.kind = update.kind
      if (update.status !== undefined && update.status !== null) existing.status = update.status
      existing.detail = detail
    }
  }

  #handleDisconnect(active: ActiveConnection, message: string): void {
    if (this.#active !== active) return
    this.#active = null
    active.cleanupProviderPatch()
    this.#sessionWorkspace.clear()
    if (this.#closing) return
    for (const record of this.#records.values()) {
      record.state.sessionId = null
      if (record.state.running) {
        record.state.error = message
      }
      else if (record.state.status !== 'error') {
        record.state.status = record.state.messages.length > 0 ? 'error' : 'idle'
        record.state.error = message
      }
    }
  }
}
