/**
 * Client-side application store: server snapshot data, local workspace UI state, request tabs,
 * response state, toasts and all host-facing actions.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  InternalError,
  createEmptyRequest,
  defaultUiState,
  newId,
  type AppSnapshot,
  type CollectionId,
  type EnvironmentId,
  type FolderId,
  type RequestId,
  type HttpResponseData,
  type RequestDefinition,
  type RequestTabState,
  type HttpFileTabState,
  type SavedRequest,
  type SendRequestResult,
  type ViewTabState,
  type WorkspaceTab,
  type WorkspaceUiState,
} from '@postman-studio/shared'
import { api, errorMessage } from '../api/client'
import { t } from '../i18n'
import { cloneDefinition, definitionFromSaved, findHttpFileRequest, localErrorResponse } from '../utils/request'

/** Server-owned snapshot data, excluding locally managed UI state. */
export type AppData = Omit<AppSnapshot, 'ui'>

/** Toast tone. */
export type ToastTone = 'info' | 'success' | 'error'

/** One toast message. */
export interface ToastItem {
  id: string
  message: string
  tone: ToastTone
}

/** Options for wrapping a mutation. */
export interface RunOptions {
  refresh?: boolean
  successMessage?: string
}

/** Store API consumed by components. */
export interface AppStore {
  loading: boolean
  loadError: string | null
  data: AppData | null
  ui: WorkspaceUiState
  activeTab: WorkspaceTab | null
  responses: Record<string, HttpResponseData>
  httpFileResponses: Record<string, Record<string, HttpResponseData>>
  sending: Record<string, boolean>
  toasts: ToastItem[]
  consoleOpen: boolean
  setUi: (patch: Partial<WorkspaceUiState>) => void
  setUiUpdater: (updater: (ui: WorkspaceUiState) => WorkspaceUiState) => void
  updateRequestDraft: (tabId: string, updater: (draft: RequestDefinition) => RequestDefinition) => void
  updateHttpFileDraft: (tabId: string, draft: string) => void
  saveHttpFileTab: (tabId: string) => Promise<boolean>
  setHttpFileResponse: (tabId: string, requestKey: string, response: HttpResponseData | null) => void
  setResponse: (tabId: string, response: HttpResponseData | null) => void
  openRequest: (requestId: RequestId) => void
  openCollection: (collectionId: CollectionId) => void
  openNewRequest: (collectionId?: CollectionId | null, folderId?: FolderId | null) => void
  openEnvironment: (environmentId: EnvironmentId) => void
  openRunner: (collectionId: CollectionId) => void
  openHistoryEntry: (historyId: string) => Promise<void>
  closeTab: (tabId: string) => void
  closeOtherTabs: (keepTabId: string) => void
  closeAllTabs: () => void
  sendRequestTab: (tabId: string) => Promise<void>
  saveRequestTab: (tabId: string) => Promise<boolean>
  saveRequestTabAs: (tabId: string, input: { name: string; collectionId: string; folderId: string | null }) => Promise<boolean>
  refresh: (options?: { syncUi?: boolean }) => Promise<void>
  run: <T>(operation: () => Promise<T>, options?: RunOptions) => Promise<T | undefined>
  toast: (message: string, tone?: ToastTone) => void
  dismissToast: (id: string) => void
  setConsoleOpen: (open: boolean) => void
  switchWorkspace: (workspaceId: string) => Promise<void>
}

const StoreContext = createContext<AppStore | null>(null)

/**
 * Access the application store. Must be used inside AppProvider.
 * @returns Store API.
 */
export function useApp(): AppStore {
  const store = useContext(StoreContext)
  if (store === null) throw new InternalError('useApp must be used inside AppProvider')
  return store
}

/** Remove the locally managed UI state from a snapshot. */
function toData(snapshot: AppSnapshot): AppData {
  return {
    activeWorkspaceId: snapshot.activeWorkspaceId,
    workspaces: snapshot.workspaces,
    collections: snapshot.collections,
    folders: snapshot.folders,
    requests: snapshot.requests,
    environments: snapshot.environments,
    history: snapshot.history,
    cookies: snapshot.cookies,
    settings: snapshot.settings,
  }
}

