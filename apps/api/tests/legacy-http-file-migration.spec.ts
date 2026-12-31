import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../src/db/database.js'
import { migrateLegacyHttpFileCollections } from '../src/db/legacy-http-file-migration.js'

describe('legacy HTTP-file collection migration', () => {
  let dir: string | null = null

  afterEach(() => {
    if (dir !== null) rmSync(dir, { recursive: true, force: true })
    dir = null
  })

  it('moves legacy HTTP-file collections into HTTP-file requests and keeps ids stable', () => {
    dir = mkdtempSync(join(tmpdir(), 'postman-studio-legacy-http-'))
    const migrationsDir = join(dir, 'legacy-migrations')
    mkdirSync(migrationsDir)
    copyFileSync('apps/api/migrations/0001_initial.sql', join(migrationsDir, '0001_initial.sql'))
    copyFileSync('apps/api/migrations/0002_http_file_collections.sql', join(migrationsDir, '0002_http_file_collections.sql'))
    const dbPath = join(dir, 'legacy.db')
    const legacy = openDatabase(dbPath, migrationsDir)
    const now = '2026-12-31T00:00:00.000Z'
    legacy.prepare('INSERT INTO workspaces (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run('ws-1', '工作区', '', now, now)
    legacy.prepare("INSERT INTO collections (id, workspace_id, name, description, kind, content, created_at, updated_at) VALUES (?, ?, ?, ?, 'http', ?, ?, ?)").run('legacy-http', 'ws-1', 'legacy.http', '遗留 HTTP 文件', 'GET https://example.test/legacy', now, now)
    legacy.prepare('INSERT INTO history (id, workspace_id, collection_id, name, method, url, sent_at, request_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('history-1', 'ws-1', 'legacy-http', 'legacy', 'GET', 'https://example.test/legacy', now, '{}')
    legacy.close()

    const db = openDatabase(dbPath)
    try {
      migrateLegacyHttpFileCollections(db)
      migrateLegacyHttpFileCollections(db)
      const collection = db.prepare('SELECT kind, content FROM collections WHERE id = ?').get('legacy-http')
      expect(collection).toEqual({ kind: 'folder', content: '' })
      const requests = db.prepare('SELECT id, collection_id, folder_id, kind, content, name FROM requests').all()
      expect(requests).toEqual([{
        id: 'legacy-http',
        collection_id: 'legacy-http',
        folder_id: null,
        kind: 'http',
        content: 'GET https://example.test/legacy',
        name: 'legacy.http',
      }])
      const history = db.prepare('SELECT request_id, collection_id FROM history WHERE id = ?').get('history-1')
      expect(history).toEqual({ request_id: 'legacy-http', collection_id: 'legacy-http' })
    }
    finally {
      db.close()
    }
  })
})
