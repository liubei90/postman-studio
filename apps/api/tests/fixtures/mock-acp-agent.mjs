/**
 * Deterministic mock ACP agent for integration tests. On a prompt it requests permission,
 * connects to the session's Postman Studio MCP server, creates a collection/request, sends
 * the request through the host, and streams the result back as ACP updates.
 */

import { existsSync, readFileSync } from 'node:fs'
import { Readable, Writable } from 'node:stream'
import * as acp from '@agentclientprotocol/sdk'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'

const echoUrl = process.argv.find(arg => arg.startsWith('http://') || arg.startsWith('https://'))
if (typeof echoUrl !== 'string' || echoUrl === '') throw new Error('missing echo URL argument')
const patchFlagIndex = process.argv.indexOf('--patch')
const providerPatch = patchFlagIndex >= 0 ? readFileSync(process.argv[patchFlagIndex + 1], 'utf8') : ''
const providerPatchMarker = providerPatch.includes('llm-deepseek') && providerPatch.includes('llm-pi-ai') ? ' patched=yes' : ''

const sessions = new Map()
const MODEL_FAST = JSON.stringify(['mock-provider', 'mock-fast'])
const MODEL_PRO = JSON.stringify(['mock-provider', 'mock-pro'])
const MODEL_ALT = JSON.stringify(['mock-alt', 'mock-alt'])
const MODEL_OPTIONS = [
  {
    group: 'mock-provider',
    name: 'Mock Provider',
    options: [
      { value: MODEL_FAST, name: 'Mock Fast', description: 'Fast mock model' },
      { value: MODEL_PRO, name: 'Mock Pro', description: 'Pro mock model' },
    ],
  },
  {
    group: 'mock-alt',
    name: 'Alternate Provider',
    options: [
      { value: MODEL_ALT, name: 'Mock Alt', description: 'Alternate mock model' },
    ],
  },
]
const REASONING_OPTIONS = [
  { value: 'low', name: 'Low' },
  { value: 'medium', name: 'Medium' },
  { value: 'high', name: 'High' },
]

function sessionConfigOptions(session) {
  return [
    { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: session.modelValue, options: MODEL_OPTIONS },
    { id: 'reasoning_effort', name: 'Reasoning effort', category: 'thought_level', type: 'select', currentValue: session.reasoningValue, options: REASONING_OPTIONS },
  ]
}

function sessionModelName(session) {
  if (session.modelValue === MODEL_PRO) return 'Mock Pro'
  if (session.modelValue === MODEL_ALT) return 'Mock Alt'
  return 'Mock Fast'
}

function sendUpdate(client, sessionId, update) {
  return client.notify(acp.methods.client.session.update, { sessionId, update })
}

async function callTool(client, name, args) {
  const result = await client.callTool({ name, arguments: args })
  const block = result.content?.find(item => item.type === 'text')
  const text = block?.type === 'text' ? block.text : ''
  if (result.isError === true) throw new Error(name + ' failed: ' + text)
  return JSON.parse(text)
}

