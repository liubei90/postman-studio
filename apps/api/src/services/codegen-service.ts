/**
 * Generate client code snippets from a variable-resolved request.
 */

import {
  BadRequestError,
  CODE_LANGUAGES,
  type CodeLanguage,
  type CodegenInput,
  type CodegenResult,
  type HeaderPair,
} from '@postman-studio/shared'
import type { HttpService, ResolvedBody, ResolvedRequest } from './http-service.js'

/** Generate code in the selected target language. */
export class CodegenService {
  readonly #http: HttpService

  constructor(http: HttpService) {
    this.#http = http
  }

  /**
   * Resolve the request and render a snippet.
   * @param input - Request, scope ids and target language.
   * @returns Snippet for the selected language.
   */
  generate(input: CodegenInput): CodegenResult {
    if (!(CODE_LANGUAGES as readonly string[]).includes(input.language)) {
      throw new BadRequestError(`Unsupported code language "${input.language}"`)
    }
    const language = input.language as CodeLanguage
    const resolved = this.#http.resolveForCodegen(input)
    const followRedirects = input.request.settings.followRedirects
    let code: string
    switch (language) {
      case 'curl':
        code = toCurl(resolved, followRedirects)
        break
      case 'http':
        code = toRawHttp(resolved)
        break
      case 'javascript-fetch':
        code = toJsFetch(resolved)
        break
      case 'javascript-axios':
        code = toJsAxios(resolved)
        break
      case 'javascript-xhr':
        code = toJsXhr(resolved)
        break
      case 'node-fetch':
        code = toNodeFetch(resolved)
        break
      case 'python-requests':
        code = toPython(resolved)
        break
      case 'go':
        code = toGo(resolved)
        break
      case 'java-okhttp':
        code = toJavaOkHttp(resolved)
        break
      case 'csharp-restsharp':
        code = toCSharp(resolved)
        break
      case 'php-curl':
        code = toPhpCurl(resolved)
        break
      case 'ruby':
        code = toRuby(resolved)
        break
      case 'swift':
        code = toSwift(resolved)
        break
      case 'kotlin':
        code = toKotlin(resolved)
        break
      default:
        throw new BadRequestError(`Unsupported code language "${String(language)}"`)
    }
    return { language, code: code.endsWith('\n') ? code : `${code}\n` }
  }
}

/** Quote a shell argument with single quotes. */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

/** Escape a string for a double-quoted Python literal. */
function pythonQuote(value: string): string {
  return JSON.stringify(value)
}

/** Text body or null when the body is not plain text. */
function textBody(body: ResolvedBody): string | null {
  return body.kind === 'text' ? body.text : null
}

/** Headers excluding empty names. */
function cleanHeaders(headers: HeaderPair[]): HeaderPair[] {
  return headers.filter(header => header.key !== '')
}

/** Build a curl command. */
function toCurl(request: ResolvedRequest, followRedirects: boolean): string {
  const lines: string[] = [`curl${followRedirects ? ' --location' : ''} --request ${request.method} ${shellQuote(request.url)}`]
  for (const header of cleanHeaders(request.headers)) {
    lines.push(`--header ${shellQuote(`${header.key}: ${header.value}`)}`)
  }
  if (request.body.kind === 'text') {
    lines.push(`--data-raw ${shellQuote(request.body.text)}`)
  }
  else if (request.body.kind === 'binary') {
    const file = request.bodyFileName === null || request.bodyFileName === '' ? 'path/to/file' : request.bodyFileName
    lines.push(`--data-binary ${shellQuote(`@${file}`)}`)
  }
  else if (request.body.kind === 'form-data') {
    for (const part of request.body.parts) {
      if (part.bytes !== null) lines.push(`--form ${shellQuote(`${part.key}=@${part.fileName ?? 'file'}`)}`)
      else lines.push(`--form-string ${shellQuote(`${part.key}=${part.value}`)}`)
    }
  }
  return lines.join(' \\\n  ')
}

