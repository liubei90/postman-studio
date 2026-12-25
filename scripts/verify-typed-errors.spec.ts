/**
 * Unit tests for the typed-error rule: product source raises `AppError` subclasses, and a
 * deliberate built-in use is excused by a `plain-error:` marker on its line.
 */

import { describe, expect, it } from 'vitest'
import { checkSource } from './verify-typed-errors.ts'

describe('checkSource', () => {
  it('accepts an AppError subclass and construction', () => {
    const source = `import { AppError } from '@postman-studio/shared'

class UserNotFoundError extends AppError {}

throw new UserNotFoundError('USER_NOT_FOUND', 'user 42 not found')
`
    expect(checkSource(source, 'sample.ts')).toEqual([])
  })

  it('rejects a bare new Error', () => {
    const source = `export function fail(): never {
  throw new Error('boom')
}
`
    expect(checkSource(source, 'sample.ts')).toEqual([{ file: 'sample.ts', line: 2, builtin: 'Error' }])
  })

  it('rejects a built-in subclass', () => {
    const source = `export class Bad extends TypeError {}
`
    expect(checkSource(source, 'sample.ts')).toEqual([{ file: 'sample.ts', line: 1, builtin: 'TypeError' }])
  })

  it('rejects a built-in call without new', () => {
    const source = `const failure = Error('boom')
`
    expect(checkSource(source, 'sample.ts')).toEqual([{ file: 'sample.ts', line: 1, builtin: 'Error' }])
  })

  it('accepts a line marked with plain-error', () => {
    const source = `export class AppError extends Error { // plain-error: the typed-error base
}
`
    expect(checkSource(source, 'sample.ts')).toEqual([])
  })

  it('does not excuse another line', () => {
    const source = `// plain-error: not on the offending line
throw new Error('boom')
`
    expect(checkSource(source, 'sample.ts')).toEqual([{ file: 'sample.ts', line: 2, builtin: 'Error' }])
  })
})
