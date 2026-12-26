import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { AcpAssistantMessage, AcpWorkspaceState, AppSnapshot } from '@postman-studio/shared'
import { apiOk, apiRaw, createHarness, startEchoServer, type EchoServer, type TestHarness } from './harness.js'

const fixturePath = resolve(import.meta.dirname, 'fixtures/mock-acp-agent.mjs')

function wait(ms: number): Promise<void> {
  return new Promise((resolvePromise) => { setTimeout(resolvePromise, ms) })
}

async function waitForState(
  harness: TestHarness,
  workspaceId: string,
  predicate: (state: AcpWorkspaceState) => boolean,
  timeoutMs = 10000,
): Promise<AcpWorkspaceState> {
  const deadline = Date.now() + timeoutMs
  let latest = await apiOk<AcpWorkspaceState>(harness, 'GET', '/api/acp/state?workspaceId=' + encodeURIComponent(workspaceId))
  while (!predicate(latest)) {
    if (Date.now() > deadline) {
      throw new Error('ACP state did not settle: ' + JSON.stringify(latest))
    }
    await wait(50)
    latest = await apiOk<AcpWorkspaceState>(harness, 'GET', '/api/acp/state?workspaceId=' + encodeURIComponent(workspaceId))
  }
  return latest
}

function assistantOf(state: AcpWorkspaceState): AcpAssistantMessage {
  const message = state.messages.find(item => item.role === 'assistant')
  if (message === undefined || message.role !== 'assistant') throw new Error('assistant message missing')
  return message
}

