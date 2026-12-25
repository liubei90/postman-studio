/**
 * Workspace lifecycle operations.
 */

import {
  BadRequestError,
  defaultUiState,
  newId,
  type EnvironmentId,
  type Workspace,
  type WorkspaceCreateInput,
  type WorkspaceId,
  type WorkspaceUpdateInput,
  brand,
} from '@postman-studio/shared'
import type { EnvironmentRepository } from '../repositories/environment-repository.js'
import type { WorkspaceRepository } from '../repositories/workspace-repository.js'

/** Application service coordinating workspace creation, switching and deletion. */
export class WorkspaceService {
  readonly #workspaces: WorkspaceRepository
  readonly #environments: EnvironmentRepository

  constructor(workspaces: WorkspaceRepository, environments: EnvironmentRepository) {
    this.#workspaces = workspaces
    this.#environments = environments
  }

  /** List local workspaces. */
  list(): Workspace[] {
    return this.#workspaces.list()
  }

  /** Return the active workspace id, creating defaults when the database is new. */
  activeId(): WorkspaceId {
    const id = this.#workspaces.getActiveWorkspaceId()
    this.#environments.ensureGlobal(id)
    return id
  }

  /** Create a workspace with a Globals row and fresh UI state. */
  create(input: WorkspaceCreateInput): Workspace {
    const workspace = this.#workspaces.create(input)
    this.#environments.ensureGlobal(workspace.id)
    this.#workspaces.saveUiState(workspace.id, defaultUiState())
    return workspace
  }

  /** Rename or describe a workspace. */
  update(id: WorkspaceId, input: WorkspaceUpdateInput): Workspace {
    return this.#workspaces.update(id, input)
  }

  /** Delete a workspace; at least one workspace must remain. */
  delete(id: WorkspaceId): void {
    const all = this.#workspaces.list()
    if (all.length <= 1) throw new BadRequestError('Cannot delete the last workspace')
    const wasActive = this.#workspaces.getActiveWorkspaceId() === id
    this.#workspaces.delete(id)
    if (wasActive) {
      const next = this.#workspaces.list()[0]
      if (next !== undefined) this.#workspaces.setActiveWorkspaceId(next.id)
    }
  }

  /** Mark a workspace as active. */
  activate(id: WorkspaceId): Workspace {
    const workspace = this.#workspaces.get(id)
    this.#workspaces.setActiveWorkspaceId(id)
    return workspace
  }

  /** Read a workspace's saved UI state. */
  uiState(id: WorkspaceId) {
    this.#workspaces.get(id)
    return this.#workspaces.getUiState(id)
  }

  /** Save a workspace's UI state. */
  saveUiState(id: WorkspaceId, state: Parameters<WorkspaceRepository['saveUiState']>[1]) {
    return this.#workspaces.saveUiState(id, state)
  }

  /** Load application settings. */
  settings() {
    return this.#workspaces.getSettings()
  }

  /** Update application settings. */
  updateSettings(patch: Parameters<WorkspaceRepository['updateSettings']>[0]) {
    return this.#workspaces.updateSettings(patch)
  }

  /** Brand a workspace id for internal callers. */
  brandId(value: string): WorkspaceId {
    return brand<string, 'WorkspaceId'>(value)
  }

  /** Generate a fresh environment id. */
  newEnvironmentId(): EnvironmentId {
    return brand<string, 'EnvironmentId'>(newId())
  }
}
