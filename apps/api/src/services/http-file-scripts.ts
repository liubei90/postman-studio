/**
 * Sandboxed evaluation of embedded HTTP-file JavaScript modules and their template expressions.
 * Each HTTP-file send creates one evaluator: modules run in fresh node:vm contexts on first use
 * and each distinct expression is evaluated at most once per send.
 */

import * as nodeCrypto from 'node:crypto'
import * as nodeBuffer from 'node:buffer'
import * as nodeQuerystring from 'node:querystring'
import * as nodeUrl from 'node:url'
import { types } from 'node:util'
import { Script, createContext, type Context } from 'node:vm'
import {
  AppError,
  BadRequestError,
  type HttpFileScript,
  type HttpFileScriptReference,
} from '@postman-studio/shared'
import { ScriptTimeoutError } from '../errors.js'

/** Options for one HTTP-file send's script evaluator. */
export interface HttpFileScriptEvaluatorOptions {
  /** Merged file, environment, collection and global values visible to scripts as `variables`. */
  variables: Readonly<Record<string, string>>
  /** Maximum synchronous execution time for one module load or expression evaluation. */
  timeoutMs: number
  /**
   * Resolve the request body text that will be sent, exposed to scripts as `request.body`.
   * Called lazily so templates in the body can be evaluated before headers read it.
   */
  getRequestBody: () => string
}

interface LoadedModule {
  context: Context
  sandbox: Record<string, unknown>
  exports: unknown
}

const ALLOWED_NODE_MODULES: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  ['crypto', nodeCrypto],
  ['node:crypto', nodeCrypto],
  ['buffer', nodeBuffer],
  ['node:buffer', nodeBuffer],
  ['url', nodeUrl],
  ['node:url', nodeUrl],
  ['querystring', nodeQuerystring],
  ['node:querystring', nodeQuerystring],
])

const FORMAT_TOKEN_PATTERN = /YYYY|YY|MM|M|DD|D|HH|H|hh|h|mm|m|ss|s|SSS|SS|S|A|a/gu

/**
 * Evaluate `{{@module.expression}}` references against the scripts embedded in an HTTP file.
 * Modules load lazily once per evaluator instance; results are cached by expression text for
 * the lifetime of that send.
 */
export class HttpFileScriptEvaluator {
  readonly #scripts: ReadonlyMap<string, HttpFileScript>
  readonly #variables: Readonly<Record<string, string>>
  readonly #timeoutMs: number
  readonly #getRequestBody: () => string
  readonly #modules = new Map<string, LoadedModule>()
  readonly #results = new Map<string, string>()

  /**
   * @param scripts - Script modules parsed from the HTTP file.
   * @param options - Variable snapshot and execution budget.
   */
  constructor(scripts: readonly HttpFileScript[], options: HttpFileScriptEvaluatorOptions) {
    this.#scripts = new Map(scripts.map(script => [script.name, script]))
    this.#variables = { ...options.variables }
    this.#timeoutMs = options.timeoutMs
    this.#getRequestBody = options.getRequestBody
  }

  /**
   * Evaluate one script expression and convert its result to template text.
   * @param reference - Parsed `{{@module.expression}}` reference.
   * @returns String, number, boolean, bigint or JSON for object/array results.
   * @throws {BadRequestError} Unknown module, syntax or runtime failure, or an unsupported result value.
   * @throws {ScriptTimeoutError} Evaluation exceeded the configured execution budget.
   */
  evaluate(reference: HttpFileScriptReference): string {
    const cached = this.#results.get(reference.expression)
    if (cached !== undefined) return cached
    const loaded = this.#loadModule(reference)
    const text = this.#runExpression(reference, loaded)
    this.#results.set(reference.expression, text)
    return text
  }

  #loadModule(reference: HttpFileScriptReference): LoadedModule {
    const script = this.#scripts.get(reference.module)
    if (script === undefined) {
      throw new BadRequestError(
        '第 ' + String(reference.line + 1) + ' 行：未定义脚本模块 "' + reference.module + '"，请在 HTTP 文件中添加 "# @script ' + reference.module + '"。',
      )
    }
    const existing = this.#modules.get(reference.module)
    if (existing !== undefined) return existing

