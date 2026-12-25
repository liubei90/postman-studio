/**
 * Reject Markdown prose paragraphs spanning multiple physical lines. The GFM
 * AST distinguishes paragraphs—including those in lists and blockquotes—from
 * multiline structural nodes (tables, code blocks, HTML blocks), so a table row
 * or a fenced block may span lines while a prose paragraph may not. The checker
 * never rewrites; symlinked instruction files are deduped. Frontmatter and
 * custom-container delimiters are masked before parsing.
 */

import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import type { Nodes } from 'mdast'
import { parseMarkdown, visitMarkdown } from './markdown.ts'
import { isArchivedAgentNotePath, uniqueRepoFiles } from './repo-files.ts'

const root = resolve(import.meta.dirname, '..')

/** Files to check: every authored documentation tree and the root instructions. */
const PATTERNS = [
  'README.md',
  '.agents/notes/**/*.md',
  '.agents/skills/**/*.md',
  'docs/**/*.md',
  'packages/**/*.md',
  'AGENTS.md',
]

/**
 * Path segments whose contents are never authored Markdown sources: installed
 * dependencies and generated output.
 */
const EXCLUDED_DIRECTORIES = ['node_modules/', '.git/', 'lib/', 'dist/', 'coverage/']

/** Whether a matched path lies under an excluded directory. */
function isExcludedDirectory(relativePath: string): boolean {
  const normalized = relativePath.replaceAll('\\', '/')
  return EXCLUDED_DIRECTORIES.some(directory => normalized.startsWith(directory))
}

/** A located hard-wrap: a prose paragraph spanning more than one source line. */
interface Violation {
  file: string
  /** 1-based line where the hard-wrapped paragraph starts. */
  line: number
  text: string
}

/**
 * Blank out structural delimiters the parser would otherwise read as prose:
 * a leading `---` frontmatter block and `:::` custom-container fences.
 */
function maskStructuralDelimiters(source: string): string {
  const lines = source.split('\n')
  if (lines[0] === '---') {
    const closing = lines.indexOf('---', 1)
    if (closing !== -1) {
      for (let index = 0; index <= closing; index++) lines[index] = ''
    }
  }
  return lines.map(line => line.trimStart().startsWith(':::') ? '' : line).join('\n')
}

/** Find every hard-wrapped prose paragraph in one Markdown file via its AST. */
/**
 * Blank persistence-change record metadata lines: the record format requires
 * `Schema-Digest:` and `Predecessor:` on adjacent lines, which the Markdown AST
 * would otherwise read as one hard-wrapped prose paragraph.
 */
function maskPersistenceHeader(source: string): string {
  const lines = source.split('\n')
  if ((lines[0] ?? '').startsWith('# 持久化变更：') && (lines[2] ?? '').startsWith('Schema-Digest: ') && (lines[3] ?? '').startsWith('Predecessor: ')) {
    lines[2] = ''
    lines[3] = ''
  }
  return lines.join('\n')
}

function findViolations(absPath: string): Violation[] {
  const file = relative(root, absPath)
  const source = readFileSync(absPath, 'utf8')
  const parsedSource = maskPersistenceHeader(maskStructuralDelimiters(source))
  const tree = parseMarkdown(parsedSource)
  const out: Violation[] = []
  const rawLines = source.split('\n')

  visitMarkdown(tree, (node: Nodes): boolean | void => {
    if (node.type === 'paragraph' && node.position) {
      const { start, end } = node.position
      if (end.line > start.line) {
        const firstLine = rawLines[start.line - 1] ?? ''
        out.push({ file, line: start.line, text: firstLine.trim() })
      }
      // Paragraph children are inline, so no further paragraph can be nested.
      return false
    }
  })
  return out
}

const files = uniqueRepoFiles(
  root,
  PATTERNS,
  repoPath => isArchivedAgentNotePath(repoPath) || isExcludedDirectory(repoPath),
)
const all = files.flatMap(file => findViolations(file.abs))
const checked = files.length

if (all.length === 0) {
  console.log(`verify-md-wrap: ${checked} file(s) checked, no hard-wrapped prose paragraphs.`)
  process.exit(0)
}

console.error('verify-md-wrap: hard-wrapped prose paragraphs found (write one physical line per paragraph):')
for (const v of all) {
  console.error(`  ${v.file}:${v.line}  ${v.text.slice(0, 80)}${v.text.length > 80 ? '…' : ''}`)
}
process.exit(1)
