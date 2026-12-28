import { describe, expect, it } from 'vitest'
import {
  httpFileResponseKey,
  parseHttpFile,
  resolveHttpFileVariables,
  type HttpFileResponseCapture,
} from '../src/index.js'

describe('HTTP file response variables', () => {
  const source = [
    '# @name login',
    'POST {{baseUrl}}/login',
    '',
    '{"user":"alice"}',
    '',
    '@token = #res1.data.token',
    '@uid = #login.data.list[0].id',
    '@note = #res1.data["x-key"]',
    '@whole = #res1',
    '@count = #login.data.count',
    '@flag = #login.data.ok',
    '@missingNull = #res1.data.nothing',
    '@object = #login.data.obj',
    '@literal = "#res1.data.token"',
    '',
    'GET {{baseUrl }}/me',
    'Authorization: Bearer {{token}}',
  ].join('\n')

  it('parses response references, automatic resN aliases, explicit names and quoted static values', () => {
    const parsed = parseHttpFile(source)
    expect(parsed.errors).toEqual([])
    expect(parsed.requests).toHaveLength(2)
    expect(parsed.requests[0]?.responseName).toBe('login')
    expect(parsed.parameters.baseUrl).toBeUndefined()
    expect(parsed.parameters.literal).toBe('#res1.data.token')
    expect(parsed.parameters.token).toBeUndefined()
    const token = parsed.variables.find(variable => variable.name === 'token')
    expect(token).toMatchObject({
      isResponse: true,
      value: '#res1.data.token',
      responseRef: {
        name: 'res1',
        path: [
          { kind: 'key', key: 'data' },
          { kind: 'key', key: 'token' },
        ],
      },
    })
    const uid = parsed.variables.find(variable => variable.name === 'uid')
    expect(uid?.responseRef?.path).toEqual([
      { kind: 'key', key: 'data' },
      { kind: 'key', key: 'list' },
      { kind: 'index', index: 0 },
      { kind: 'key', key: 'id' },
    ])
    const note = parsed.variables.find(variable => variable.name === 'note')
    expect(note?.responseRef?.path).toEqual([
      { kind: 'key', key: 'data' },
      { kind: 'key', key: 'x-key' },
    ])
    expect(httpFileResponseKey(parsed.requests[0] as NonNullable<typeof parsed.requests[0]>)).toBe('login')
  })

  it('resolves JSON paths, raw body, conversions and static values', () => {
    const parsed = parseHttpFile(source)
    const body = JSON.stringify({
      data: {
        token: 'abc',
        list: [{ id: 7 }],
        'x-key': 'note-value',
        count: 2,
        ok: true,
        nothing: null,
        obj: { a: 1 },
      },
    })
    const captures: Record<string, HttpFileResponseCapture> = { login: { body } }
    const resolved = resolveHttpFileVariables(parsed, captures)
    expect(resolved.errors).toEqual([])
    expect(resolved.values.token).toBe('abc')
    expect(resolved.values.uid).toBe('7')
    expect(resolved.values.note).toBe('note-value')
    expect(resolved.values.whole).toBe(body)
    expect(resolved.values.count).toBe('2')
    expect(resolved.values.flag).toBe('true')
    expect(resolved.values.missingNull).toBe('')
    expect(resolved.values.object).toBe('{"a":1}')
    expect(resolved.values.literal).toBe('#res1.data.token')
  })

  it('reports missing and duplicate response names and response name syntax', () => {
    const parsed = parseHttpFile([
      '@unknown = #res9.data',
      '@bad = #',
      '@dotted = #res1.',
      '@badBracket = #res1[abc]',
      '@badQuote = #res1["unterminated]',
      '',
      '# @name bad name',
      'GET https://example.test/one',
      '',
      '# @name dup',
      'GET https://example.test/two',
      '',
      '# @name dup',
      'GET https://example.test/three',
      '',
      '# @name res2',
      'GET https://example.test/four',
    ].join('\n'))
    const messages = parsed.errors.map(error => error.message)
    expect(messages.some(message => message.includes('must start with # followed by a response name'))).toBe(true)
    expect(messages.some(message => message.includes('empty property name'))).toBe(true)
    expect(messages.some(message => message.includes('invalid bracket segment'))).toBe(true)
    expect(messages.some(message => message.includes('unterminated quoted key'))).toBe(true)
    expect(messages.some(message => message.includes('must start with a letter or underscore'))).toBe(true)
    expect(messages.some(message => message.includes('Duplicate response name "dup"'))).toBe(true)
    expect(messages.some(message => message.includes('Response "res9" is not defined'))).toBe(true)
    expect(messages.some(message => message.includes('conflicts with automatic alias res4'))).toBe(true)
    expect(parsed.requests[3]?.responseName).toBeNull()
  })

  it('returns structured errors instead of throwing for missing, stale, failed and malformed captures', () => {
    const parsed = parseHttpFile([
      '@token = #res1.data.token',
      '@raw = #res1',
      '',
      '# @name res1',
      'GET https://example.test/login',
      '',
      'GET https://example.test/me',
    ].join('\n'))
    expect(parsed.errors).toEqual([])

    const missing = resolveHttpFileVariables(parsed, {})
    expect(missing.errors.map(error => error.kind)).toEqual(['missing-response', 'missing-response'])
    expect(missing.errors[0]?.message).toContain('has not been captured yet')
    expect(missing.errors[0]?.message).toContain('Run request 1 first')

    const stale = resolveHttpFileVariables(parsed, { res1: { body: '{}', stale: true } })
    expect(stale.errors.every(error => error.kind === 'stale-response')).toBe(true)
    expect(stale.errors[0]?.message).toContain('stale')

    const failed = resolveHttpFileVariables(parsed, { res1: { body: '', error: 'connect ECONNREFUSED' } })
    expect(failed.errors.every(error => error.kind === 'response-error')).toBe(true)
    expect(failed.errors[0]?.message).toContain('connect ECONNREFUSED')

    const binary = resolveHttpFileVariables(parsed, { res1: { body: 'AAEC', bodyEncoding: 'base64' } })
    expect(binary.errors.some(error => error.kind === 'binary-response')).toBe(true)
    expect(binary.values.raw).toBe('AAEC')

    const invalidJson = resolveHttpFileVariables(parsed, { res1: { body: 'not json' } })
    expect(invalidJson.errors.some(error => error.kind === 'invalid-json')).toBe(true)

    const shape = parseHttpFile([
      '@missing = #res1.data.nope',
      '@range = #res1.data.list[4]',
      '@notArray = #res1.data.list[abc]',
      '@notObject = #res1.data.value.deep',
      '',
      'GET https://example.test/login',
      '',
      'GET https://example.test/me',
    ].join('\n'))
    const shapeErrors = resolveHttpFileVariables(shape, {
      res1: { body: JSON.stringify({ data: { list: [1, 2], value: 5 } }) },
    })
    expect(shapeErrors.errors.map(error => error.kind)).toEqual(['missing-path', 'missing-path', 'invalid-reference', 'invalid-path'])
  })

  it('uses the last variable definition and handles duplicate/ambiguous response names dynamically', () => {
    const lastWins = parseHttpFile([
      '@value = static',
      '@value = #res1.data.token',
      '',
      'GET https://example.test/login',
      '',
      'GET https://example.test/me',
    ].join('\n'))
    expect(resolveHttpFileVariables(lastWins, {}).errors.map(error => error.name)).toEqual(['value'])
    const staticWins = parseHttpFile([
      '@value = #res1.data.token',
      '@value = static',
      '',
      'GET https://example.test/login',
      '',
      'GET https://example.test/me',
    ].join('\n'))
    expect(resolveHttpFileVariables(staticWins, {}).errors).toEqual([])
    expect(resolveHttpFileVariables(staticWins, {}).values.value).toBe('static')

    const duplicateRef = parseHttpFile([
      '@value = #dup.data',
      '',
      '# @name dup',
      'GET https://example.test/one',
      '',
      '# @name dup',
      'GET https://example.test/two',
    ].join('\n'))
    const duplicate = resolveHttpFileVariables(duplicateRef, {
      dup: { body: JSON.stringify({ data: 'x' }) },
    })
    expect(duplicate.errors.find(error => error.name === 'value')?.kind).toBe('duplicate-response')
  })
})