async function runPrompt(params, client) {
  const session = sessions.get(params.sessionId)
  if (session === undefined) throw new Error('unknown session ' + params.sessionId)
  const text = params.prompt
    .map(block => block.type === 'text' ? block.text : '')
    .join('')

  if (text.includes('slow')) {
    const controller = new AbortController()
    session.pending = controller
    await sendUpdate(client, params.sessionId, {
      sessionUpdate: 'agent_thought_chunk',
      content: { type: 'text', text: 'Working slowly until cancelled.' },
    })
    await sendUpdate(client, params.sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'Still working...' },
    })
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 3000)
      controller.signal.addEventListener('abort', () => {
        clearTimeout(timer)
        resolve()
      }, { once: true })
    })
    session.pending = null
    if (controller.signal.aborted) return { stopReason: 'cancelled' }
    await sendUpdate(client, params.sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: ' Slow turn finished.' },
    })
    return { stopReason: 'end_turn' }
  }

  const permission = await client.request(acp.methods.client.session.requestPermission, {
    sessionId: params.sessionId,
    toolCall: { toolCallId: 'perm-1', title: 'Use the Postman Studio MCP server', status: 'pending' },
    options: [
      { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
      { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
    ],
  })
  if (permission.outcome.outcome !== 'selected' || permission.outcome.optionId !== 'allow') {
    await sendUpdate(client, params.sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'Permission denied.' },
    })
    return { stopReason: 'refusal' }
  }

  await sendUpdate(client, params.sessionId, {
    sessionUpdate: 'agent_thought_chunk',
    content: { type: 'text', text: 'Inspecting the Postman Studio workspace through MCP.' },
  })
  await sendUpdate(client, params.sessionId, {
    sessionUpdate: 'tool_call',
    toolCallId: 'call-1',
    title: 'Exercise workspace through Postman Studio MCP',
    kind: 'execute',
    status: 'pending',
    rawInput: { server: 'postman_studio' },
  })

  const mcp = new Client({ name: 'mock-acp-agent', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(new URL(session.mcpUrl))
  await mcp.connect(transport)
  let summary
  try {
    await callTool(mcp, 'get_workspace_overview', {})
    const collection = await callTool(mcp, 'create_collection', {
      name: 'ACP Managed',
      description: 'Created by mock ACP agent through MCP',
      variables: [{ key: 'baseUrl', initialValue: echoUrl, currentValue: echoUrl }],
    })
    const request = await callTool(mcp, 'create_request', {
      collectionId: collection.id,
      name: 'ACP Echo',
      method: 'GET',
      url: '{{baseUrl}}/echo?from=acp',
      headers: [{ key: 'x-acp', value: 'yes' }],
    })
    const sent = await callTool(mcp, 'send_request', { requestId: request.id })
    const payload = JSON.parse(sent.body)
    summary = {
      collectionId: collection.id,
      collectionName: collection.name,
      requestId: request.id,
      requestName: request.name,
      status: sent.status,
      method: payload.method,
      query: payload.query,
      header: payload.headers['x-acp'],
      historyId: sent.historyId,
    }
    await sendUpdate(client, params.sessionId, {
      sessionUpdate: 'tool_call_update',
      toolCallId: 'call-1',
      status: 'completed',
      content: [{
        type: 'content',
        content: { type: 'text', text: 'Created ' + collection.name + ' and received HTTP ' + String(sent.status) },
      }],
      rawOutput: summary,
    })
  }
  catch (error) {
    await sendUpdate(client, params.sessionId, {
      sessionUpdate: 'tool_call_update',
      toolCallId: 'call-1',
      status: 'failed',
      content: [{ type: 'content', content: { type: 'text', text: String(error) } }],
    })
    throw error
  }
  finally {
    try { await mcp.close() } catch (_closeClient) { /* already closed */ }
    try { await transport.close() } catch (_closeTransport) { /* already closed */ }
  }

  await sendUpdate(client, params.sessionId, {
    sessionUpdate: 'agent_message_chunk',
    content: {
      type: 'text',
      text: 'Created "' + summary.collectionName + '" / "' + summary.requestName + '" and sent it. HTTP ' + String(summary.status) + ' ' + summary.method + ' ' + JSON.stringify(summary.query) + ' header=' + String(summary.header) + ' model=' + sessionModelName(session) + ' reasoning=' + session.reasoningValue + providerPatchMarker + '.',
    },
  })
  return { stopReason: 'end_turn' }
}

const stream = acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin))
acp.agent({ name: 'mock-acp-agent' })
  .onRequest(acp.methods.agent.initialize, () => ({
    protocolVersion: acp.PROTOCOL_VERSION,
    agentCapabilities: {},
    agentInfo: { name: 'mock-acp-agent', version: '1.0.0' },
    authMethods: [],
  }))
  .onRequest(acp.methods.agent.authenticate, () => ({}))
  .onRequest(acp.methods.agent.session.new, (ctx) => {
    if (!existsSync(ctx.params.cwd)) throw new Error('cwd does not exist: ' + ctx.params.cwd)
    const server = ctx.params.mcpServers.find(item => item.type === 'http')
    if (server === undefined) throw new Error('missing HTTP MCP server')
    const sessionId = 'mock-session-' + String(sessions.size + 1)
    const session = { mcpUrl: server.url, pending: null, modelValue: MODEL_FAST, reasoningValue: 'medium' }
    sessions.set(sessionId, session)
    return { sessionId, configOptions: sessionConfigOptions(session) }
  })
  .onRequest(acp.methods.agent.session.setConfigOption, (ctx) => {
    const session = sessions.get(ctx.params.sessionId)
    if (session === undefined) throw new Error('unknown session ' + ctx.params.sessionId)
    if (ctx.params.configId === 'model') {
      const valid = MODEL_OPTIONS.some(group => group.options.some(option => option.value === ctx.params.value))
      if (!valid) throw new Error('unknown model value ' + ctx.params.value)
      session.modelValue = ctx.params.value
    }
    else if (ctx.params.configId === 'reasoning_effort') {
      const valid = REASONING_OPTIONS.some(option => option.value === ctx.params.value)
      if (!valid) throw new Error('unknown reasoning value ' + ctx.params.value)
      session.reasoningValue = ctx.params.value
    }
    else {
      throw new Error('unknown config option ' + ctx.params.configId)
    }
    return { configOptions: sessionConfigOptions(session) }
  })
  .onRequest(acp.methods.agent.session.prompt, (ctx) => runPrompt(ctx.params, ctx.client))
  .onRequest(acp.methods.agent.session.close, (ctx) => {
    sessions.delete(ctx.params.sessionId)
    return {}
  })
  .onNotification(acp.methods.agent.session.cancel, (ctx) => {
    sessions.get(ctx.params.sessionId)?.pending?.abort()
  })
  .connect(stream)
