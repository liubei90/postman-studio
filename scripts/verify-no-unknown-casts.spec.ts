/**
 * Unit tests for the no-unknown-cast rule: assertions to unknown are rejected, while annotations
 * and unknown containers stay legal.
 */

import { describe, expect, it } from 'vitest'
import { checkSource } from './verify-no-unknown-casts.ts'

describe('checkSource', () => {
  it('rejects a direct assertion to unknown', () => {
    expect(checkSource('const value = input as unknown\n', 'sample.ts')).toEqual([
      { file: 'sample.ts', line: 1 },
    ])
  })

  it('rejects an assertion to unknown followed by another assertion', () => {
    expect(checkSource('const value = input as unknown as string\n', 'sample.ts')).toEqual([
      { file: 'sample.ts', line: 1 },
    ])
  })

  it('rejects angle-bracket syntax', () => {
    expect(checkSource('const value = <unknown>input\n', 'sample.ts')).toEqual([
      { file: 'sample.ts', line: 1 },
    ])
  })

  it('rejects a union that includes unknown', () => {
    expect(checkSource('const value = input as unknown | string\n', 'sample.ts')).toEqual([
      { file: 'sample.ts', line: 1 },
    ])
  })

  it('accepts a type annotation', () => {
    expect(checkSource('const value: unknown = input\n', 'sample.ts')).toEqual([])
  })

  it('accepts an unknown container', () => {
    expect(checkSource('const value = input as unknown[]\nconst record = input as Record<string, unknown>\n', 'sample.ts')).toEqual([])
  })

  it('accepts a cast to a concrete type', () => {
    expect(checkSource('const value = input as string\n', 'sample.ts')).toEqual([])
  })
})