/** Parse a URL or return null for malformed input. */
function parseUrlOrNull(value: string): URL | null {
  try {
    return new URL(value)
  }
  catch (_invalidUrl) {
    return null
  }
}

/** Build a raw HTTP/1.1 message. */
function toRawHttp(request: ResolvedRequest): string {
  let path = '/'
  let host = ''
  const parsed = parseUrlOrNull(request.url)
  if (parsed !== null) {
    path = `${parsed.pathname}${parsed.search}`
    host = parsed.host
  }
  const lines = [`${request.method} ${path} HTTP/1.1`, `Host: ${host}`]
  for (const header of cleanHeaders(request.headers)) lines.push(`${header.key}: ${header.value}`)
  let body = textBody(request.body)
  if (body === null) {
    if (request.body.kind === 'binary') body = '<binary body>'
    else if (request.body.kind === 'form-data') body = '<multipart form data>'
    else body = ''
  }
  return `${lines.join('\r\n')}\r\n\r\n${body}`
}

/** Render headers as a JavaScript object literal. */
function jsHeaders(headers: HeaderPair[]): string {
  const entries = cleanHeaders(headers).map(header => `    ${JSON.stringify(header.key)}: ${JSON.stringify(header.value)}`)
  return entries.length === 0 ? '{}' : `{\n${entries.join(',\n')}\n  }`
}

/** Build a JavaScript options object and body statements for fetch/axios. */
function jsOptions(request: ResolvedRequest, indent: string): { prelude: string; options: string } {
  const lines: string[] = [`${indent}method: ${JSON.stringify(request.method)},`]
  if (request.headers.length > 0) lines.push(`${indent}headers: ${jsHeaders(request.headers)},`)
  let prelude = ''
  if (request.body.kind === 'text') lines.push(`${indent}body: ${JSON.stringify(request.body.text)},`)
  else if (request.body.kind === 'binary') lines.push(`${indent}body: /* binary body: ${request.bodyFileName ?? 'file'} */,`)
  else if (request.body.kind === 'form-data') {
    const statements: string[] = []
    if (request.body.parts.some(part => part.bytes !== null)) {
      statements.push('// Files in this snippet are placeholders; attach them with fs.createReadStream in Node or a File/Blob in browsers.')
    }
    statements.push('const form = new FormData();')
    for (const part of request.body.parts) {
      if (part.bytes !== null) statements.push(`form.append(${JSON.stringify(part.key)}, ${JSON.stringify(`<${part.fileName ?? 'file'}> raw bytes>`)}, ${JSON.stringify(part.fileName ?? 'file')});`)
      else statements.push(`form.append(${JSON.stringify(part.key)}, ${JSON.stringify(part.value)});`)
    }
    prelude = `${statements.join('\n')}\n`
    lines.push(`${indent}body: form,`)
  }
  return { prelude, options: `{\n${lines.join('\n')}\n}` }
}

/** Build a browser fetch snippet. */
function toJsFetch(request: ResolvedRequest): string {
  const { prelude, options } = jsOptions(request, '  ')
  return `${prelude}const options = ${options};\n\nfetch(${JSON.stringify(request.url)}, options)\n  .then(response => response.text())\n  .then(result => console.log(result))\n  .catch(error => console.error(error));`
}

/** Build an axios snippet. */
function toJsAxios(request: ResolvedRequest): string {
  const { prelude, options } = jsOptions(request, '  ')
  return `${prelude}import axios from 'axios';\n\nconst options = ${options};\n\naxios.request(options).then(function (response) {\n  console.log(response.data);\n}).catch(function (error) {\n  console.error(error);\n});`
}

/** Build an XMLHttpRequest snippet. */
function toJsXhr(request: ResolvedRequest): string {
  const lines: string[] = []
  lines.push('const xhr = new XMLHttpRequest();')
  lines.push(`xhr.open(${JSON.stringify(request.method)}, ${JSON.stringify(request.url)});`)
  for (const header of cleanHeaders(request.headers)) {
    lines.push(`xhr.setRequestHeader(${JSON.stringify(header.key)}, ${JSON.stringify(header.value)});`)
  }
  lines.push('xhr.onreadystatechange = function () {')
  lines.push('  if (xhr.readyState === XMLHttpRequest.DONE) {')
  lines.push('    console.log(xhr.status, xhr.responseText);')
  lines.push('  }')
  lines.push('};')
  let body: string | null = null
  if (request.body.kind === 'text') body = request.body.text
  lines.push(body === null ? 'xhr.send();' : `xhr.send(${JSON.stringify(body)});`)
  return lines.join('\n')
}

