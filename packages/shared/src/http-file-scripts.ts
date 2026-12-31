/**
 * Script expressions inside HTTP-file templates: `{{@module.expression}}` references and
 * embedded `# @script <name>` modules. Parsing lives here so the editor can validate references
 * without executing JavaScript; the Host owns sandboxed evaluation.
 */

import type { HttpFileError } from './http-file.js'

/** A named JavaScript module embedded in an HTTP file, delimited by `# @script <name>` and `# @end`. */
export interface HttpFileScript {
  name: string
  source: string
  /** Zero-based line index of the `# @script` directive. */
  line: number
  /** Zero-based line index of the closing `# @end` directive, or the last source line when unclosed. */
  endLine: number
  /** Whether the closing `# @end` directive was present. */
  closed: boolean
}

/** One `{{@module.expression}}` placeholder in a template. */
export interface HttpFileScriptReference {
  /** Original placeholder text including braces. */
  raw: string
  module: string
  /** Full JavaScript expression including the module identifier, e.g. `auth.getToken()`. */
  expression: string
  /** Offset of the placeholder start in the scanned template. */
  start: number
  /** Offset just past the placeholder end in the scanned template. */
  end: number
  /** Zero-based line index in the source file. */
  line: number
}

/** Result of parsing the text inside `{{ ... }}` when it starts with `@`. */
export interface ParsedHttpFileScriptExpression {
  module: string | null
  expression: string | null
  error: string | null
}

/** Valid script references and malformed placeholders found in one template. */
export interface HttpFileScriptScan {
  references: HttpFileScriptReference[]
  issues: HttpFileError[]
}

const SCRIPT_EXPRESSION_PATTERN = /^@([A-Za-z_][A-Za-z0-9_]*)\.([^{}]+)$/u
const SCRIPT_PLACEHOLDER_PATTERN = /\{\{\s*@([^{}]*?)\s*\}\}/gu

/**
 * Parse the content of a `{{@module.expression}}` placeholder.
 * @param inner - Text inside the braces, including the leading `@`.
 * @returns Module name and full expression, or a readable syntax error.
 */
export function parseHttpFileScriptExpression(inner: string): ParsedHttpFileScriptExpression {
  const trimmed = inner.trim()
  const match = SCRIPT_EXPRESSION_PATTERN.exec(trimmed)
  if (match === null) {
    return {
      module: null,
      expression: null,
      error: '无效的脚本表达式 "{{' + trimmed + '}}"：请使用 {{@module.expression}}，模块名需以字母或下划线开头。',
    }
  }
  const moduleName = match[1] ?? ''
  const rest = (match[2] ?? '').trim()
  if (rest === '') {
    return {
      module: null,
      expression: null,
      error: '无效的脚本表达式 "{{' + trimmed + '}}"：在 "' + moduleName + '." 后需要属性或方法调用。',
    }
  }
  return { module: moduleName, expression: moduleName + '.' + rest, error: null }
}

/**
 * Scan a template for `{{@module.expression}}` placeholders.
 * @param template - Request text, variable value or any other HTTP-file template source.
 * @param baseLine - Zero-based line index of the template's first line in the file.
 * @returns Valid references with offsets and malformed placeholder diagnostics.
 */
export function scanHttpFileScriptReferences(template: string, baseLine = 0): HttpFileScriptScan {
  const references: HttpFileScriptReference[] = []
  const issues: HttpFileError[] = []
  const pattern = new RegExp(SCRIPT_PLACEHOLDER_PATTERN.source, 'gu')
  let match = pattern.exec(template)
  while (match !== null) {
    const content = '@' + (match[1] ?? '')
    const line = baseLine + template.slice(0, match.index).split('\n').length - 1
    const parsed = parseHttpFileScriptExpression(content)
    if (parsed.error !== null || parsed.module === null || parsed.expression === null) {
      issues.push({ line, message: parsed.error ?? '无效的脚本表达式 "{{' + content + '}}"。' })
    }
    else {
      references.push({
        raw: match[0],
        module: parsed.module,
        expression: parsed.expression,
        start: match.index,
        end: match.index + match[0].length,
        line,
      })
    }
    match = pattern.exec(template)
  }
  return { references, issues }
}
