import { describe, expect, it } from 'vitest'
import {
  httpFileRequestToDefinition,
  parseHttpFile,
  type HttpResponseData,
} from '@postman-studio/shared'
import { createHttpFileVariableContext } from '../src/utils/http-file-variables.js'

function responseWith(body: string, error: string | null = null): HttpResponseData {
  return {
    request: { method: 'GET', url: 'http://localhost/login', headers: [], bodyBytes: 0 },
    rawRequest: null,
    rawResponse: null,
    status: error === null ? 200 : 0,
    statusText: error === null ? 'OK' : '',
    protocol: null,
    headers: [],
    cookies: [],
    body,
    bodyEncoding: 'utf8',
    sizeBytes: body.length,
    durationMs: 1,
    redirects: [],
    error,
    testResults: [],
    consoleLogs: [],
    scriptError: null,
    variablesChanged: false,
    truncated: false,
    executedAt: '2026-12-28T00:00:00.000Z',
  }
}

const source = [
  "@baseUrl = 'http://localhost'",
  '@token = #res1.data.token',
  "@authHeader = 'Bearer {{token}}'",
  "@nested = '{{baseUrl}}/api/{{missing}}'",
  '',
  '# @name login',
  'GET {{baseUrl}}/login',
  '',
  'GET {{baseUrl}}/profile?token={{token}}',
].join('\n')

describe('HTTP file variable hover context', () => {
  it('shows uncaptured response errors and unresolved placeholders before running', () => {
    const parsed = parseHttpFile(source)
    const context = createHttpFileVariableContext({
      parsed,
      responses: {},
      data: null,
      activeEnvironmentId: null,
      collectionId: null,
    })
    expect(context.describe('baseUrl')).toMatchObject({ scope: 'file', value: 'http://localhost', error: null })
    expect(context.describe('token')).toMatchObject({ scope: 'response', value: null })
    expect(context.describe('token').error).toContain('尚未捕获响应')
    expect(context.describe('authHeader')).toMatchObject({
      scope: 'file',
      value: 'Bearer {{token}}',
      unresolved: ['token'],
    })
    expect(context.describe('nested').value).toBe('http://localhost/api/{{missing}}')
    expect(context.describe('nested').unresolved).toEqual(['missing'])
    expect(context.describe('unknown')).toMatchObject({ scope: 'unknown', value: null })
    expect(context.describe('$guid')).toMatchObject({ scope: 'dynamic', value: null })
    expect(context.resolutionErrors.map(error => error.name)).toEqual(['token'])
  })

  it('recomputes nested values after a response capture and reports missing paths', () => {
    const parsed = parseHttpFile(source)
    const login = parsed.requests[0]
    if (login === undefined) throw new Error('missing login request')
    const definition = httpFileRequestToDefinition(login)
    expect(definition.url).toContain('{{baseUrl}}')
    const responses: Record<string, HttpResponseData> = {
      [login.key]: responseWith(JSON.stringify({ data: { token: 'tok-123' } })),
    }
    const context = createHttpFileVariableContext({
      parsed,
      responses,
      data: null,
      activeEnvironmentId: null,
      collectionId: null,
    })
    expect(context.describe('token')).toMatchObject({ scope: 'response', value: 'tok-123', error: null })
    expect(context.describe('authHeader')).toMatchObject({
      scope: 'file',
      value: 'Bearer tok-123',
      unresolved: [],
    })

    const failed = createHttpFileVariableContext({
      parsed,
      responses: { [login.key]: responseWith('', 'connect ECONNREFUSED') },
      data: null,
      activeEnvironmentId: null,
      collectionId: null,
    })
    expect(failed.describe('token').error).toContain('connect ECONNREFUSED')
  })

  it('labels script expressions as send-time JavaScript values without executing them', () => {
    const scripted = parseHttpFile([
      '# @script auth',
      'module.exports = { token() { return "x" } }',
      '# @end',
      '',
      "@header = 'Bearer {{@auth.token()}}'",
      '',
      'GET http://localhost/profile?token={{@auth.token()}}',
    ].join('\n'))
    expect(scripted.errors).toEqual([])
    const context = createHttpFileVariableContext({
      parsed: scripted,
      responses: {},
      data: null,
      activeEnvironmentId: null,
      collectionId: null,
    })
    expect(context.describe('@auth.token()')).toMatchObject({ scope: 'script', value: null, error: null, unresolved: [] })
    expect(context.describe('header')).toMatchObject({ scope: 'file', value: 'Bearer {{@auth.token()}}', unresolved: [] })

    const unknown = parseHttpFile('GET http://localhost?x={{@nope.value()}}')
    const unknownContext = createHttpFileVariableContext({
      parsed: unknown,
      responses: {},
      data: null,
      activeEnvironmentId: null,
      collectionId: null,
    })
    expect(unknownContext.describe('@nope.value()').error).toContain('未定义')
  })
})
