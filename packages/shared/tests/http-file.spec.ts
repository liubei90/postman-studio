import { describe, expect, it } from 'vitest'
import { HTTP_FILE_TEMPLATE, httpFileRequestToDefinition, parseHttpFile } from '../src/index.js'

describe('HTTP file parser', () => {
  it('parses the sample file with CRLF, quoted variables, spaces in templates and bodies without blank separator', () => {
    const source = [
      "@baseUrl = 'http://127.0.0.1:8090'",
      "@Authorization = 'token-abc'",
      '',
      'POST {{baseUrl }}/api/npc/v1/web/sys/user/info',
      'Authorization: {{Authorization }}',
      '{',
      '  "moduleType": 1,',
      '  "majorType": 5',
      '}',
      '',
      'POST {{baseUrl }}/api/npc/v1/web/xxxx',
      'Authorization: {{Authorization }}',
      '{',
      '  "moduleType": 1,',
      '  "majorType": 5',
      '}',
      '',
    ].join('\r\n')
    const parsed = parseHttpFile(source)
    expect(parsed.requests).toHaveLength(2)
    expect(parsed.errors).toHaveLength(0)
    expect(parsed.parameters.baseUrl).toBe('http://127.0.0.1:8090')
    expect(parsed.parameters.Authorization).toBe('token-abc')
    expect(parsed.requests[0]?.method).toBe('POST')
    expect(parsed.requests[0]?.url).toBe('{{baseUrl }}/api/npc/v1/web/sys/user/info')
    expect(parsed.requests[0]?.headers).toHaveLength(1)
    expect(parsed.requests[0]?.headers[0]).toMatchObject({ key: 'Authorization', value: '{{Authorization }}' })
    expect(parsed.requests[0]?.bodyLanguage).toBe('json')
    expect(parsed.requests[0]?.body).toContain('"moduleType": 1')
    expect(parsed.requests[0]?.endLine).toBe(8)
    expect(parsed.requests[1]?.url).toBe('{{baseUrl }}/api/npc/v1/web/xxxx')
    expect(parsed.requests[1]?.line).toBe(10)
    const definition = httpFileRequestToDefinition(parsed.requests[0] as NonNullable<typeof parsed.requests[0]>)
    expect(definition.auth.type).toBe('none')
    expect(definition.body.mode).toBe('raw')
    expect(definition.body.rawLanguage).toBe('json')
    expect(definition.headers[0]?.value).toBe('{{Authorization }}')
  })

  it('parses ### separators, request names, comments and standard header/body blank lines', () => {
    const source = [
      '# file comment',
      '@host = https://example.test',
      '',
      '### Get a user',
      '# @name getUser',
      'GET {{host}}/users/1',
      'Accept: application/json',
      '',
      '### Create user',
      'POST {{host}}/users HTTP/1.1',
      'Content-Type: application/json',
      '',
      '{',
      '  "name": "Alice"',
      '}',
      '',
      '// trailing comment',
    ].join('\n')
    const parsed = parseHttpFile(source)
    expect(parsed.requests).toHaveLength(2)
    expect(parsed.comments.length).toBeGreaterThanOrEqual(3)
    expect(parsed.separators).toHaveLength(2)
    expect(parsed.requests[0]?.name).toBe('getUser')
    expect(parsed.requests[0]?.method).toBe('GET')
    expect(parsed.requests[0]?.bodyLanguage).toBe('none')
    expect(parsed.requests[0]?.headers[0]?.key).toBe('Accept')
    expect(parsed.requests[1]?.name).toBe('Create user')
    expect(parsed.requests[1]?.url).toBe('{{host}}/users')
    expect(parsed.requests[1]?.bodyLanguage).toBe('json')
    expect(parsed.requests[1]?.endLine).toBe(14)
  })

  it('parses the default template and keeps raw text language for non-JSON bodies', () => {
    const parsed = parseHttpFile(HTTP_FILE_TEMPLATE)
    expect(parsed.requests).toHaveLength(1)
    expect(parsed.parameters.baseUrl).toBe('http://localhost:8080')
    expect(parsed.requests[0]?.method).toBe('POST')
    expect(parsed.requests[0]?.bodyLanguage).toBe('json')

    const text = parseHttpFile('POST https://example.test/raw\n\nhello world\nsecond line')
    expect(text.requests[0]?.bodyLanguage).toBe('text')
    expect(text.requests[0]?.body).toBe('hello world\nsecond line')
  })
})