describe('ACP assistant integration', () => {
  let harness: TestHarness
  let echo: EchoServer

  beforeAll(async () => {
    echo = await startEchoServer()
  })

  afterAll(async () => {
    await echo.close()
  })

  beforeEach(async () => {
    harness = await createHarness({
      POSTMAN_STUDIO_ACP_COMMAND: process.execPath,
      POSTMAN_STUDIO_ACP_ARGS: JSON.stringify([fixturePath, echo.url]),
      POSTMAN_STUDIO_ACP_TIMEOUT_MS: '10000',
    })
  })

  afterEach(async () => {
    await harness.close()
  })

  it('streams a prompt, auto-approves permissions, and lets the agent control workspace content and send requests through MCP', async () => {
    const snapshot = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    const workspaceId = snapshot.activeWorkspaceId
    const initial = await apiOk<AcpWorkspaceState>(harness, 'GET', '/api/acp/state?workspaceId=' + encodeURIComponent(workspaceId))
    expect(initial).toMatchObject({ workspaceId, status: 'idle', running: false, sessionId: null, messages: [], error: null })

    const accepted = await apiOk<AcpWorkspaceState>(harness, 'POST', '/api/acp/send', {
      workspaceId,
      text: 'Create the ACP test content, send the request, and analyze the response.',
    })
    expect(accepted).toMatchObject({ status: 'starting', running: true })
    expect(accepted.messages).toHaveLength(2)
    expect(accepted.messages[0]).toMatchObject({ role: 'user', text: 'Create the ACP test content, send the request, and analyze the response.' })
    expect(accepted.messages[1]).toMatchObject({ role: 'assistant', status: 'streaming' })

    const final = await waitForState(harness, workspaceId, state => !state.running && state.status !== 'starting')
    expect(final.status).toBe('idle')
    expect(final.error).toBeNull()
    expect(final.sessionId).toMatch(/^mock-session-/)
    expect(final.agentName).toBe('mock-acp-agent')
    expect(final.agentVersion).toBe('1.0.0')
    expect(final.messages).toHaveLength(2)
    const assistant = assistantOf(final)
    expect(assistant.status).toBe('complete')
    expect(assistant.stopReason).toBe('end_turn')
    expect(assistant.error).toBeNull()
    expect(assistant.thought).toContain('Inspecting the Postman Studio workspace through MCP.')
    expect(assistant.toolCalls).toHaveLength(1)
    expect(assistant.toolCalls[0]).toMatchObject({
      toolCallId: 'call-1',
      title: 'Exercise workspace through Postman Studio MCP',
      kind: 'execute',
      status: 'completed',
    })
    expect(assistant.toolCalls[0]?.detail).toContain('Created ACP Managed and received HTTP 200')
    expect(assistant.text).toContain('Created "ACP Managed" / "ACP Echo"')
    expect(assistant.text).toContain('HTTP 200 GET')
    expect(assistant.text).toContain('"from":"acp"')
    expect(assistant.text).toContain('header=yes')

    const after = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    const collection = after.collections.find(item => item.name === 'ACP Managed')
    expect(collection).toBeDefined()
    expect(collection?.description).toBe('Created by mock ACP agent through MCP')
    const request = after.requests.find(item => item.name === 'ACP Echo')
    expect(request).toBeDefined()
    expect(request?.collectionId).toBe(collection?.id)
    expect(request?.method).toBe('GET')
    expect(request?.url).toBe('{{baseUrl}}/echo?from=acp')
    expect(request?.headers.find(header => header.key === 'x-acp')?.value).toBe('yes')
    expect(after.history.some(entry => entry.id === assistant.toolCalls[0]?.detail)).toBe(false)
    expect(after.history.some(entry => entry.name === 'ACP Echo' && entry.status === 200)).toBe(true)
  })

  it('advertises model and reasoning options, applies changes, and preserves them across a new conversation', async () => {
    const snapshot = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    const workspaceId = snapshot.activeWorkspaceId
    const connected = await apiOk<AcpWorkspaceState>(harness, 'POST', '/api/acp/connect', { workspaceId })
    expect(connected.status).toBe('idle')
    expect(connected.sessionId).toMatch(/^mock-session-/)
    const modelOption = connected.configOptions.find(option => option.id === 'model')
    expect(modelOption).toMatchObject({ name: 'Model', type: 'select', category: 'model' })
    expect(modelOption?.groups).toHaveLength(2)
    expect(modelOption?.groups[0]?.name).toBe('Mock Provider')
    expect(modelOption?.groups[1]?.name).toBe('Alternate Provider')
    const modelChoices = modelOption?.groups[0]?.options ?? []
    expect(modelChoices.map(choice => choice.name)).toEqual(['Mock Fast', 'Mock Pro'])
    expect(modelOption?.groups[1]?.options.map(choice => choice.name)).toEqual(['Mock Alt'])
    expect(modelOption?.currentValue).toBe(JSON.stringify(['mock-provider', 'mock-fast']))
    const reasoningOption = connected.configOptions.find(option => option.id === 'reasoning_effort')
    expect(reasoningOption).toMatchObject({ name: 'Reasoning effort', type: 'select', currentValue: 'medium' })
    expect(reasoningOption?.groups[0]?.options.map(choice => choice.value)).toEqual(['low', 'medium', 'high'])

    const proValue = modelChoices.find(choice => choice.name === 'Mock Pro')?.value
    if (proValue === undefined) throw new Error('Mock Pro option missing')
    const updatedModel = await apiOk<AcpWorkspaceState>(harness, 'POST', '/api/acp/config', {
      workspaceId,
      configId: 'model',
      value: proValue,
    })
    expect(updatedModel.configOptions.find(option => option.id === 'model')?.currentValue).toBe(proValue)
    const updatedReasoning = await apiOk<AcpWorkspaceState>(harness, 'POST', '/api/acp/config', {
      workspaceId,
      configId: 'reasoning_effort',
      value: 'high',
    })
    expect(updatedReasoning.configOptions.find(option => option.id === 'reasoning_effort')?.currentValue).toBe('high')

    await apiOk<AcpWorkspaceState>(harness, 'POST', '/api/acp/send', { workspaceId, text: 'Run with the selected model.' })
    const done = await waitForState(harness, workspaceId, state => !state.running)
    expect(assistantOf(done).status).toBe('complete')
    expect(assistantOf(done).text).toContain('model=Mock Pro')
    expect(assistantOf(done).text).toContain('reasoning=high')

    const reset = await apiOk<AcpWorkspaceState>(harness, 'POST', '/api/acp/reset', { workspaceId })
    expect(reset).toMatchObject({ sessionId: null, configOptions: [], messages: [] })
    const reconnected = await apiOk<AcpWorkspaceState>(harness, 'POST', '/api/acp/connect', { workspaceId })
    expect(reconnected.configOptions.find(option => option.id === 'model')?.currentValue).toBe(proValue)
    expect(reconnected.configOptions.find(option => option.id === 'reasoning_effort')?.currentValue).toBe('high')

    const unknownOption = await apiRaw(harness, 'POST', '/api/acp/config', { workspaceId, configId: 'temperature', value: '1' })
    expect(unknownOption.status).toBe(400)
    expect(unknownOption.envelope).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } })
    const badValue = await apiRaw(harness, 'POST', '/api/acp/config', { workspaceId, configId: 'model', value: 'missing-model' })
    expect(badValue.status).toBe(400)
    expect(badValue.envelope).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } })
  })

  it('mirrors provider rows from the configured DSH profile into the ACP child patch', async () => {
    const dshHome = mkdtempSync(join(tmpdir(), 'postman-acp-dsh-home-'))
    try {
      mkdirSync(join(dshHome, 'profiles', 'web'), { recursive: true })
      writeFileSync(join(dshHome, 'profiles', 'web', 'cordis.patch.yml'), [
        '- id: web-runtime',
        '  config: {}',
        '- id: llm-deepseek',
        '  name: "@deepseek-ai/dsh-llm-deepseek-api-key"',
        '  config:',
        '    models: []',
        '- id: llm-pi-ai',
        '  config:',
        '    providers:',
        '      opencode-go:',
        '        apiKeyEnv: OPENCODE_GO_API_KEY',
      ].join('\n'))
      const overlayHarness = await createHarness({
        POSTMAN_STUDIO_ACP_COMMAND: process.execPath,
        POSTMAN_STUDIO_ACP_ARGS: JSON.stringify([fixturePath, '--profile', 'acp', echo.url]),
        DSH_HOME: dshHome,
        POSTMAN_STUDIO_ACP_SOURCE_PROFILE: 'web',
        POSTMAN_STUDIO_ACP_TIMEOUT_MS: '10000',
      })
      try {
        const snapshot = await apiOk<AppSnapshot>(overlayHarness, 'GET', '/api/state')
        const workspaceId = snapshot.activeWorkspaceId
        await apiOk<AcpWorkspaceState>(overlayHarness, 'POST', '/api/acp/send', { workspaceId, text: 'Mirror provider configuration.' })
        const done = await waitForState(overlayHarness, workspaceId, state => !state.running)
        expect(done.status).toBe('idle')
        expect(assistantOf(done).status).toBe('complete')
        expect(assistantOf(done).text).toContain('patched=yes')
      }
      finally {
        await overlayHarness.close()
      }
    }
    finally {
      rmSync(dshHome, { recursive: true, force: true })
    }
  })

  it('cancels a running turn and resets the workspace conversation', async () => {
    const snapshot = await apiOk<AppSnapshot>(harness, 'GET', '/api/state')
    const workspaceId = snapshot.activeWorkspaceId
    const accepted = await apiOk<AcpWorkspaceState>(harness, 'POST', '/api/acp/send', {
      workspaceId,
      text: 'Please run the slow prompt.',
    })
    expect(accepted.running).toBe(true)
    const running = await waitForState(harness, workspaceId, state => assistantOf(state).text.includes('Still working'))
    expect(running.status).toBe('running')
    expect(assistantOf(running).thought).toContain('Working slowly until cancelled.')

    const cancelledImmediately = await apiOk<AcpWorkspaceState>(harness, 'POST', '/api/acp/cancel', { workspaceId })
    expect(cancelledImmediately.running).toBe(true)
    const cancelled = await waitForState(harness, workspaceId, state => !state.running)
    expect(cancelled.status).toBe('idle')
    expect(cancelled.error).toBeNull()
    const cancelledAssistant = assistantOf(cancelled)
    expect(cancelledAssistant.status).toBe('cancelled')
    expect(cancelledAssistant.error).toBeNull()
    expect(cancelledAssistant.text).toContain('Still working')

    const reset = await apiOk<AcpWorkspaceState>(harness, 'POST', '/api/acp/reset', { workspaceId })
    expect(reset).toMatchObject({ workspaceId, status: 'idle', running: false, sessionId: null, messages: [], error: null })

    const fresh = await apiOk<AcpWorkspaceState>(harness, 'POST', '/api/acp/send', { workspaceId, text: 'Run the normal prompt.' })
    expect(fresh.running).toBe(true)
    const done = await waitForState(harness, workspaceId, state => !state.running)
    expect(done.status).toBe('idle')
    expect(assistantOf(done).status).toBe('complete')
    expect(assistantOf(done).text).toContain('HTTP 200')
  })

  it('reports a disabled assistant and missing executable as typed errors', async () => {
    const disabled = await createHarness({ POSTMAN_STUDIO_ACP: '0' })
    try {
      const state = await apiOk<AcpWorkspaceState>(disabled, 'GET', '/api/acp/state')
      expect(state.status).toBe('error')
      expect(state.error).toContain('POSTMAN_STUDIO_ACP=1')
      const rejected = await apiRaw(disabled, 'POST', '/api/acp/send', { workspaceId: state.workspaceId, text: 'hello' })
      expect(rejected.status).toBe(400)
      expect(rejected.envelope).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } })
    }
    finally {
      await disabled.close()
    }

    const missing = await createHarness({
      POSTMAN_STUDIO_ACP_COMMAND: 'postman-studio-missing-acp-command',
      POSTMAN_STUDIO_ACP_ARGS: '[]',
    })
    try {
      const snapshot = await apiOk<AppSnapshot>(missing, 'GET', '/api/state')
      await apiOk<AcpWorkspaceState>(missing, 'POST', '/api/acp/send', {
        workspaceId: snapshot.activeWorkspaceId,
        text: 'This should fail to start.',
      })
      const failed = await waitForState(missing, snapshot.activeWorkspaceId, state => !state.running)
      expect(failed.status).toBe('error')
      expect(failed.error).toContain('ACP command not found')
      expect(assistantOf(failed).status).toBe('error')
    }
    finally {
      await missing.close()
    }
  })

  it('denies permission requests when auto-approval is disabled', async () => {
    const denied = await createHarness({
      POSTMAN_STUDIO_ACP_COMMAND: process.execPath,
      POSTMAN_STUDIO_ACP_ARGS: JSON.stringify([fixturePath, echo.url]),
      POSTMAN_STUDIO_ACP_AUTO_APPROVE: '0',
    })
    try {
      const snapshot = await apiOk<AppSnapshot>(denied, 'GET', '/api/state')
      const workspaceId = snapshot.activeWorkspaceId
      await apiOk<AcpWorkspaceState>(denied, 'POST', '/api/acp/send', { workspaceId, text: 'Do the thing.' })
      const done = await waitForState(denied, workspaceId, state => !state.running)
      expect(done.status).toBe('idle')
      expect(assistantOf(done).text).toContain('Permission denied.')
      expect(assistantOf(done).stopReason).toBe('refusal')
      const after = await apiOk<AppSnapshot>(denied, 'GET', '/api/state')
      expect(after.collections.some(collection => collection.name === 'ACP Managed')).toBe(false)
    }
    finally {
      await denied.close()
    }
  })
})