    const getRequestBody = this.#getRequestBody
    const sandbox: Record<string, unknown> = {
      Buffer: nodeBuffer.Buffer,
      URL: nodeUrl.URL,
      URLSearchParams: nodeUrl.URLSearchParams,
      TextEncoder,
      TextDecoder,
      atob,
      btoa,
      window: Object.freeze({ atob, btoa }),
      variables: Object.freeze({ ...this.#variables }),
      request: Object.freeze({
        get body() {
          return getRequestBody()
        },
      }),
      md5: (value: unknown) => digestText('md5', value),
      sha256: (value: unknown) => digestText('sha256', value),
      timeFormat: (time: unknown, format?: unknown) => formatTime(time, format),
    }
    const context = createContext(sandbox)
    const moduleObject: { exports: unknown } = { exports: {} }
    sandbox.__httpFileModule = moduleObject
    sandbox.__httpFileExports = moduleObject.exports
    sandbox.__httpFileRequire = (specifier: unknown): unknown => requireAllowedModule(specifier)
    try {
      const wrapper = new Script(
        '(function (exports, module, require) {\n' + script.source + '\n})(__httpFileExports, __httpFileModule, __httpFileRequire)',
        { filename: 'http-file-script:' + script.name + '.js' },
      )
      wrapper.runInContext(context, { timeout: this.#timeoutMs })
    }
    catch (error) {
      throw this.#wrapError(error, '脚本模块“' + script.name + '”执行失败', reference)
    }
    const loaded: LoadedModule = { context, sandbox, exports: moduleObject.exports }
    this.#modules.set(reference.module, loaded)
    return loaded
  }

  #runExpression(reference: HttpFileScriptReference, loaded: LoadedModule): string {
    loaded.sandbox.__httpFileExportsValue = loaded.exports
    let value: unknown
    try {
      const script = new Script(
        '(function (' + reference.module + ') { return (' + reference.expression + '); })(__httpFileExportsValue)',
        { filename: 'http-file-expression:' + reference.module + '.js' },
      )
      value = script.runInContext(loaded.context, { timeout: this.#timeoutMs })
    }
    catch (error) {
      throw this.#wrapError(error, '脚本表达式 ' + reference.raw + ' 执行失败', reference)
    }
    return templateText(value, reference)
  }

  #wrapError(error: unknown, action: string, reference: HttpFileScriptReference): AppError {
    if (error instanceof ScriptTimeoutError) return error
    if (isVmTimeout(error)) return new ScriptTimeoutError(this.#timeoutMs)
    return new BadRequestError('第 ' + String(reference.line + 1) + ' 行：' + action + '：' + describeError(error))
  }
}

/** Convert an evaluated expression result into text inserted at the placeholder. */
function templateText(value: unknown, reference: HttpFileScriptReference): string {
  const label = '第 ' + String(reference.line + 1) + ' 行：脚本表达式 ' + reference.raw + ' '
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  if (value === null || value === undefined) {
    throw new BadRequestError(label + '返回了 ' + String(value) + '，请返回字符串、数字、布尔值、对象或数组。')
  }
  if (typeof value === 'object') {
    if ('then' in value && typeof value.then === 'function') {
      throw new BadRequestError(label + '返回了 Promise；HTTP 文件脚本必须是同步的。')
    }
    let json: string
    try {
      json = JSON.stringify(value)
    }
    catch (error) {
      throw new BadRequestError(label + '返回的值无法序列化为 JSON：' + describeError(error))
    }
    return json
  }
  throw new BadRequestError(label + '返回了 ' + typeof value + ' 类型的值，请返回字符串、数字、布尔值、对象或数组。')
}

/** Render a human-readable script failure from a host or vm-realm error. */
function describeError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    if ('name' in error && typeof error.name === 'string' && error.name !== '') return error.name + ': ' + error.message
    return error.message
  }
  return String(error)
}

/** Whether an error came from the node:vm synchronous execution timeout. */
function isVmTimeout(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT'
}

/** Resolve a require() specifier against the supported Node built-in modules. */
function requireAllowedModule(specifier: unknown): unknown {
  if (typeof specifier !== 'string') throw new TypeError('require 需要模块名字符串')
  const allowed = ALLOWED_NODE_MODULES.get(specifier)
  if (allowed === undefined) {
    throw new BadRequestError(
      'HTTP 文件脚本不能 require "' + specifier + '"；允许的模块：node:crypto、node:buffer、node:url、node:querystring',
    )
  }
  return allowed
}

/** Hash a script value with the named digest algorithm and return lowercase hex. */
function digestText(algorithm: 'md5' | 'sha256', value: unknown): string {
  return nodeCrypto.createHash(algorithm).update(hashInput(value, algorithm)).digest('hex')
}

/** Convert a script-supplied hash input to text without stringifying objects. */
function hashInput(value: unknown, helper: string): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value)
  throw new TypeError(helper + ' 参数应为字符串、数字、布尔值或 bigint')
}