/** Fill missing requestId/collectionId on legacy HTTP-file tabs from the current snapshot. */
function normalizeHttpFileTabs(ui: WorkspaceUiState, data: AppData): WorkspaceUiState {
  let changed = false
  const tabs: WorkspaceTab[] = []
  for (const tab of ui.tabs) {
    if (tab.kind === 'httpFile' && tab.requestId === null) {
      const request = findHttpFileRequest(tab, data.requests)
      if (request !== undefined) {
        tabs.push({ ...tab, requestId: request.id, collectionId: request.collectionId, title: request.name })
        changed = true
        continue
      }
    }
    tabs.push(tab)
  }
  return changed ? { ...ui, tabs } : ui
}

/** Return a shallow copy without one key. */
function omitKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  const next: Record<string, T> = {}
  for (const [name, value] of Object.entries(record)) {
    if (name !== key) next[name] = value
  }
  return next
}

/**
 * Provide application state and actions to the React tree.
 * @param props - React children.
 * @returns Provider element.
 */
export function AppProvider({ children }: { children: ReactNode }): ReactNode {
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [data, setData] = useState<AppData | null>(null)
  const [ui, setUiState] = useState<WorkspaceUiState>(() => defaultUiState())
  const [responses, setResponses] = useState<Record<string, HttpResponseData>>({})
  const [httpFileResponses, setHttpFileResponses] = useState<Record<string, Record<string, HttpResponseData>>>({})
  const [sending, setSending] = useState<Record<string, boolean>>({})
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [consoleOpen, setConsoleOpenState] = useState(false)
  const dataRef = useRef<AppData | null>(null)
  const uiRef = useRef<WorkspaceUiState>(ui)
  const sendingRef = useRef<Set<string>>(new Set())
  const toastTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  const applyUi = useCallback((updater: (previous: WorkspaceUiState) => WorkspaceUiState): void => {
    setUiState((previous) => {
      const next = updater(previous)
      uiRef.current = next
      return next
    })
  }, [])

  const dismissToast = useCallback((id: string): void => {
    const timer = toastTimers.current.get(id)
    if (timer !== undefined) {
      clearTimeout(timer)
      toastTimers.current.delete(id)
    }
    setToasts(previous => previous.filter(item => item.id !== id))
  }, [])

  const toast = useCallback((message: string, tone: ToastTone = 'info'): void => {
    const id = newId()
    setToasts(previous => [...previous.slice(-4), { id, message, tone }])
    const timer = setTimeout(() => {
      toastTimers.current.delete(id)
      setToasts(previous => previous.filter(item => item.id !== id))
    }, 4500)
    toastTimers.current.set(id, timer)
  }, [])

  useEffect(() => {
    const timers = toastTimers.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  // Initial snapshot load.
  useEffect(() => {
    const state = { cancelled: false }
    void (async () => {
      try {
        const snapshot = await api.get<AppSnapshot>('/api/state')
        if (state.cancelled) return
        const nextData = toData(snapshot)
        const nextUi = normalizeHttpFileTabs(snapshot.ui, nextData)
        dataRef.current = nextData
        uiRef.current = nextUi
        setData(nextData)
        setUiState(nextUi)
        setLoading(false)
      }
      catch (error) {
        if (state.cancelled) return
        setLoadError(errorMessage(error))
        setLoading(false)
      }
    })()
    return () => { state.cancelled = true }
  }, [])

  const refresh = useCallback(async (options?: { syncUi?: boolean }): Promise<void> => {
    const snapshot = await api.get<AppSnapshot>('/api/state')
    const nextData = toData(snapshot)
    dataRef.current = nextData
    setData(nextData)
    if (options?.syncUi === true) {
      uiRef.current = snapshot.ui
      setUiState(snapshot.ui)
    }
  }, [])

  const run = useCallback(async <T,>(operation: () => Promise<T>, options?: RunOptions): Promise<T | undefined> => {
    try {
      const result = await operation()
      if (options?.refresh === true) {
        try {
          await refresh()
        }
        catch (error) {
          toast(errorMessage(error), 'error')
          return result
        }
      }
      if (options?.successMessage !== undefined) toast(options.successMessage, 'success')
      return result
    }
    catch (error) {
      toast(errorMessage(error), 'error')
      return undefined
    }
  }, [refresh, toast])

  // Persist layout, tabs and drafts to SQLite with debounce.
  const activeWorkspaceId = data?.activeWorkspaceId ?? null
  useEffect(() => {
    if (activeWorkspaceId === null) return
    const workspaceId = activeWorkspaceId
    const timer = setTimeout(() => {
      void api.put(`/api/workspaces/${workspaceId}/ui-state`, ui).catch((_saveError: unknown) => {
        // Layout persistence is best-effort; the next edit retries automatically.
      })
    }, 500)
    return () => { clearTimeout(timer) }
  }, [ui, activeWorkspaceId])

  const setUi = useCallback((patch: Partial<WorkspaceUiState>): void => {
    applyUi(previous => ({ ...previous, ...patch }))
  }, [applyUi])

  const setUiUpdater = useCallback((updater: (value: WorkspaceUiState) => WorkspaceUiState): void => {
    applyUi(updater)
  }, [applyUi])

  const updateRequestDraft = useCallback((tabId: string, updater: (draft: RequestDefinition) => RequestDefinition): void => {
    applyUi(previous => ({
      ...previous,
      tabs: previous.tabs.map((tab) => {
        if (tab.id !== tabId || tab.kind !== 'request') return tab
        const draft = updater(tab.draft)
        return { ...tab, draft, title: draft.name, dirty: true }
      }),
    }))
  }, [applyUi])

  const updateHttpFileDraft = useCallback((tabId: string, draft: string): void => {
    applyUi(previous => ({
      ...previous,
      tabs: previous.tabs.map(tab => (
        tab.id === tabId && tab.kind === 'httpFile'
          ? { ...tab, draft, dirty: true }
          : tab
      )),
    }))
  }, [applyUi])

  const setHttpFileResponse = useCallback((tabId: string, requestKey: string, response: HttpResponseData | null): void => {
    setHttpFileResponses((previous) => {
      const current = previous[tabId] ?? {}
      if (response === null) {
        const remaining = omitKey(current, requestKey)
        if (Object.keys(remaining).length === 0) return omitKey(previous, tabId)
        return { ...previous, [tabId]: remaining }
      }
      return { ...previous, [tabId]: { ...current, [requestKey]: response } }
    })
  }, [])

  const setResponse = useCallback((tabId: string, response: HttpResponseData | null): void => {
    setResponses((previous) => {
      if (response === null) return omitKey(previous, tabId)
      return { ...previous, [tabId]: response }
    })
  }, [])

  const openRequest = useCallback((requestId: RequestId): void => {
    const request = dataRef.current?.requests.find(candidate => candidate.id === requestId)
    if (request === undefined) return
    if (request.kind === 'http') {
      const existingHttpFile = uiRef.current.tabs.find(tab => (
        tab.kind === 'httpFile'
        && (tab.requestId === request.id || (tab.requestId === null && String(tab.collectionId) === String(request.id)))
      ))
      if (existingHttpFile !== undefined) {
        applyUi(previous => ({ ...previous, activeTabId: existingHttpFile.id }))
        return
      }
      const httpTab: HttpFileTabState = {
        id: newId(),
        kind: 'httpFile',
        title: request.name,
        requestId: request.id,
        collectionId: request.collectionId,
        draft: request.content,
        dirty: false,
      }
      applyUi(previous => ({ ...previous, tabs: [...previous.tabs, httpTab], activeTabId: httpTab.id }))
      return
    }
    const existing = uiRef.current.tabs.find(tab => tab.kind === 'request' && tab.requestId === requestId)
    if (existing !== undefined) {
      applyUi(previous => ({ ...previous, activeTabId: existing.id }))
      return
    }
    const tab: RequestTabState = {
      id: newId(),
      kind: 'request',
      title: request.name,
      requestId: request.id,
      collectionId: request.collectionId,
      folderId: request.folderId,
      draft: definitionFromSaved(request),
      dirty: false,
    }
    applyUi(previous => ({ ...previous, tabs: [...previous.tabs, tab], activeTabId: tab.id }))
  }, [applyUi])

  const openCollection = useCallback((collectionId: CollectionId): void => {
    const collection = dataRef.current?.collections.find(candidate => candidate.id === collectionId)
    if (collection === undefined) return
    const existing = uiRef.current.tabs.find(tab => (
      tab.kind === 'collection' && tab.collectionId === collectionId
    ))
    if (existing !== undefined) {
      applyUi(previous => ({ ...previous, activeTabId: existing.id }))
      return
    }
    const tab: ViewTabState = {
      id: newId(),
      kind: 'collection',
      title: collection.name,
      collectionId: collection.id,
      environmentId: null,
    }
    applyUi(previous => ({ ...previous, tabs: [...previous.tabs, tab], activeTabId: tab.id }))
  }, [applyUi])

  const openNewRequest = useCallback((collectionId: CollectionId | null = null, folderId: FolderId | null = null): void => {
    const draft = createEmptyRequest(t('request.untitledName'))
    const tab: RequestTabState = {
      id: newId(),
      kind: 'request',
      title: draft.name,
      requestId: null,
      collectionId,
      folderId: collectionId === null ? null : folderId,
      draft,
      dirty: true,
    }
    applyUi(previous => ({ ...previous, tabs: [...previous.tabs, tab], activeTabId: tab.id }))
  }, [applyUi])

  const openEnvironment = useCallback((environmentId: EnvironmentId): void => {
    const environment = dataRef.current?.environments.find(candidate => candidate.id === environmentId)
    if (environment === undefined) return
    const existing = uiRef.current.tabs.find(tab => tab.kind === 'environment' && tab.environmentId === environmentId)
    if (existing !== undefined) {
      applyUi(previous => ({ ...previous, activeTabId: existing.id }))
      return
    }
    const tab: ViewTabState = {
      id: newId(),
      kind: 'environment',
      title: environment.kind === 'global' ? t('environment.globals') : environment.name,
      collectionId: null,
      environmentId: environment.id,
    }
    applyUi(previous => ({ ...previous, tabs: [...previous.tabs, tab], activeTabId: tab.id }))
  }, [applyUi])

  const openRunner = useCallback((collectionId: CollectionId): void => {
    const collection = dataRef.current?.collections.find(candidate => candidate.id === collectionId)
    if (collection === undefined) return
    const existing = uiRef.current.tabs.find(tab => tab.kind === 'runner' && tab.collectionId === collectionId)
    if (existing !== undefined) {
      applyUi(previous => ({ ...previous, activeTabId: existing.id }))
      return
    }
    const tab: ViewTabState = {
      id: newId(),
      kind: 'runner',
      title: `${t('sidebar.runCollection')}: ${collection.name}`,
      collectionId,
      environmentId: null,
    }
    applyUi(previous => ({ ...previous, tabs: [...previous.tabs, tab], activeTabId: tab.id }))
  }, [applyUi])

  const openHistoryEntry = useCallback(async (historyId: string): Promise<void> => {
    try {
      const record = await api.get<import('@postman-studio/shared').HistoryRecord>(`/api/history/${historyId}`)
      const tab: RequestTabState = {
        id: newId(),
        kind: 'request',
        title: record.name,
        requestId: record.requestId,
        collectionId: record.collectionId,
        folderId: null,
        draft: cloneDefinition(record.request),
        dirty: false,
      }
      applyUi(previous => ({ ...previous, tabs: [...previous.tabs, tab], activeTabId: tab.id }))
      const recordResponse = record.response
      if (recordResponse !== null) setResponses(previous => ({ ...previous, [tab.id]: recordResponse }))
    }
    catch (error) {
      toast(errorMessage(error), 'error')
    }
  }, [applyUi, toast])

  const closeTab = useCallback((tabId: string): void => {
    applyUi((previous) => {
      const index = previous.tabs.findIndex(tab => tab.id === tabId)
      const tabs = previous.tabs.filter(tab => tab.id !== tabId)
      let activeTabId = previous.activeTabId
      if (activeTabId === tabId) {
        const nextIndex = Math.min(index < 0 ? tabs.length - 1 : index, tabs.length - 1)
        activeTabId = tabs[nextIndex]?.id ?? null
      }
      return { ...previous, tabs, activeTabId }
    })
    setResponses(previous => omitKey(previous, tabId))
    setHttpFileResponses(previous => omitKey(previous, tabId))
  }, [applyUi])

  const closeOtherTabs = useCallback((keepTabId: string): void => {
    applyUi(previous => ({ ...previous, tabs: previous.tabs.filter(tab => tab.id === keepTabId), activeTabId: keepTabId }))
    setHttpFileResponses(previous => (keepTabId in previous ? { [keepTabId]: previous[keepTabId] ?? {} } : {}))
  }, [applyUi])

  const closeAllTabs = useCallback((): void => {
    applyUi(previous => ({ ...previous, tabs: [], activeTabId: null }))
    setResponses({})
    setHttpFileResponses({})
  }, [applyUi])

  const sendRequestTab = useCallback(async (tabId: string): Promise<void> => {
    const tab = uiRef.current.tabs.find(candidate => candidate.id === tabId)
    if (tab === undefined || tab.kind !== 'request') return
    if (sendingRef.current.has(tabId)) return
    const snapshotData = dataRef.current
    if (snapshotData === null) return
    if (tab.draft.url.trim() === '') {
      toast(t('toast.urlRequired'), 'error')
      return
    }
    sendingRef.current.add(tabId)
    setSending(previous => ({ ...previous, [tabId]: true }))
    try {
      const result = await api.post<SendRequestResult>('/api/http/send', {
        workspaceId: snapshotData.activeWorkspaceId,
        request: tab.draft,
        collectionId: tab.collectionId,
        environmentId: uiRef.current.activeEnvironmentId,
        requestId: tab.requestId,
      })
      setResponses(previous => ({ ...previous, [tabId]: result.response }))
      try {
        await refresh()
      }
      catch (error) {
        toast(errorMessage(error), 'error')
      }
    }
    catch (error) {
      setResponses(previous => ({ ...previous, [tabId]: localErrorResponse(tab.draft, errorMessage(error)) }))
    }
    finally {
      sendingRef.current.delete(tabId)
      setSending(previous => omitKey(previous, tabId))
    }
  }, [refresh, toast])

  const saveRequestTab = useCallback(async (tabId: string): Promise<boolean> => {
    const tab = uiRef.current.tabs.find(candidate => candidate.id === tabId)
    if (tab === undefined || tab.kind !== 'request' || tab.requestId === null) return false
    try {
      await api.patch(`/api/requests/${tab.requestId}`, {
        definition: tab.draft,
        folderId: tab.folderId,
      })
      applyUi(previous => ({
        ...previous,
        tabs: previous.tabs.map(candidate => (
          candidate.id === tabId && candidate.kind === 'request'
            ? { ...candidate, dirty: false, title: candidate.draft.name }
            : candidate
        )),
      }))
      try {
        await refresh()
      }
      catch (error) {
        toast(errorMessage(error), 'error')
        return true
      }
      toast(t('toast.requestSaved'), 'success')
      return true
    }
    catch (error) {
      toast(errorMessage(error), 'error')
      return false
    }
  }, [applyUi, refresh, toast])

  const saveHttpFileTab = useCallback(async (tabId: string): Promise<boolean> => {
    const tab = uiRef.current.tabs.find(candidate => candidate.id === tabId)
    if (tab === undefined || tab.kind !== 'httpFile') return false
    try {
      const request = dataRef.current === null ? undefined : findHttpFileRequest(tab, dataRef.current.requests)
      if (request === undefined) {
        toast(t('toast.actionFailed'), 'error')
        return false
      }
      await api.patch('/api/requests/' + request.id, {
        definition: definitionFromSaved(request),
        content: tab.draft,
      })
      applyUi(previous => ({
        ...previous,
        tabs: previous.tabs.map(candidate => (
          candidate.id === tabId && candidate.kind === 'httpFile'
            ? { ...candidate, dirty: false, requestId: request.id, collectionId: request.collectionId, title: request.name }
            : candidate
        )),
      }))
      try {
        await refresh()
      }
      catch (error) {
        toast(errorMessage(error), 'error')
        return true
      }
      toast(t('toast.httpFileSaved'), 'success')
      return true
    }
    catch (error) {
      toast(errorMessage(error), 'error')
      return false
    }
  }, [applyUi, refresh, toast])

  const saveRequestTabAs = useCallback(async (
    tabId: string,
    input: { name: string; collectionId: string; folderId: string | null },
  ): Promise<boolean> => {
    const tab = uiRef.current.tabs.find(candidate => candidate.id === tabId)
    if (tab === undefined || tab.kind !== 'request') return false
    try {
      const saved = await api.post<SavedRequest>('/api/requests', {
        ...tab.draft,
        name: input.name,
        collectionId: input.collectionId,
        folderId: input.folderId,
      })
      applyUi(previous => ({
        ...previous,
        tabs: previous.tabs.map(candidate => (
          candidate.id === tabId && candidate.kind === 'request'
            ? {
              ...candidate,
              requestId: saved.id,
              collectionId: saved.collectionId,
              folderId: saved.folderId,
              title: saved.name,
              draft: { ...candidate.draft, name: saved.name },
              dirty: false,
            }
            : candidate
        )),
      }))
      try {
        await refresh()
      }
      catch (error) {
        toast(errorMessage(error), 'error')
        return true
      }
      toast(t('toast.savedAs'), 'success')
      return true
    }
    catch (error) {
      toast(errorMessage(error), 'error')
      return false
    }
  }, [applyUi, refresh, toast])

  const setConsoleOpen = useCallback((open: boolean): void => {
    setConsoleOpenState(open)
  }, [])

  const switchWorkspace = useCallback(async (workspaceId: string): Promise<void> => {
    const current = dataRef.current
    if (current !== null && current.activeWorkspaceId === workspaceId) return
    try {
      if (current !== null) {
        await api.put(`/api/workspaces/${current.activeWorkspaceId}/ui-state`, uiRef.current)
      }
      await api.post(`/api/workspaces/${workspaceId}/activate`)
      const snapshot = await api.get<AppSnapshot>('/api/state')
      const nextData = toData(snapshot)
      const nextUi = normalizeHttpFileTabs(snapshot.ui, nextData)
      dataRef.current = nextData
      uiRef.current = nextUi
      sendingRef.current.clear()
      setData(nextData)
      setUiState(nextUi)
      setResponses({})
      setHttpFileResponses({})
      setSending({})
      toast(t('toast.workspaceSwitched'), 'success')
    }
    catch (error) {
      toast(errorMessage(error), 'error')
    }
  }, [toast])

  const activeTab = useMemo<WorkspaceTab | null>(() => (
    ui.tabs.find(tab => tab.id === ui.activeTabId) ?? null
  ), [ui])

  const value = useMemo<AppStore>(() => ({
    loading,
    loadError,
    data,
    ui,
    activeTab,
    responses,
    httpFileResponses,
    sending,
    toasts,
    consoleOpen,
    setUi,
    setUiUpdater,
    updateRequestDraft,
    updateHttpFileDraft,
    saveHttpFileTab,
    setHttpFileResponse,
    setResponse,
    openRequest,
    openCollection,
    openNewRequest,
    openEnvironment,
    openRunner,
    openHistoryEntry,
    closeTab,
    closeOtherTabs,
    closeAllTabs,
    sendRequestTab,
    saveRequestTab,
    saveRequestTabAs,
    refresh,
    run,
    toast,
    dismissToast,
    setConsoleOpen,
    switchWorkspace,
  }), [
    loading, loadError, data, ui, activeTab, responses, httpFileResponses, sending, toasts, consoleOpen,
    setUi, setUiUpdater, updateRequestDraft, updateHttpFileDraft, saveHttpFileTab, setHttpFileResponse,
    setResponse, openRequest, openCollection, openNewRequest,
    openEnvironment, openRunner, openHistoryEntry, closeTab, closeOtherTabs, closeAllTabs,
    sendRequestTab, saveRequestTab, saveRequestTabAs, refresh, run, toast, dismissToast,
    setConsoleOpen, switchWorkspace,
  ])

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}
