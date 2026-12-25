/**
 * Reject a conditional expression nested inside another conditional expression's test or branches.
 *
 * A nested ternary hides a second decision inside a value: the reader must work out which test owns
 * which value, and a chain such as `a ? x : b ? y : z` reads as a case list whose last case covers
 * every remaining value. A conditional inside a function body, a class property initializer, or a
 * static block runs when it is called or constructed, so it is not another nesting level. Operands
 * that compute beyond a literal-level form are a review judgment, not a finding of this gate.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

/** Repository root, used to resolve the default scan roots and to print relative paths. */
const ROOT = resolve(import.meta.dirname, '..')

/** Source areas the gate scans; a narrowed scan cannot pass silently. */
const SOURCE_ROOTS = ['apps', 'packages', 'tools', 'scripts'] as const

/** Source extensions the gate scans, including tests and configuration files. */
const SOURCE_EXTENSIONS = /\.(?:[cm]?[jt]s|[jt]sx)$/u

/** Directories that hold build output or dependencies, never first-party source. */
const SKIP_DIRECTORIES = new Set(['node_modules', 'lib', 'dist', 'coverage'])

/** One conditional expression nested inside another. */
export interface NestedTernaryFinding {
  /** Repository-relative path with `/` separators. */
  readonly file: string
  /** 1-based line of the nested conditional expression. */
  readonly line: number
}

/** Return the conditional expressions nested in another one's test or branches. */
export function checkSource(source: string, file: string): NestedTernaryFinding[] {
  const scriptKind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind)
  const findings: NestedTernaryFinding[] = []
  const seen = new Set<number>()
  const visit = (node: ts.Node): void => {
    if (ts.isConditionalExpression(node)) {
      for (const operand of [node.condition, node.whenTrue, node.whenFalse]) {
        const nested = findConditional(operand)
        if (nested !== undefined && !seen.has(nested.pos)) {
          seen.add(nested.pos)
          findings.push({
            file,
            line: sourceFile.getLineAndCharacterOfPosition(nested.getStart(sourceFile)).line + 1,
          })
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return findings.sort((left, right) => left.line - right.line)
}

/** Find a conditional expression in an operand, stopping at code that runs only when called. */
function findConditional(node: ts.Node): ts.ConditionalExpression | undefined {
  if (ts.isConditionalExpression(node)) return node
  if (ts.isFunctionLike(node) || ts.isClassLike(node)) return undefined
  let found: ts.ConditionalExpression | undefined
  node.forEachChild((child) => {
    if (found !== undefined) return
    found = findConditional(child)
  })
  return found
}

/** Collect every first-party source file under the scan roots. */
function listSources(): string[] {
  const files: string[] = []
  const walk = (directory: string): void => {
    let entries: string[]
    try {
      entries = readdirSync(directory)
    } catch {
      return
    }
    for (const entry of entries) {
      if (SKIP_DIRECTORIES.has(entry)) continue
      const absolute = join(directory, entry)
      if (ts.sys.directoryExists(absolute)) {
        walk(absolute)
        continue
      }
      if (SOURCE_EXTENSIONS.test(entry)) files.push(absolute)
    }
  }
  for (const area of SOURCE_ROOTS) walk(join(ROOT, area))
  return files.sort()
}

function main(): void {
  const files = listSources()
  const findings = files.flatMap(file =>
    checkSource(readFileSync(file, 'utf8'), relative(ROOT, file).replaceAll('\\', '/')),
  )
  for (const finding of findings) {
    console.error(`verify-no-nested-ternary: ${finding.file}:${String(finding.line)} nested conditional expression`)
  }
  console.log(
    `verify-no-nested-ternary: ${String(findings.length)} finding(s) across ${String(files.length)} source file(s).`,
  )
  if (findings.length > 0) {
    console.error('Use an if/switch sequence or a typed lookup table instead of a nested ternary.')
    process.exitCode = 1
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