/**
 * Format a timestamp with the dayjs-compatible token subset used by signing helpers.
 * Supports YYYY, YY, MM, M, DD, D, HH, H, hh, h, mm, m, ss, s, SSS, SS, S, A and a.
 * @param time - Milliseconds since the Unix epoch or a Date object.
 * @param format - Format string; defaults to YYYY-MM-DD HH:mm:ss.
 * @returns Formatted local-time text.
 */
function formatTime(time: unknown, format: unknown): string {
  let timestamp: number
  if (typeof time === 'number') timestamp = time
  else if (types.isDate(time)) timestamp = time.getTime()
  else throw new TypeError('timeFormat 需要时间戳数字或 Date')
  const date = new Date(timestamp)
  if (Number.isNaN(date.getTime())) throw new RangeError('timeFormat 收到了无效的日期')
  const pattern = format === undefined ? 'YYYY-MM-DD HH:mm:ss' : format
  if (typeof pattern !== 'string') throw new TypeError('timeFormat 需要格式字符串')
  return pattern.replace(FORMAT_TOKEN_PATTERN, token => formatToken(token, date))
}

/** Render one timeFormat token for a date. */
function formatToken(token: string, date: Date): string {
  switch (token) {
    case 'YYYY': return padNumber(date.getFullYear(), 4)
    case 'YY': return padNumber(date.getFullYear() % 100, 2)
    case 'MM': return padNumber(date.getMonth() + 1, 2)
    case 'M': return String(date.getMonth() + 1)
    case 'DD': return padNumber(date.getDate(), 2)
    case 'D': return String(date.getDate())
    case 'HH': return padNumber(date.getHours(), 2)
    case 'H': return String(date.getHours())
    case 'hh': return padNumber(hour12(date.getHours()), 2)
    case 'h': return String(hour12(date.getHours()))
    case 'mm': return padNumber(date.getMinutes(), 2)
    case 'm': return String(date.getMinutes())
    case 'ss': return padNumber(date.getSeconds(), 2)
    case 's': return String(date.getSeconds())
    case 'SSS': return padNumber(date.getMilliseconds(), 3)
    case 'SS': return padNumber(Math.floor(date.getMilliseconds() / 10), 2)
    case 'S': return String(Math.floor(date.getMilliseconds() / 100))
    case 'A': return date.getHours() < 12 ? 'AM' : 'PM'
    case 'a': return date.getHours() < 12 ? 'am' : 'pm'
    default: return token
  }
}

/** Convert a 24-hour clock value to a 12-hour clock value. */
function hour12(hours: number): number {
  const value = hours % 12
  return value === 0 ? 12 : value
}

/** Zero-pad an integer to the requested width. */
function padNumber(value: number, width: number): string {
  return String(value).padStart(width, '0')
}