/** Build a node-fetch snippet. */
function toNodeFetch(request: ResolvedRequest): string {
  const { prelude, options } = jsOptions(request, '  ')
  return `${prelude}import fetch from 'node-fetch';\n\nconst options = ${options};\n\nfetch(${JSON.stringify(request.url)}, options)\n  .then(response => response.text())\n  .then(result => console.log(result))\n  .catch(error => console.error(error));`
}

/** Build a Python requests snippet. */
function toPython(request: ResolvedRequest): string {
  const lines: string[] = ['import requests', '', `url = ${pythonQuote(request.url)}`]
  if (request.headers.length > 0) {
    const headerLines = cleanHeaders(request.headers).map(header => `    ${pythonQuote(header.key)}: ${pythonQuote(header.value)},`)
    lines.push(`headers = {\n${headerLines.join('\n')}\n}`)
  }
  else {
    lines.push('headers = {}')
  }
  if (request.body.kind === 'text') lines.push(`payload = ${pythonQuote(request.body.text)}`)
  else if (request.body.kind === 'form-data') {
    lines.push('files = {}')
    lines.push('data = {}')
    for (const part of request.body.parts) {
      if (part.bytes !== null) lines.push(`files[${pythonQuote(part.key)}] = open(${pythonQuote(part.fileName ?? 'file')}, 'rb')`)
      else lines.push(`data[${pythonQuote(part.key)}] = ${pythonQuote(part.value)}`)
    }
  }
  else if (request.body.kind === 'binary') lines.push(`payload = open(${pythonQuote(request.bodyFileName ?? 'path/to/file')}, 'rb').read()`)
  lines.push('')
  if (request.body.kind === 'form-data') {
    lines.push(`response = requests.request(${pythonQuote(request.method)}, url, headers=headers, data=data, files=files)`)
  }
  else if (request.body.kind === 'none') {
    lines.push(`response = requests.request(${pythonQuote(request.method)}, url, headers=headers)`)
  }
  else {
    lines.push(`response = requests.request(${pythonQuote(request.method)}, url, headers=headers, data=payload)`)
  }
  lines.push('', 'print(response.text)')
  return lines.join('\n')
}

/** Generate Go net/http code. */
function toGo(request: ResolvedRequest): string {
  const lines: string[] = ['package main', '', 'import (', '  "fmt"', '  "io"', '  "net/http"', '  "strings"', ')', '', 'func main() {']
  if (request.body.kind === 'text') {
    lines.push(`  body := strings.NewReader(${JSON.stringify(request.body.text)})`)
  }
  else if (request.body.kind === 'none') {
    lines.push('  var body io.Reader = nil')
  }
  else {
    lines.push('  // Replace this placeholder with the actual body reader (os.Open or multipart writer).')
    lines.push('  var body io.Reader = strings.NewReader("")')
  }
  lines.push(`  request, err := http.NewRequest(${JSON.stringify(request.method)}, ${JSON.stringify(request.url)}, body)`)
  lines.push('  if err != nil {')
  lines.push('    panic(err)')
  lines.push('  }')
  for (const header of cleanHeaders(request.headers)) {
    lines.push(`  request.Header.Set(${JSON.stringify(header.key)}, ${JSON.stringify(header.value)})`)
  }
  lines.push('  response, err := http.DefaultClient.Do(request)')
  lines.push('  if err != nil {')
  lines.push('    panic(err)')
  lines.push('  }')
  lines.push('  defer response.Body.Close()')
  lines.push('  responseBody, _ := io.ReadAll(response.Body)')
  lines.push('  fmt.Println(string(responseBody))')
  lines.push('}')
  return lines.join('\n')
}

