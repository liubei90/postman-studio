/**
 * Persistence for workspaces, application settings and per-workspace UI state.
 */

import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  appSettingsSchema,
  defaultUiState,
  newId,
  createDefaultSettings,
  workspaceUiStateSchema,
  type AppSettings,
  type SettingsUpdateInput,
  type Workspace,
  type WorkspaceCreateInput,
  type WorkspaceId,
  type WorkspaceUpdateInput,
  type WorkspaceUiState,
  brand,
  InternalError,
  NotFoundError,
} from '@postman-studio/shared'
import { parseJsonValue, stringifyJson } from '../db/json.js'
import { inTransaction } from '../db/database.js'

const workspaceRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
})

const workspaceStateRowSchema = z.object({ state_json: z.string() })
const settingRowSchema = z.object({ value_json: z.string() })

/** Repository owning workspace rows, settings rows and workspace UI state rows. */
export class WorkspaceRepository {
  readonly #db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.#db = db
  }

  /** List all local workspaces in creation order. */
  list(): Workspace[] {
    return this.#db
      .prepare('SELECT id, name, description, created_at, updated_at FROM workspaces ORDER BY created_at, id')
      .all()
      .map(row => this.#mapWorkspace(workspaceRowSchema.parse(row)))
  }

  /**
   * Load one workspace.
   * @throws NotFoundError when the id does not exist.
   */
  get(id: WorkspaceId): Workspace {
    const row = this.#db
      .prepare('SELECT id, name, description, created_at, updated_at FROM workspaces WHERE id = ?')
      .get(id)
    if (row === undefined) throw new NotFoundError('Workspace', id)
    return this.#mapWorkspace(workspaceRowSchema.parse(row))
  }

  /** Return the first workspace or create a default one. */
  ensureDefault(): Workspace {
    const existing = this.list()[0]
    if (existing !== undefined) return existing
    return this.create({ name: 'My Workspace', description: '' })
  }

  /** Create a workspace. */
  create(input: WorkspaceCreateInput): Workspace {
    const now = new Date().toISOString()
    const row: Workspace = {
      id: brand<string, 'WorkspaceId'>(newId()),
      name: input.name,
      description: input.description,
      createdAt: now,
      updatedAt: now,
    }
    this.#db
      .prepare('INSERT INTO workspaces (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(row.id, row.name, row.description, row.createdAt, row.updatedAt)
    return row
  }

  /** Update workspace metadata. */
  update(id: WorkspaceId, input: WorkspaceUpdateInput): Workspace {
    const current = this.get(id)
    const next: Workspace = {
      ...current,
      name: input.name ?? current.name,
      description: input.description ?? current.description,
      updatedAt: new Date().toISOString(),
    }
    this.#db
      .prepare('UPDATE workspaces SET name = ?, description = ?, updated_at = ? WHERE id = ?')
      .run(next.name, next.description, next.updatedAt, id)
    return next
  }

  /**
   * Delete a workspace and every row scoped to it.
   * @param id - Workspace to remove; callers enforce that another workspace remains.
   */
  delete(id: WorkspaceId): void {
    this.get(id)
    inTransaction(this.#db, () => {
      this.#db.prepare('DELETE FROM history WHERE workspace_id = ?').run(id)
      this.#db.prepare('DELETE FROM cookies WHERE workspace_id = ?').run(id)
      this.#db.prepare('DELETE FROM environments WHERE workspace_id = ?').run(id)
      this.#db.prepare('DELETE FROM workspace_ui_state WHERE workspace_id = ?').run(id)
      const collectionIds = this.#db.prepare('SELECT id FROM collections WHERE workspace_id = ?').all(id)
      for (const row of collectionIds) {
        const collectionId = z.object({ id: z.string() }).parse(row).id
        this.#db.prepare('DELETE FROM requests WHERE collection_id = ?').run(collectionId)
        this.#db.prepare('UPDATE folders SET parent_folder_id = NULL WHERE collection_id = ?').run(collectionId)
        this.#db.prepare('DELETE FROM folders WHERE collection_id = ?').run(collectionId)
        this.#db.prepare('DELETE FROM collections WHERE id = ?').run(collectionId)
      }
      this.#db.prepare('DELETE FROM workspaces WHERE id = ?').run(id)
    })
  }

  /** Load host settings, creating defaults when the row is absent. */
  getSettings(): AppSettings {
    const row = this.#db.prepare('SELECT value_json FROM settings WHERE key = ?').get('settings')
    if (row === undefined) return createDefaultSettings()
    const text = settingRowSchema.parse(row).value_json
    return parseJsonValue(text, appSettingsSchema, 'settings.value_json')
  }

  /** Merge a settings patch and persist the full validated document. */
  updateSettings(patch: SettingsUpdateInput): AppSettings {
    const current = this.getSettings()
    const mergedRaw: Record<string, unknown> = { ...current }
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) mergedRaw[key] = value
    }
    const next = appSettingsSchema.parse(mergedRaw)
    this.#db
      .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
      .run('settings', stringifyJson(next))
    return next
  }

  /** Read the active workspace id, picking the first workspace when unset or stale. */
  getActiveWorkspaceId(): WorkspaceId {
    const row = this.#db.prepare('SELECT value_json FROM settings WHERE key = ?').get('activeWorkspaceId')
    if (row !== undefined) {
      const text = parseJsonValue(settingRowSchema.parse(row).value_json, z.string(), 'settings.activeWorkspaceId')
      const exists = this.#db.prepare('SELECT 1 AS found FROM workspaces WHERE id = ?').get(text)
      if (exists !== undefined) return brand<string, 'WorkspaceId'>(text)
    }
    const fallback = this.ensureDefault()
    this.setActiveWorkspaceId(fallback.id)
    return fallback.id
  }

  /** Persist the active workspace id. */
  setActiveWorkspaceId(id: WorkspaceId): void {
    this.get(id)
    this.#db
      .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
      .run('activeWorkspaceId', stringifyJson(id))
  }

  /** Read saved UI state for a workspace, or a fresh default state. */
  getUiState(workspaceId: WorkspaceId): WorkspaceUiState {
    const row = this.#db
      .prepare('SELECT state_json FROM workspace_ui_state WHERE workspace_id = ?')
      .get(workspaceId)
    if (row === undefined) return defaultUiState()
    const text = workspaceStateRowSchema.parse(row).state_json
    return parseJsonValue(text, workspaceUiStateSchema, 'workspace_ui_state.state_json')
  }

  /** Persist the full UI state document for a workspace. */
  saveUiState(workspaceId: WorkspaceId, state: WorkspaceUiState): WorkspaceUiState {
    this.get(workspaceId)
    const validated = workspaceUiStateSchema.parse(state)
    this.#db
      .prepare(
        `INSERT INTO workspace_ui_state (workspace_id, state_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(workspace_id) DO UPDATE SET state_json = excluded.state_json, updated_at = excluded.updated_at`,
      )
      .run(workspaceId, stringifyJson(validated), new Date().toISOString())
    return validated
  }

  /** Map a database row into the public workspace type. */
  #mapWorkspace(row: z.infer<typeof workspaceRowSchema>): Workspace {
    return {
      id: brand<string, 'WorkspaceId'>(row.id),
      name: row.name,
      description: row.description,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }
}

/** Guard against interpreting an empty JSON value as a workspace id. */
export function assertWorkspaceId(value: string): WorkspaceId {
  if (value.trim() === '') throw new InternalError('Workspace id must not be empty')
  return brand<string, 'WorkspaceId'>(value)
}
