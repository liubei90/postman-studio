/**
 * Persistence for the host cookie jar.
 */

import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  brand,
  cookieIdSchema,
  type CookieRecord,
  type CookieId,
  type WorkspaceId,
} from '@postman-studio/shared'
import { NotFoundError } from '@postman-studio/shared'

const cookieRowSchema = z.object({
  id: z.string(),
  workspace_id: z.string(),
  name: z.string(),
  value: z.string(),
  domain: z.string(),
  path: z.string(),
  expires: z.string().nullable(),
  http_only: z.number(),
  secure: z.number(),
  same_site: z.enum(['Strict', 'Lax', 'None']).nullable(),
  host_only: z.number(),
  created_at: z.string(),
  updated_at: z.string(),
})

const COOKIE_COLUMNS = 'id, workspace_id, name, value, domain, path, expires, http_only, secure, same_site, host_only, created_at, updated_at'

/** Repository owning cookie rows. */
export class CookieRepository {
  readonly #db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.#db = db
  }

  /** List cookies for a workspace ordered by domain and name. */
  list(workspaceId: WorkspaceId): CookieRecord[] {
    return this.#db
      .prepare(`SELECT ${COOKIE_COLUMNS} FROM cookies WHERE workspace_id = ? ORDER BY domain, path, name`)
      .all(workspaceId)
      .map(row => this.#map(cookieRowSchema.parse(row)))
  }

  /** Find a cookie by identity (workspace, name, domain, path). */
  findIdentity(workspaceId: WorkspaceId, name: string, domain: string, path: string): CookieRecord | undefined {
    const row = this.#db
      .prepare(`SELECT ${COOKIE_COLUMNS} FROM cookies WHERE workspace_id = ? AND name = ? AND domain = ? AND path = ?`)
      .get(workspaceId, name, domain, path)
    return row === undefined ? undefined : this.#map(cookieRowSchema.parse(row))
  }

  /** Insert or replace the cookie with the same identity. */
  upsert(cookie: CookieRecord): CookieRecord {
    const existing = this.findIdentity(cookie.workspaceId, cookie.name, cookie.domain, cookie.path)
    if (existing !== undefined) {
      const merged: CookieRecord = {
        ...cookie,
        id: existing.id,
        createdAt: existing.createdAt,
      }
      this.#db
        .prepare(
          'UPDATE cookies SET value = ?, expires = ?, http_only = ?, secure = ?, same_site = ?, host_only = ?, updated_at = ? WHERE id = ?',
        )
        .run(
          merged.value,
          merged.expires,
          merged.httpOnly ? 1 : 0,
          merged.secure ? 1 : 0,
          merged.sameSite,
          merged.hostOnly ? 1 : 0,
          merged.updatedAt,
          merged.id,
        )
      return merged
    }
    this.#db
      .prepare(`INSERT INTO cookies (${COOKIE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        cookie.id,
        cookie.workspaceId,
        cookie.name,
        cookie.value,
        cookie.domain,
        cookie.path,
        cookie.expires,
        cookie.httpOnly ? 1 : 0,
        cookie.secure ? 1 : 0,
        cookie.sameSite,
        cookie.hostOnly ? 1 : 0,
        cookie.createdAt,
        cookie.updatedAt,
      )
    return cookie
  }

  /** Delete one cookie by id. */
  delete(id: CookieId): void {
    const row = this.#db.prepare('SELECT id FROM cookies WHERE id = ?').get(id)
    if (row === undefined) throw new NotFoundError('Cookie', id)
    this.#db.prepare('DELETE FROM cookies WHERE id = ?').run(id)
  }

  /** Remove expired cookies for a workspace. */
  purgeExpired(workspaceId: WorkspaceId, nowIso = new Date().toISOString()): void {
    this.#db
      .prepare('DELETE FROM cookies WHERE workspace_id = ? AND expires IS NOT NULL AND expires <= ?')
      .run(workspaceId, nowIso)
  }

  /** Clear all cookies for a workspace. */
  clear(workspaceId: WorkspaceId): void {
    this.#db.prepare('DELETE FROM cookies WHERE workspace_id = ?').run(workspaceId)
  }

  /** Map a row into the public cookie type. */
  #map(row: z.infer<typeof cookieRowSchema>): CookieRecord {
    return {
      id: cookieIdSchema.parse(row.id),
      workspaceId: brand<string, 'WorkspaceId'>(row.workspace_id),
      name: row.name,
      value: row.value,
      domain: row.domain,
      path: row.path,
      expires: row.expires,
      httpOnly: row.http_only === 1,
      secure: row.secure === 1,
      sameSite: row.same_site,
      hostOnly: row.host_only === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }
}
