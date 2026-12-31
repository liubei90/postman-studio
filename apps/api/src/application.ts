/**
 * Application composition root: opens SQLite, constructs repositories and services, and exposes the
 * snapshot used by the client.
 */

import type { DatabaseSync } from 'node:sqlite'
import {
  brand,
  type AppSettings,
  type AppSnapshot,
  type Collection,
  type Environment,
  type Folder,
  type HistoryRecord,
  type HistorySummary,
  type Workspace,
  type WorkspaceUiState,
} from '@postman-studio/shared'
import type { HostConfig } from './config.js'
import { openDatabase } from './db/database.js'
import { migrateLegacyHttpFileCollections } from './db/legacy-http-file-migration.js'
import { CollectionRepository } from './repositories/collection-repository.js'
import { CookieRepository } from './repositories/cookie-repository.js'
import { EnvironmentRepository } from './repositories/environment-repository.js'
import { HistoryRepository } from './repositories/history-repository.js'
import { WorkspaceRepository } from './repositories/workspace-repository.js'
import { AcpService } from './services/acp-service.js'
import { CodegenService } from './services/codegen-service.js'
import { CollectionService } from './services/collection-service.js'
import { EnvironmentService } from './services/environment-service.js'
import { HttpService } from './services/http-service.js'
import { HttpFileService } from './services/http-file-service.js'
import { McpService } from './services/mcp-service.js'
import { RunnerService } from './services/runner-service.js'
import { TransferService } from './services/transfer-service.js'
import { WorkspaceService } from './services/workspace-service.js'

/** Repositories owned by one application instance. */
export interface AppRepositories {
  workspaces: WorkspaceRepository
  collections: CollectionRepository
  environments: EnvironmentRepository
  history: HistoryRepository
  cookies: CookieRepository
}

/** Services owned by one application instance. */
export interface AppServices {
  workspaces: WorkspaceService
  collections: CollectionService
  environments: EnvironmentService
  http: HttpService
  httpFiles: HttpFileService
  transfer: TransferService
  codegen: CodegenService
  runner: RunnerService
  mcp: McpService
  acp: AcpService
}

/** One host application instance. */
export interface Application {
  config: HostConfig
  db: DatabaseSync
  repos: AppRepositories
  services: AppServices
  snapshot(): AppSnapshot
  history(id: string): HistoryRecord
  close(): Promise<void>
}

/**
 * Open persistence and wire all host services.
 * @param config - Validated host configuration.
 * @returns The application instance.
 */
export function createApplication(config: HostConfig): Application {
  const db = openDatabase(config.dbPath)
  migrateLegacyHttpFileCollections(db)
  const repos: AppRepositories = {
    workspaces: new WorkspaceRepository(db),
    collections: new CollectionRepository(db),
    environments: new EnvironmentRepository(db),
    history: new HistoryRepository(db),
    cookies: new CookieRepository(db),
  }
  const workspaceService = new WorkspaceService(repos.workspaces, repos.environments)
  const collectionService = new CollectionService(repos.collections, repos.workspaces, db)
  const environmentService = new EnvironmentService(repos.environments, repos.workspaces)
  const httpService = new HttpService({
    config,
    workspaces: repos.workspaces,
    collections: repos.collections,
    environments: repos.environments,
    history: repos.history,
    cookies: repos.cookies,
  })
  const httpFileService = new HttpFileService(repos.collections, httpService, config)
  const transferService = new TransferService(collectionService, repos.collections, environmentService, repos.environments)
  const codegenService = new CodegenService(httpService)
  const runnerService = new RunnerService(repos.collections, httpService)
  const mcpService = new McpService({
    config,
    workspaces: repos.workspaces,
    collections: repos.collections,
    environments: repos.environments,
    history: repos.history,
    cookies: repos.cookies,
    collectionService,
    environmentService,
    workspaceService,
    httpService,
    httpFileService,
    runnerService,
    transferService,
    codegenService,
  })
  const acpService = new AcpService({ config, workspaces: repos.workspaces, mcp: mcpService })
  const services: AppServices = {
    workspaces: workspaceService,
    collections: collectionService,
    environments: environmentService,
    http: httpService,
    httpFiles: httpFileService,
    transfer: transferService,
    codegen: codegenService,
    runner: runnerService,
    mcp: mcpService,
    acp: acpService,
  }
  // Ensure the default workspace and its Globals row exist before serving.
  workspaceService.activeId()
  let closePromise: Promise<void> | null = null
  const application: Application = {
    config,
    db,
    repos,
    services,
    snapshot(): AppSnapshot {
      return buildSnapshot(application)
    },
    history(id: string): HistoryRecord {
      return repos.history.get(brand<string, 'HistoryId'>(id))
    },
    close(): Promise<void> {
      if (closePromise !== null) return closePromise
      closePromise = (async () => {
        try {
          await services.acp.close()
        }
        catch (error) {
          console.error('[postman-studio] ACP cleanup failed:', error instanceof Error ? error.message : String(error))
        }
        try {
          await services.mcp.close()
        }
        catch (error) {
          console.error('[postman-studio] MCP cleanup failed:', error instanceof Error ? error.message : String(error))
        }
        finally {
          db.close()
        }
      })()
      return closePromise
    },
  }
  return application
}

/** Build the client boot snapshot for the active workspace. */
function buildSnapshot(app: Application): AppSnapshot {
  const activeWorkspaceId = app.services.workspaces.activeId()
  const workspaces: Workspace[] = app.services.workspaces.list()
  const environments: Environment[] = app.services.environments.list(activeWorkspaceId)
  const collections: Collection[] = app.services.collections.list(activeWorkspaceId)
  const folders: Folder[] = app.repos.collections.listFoldersByWorkspace(activeWorkspaceId)
  const requests = app.repos.collections.listRequestsByWorkspace(activeWorkspaceId)
  const history: HistorySummary[] = app.repos.history.listSummaries(activeWorkspaceId, Math.min(200, app.config.historyLimit))
  const cookies = app.repos.cookies.list(activeWorkspaceId)
  const settings: AppSettings = app.services.workspaces.settings()
  let ui: WorkspaceUiState = app.services.workspaces.uiState(activeWorkspaceId)
  let uiChanged = false
  if (ui.activeEnvironmentId !== null) {
    const stillExists = environments.some(environment => environment.id === ui.activeEnvironmentId && environment.kind === 'environment')
    if (!stillExists) {
      ui = { ...ui, activeEnvironmentId: null }
      uiChanged = true
    }
  }
  if (ui.activeTabId !== null && !ui.tabs.some(tab => tab.id === ui.activeTabId)) {
    ui = { ...ui, activeTabId: ui.tabs[0]?.id ?? null }
    uiChanged = true
  }
  if (uiChanged) ui = app.services.workspaces.saveUiState(activeWorkspaceId, ui)
  return {
    activeWorkspaceId,
    workspaces,
    collections,
    folders,
    requests,
    environments,
    history,
    cookies,
    settings,
    ui,
  }
}
