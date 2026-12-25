/**
 * Reject assertions to `unknown` in first-party source: `x as unknown`, `x as unknown as T`,
 * `<unknown>x`, and asserted unions that include `unknown`.
 *
 * An assertion to `unknown` erases the type and forces a second assertion downstream; replace it
 * with a typed value or validation at the boundary. Type annotations (`const x: unknown`) and
 * unknown containers (`unknown[]`, `Record<string, unknown>`) are not assertions and stay legal.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

/** Repository root, used to resolve the default scan roots and to print relative paths. */
const ROOT = resolve(import.meta.dirname, '..')

/** First-party source areas the gate scans, including tests and configuration files. */
const SOURCE_ROOTS = ['apps', 'packages', 'tools', 'scripts'] as const

/** Source extensions the gate scans. */
const SOURCE_EXTENSIONS = /\.(?:[cm]?[jt]s|[jt]sx)$/u

/** Directories that hold build output or dependencies, never first-party source. */
const SKIP_DIRECTORIES = new Set(['node_modules', 'lib', 'dist', 'coverage'])

/** One assertion to `unknown` in first-party source. */
export interface UnknownCastFinding {
  /** Repository-relative path with `/` separators. */
  readonly file: string
  /** 1-based line of the assertion. */
  readonly line: number
}

/**
 * Find assertions to `unknown` in one source text, including angle syntax and unknown members of
 * asserted unions.
 */
export function checkSource(source: string, file: string): UnknownCastFinding[] {
  const scriptKind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind)
  const findings: UnknownCastFinding[] = []
  const report = (node: ts.Node): void => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
    findings.push({ file, line: line + 1 })
  }
  const visit = (node: ts.Node): void => {
    if ((ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) && assertsUnknown(node.type)) {
      report(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return findings
}

/** Whether a type node asserts `unknown`, possibly parenthesized or inside a union. */
function assertsUnknown(type: ts.TypeNode): boolean {
  if (ts.isParenthesizedTypeNode(type)) return assertsUnknown(type.type)
  return type.kind === ts.SyntaxKind.UnknownKeyword
    || (ts.isUnionTypeNode(type) && type.types.some(assertsUnknown))
}

/** Collect every first-party source file under the scan roots. */
function listSources(): string[] {
  const files: string[] = []
  const walk = (directory: string): void => {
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
    console.error(`verify-no-unknown-casts: ${finding.file}:${String(finding.line)} assertion to unknown`)
  }
  console.log(
    `verify-no-unknown-casts: ${String(findings.length)} finding(s) across ${String(files.length)} source file(s).`,
  )
  if (findings.length > 0) {
    console.error('Use a typed value, or validate at the boundary instead of casting to unknown.')
    process.exitCode = 1
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
