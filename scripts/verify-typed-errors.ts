/**
 * Require typed failures in product source: reject direct uses of built-in `Error` constructors in
 * `apps/*\/src` and the shared contract package's `src`.
 *
 * A product failure crosses an application boundary with a stable machine code, so it is raised as
 * an `AppError` subclass from `@postman-studio/shared`, not as a bare `Error`. A deliberate use of a
 * built-in constructor, such as the typed-error base itself, marks its line with
 * `plain-error: <reason>`. Tests, scripts, development tooling, and tooling libraries may use
 * plain errors; adding a product package adds its source root here.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

/** Repository root, used to resolve the default scan roots and to print relative paths. */
const ROOT = resolve(import.meta.dirname, '..')

/** Product areas the gate scans: the apps plus the shared contract package. */
const SOURCE_ROOTS = ['apps', 'packages/shared'] as const

/** Source extensions the gate scans. */
const SOURCE_EXTENSIONS = /\.(?:[cm]?[jt]s|[jt]sx)$/u

/** Directories that hold build output or dependencies, never first-party source. */
const SKIP_DIRECTORIES = new Set(['node_modules', 'lib', 'dist', 'coverage'])

/** Built-in constructor names that never carry a machine code. */
const BUILTINS = new Set([
  'Error',
  'AggregateError',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
])

/** One direct use of a built-in error constructor. */
export interface TypedErrorFinding {
  /** Repository-relative path with `/` separators. */
  readonly file: string
  /** 1-based line of the constructor use. */
  readonly line: number
  /** Built-in constructor name. */
  readonly builtin: string
}

/** Return the built-in error constructor uses in one product source text. */
export function checkSource(source: string, file: string): TypedErrorFinding[] {
  const scriptKind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind)
  const lines = source.split('\n')
  const findings: TypedErrorFinding[] = []
  const report = (node: ts.Node, builtin: string): void => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
    if ((lines[line] ?? '').includes('plain-error:')) return
    findings.push({ file, line: line + 1, builtin })
  }
  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && BUILTINS.has(node.expression.text)) {
      report(node, node.expression.text)
    }
    else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && BUILTINS.has(node.expression.text)) {
      report(node, node.expression.text)
    }
    else if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      for (const clause of node.heritageClauses ?? []) {
        if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue
        for (const type of clause.types) {
          if (ts.isIdentifier(type.expression) && BUILTINS.has(type.expression.text)) {
            report(node, type.expression.text)
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return findings
}

/** Collect every product source file under `src` directories of the scan roots. */
function listSources(): string[] {
  const files: string[] = []
  const walk = (directory: string, inSource: boolean): void => {
    let entries: string[]
    try {
      entries = readdirSync(directory)
    }
    catch {
      return
    }
    for (const entry of entries) {
      if (SKIP_DIRECTORIES.has(entry)) continue
      const absolute = join(directory, entry)
      if (ts.sys.directoryExists(absolute)) {
        walk(absolute, inSource || entry === 'src')
        continue
      }
      if (inSource && SOURCE_EXTENSIONS.test(entry)) files.push(absolute)
    }
  }
  for (const area of SOURCE_ROOTS) walk(join(ROOT, area), false)
  return files.sort()
}

function main(): void {
  const files = listSources()
  const findings = files.flatMap(file =>
    checkSource(readFileSync(file, 'utf8'), relative(ROOT, file).replaceAll('\\', '/')),
  )
  for (const finding of findings) {
    console.error(
      `verify-typed-errors: ${finding.file}:${String(finding.line)} built-in ${finding.builtin} constructor`,
    )
  }
  console.log(
    `verify-typed-errors: ${String(findings.length)} finding(s) across ${String(files.length)} product source file(s).`,
  )
  if (findings.length > 0) {
    console.error('Raise an AppError subclass with a stable code, or mark the line with plain-error: <reason>.')
    process.exitCode = 1
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
