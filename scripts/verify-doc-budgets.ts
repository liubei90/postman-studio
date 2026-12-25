/**
 * Enforce the standing-document budgets (`{ target, ceiling }`) in
 * `scripts/doc-budgets.manifest.json`.
 *
 * Missing files, invalid bounds, `target > ceiling`, over-ceiling documents, and unbudgeted
 * maintained `AGENTS.md` files fail; `--list` reports current usage. The target is the desired
 * upper bound; the ceiling is the hard guardrail. Documents at or below target keep at least 5%
 * ceiling headroom; above target the ceiling stays frozen until relocation or condensation brings
 * the document back under target.
 *
 * The unit count is CJK-aware: every CJK character counts as one unit and every
 * whitespace-delimited non-CJK token counts as one, so a Chinese document and an
 * English document are measured on the same scale.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')

const MANIFEST_PATH = resolve(root, 'scripts/doc-budgets.manifest.json')

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff]/g

/** Directories that hold build output or dependencies, never a maintained AGENTS.md. */
const SKIP_DIRECTORIES = new Set(['node_modules', '.git', 'lib', 'dist', 'coverage'])

/** One document's unit-count target and hard ceiling. */
interface DocBudgetEntry {
  readonly target: number
  readonly ceiling: number
}

/** Count CJK characters plus whitespace-delimited non-CJK tokens. */
function countUnits(text: string): number {
  const cjk = text.match(CJK)?.length ?? 0
  const tokens = text.replace(CJK, ' ').split(/\s+/).filter(Boolean).length
  return cjk + tokens
}

/** Return an object-shaped value, or undefined for every other shape. */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

/** Validate one manifest entry; return an error message, or the parsed entry. */
function parseEntry(value: unknown): DocBudgetEntry | string {
  const record = asRecord(value)
  if (record === undefined) return `entry must be a { target, ceiling } object, got ${JSON.stringify(value)}`
  const { target, ceiling } = record
  if (typeof target !== 'number' || !Number.isInteger(target) || target <= 0) {
    return `target must be a positive integer, got ${JSON.stringify(target)}`
  }
  if (typeof ceiling !== 'number' || !Number.isInteger(ceiling) || ceiling <= 0) {
    return `ceiling must be a positive integer, got ${JSON.stringify(ceiling)}`
  }
  if (target > ceiling) return `target ${target} exceeds ceiling ${ceiling}`
  return { target, ceiling }
}

/** Collect every maintained AGENTS.md (dot directories included, build output and dependencies excluded). */
function discoverAgentsDocs(directory: string, out: string[]): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRECTORIES.has(entry.name)) discoverAgentsDocs(join(directory, entry.name), out)
      continue
    }
    if (entry.isFile() && entry.name === 'AGENTS.md') {
      out.push(relative(root, join(directory, entry.name)).replaceAll('\\', '/'))
    }
  }
}

const manifest = asRecord(JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')))
if (manifest === undefined) {
  console.error('verify-doc-budgets failed:\n\n  scripts/doc-budgets.manifest.json: expected a JSON object')
  process.exit(1)
}

const listOnly = process.argv.includes('--list')
const failures: string[] = []
const rows: string[] = []
let checked = 0

for (const [path, value] of Object.entries(manifest)) {
  const entry = parseEntry(value)
  if (typeof entry === 'string') {
    rows.push(`BAD   ${'—'.padStart(6)} / ${'—'.padEnd(6)} ${path}`)
    failures.push(`${path}: ${entry}`)
    continue
  }
  checked += 1
  const abs = resolve(root, path)
  if (!existsSync(abs)) {
    rows.push(`MISS  ${'—'.padStart(6)} / ${String(entry.ceiling).padEnd(6)} ${path}`)
    failures.push(`${path}: budgeted file does not exist (renamed or deleted? update scripts/doc-budgets.manifest.json in the same change)`)
    continue
  }
  const units = countUnits(readFileSync(abs, 'utf8'))
  rows.push(`${units <= entry.ceiling ? 'ok  ' : 'OVER'}  ${String(units).padStart(6)} / ${String(entry.ceiling).padEnd(6)} ${path}`)
  if (units > entry.ceiling) {
    failures.push(`${path}: ${units} units exceeds the ${entry.ceiling}-unit ceiling — relocate or condense per docs/AGENTS.md (raising the ceiling requires justification in the PR)`)
  }
}

const agentsDocs: string[] = []
discoverAgentsDocs(root, agentsDocs)
for (const doc of agentsDocs) {
  if (!(doc in manifest)) {
    failures.push(`${doc}: maintained AGENTS.md has no entry in scripts/doc-budgets.manifest.json`)
  }
}

if (listOnly) {
  console.log(rows.join('\n'))
  process.exit(0)
}

if (failures.length > 0) {
  console.error('verify-doc-budgets failed:\n')
  for (const failure of failures) console.error(`  ${failure}`)
  console.error('\nSee docs/AGENTS.md for the documentation standard and the relocation-first rule.')
  process.exit(1)
}

console.log(`verify-doc-budgets: ${checked} budgeted docs within ceiling.`)
