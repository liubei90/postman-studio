/**
 * One-time data migration from legacy HTTP-file collections to HTTP-file requests.
 * Schema DDL lives in migrations/0003_http_file_requests.sql; the persistence schema parser
 * accepts only DDL, so the legacy row conversion runs here during application startup.
 */

import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { inTransaction } from './database.js'

const legacyHttpCollectionSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  content: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
})

const INSERT_REQUEST_SQL = `INSERT INTO requests (
  id, collection_id, folder_id, kind, content, name, description, method, url,
  params_json, path_variables_json, headers_json, body_json, auth_json, scripts_json, settings_json,
  sort_order, created_at, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`

/**
 * Convert every legacy HTTP-file collection into a folder collection containing one HTTP-file request.
 * The request reuses the old collection id so persisted HTTP-file tabs keep resolving.
 * @param db - Open database with pending schema migrations already applied.
 */
export function migrateLegacyHttpFileCollections(db: DatabaseSync): void {
  const rows = db.prepare("SELECT id, name, description, content, created_at, updated_at FROM collections WHERE kind = 'http'").all()
  if (rows.length === 0) return
  inTransaction(db, () => {
    const exists = db.prepare('SELECT 1 AS found FROM requests WHERE id = ?')
    const insert = db.prepare(INSERT_REQUEST_SQL)
    const markFolder = db.prepare("UPDATE collections SET kind = 'folder', content = '' WHERE id = ?")
    const linkHistory = db.prepare('UPDATE history SET request_id = ? WHERE request_id IS NULL AND collection_id = ?')
    for (const raw of rows) {
      const row = legacyHttpCollectionSchema.parse(raw)
      if (exists.get(row.id) === undefined) {
        insert.run(
          row.id,
          row.id,
          null,
          'http',
          row.content,
          row.name,
          row.description,
          'GET',
          '',
          '[]',
          '[]',
          '[]',
          '{}',
          '{"type":"inherit","params":{}}',
          '{"preRequest":"","test":""}',
          '{}',
          0,
          row.created_at,
          row.updated_at,
        )
        linkHistory.run(row.id, row.id)
      }
      markFolder.run(row.id)
    }
  })
}
