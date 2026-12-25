/**
 * Unit tests for the no-nested-ternary rule: a conditional expression inside another one's test or
 * branches is nested; code that runs only when called is not.
 */

import { describe, expect, it } from 'vitest'
import { checkSource } from './verify-no-nested-ternary.ts'

describe('checkSource', () => {
  it('accepts a single conditional expression', () => {
    expect(checkSource('const label = enabled ? "on" : "off"\n', 'sample.ts')).toEqual([])
  })

  it('rejects a conditional nested in the true branch', () => {
    const source = `const label = a ? b ? 'x' : 'y' : 'z'
`
    expect(checkSource(source, 'sample.ts')).toEqual([{ file: 'sample.ts', line: 1 }])
  })

  it('rejects a conditional nested in the false branch', () => {
    const source = `const label = a ? 'x' : b ? 'y' : 'z'
`
    expect(checkSource(source, 'sample.ts')).toEqual([{ file: 'sample.ts', line: 1 }])
  })

  it('rejects a conditional nested in the test', () => {
    const source = `const label = (a ? b : c) ? 'x' : 'y'
`
    expect(checkSource(source, 'sample.ts')).toEqual([{ file: 'sample.ts', line: 1 }])
  })

  it('rejects a conditional nested inside a call operand', () => {
    const source = `const label = a ? f(b ? 'x' : 'y') : 'z'
`
    expect(checkSource(source, 'sample.ts')).toEqual([{ file: 'sample.ts', line: 1 }])
  })

  it('accepts a conditional inside an arrow body', () => {
    const source = `const label = a ? (() => (b ? 'x' : 'y')) : 'z'
`
    expect(checkSource(source, 'sample.ts')).toEqual([])
  })

  it('accepts a conditional inside a class body', () => {
    const source = `const label = a ? class { field = b ? 'x' : 'y' } : 'z'
`
    expect(checkSource(source, 'sample.ts')).toEqual([])
  })

  it('reports each nested level once', () => {
    const source = `const label = a ? b ? c ? 'x' : 'y' : 'z' : 'w'
`
    expect(checkSource(source, 'sample.ts')).toEqual([
      { file: 'sample.ts', line: 1 },
      { file: 'sample.ts', line: 1 },
    ])
  })
})
