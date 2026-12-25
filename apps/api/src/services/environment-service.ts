/**
 * Environment and Globals variable operations.
 */

import {
  BadRequestError,
  newId,
  type Environment,
  type EnvironmentCreateInput,
  type EnvironmentId,
  type EnvironmentUpdateInput,
  type WorkspaceId,
  brand,
} from '@postman-studio/shared'
import type { EnvironmentRepository } from '../repositories/environment-repository.js'
import type { WorkspaceRepository } from '../repositories/workspace-repository.js'

/** Application service coordinating environment writes and active-environment cleanup. */
export class EnvironmentService {
  readonly #environments: EnvironmentRepository
  readonly #workspaces: WorkspaceRepository

  constructor(environments: EnvironmentRepository, workspaces: WorkspaceRepository) {
    this.#environments = environments
    this.#workspaces = workspaces
  }

  /** List environments plus Globals for a workspace. */
  list(workspaceId: WorkspaceId): Environment[] {
    this.#workspaces.get(workspaceId)
    this.#environments.ensureGlobal(workspaceId)
    return this.#environments.list(workspaceId)
  }

  /** Load one environment. */
  get(id: EnvironmentId): Environment {
    return this.#environments.get(id)
  }

  /** Create an environment. */
  create(input: EnvironmentCreateInput): Environment {
    this.#workspaces.get(input.workspaceId)
    const now = new Date().toISOString()
    return this.#environments.create({
      id: brand<string, 'EnvironmentId'>(newId()),
      workspaceId: input.workspaceId,
      kind: 'environment',
      name: input.name,
      variables: input.variables,
      sortOrder: this.#environments.nextSortOrder(input.workspaceId),
      createdAt: now,
      updatedAt: now,
    })
  }

  /** Update environment name and variables. */
  update(id: EnvironmentId, input: EnvironmentUpdateInput): Environment {
    const current = this.#environments.get(id)
    const next: Environment = {
      ...current,
      name: current.kind === 'global' ? current.name : (input.name ?? current.name),
      variables: input.variables ?? current.variables,
      updatedAt: new Date().toISOString(),
    }
    return this.#environments.update(next)
  }

  /** Delete an environment and clear it as the active environment when needed. */
  delete(id: EnvironmentId): void {
    const current = this.#environments.get(id)
    if (current.kind === 'global') throw new BadRequestError('Globals cannot be deleted')
    this.#environments.delete(id)
    const ui = this.#workspaces.getUiState(current.workspaceId)
    if (ui.activeEnvironmentId === id) {
      this.#workspaces.saveUiState(current.workspaceId, { ...ui, activeEnvironmentId: null })
    }
  }

  /** Duplicate an environment with fresh variable row ids. */
  duplicate(id: EnvironmentId): Environment {
    const source = this.#environments.get(id)
    if (source.kind === 'global') throw new BadRequestError('Globals cannot be duplicated')
    const now = new Date().toISOString()
    return this.#environments.create({
      ...source,
      id: brand<string, 'EnvironmentId'>(newId()),
      name: `${source.name} Copy`,
      variables: source.variables.map(variable => ({ ...variable, id: newId() })),
      sortOrder: this.#environments.nextSortOrder(source.workspaceId),
      createdAt: now,
      updatedAt: now,
    })
  }
}
