/**
 * Persistence for environments and the reserved Globals row.
 */

import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  brand,
  newId,
  NotFoundError,
  variableRowSchema,
  type Environment,
  type EnvironmentId,
  type VariableRow,
  type WorkspaceId,
} from '@postman-studio/shared'
import { parseJsonValue, stringifyJson } from '../db/json.js'

const environmentRowSchema = z.object({
  id: z.string(),
  workspace_id: z.string(),
  kind: z.enum(['environment', 'global']),
  name: z.string(),
  variables_json: z.string(),
  sort_order: z.number(),
  created_at: z.string(),
  updated_at: z.string(),
})

const maxOrderRowSchema = z.object({ max_order: z.number().nullable() })
const ENVIRONMENT_COLUMNS = 'id, workspace_id, kind, name, variables_json, sort_order, created_at, updated_at'

/** Repository owning environment rows. */
export class EnvironmentRepository {
  readonly #db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.#db = db
  }

  /** List environments and Globals for a workspace. */
  list(workspaceId: WorkspaceId): Environment[] {
    return this.#db
      .prepare(`SELECT ${ENVIRONMENT_COLUMNS} FROM environments WHERE workspace_id = ? ORDER BY sort_order, created_at, id`)
      .all(workspaceId)
      .map(row => this.#map(environmentRowSchema.parse(row)))
  }

  /** Load one environment by id. */
  get(id: EnvironmentId): Environment {
    const row = this.#db.prepare(`SELECT ${ENVIRONMENT_COLUMNS} FROM environments WHERE id = ?`).get(id)
    if (row === undefined) throw new NotFoundError('Environment', id)
    return this.#map(environmentRowSchema.parse(row))
  }

  /** Insert an environment row. */
  create(environment: Environment): Environment {
    this.#db
      .prepare(`INSERT INTO environments (${ENVIRONMENT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        environment.id,
        environment.workspaceId,
        environment.kind,
        environment.name,
        stringifyJson(environment.variables),
        environment.sortOrder,
        environment.createdAt,
        environment.updatedAt,
      )
    return environment
  }

  /** Replace mutable environment fields. */
  update(environment: Environment): Environment {
    this.#db
      .prepare(
        'UPDATE environments SET name = ?, variables_json = ?, sort_order = ?, updated_at = ? WHERE id = ?',
      )
      .run(environment.name, stringifyJson(environment.variables), environment.sortOrder, environment.updatedAt, environment.id)
    return environment
  }

  /** Delete an environment row. */
  delete(id: EnvironmentId): void {
    this.get(id)
    this.#db.prepare('DELETE FROM environments WHERE id = ?').run(id)
  }

  /** Compute the next environment sort order in a workspace. */
  nextSortOrder(workspaceId: WorkspaceId): number {
    const row = this.#db
      .prepare('SELECT MAX(sort_order) AS max_order FROM environments WHERE workspace_id = ?')
      .get(workspaceId)
    const parsed = maxOrderRowSchema.parse(row)
    return parsed.max_order === null ? 0 : parsed.max_order + 1
  }

  /** Ensure the workspace has exactly one Globals row and return it. */
  ensureGlobal(workspaceId: WorkspaceId): Environment {
    const existing = this.#db
      .prepare(`SELECT ${ENVIRONMENT_COLUMNS} FROM environments WHERE workspace_id = ? AND kind = 'global' LIMIT 1`)
      .get(workspaceId)
    if (existing !== undefined) return this.#map(environmentRowSchema.parse(existing))
    const now = new Date().toISOString()
    return this.create({
      id: brand<string, 'EnvironmentId'>(newId()),
      workspaceId,
      kind: 'global',
      name: 'Globals',
      variables: [],
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    })
  }

  /** Map a row into the public environment type. */
  #map(row: z.infer<typeof environmentRowSchema>): Environment {
    return {
      id: brand<string, 'EnvironmentId'>(row.id),
      workspaceId: brand<string, 'WorkspaceId'>(row.workspace_id),
      kind: row.kind,
      name: row.name,
      variables: parseJsonValue<VariableRow[]>(row.variables_json, z.array(variableRowSchema), 'environments.variables_json'),
      sortOrder: row.sort_order,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }
}