/** Generate Java OkHttp code. */
function toJavaOkHttp(request: ResolvedRequest): string {
  const contentType = request.contentType ?? 'text/plain'
  const lines: string[] = [
    'import okhttp3.*;',
    'import java.io.IOException;',
    '',
    'public class Main {',
    '  public static void main(String[] args) throws IOException {',
    '    OkHttpClient client = new OkHttpClient();',
  ]
  let requestBody = 'null'
  if (request.body.kind === 'text') {
    lines.push(`    MediaType mediaType = MediaType.parse(${JSON.stringify(contentType)});`)
    lines.push(`    RequestBody body = RequestBody.create(${JSON.stringify(request.body.text)}, mediaType);`)
    requestBody = 'body'
  }
  else if (request.body.kind === 'binary') {
    lines.push(`    MediaType mediaType = MediaType.parse(${JSON.stringify(contentType)});`)
    lines.push(`    RequestBody body = RequestBody.create(new java.io.File(${JSON.stringify(request.bodyFileName ?? 'path/to/file')}), mediaType);`)
    requestBody = 'body'
  }
  else if (request.body.kind === 'form-data') {
    lines.push('    MultipartBody.Builder multipart = new MultipartBody.Builder().setType(MultipartBody.FORM);')
    for (const part of request.body.parts) {
      if (part.bytes !== null) lines.push(`    multipart.addFormDataPart(${JSON.stringify(part.key)}, ${JSON.stringify(part.fileName ?? 'file')}, RequestBody.create(new java.io.File(${JSON.stringify(part.fileName ?? 'file')}), MediaType.parse(${JSON.stringify(part.contentType ?? 'application/octet-stream')})));`)
      else lines.push(`    multipart.addFormDataPart(${JSON.stringify(part.key)}, ${JSON.stringify(part.value)});`)
    }
    lines.push('    RequestBody body = multipart.build();')
    requestBody = 'body'
  }
  lines.push('    Request request = new Request.Builder()')
  lines.push(`        .url(${JSON.stringify(request.url)})`)
  for (const header of cleanHeaders(request.headers)) {
    lines.push(`        .addHeader(${JSON.stringify(header.key)}, ${JSON.stringify(header.value)})`)
  }
  lines.push(`        .method(${JSON.stringify(request.method)}, ${requestBody})`)
  lines.push('        .build();')
  lines.push('    try (Response response = client.newCall(request).execute()) {')
  lines.push('      System.out.println(response.body().string());')
  lines.push('    }')
  lines.push('  }')
  lines.push('}')
  return lines.join('\n')
}

const REST_METHODS: Readonly<Record<string, string>> = {
  GET: 'Get',
  POST: 'Post',
  PUT: 'Put',
  PATCH: 'Patch',
  DELETE: 'Delete',
  HEAD: 'Head',
  OPTIONS: 'Options',
}

/** Generate C# RestSharp code. */
function toCSharp(request: ResolvedRequest): string {
  const lines: string[] = [
    'using RestSharp;',
    'using System;',
    '',
    'var client = new RestClient(' + JSON.stringify(request.url) + ');',
    `var request = new RestRequest(${JSON.stringify(request.url)}, Method.${REST_METHODS[request.method] ?? 'Get'});`,
  ]
  for (const header of cleanHeaders(request.headers)) {
    lines.push(`request.AddHeader(${JSON.stringify(header.key)}, ${JSON.stringify(header.value)});`)
  }
  if (request.body.kind === 'text') {
    lines.push(`request.AddParameter(${JSON.stringify(request.contentType ?? 'text/plain')}, ${JSON.stringify(request.body.text)}, ParameterType.RequestBody);`)
  }
  else if (request.body.kind === 'binary') {
    lines.push(`request.AddFile("file", ${JSON.stringify(request.bodyFileName ?? 'path/to/file')});`)
  }
  lines.push('var response = client.Execute(request);')
  lines.push('Console.WriteLine(response.Content);')
  return lines.join('\n')
}

