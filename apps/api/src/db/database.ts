/**
 * SQLite connection bootstrap and forward-only migration runner.
 */

import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DatabaseError } from '../errors.js'

/** Default location of the SQL migration files relative to this module. */
const MIGRATIONS_DIRECTORY = resolve(import.meta.dirname, '../../migrations')

/**
 * Open a SQLite database and apply every pending migration in file-name order.
 * @param dbPath - Filesystem path or ':memory:' for tests.
 * @param migrationsDirectory - Directory holding *.sql migration files.
 * @returns An open connection with foreign keys and WAL enabled where supported.
 */
export function openDatabase(dbPath: string, migrationsDirectory = MIGRATIONS_DIRECTORY): DatabaseSync {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 })
  let db: DatabaseSync
  try {
    db = new DatabaseSync(dbPath)
  }
  catch (error) {
    throw new DatabaseError(`Cannot open SQLite database at ${dbPath}`, { cause: error })
  }
  try {
    db.exec('PRAGMA foreign_keys = ON')
    db.exec('PRAGMA busy_timeout = 5000')
    if (dbPath !== ':memory:') db.exec('PRAGMA journal_mode = WAL')
    runMigrations(db, migrationsDirectory)
    if (dbPath !== ':memory:') restrictDatabaseFiles(dbPath)
  }
  catch (error) {
    db.close()
    if (error instanceof DatabaseError) throw error
    throw new DatabaseError('Cannot initialise SQLite schema', { cause: error })
  }
  return db
}

/** Restrict the SQLite file and its WAL siblings to the owner. */
function restrictDatabaseFiles(dbPath: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${dbPath}${suffix}`
    if (!existsSync(file)) continue
    try {
      chmodSync(file, 0o600)
    }
    catch (_chmodFailed) {
      // A filesystem without POSIX permissions still runs; the database remains readable by the host.
    }
  }
}

/**
 * Apply pending migration files and record them in `_migrations`.
 * @param db - Open SQLite connection.
 * @param migrationsDirectory - Directory holding *.sql migration files.
 */
export function runMigrations(db: DatabaseSync, migrationsDirectory = MIGRATIONS_DIRECTORY): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `)
  const applied = new Set<string>()
  for (const row of db.prepare('SELECT name FROM _migrations').all()) {
    if (typeof row.name === 'string') applied.add(row.name)
  }
  const files = readdirSync(migrationsDirectory)
    .filter(name => name.endsWith('.sql'))
    .sort((left, right) => left.localeCompare(right))
  for (const name of files) {
    if (applied.has(name)) continue
    const sql = readFileSync(join(migrationsDirectory, name), 'utf8')
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(sql)
      db.prepare('INSERT INTO _migrations (name, applied_at) VALUES (?, ?)').run(name, new Date().toISOString())
      db.exec('COMMIT')
    }
    catch (error) {
      db.exec('ROLLBACK')
      throw new DatabaseError(`Migration ${name} failed`, { cause: error })
    }
  }
}

/**
 * Run a synchronous unit of work inside a transaction, rolling back on failure.
 * @param db - Database connection.
 * @param work - Callback performing the writes.
 * @returns The callback result after commit.
 */
export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  }
  catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
