import { Text } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { findHttpFileFoldRange } from '../src/utils/http-file-fold.js'

function foldAt(lines: string[], lineIndex: number): { from: number; to: number } | null {
  const doc = Text.of(lines)
  const line = doc.line(lineIndex + 1)
  return findHttpFileFoldRange(doc, line.from, line.to)
}

describe('HTTP file folding', () => {
  it('folds script blocks from the # @script line through # @end', () => {
    const lines = [
      '# @script unicom',
      'function getToken() {',
      "  return md5('x')",
      '}',
      '# @end',
      '',
      'GET http://localhost/echo',
    ]
    const doc = Text.of(lines)
    expect(findHttpFileFoldRange(doc, doc.line(1).from, doc.line(1).to)).toEqual({
      from: doc.line(1).to,
      to: doc.line(5).to,
    })
    expect(foldAt(lines, 1)).toBeNull()
    expect(foldAt(lines, 4)).toBeNull()
  })

  it('folds JSON bodies and nested objects while ignoring template placeholders', () => {
    const lines = [
      'POST http://localhost/api',
      'Content-Type: application/json',
      '',
      '{',
      '  "UNI_BSS_HEAD": {{@unicom.getUniBssHead()}},',
      '  "nested": {',
      '    "token": "{{token}}"',
      '  }',
      '}',
    ]
    const doc = Text.of(lines)
    expect(foldAt(lines, 3)).toEqual({ from: doc.line(4).to, to: doc.line(9).to })
    expect(foldAt(lines, 5)).toEqual({ from: doc.line(6).to, to: doc.line(8).to })
    expect(foldAt(lines, 4)).toBeNull()
    expect(foldAt(lines, 7)).toBeNull()
  })

  it('folds plain JSON bodies and skips single-line or non-JSON bodies', () => {
    const lines = [
      'POST http://localhost/api',
      '',
      '{',
      '  "a": 1',
      '}',
      '',
      'POST http://localhost/text',
      '',
      'hello {',
      'world',
      '}',
    ]
    const doc = Text.of(lines)
    expect(foldAt(lines, 2)).toEqual({ from: doc.line(3).to, to: doc.line(5).to })
    expect(foldAt(lines, 8)).toBeNull()
  })
})