/** Generate PHP cURL code. */
function toPhpCurl(request: ResolvedRequest): string {
  const lines: string[] = ['<?php', '$curl = curl_init();', '', 'curl_setopt_array($curl, [', `  CURLOPT_URL => ${JSON.stringify(request.url)},`, '  CURLOPT_RETURNTRANSFER => true,', '  CURLOPT_CUSTOMREQUEST => ' + JSON.stringify(request.method) + ',']
  const headers = cleanHeaders(request.headers).map(header => `    ${JSON.stringify(`${header.key}: ${header.value}`)},`)
  if (headers.length > 0) lines.push(`  CURLOPT_HTTPHEADER => [\n${headers.join('\n')}\n  ],`)
  if (request.body.kind === 'text') lines.push(`  CURLOPT_POSTFIELDS => ${JSON.stringify(request.body.text)},`)
  lines.push(']);', '', '$response = curl_exec($curl);', 'curl_close($curl);', 'echo $response;')
  return lines.join('\n')
}

/** Generate Ruby Net::HTTP code. */
function toRuby(request: ResolvedRequest): string {
  const methodClass = request.method.charAt(0) + request.method.slice(1).toLowerCase()
  const lines: string[] = [
    "require 'net/http'",
    "require 'uri'",
    '',
    `uri = URI.parse(${JSON.stringify(request.url)})`,
    'http = Net::HTTP.new(uri.host, uri.port)',
    "http.use_ssl = uri.scheme == 'https'",
    `request = Net::HTTP::${methodClass}.new(uri)`,
  ]
  for (const header of cleanHeaders(request.headers)) {
    lines.push(`request[${JSON.stringify(header.key)}] = ${JSON.stringify(header.value)}`)
  }
  if (request.body.kind === 'text') lines.push(`request.body = ${JSON.stringify(request.body.text)}`)
  lines.push('response = http.request(request)', 'puts response.read_body')
  return lines.join('\n')
}

/** Generate Swift URLSession code. */
function toSwift(request: ResolvedRequest): string {
  const lines: string[] = [
    'import Foundation',
    '',
    `let url = URL(string: ${JSON.stringify(request.url)})!`,
    'var request = URLRequest(url: url)',
    `request.httpMethod = ${JSON.stringify(request.method)}`,
  ]
  for (const header of cleanHeaders(request.headers)) {
    lines.push(`request.setValue(${JSON.stringify(header.value)}, forHTTPHeaderField: ${JSON.stringify(header.key)})`)
  }
  if (request.body.kind === 'text') lines.push(`request.httpBody = ${JSON.stringify(request.body.text)}.data(using: .utf8)`)
  lines.push('let task = URLSession.shared.dataTask(with: request) { data, response, error in', '  if let data = data {', '    print(String(data: data, encoding: .utf8) ?? "")', '  }', '}', 'task.resume()')
  return lines.join('\n')
}

/** Generate Kotlin OkHttp code. */
function toKotlin(request: ResolvedRequest): string {
  const lines: string[] = [
    'import okhttp3.*',
    'import okhttp3.MediaType.Companion.toMediaType',
    'import okhttp3.RequestBody.Companion.toRequestBody',
    '',
    'val client = OkHttpClient()',
  ]
  let bodyExpression = 'null'
  if (request.body.kind === 'text') {
    bodyExpression = `${JSON.stringify(request.body.text)}.toRequestBody(${JSON.stringify(request.contentType ?? 'text/plain')}.toMediaType())`
  }
  lines.push('val request = Request.Builder()')
  lines.push(`    .url(${JSON.stringify(request.url)})`)
  for (const header of cleanHeaders(request.headers)) {
    lines.push(`    .addHeader(${JSON.stringify(header.key)}, ${JSON.stringify(header.value)})`)
  }
  lines.push(`    .method(${JSON.stringify(request.method)}, ${bodyExpression})`)
  lines.push('    .build()')
  lines.push('client.newCall(request).execute().use { response ->')
  lines.push('    println(response.body?.string())')
  lines.push('}')
  return lines.join('\n')
}
