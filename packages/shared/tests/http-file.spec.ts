import { describe, expect, it } from 'vitest'
import {
  HTTP_FILE_TEMPLATE,
  httpFileRequestToDefinition,
  parseHttpFile,
  parseHttpFileScriptExpression,
  scanHttpFileScriptReferences,
} from '../src/index.js'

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

  it('parses inline script modules and accepts script expressions in requests and variables', () => {
    const source = [
      '# @script auth',
      'const secret = variables.seed',
      'module.exports = {',
      '  token() { return md5(secret) },',
      '}',
      '# @end',
      '',
      "@baseUrl = 'http://localhost'",
      "@token = '{{@auth.token()}}'",
      '',
      'POST {{baseUrl}}/echo',
      'X-Token: {{@auth.token()}}',
      '',
      '{',
      '  "token": "{{token}}",',
      '  "direct": "{{@auth.token()}}"',
      '}',
    ].join('\n')
    const parsed = parseHttpFile(source)
    expect(parsed.errors).toEqual([])
    expect(parsed.scripts).toHaveLength(1)
    expect(parsed.scripts[0]).toMatchObject({ name: 'auth', line: 0, endLine: 5, closed: true })
    expect(parsed.scripts[0]?.source).toContain('module.exports')
    expect(parsed.requests).toHaveLength(1)
    expect(parsed.requests[0]?.line).toBe(10)
    expect(parsed.requests[0]?.bodyLanguage).toBe('json')
    expect(parsed.parameters.token).toBe('{{@auth.token()}}')
    expect(parsed.requests[0]?.raw).toContain('{{@auth.token()}}')
  })

  it('starts a script block after a request and reports script diagnostics', () => {
    const missingEnd = parseHttpFile(['GET http://localhost/login', '', '# @script auth', 'module.exports = {}'].join('\n'))
    expect(missingEnd.requests).toHaveLength(1)
    expect(missingEnd.scripts).toHaveLength(1)
    expect(missingEnd.scripts[0]).toMatchObject({ name: 'auth', closed: false, endLine: 3 })
    expect(missingEnd.errors.some(error => error.message.includes('# @end'))).toBe(true)

    const duplicate = parseHttpFile([
      '# @script auth',
      'module.exports = {}',
      '# @end',
      '# @script auth',
      'module.exports = {}',
      '# @end',
    ].join('\n'))
    expect(duplicate.scripts).toHaveLength(1)
    expect(duplicate.errors.some(error => error.message.includes('脚本模块名 "auth" 重复'))).toBe(true)

    const badReferences = parseHttpFile([
      'GET http://localhost/{{@missing.token()}}',
      'X-Token: {{@auth}}',
      'X-Stray: {{@}}',
    ].join('\n'))
    expect(badReferences.requests).toHaveLength(1)
    expect(badReferences.errors.some(error => error.line === 0 && error.message.includes('未定义脚本模块 "missing"'))).toBe(true)
    expect(badReferences.errors.some(error => error.line === 1 && error.message.includes('无效的脚本表达式'))).toBe(true)
    expect(badReferences.errors.some(error => error.line === 2 && error.message.includes('无效的脚本表达式'))).toBe(true)

    const strayEnd = parseHttpFile(['# @end', 'GET http://localhost'].join('\n'))
    expect(strayEnd.requests).toHaveLength(1)
    expect(strayEnd.errors.some(error => error.message.includes('没有匹配的'))).toBe(true)

    const invalidName = parseHttpFile([
      '# @script 1bad',
      'module.exports = {}',
      '# @end',
      'GET http://localhost',
    ].join('\n'))
    expect(invalidName.scripts).toEqual([])
    expect(invalidName.requests).toHaveLength(1)
    expect(invalidName.errors.some(error => error.message.includes('无效的脚本模块名'))).toBe(true)
  })

  it('parses and scans script expressions with source offsets', () => {
    expect(parseHttpFileScriptExpression('@auth.getToken()')).toEqual({ module: 'auth', expression: 'auth.getToken()', error: null })
    expect(parseHttpFileScriptExpression('@auth.get').module).toBe('auth')
    expect(parseHttpFileScriptExpression('@auth').error).toContain('无效的脚本表达式')
    expect(parseHttpFileScriptExpression('auth.getToken()').error).toContain('无效的脚本表达式')

    const template = 'a {{ @auth.token() }} b\n{{@auth.other(1)}} {{@bad}}'
    const scan = scanHttpFileScriptReferences(template, 3)
    expect(scan.references.map(reference => reference.expression)).toEqual(['auth.token()', 'auth.other(1)'])
    expect(scan.references.map(reference => reference.line)).toEqual([3, 4])
    expect(scan.issues).toHaveLength(1)
    expect(scan.issues[0]?.line).toBe(4)
    const first = scan.references[0]
    if (first === undefined) throw new Error('missing first reference')
    expect(template.slice(first.start, first.end)).toBe(first.raw)
    const last = scan.references[1]
    if (last === undefined) throw new Error('missing second reference')
    expect(template.slice(last.start, last.end)).toBe(last.raw)
  })

  it('applies strictSSL directives to the next request only', () => {
    const parsed = parseHttpFile([
      '# @strictSSL false',
      'GET https://localhost/a',
      '',
      '### Next',
      'GET https://localhost/b',
      '',
      '# @strictSSL true',
      '# @name secure',
      'GET https://localhost/c',
      '',
      '# @strictSSL false',
      '# @strictSSL true',
      'GET https://localhost/d',
    ].join('\n'))
    expect(parsed.errors).toEqual([])
    expect(parsed.requests).toHaveLength(4)
    expect(parsed.requests.map(request => request.strictSSL)).toEqual([false, true, true, true])
    expect(parsed.requests[2]?.name).toBe('secure')
    const first = parsed.requests[0]
    if (first === undefined) throw new Error('missing first request')
    expect(httpFileRequestToDefinition(first).settings.strictSSL).toBe(false)
    const second = parsed.requests[1]
    if (second === undefined) throw new Error('missing second request')
    expect(httpFileRequestToDefinition(second).settings.strictSSL).toBe(true)

    const invalid = parseHttpFile(['# @strictSSL maybe', 'GET https://localhost'].join('\n'))
    expect(invalid.requests[0]?.strictSSL).toBe(true)
    expect(invalid.errors.some(error => error.message.includes('无效的 strictSSL 值'))).toBe(true)
  })

  it('strips trailing comments from variable definitions while preserving URLs and quoted values', () => {
    const parsed = parseHttpFile([
      "@baseUrl = 'https://example.test/api' // production",
      '@host = https://example.test // fallback',
      '@env = prod # release tag',
      "@message = 'a // b # c' // note",
      '@fragmentUrl = https://example.test/page#section',
      '@raw = value//notcomment',
      '@res = #res1.data.token // response',
      '',
      'GET {{baseUrl}}/users?env={{env}}',
    ].join('\n'))
    expect(parsed.errors).toEqual([])
    expect(parsed.parameters.baseUrl).toBe('https://example.test/api')
    expect(parsed.parameters.host).toBe('https://example.test')
    expect(parsed.parameters.env).toBe('prod')
    expect(parsed.parameters.message).toBe('a // b # c')
    expect(parsed.parameters.fragmentUrl).toBe('https://example.test/page#section')
    expect(parsed.parameters.raw).toBe('value//notcomment')
    expect(parsed.variables.find(variable => variable.name === 'res')).toMatchObject({
      value: '#res1.data.token',
      isResponse: true,
    })
    expect(parsed.requests[0]?.url).toBe('{{baseUrl}}/users?env={{env}}')
  })

  it('ignores any spacing between a quoted value and its comment', () => {
    const parsed = parseHttpFile([
      "@tight = 'https://one.test'// production",
      "@spaced = 'https://two.test'   // staging",
      "@hash = 'https://three.test'# note",
      "@message = 'a // b # c'// trailing",
      '@host = https://four.test//path',
      '@comment = value   // note',
      '',
      'GET {{tight}}/{{spaced}}/{{hash}}',
    ].join('\n'))
    expect(parsed.errors).toEqual([])
    expect(parsed.parameters.tight).toBe('https://one.test')
    expect(parsed.parameters.spaced).toBe('https://two.test')
    expect(parsed.parameters.hash).toBe('https://three.test')
    expect(parsed.parameters.message).toBe('a // b # c')
    expect(parsed.parameters.host).toBe('https://four.test//path')
    expect(parsed.parameters.comment).toBe('value')
    expect(parsed.requests[0]?.url).toBe('{{tight}}/{{spaced}}/{{hash}}')
  })
})
