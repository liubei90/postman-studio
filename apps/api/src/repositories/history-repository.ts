/**
 * Persistence for request history.
 */

import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  brand,
  newId,
  NotFoundError,
  requestDefinitionSchema,
  type HistoryId,
  type HistoryRecord,
  type HistorySummary,
  type WorkspaceId,
} from '@postman-studio/shared'
import { parseJsonValue, stringifyJson } from '../db/json.js'

const historySummaryRowSchema = z.object({
  id: z.string(),
  workspace_id: z.string(),
  request_id: z.string().nullable(),
  collection_id: z.string().nullable(),
  name: z.string(),
  method: z.string(),
  url: z.string(),
  status: z.number().nullable(),
  status_text: z.string(),
  duration_ms: z.number(),
  size_bytes: z.number(),
  error: z.string().nullable(),
  sent_at: z.string(),
})

const historyRecordRowSchema = historySummaryRowSchema.extend({
  request_json: z.string(),
  response_json: z.string().nullable(),
})

const SUMMARY_COLUMNS = 'id, workspace_id, request_id, collection_id, name, method, url, status, status_text, duration_ms, size_bytes, error, sent_at'

/** Repository owning request history rows. */
export class HistoryRepository {
  readonly #db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.#db = db
  }

  /** List recent history summaries for a workspace, newest first. */
  listSummaries(workspaceId: WorkspaceId, limit = 200): HistorySummary[] {
    return this.#db
      .prepare(`SELECT ${SUMMARY_COLUMNS} FROM history WHERE workspace_id = ? ORDER BY sent_at DESC, id DESC LIMIT ?`)
      .all(workspaceId, limit)
      .map(row => this.#mapSummary(historySummaryRowSchema.parse(row)))
  }

  /** Load a complete history record. */
  get(id: HistoryId): HistoryRecord {
    const row = this.#db
      .prepare(`SELECT ${SUMMARY_COLUMNS}, request_json, response_json FROM history WHERE id = ?`)
      .get(id)
    if (row === undefined) throw new NotFoundError('History entry', id)
    const parsed = historyRecordRowSchema.parse(row)
    return {
      ...this.#mapSummary(parsed),
      request: parseJsonValue(parsed.request_json, requestDefinitionSchema, 'history.request_json'),
      response: parsed.response_json === null
        ? null
        : parseJsonValue(parsed.response_json, z.custom<HistoryRecord['response']>(), 'history.response_json'),
    }
  }

  /** Insert a full history record. */
  create(record: HistoryRecord): HistoryRecord {
    this.#db
      .prepare(
        `INSERT INTO history (id, workspace_id, request_id, collection_id, name, method, url, status, status_text, duration_ms, size_bytes, error, sent_at, request_json, response_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.workspaceId,
        record.requestId,
        record.collectionId,
        record.name,
        record.method,
        record.url,
        record.status,
        record.statusText,
        record.durationMs,
        record.sizeBytes,
        record.error,
        record.sentAt,
        stringifyJson(record.request),
        record.response === null ? null : stringifyJson(record.response),
      )
    return record
  }

  /** Delete one history row. */
  delete(id: HistoryId): void {
    this.get(id)
    this.#db.prepare('DELETE FROM history WHERE id = ?').run(id)
  }

  /** Clear all history for a workspace. */
  clear(workspaceId: WorkspaceId): void {
    this.#db.prepare('DELETE FROM history WHERE workspace_id = ?').run(workspaceId)
  }

  /** Trim history beyond a maximum retained count for one workspace. */
  trim(workspaceId: WorkspaceId, keep: number): void {
    this.#db
      .prepare(
        `DELETE FROM history WHERE workspace_id = ? AND id NOT IN (
           SELECT id FROM history WHERE workspace_id = ? ORDER BY sent_at DESC, id DESC LIMIT ?
        )`,
      )
      .run(workspaceId, workspaceId, keep)
  }

  /** Map a summary row. */
  #mapSummary(row: z.infer<typeof historySummaryRowSchema>): HistorySummary {
    return {
      id: brand<string, 'HistoryId'>(row.id),
      workspaceId: brand<string, 'WorkspaceId'>(row.workspace_id),
      requestId: row.request_id === null ? null : brand<string, 'RequestId'>(row.request_id),
      collectionId: row.collection_id === null ? null : brand<string, 'CollectionId'>(row.collection_id),
      name: row.name,
      method: row.method,
      url: row.url,
      status: row.status,
      statusText: row.status_text,
      durationMs: row.duration_ms,
      sizeBytes: row.size_bytes,
      error: row.error,
      sentAt: row.sent_at,
    }
  }
}

/** Factory for a fresh history id. */
export function newHistoryId(): HistoryId {
  return brand<string, 'HistoryId'>(newId())
}
