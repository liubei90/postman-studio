/**
 * CodeMirror fold ranges for HTTP-file documents: embedded script blocks and JSON-shaped request bodies.
 * JSON scanning ignores quoted strings and template placeholders such as {{@module.call()}}.
 */

import type { Text } from '@codemirror/state'
import { parseHttpFile } from '@postman-studio/shared'

/** Foldable document range returned to CodeMirror. */
export interface HttpFileFoldRange {
  from: number
  to: number
}

/**
 * Find the fold range that starts on a document line.
 * @param doc - Current CodeMirror document.
 * @param lineStart - Start offset of the queried line.
 * @param _lineEnd - End offset of the queried line (unused by HTTP-file ranges).
 * @returns Fold range or null when the line opens no script block or JSON container.
 */
export function findHttpFileFoldRange(doc: Text, lineStart: number, _lineEnd: number): HttpFileFoldRange | null {
  if (lineStart !== doc.lineAt(lineStart).from) return null
  const lineIndex = doc.lineAt(lineStart).number - 1
  const parsed = parseHttpFile(doc.toString())

  const script = parsed.scripts.find(candidate => candidate.line === lineIndex)
  if (script !== undefined && script.endLine > script.line) {
    const first = doc.line(script.line + 1)
    const last = doc.line(Math.min(script.endLine + 1, doc.lines))
    if (last.to > first.to) return { from: first.to, to: last.to }
  }

  for (const request of parsed.requests) {
    const start = request.bodyStartLine
    const end = request.bodyEndLine
    if (start === null || end === null || end <= start) continue
    if (lineIndex < start || lineIndex > end) continue
    const trimmed = request.body.trim()
    const jsonish = request.bodyLanguage === 'json'
      || (trimmed.startsWith('{') && trimmed.endsWith('}'))
      || (trimmed.startsWith('[') && trimmed.endsWith(']'))
    if (!jsonish) continue
    return jsonBodyFold(doc, start, end, lineIndex)
  }
  return null
}

/** Compute JSON bracket folds by line for one request body. */
function jsonBodyFold(doc: Text, bodyStartLine: number, bodyEndLine: number, lineIndex: number): HttpFileFoldRange | null {
  const text = doc.sliceString(doc.line(bodyStartLine + 1).from, doc.line(bodyEndLine + 1).to)
  const folds = new Map<number, HttpFileFoldRange>()
  const stack: Array<{ bracket: string; line: number }> = []
  let line = bodyStartLine
  let inString = false
  let escaped = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index)
    if (char === '\n') {
      line += 1
      continue
    }
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      continue
    }
    if (char === '{' && text.charAt(index + 1) === '{') {
      const close = text.indexOf('}}', index + 2)
      if (close < 0) break
      for (let cursor = index; cursor < close; cursor += 1) {
        if (text.charAt(cursor) === '\n') line += 1
      }
      index = close + 1
      continue
    }
    if (char === '{' || char === '[') {
      stack.push({ bracket: char, line })
      continue
    }
    if (char === '}' || char === ']') {
      const open = stack.pop()
      if (open === undefined || (open.bracket === '{' ? '}' : ']') !== char) continue
      if (open.line >= line) continue
      const openLine = doc.line(open.line + 1)
      const closeLine = doc.line(line + 1)
      if (!folds.has(open.line) && closeLine.to > openLine.to) {
        folds.set(open.line, { from: openLine.to, to: closeLine.to })
      }
    }
  }
  return folds.get(lineIndex) ?? null
}
