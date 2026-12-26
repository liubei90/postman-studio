import { useState, type ReactNode } from 'react'
import {
  Cookie,
  FileCode2,
  FolderTree,
  Globe2,
  History,
  Home,
  Import,
  PanelLeftClose,
  PanelLeftOpen,
  PlayCircle,
  Plus,
  Search,
  Settings,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { HTTP_FILE_TEMPLATE, newId } from '@postman-studio/shared'
import { api } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { CollectionTree } from './CollectionTree'
import { EnvironmentPanel } from './EnvironmentPanel'
import { HistoryPanel } from './HistoryPanel'
import { ConfirmModal } from './ConfirmModal'
import { PromptModal } from './PromptModal'
import { ThemeToggleButton } from './ThemeToggleButton'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'

/** Props for the left icon rail. */
export interface SidebarRailProps {
  acpOpen: boolean
  onToggleAcp: () => void
  onOpenSettings: () => void
  onOpenCookies: () => void
  onOpenSearch: () => void
}

export function SidebarRail({ acpOpen, onToggleAcp, onOpenSettings, onOpenCookies, onOpenSearch }: SidebarRailProps): ReactNode {
  const { data, ui, activeTab, setUi, setUiUpdater, openRunner, toast } = useApp()

  const openHome = (): void => {
    setUiUpdater((previous) => {
      const existing = previous.tabs.find(tab => tab.kind === 'home')
      if (existing !== undefined) return { ...previous, activeTabId: existing.id }
      const tab = { id: newId(), kind: 'home' as const, title: t('topbar.home'), collectionId: null, environmentId: null }
      return { ...previous, tabs: [...previous.tabs, tab], activeTabId: tab.id }
    })
  }

  const openRunnerForFirst = (): void => {
    const collection = data?.collections[0]
    if (collection === undefined) {
      toast(t('runner.collectionRequired'), 'info')
      return
    }
    openRunner(collection.id)
  }

  return (
    <nav className="pm-rail" aria-label={t('sidebar.collections')}>
      <WorkspaceSwitcher variant="rail" />
      <div className="pm-rail-divider" />
      <button
        type="button"
        className="pm-rail-btn"
        title={ui.sidebarCollapsed ? t('sidebar.expand') : t('sidebar.collapse')}
        aria-label={ui.sidebarCollapsed ? t('sidebar.expand') : t('sidebar.collapse')}
        aria-expanded={!ui.sidebarCollapsed}
        onClick={() => { setUi({ sidebarCollapsed: !ui.sidebarCollapsed }) }}
      >
        {ui.sidebarCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
      </button>
      <div className="pm-rail-divider" />
      <button
        type="button"
        className="pm-rail-btn"
        data-active={activeTab?.kind === 'home'}
        title={t('topbar.home')}
        aria-label={t('topbar.home')}
        onClick={openHome}
      >
        <Home size={18} />
      </button>
      <button
        type="button"
        className="pm-rail-btn"
        data-active={ui.sidebarView === 'collections'}
        title={t('sidebar.collections')}
        aria-label={t('sidebar.collections')}
        onClick={() => { setUi({ sidebarView: 'collections', sidebarCollapsed: false }) }}
      >
        <FolderTree size={18} />
      </button>
      <button
        type="button"
        className="pm-rail-btn"
        data-active={ui.sidebarView === 'environments'}
        title={t('sidebar.environments')}
        aria-label={t('sidebar.environments')}
        onClick={() => { setUi({ sidebarView: 'environments', sidebarCollapsed: false }) }}
      >
        <Globe2 size={18} />
      </button>
      <button
        type="button"
        className="pm-rail-btn"
        data-active={ui.sidebarView === 'history'}
        title={t('sidebar.history')}
        aria-label={t('sidebar.history')}
        onClick={() => { setUi({ sidebarView: 'history', sidebarCollapsed: false }) }}
      >
        <History size={18} />
      </button>
      <button
        type="button"
        className="pm-rail-btn"
        title={t('sidebar.runner')}
        aria-label={t('sidebar.runner')}
        onClick={openRunnerForFirst}
      >
        <PlayCircle size={18} />
      </button>
      <button
        type="button"
        className="pm-rail-btn"
        title={t('sidebar.cookies')}
        aria-label={t('sidebar.cookies')}
        onClick={onOpenCookies}
      >
        <Cookie size={18} />
      </button>
      <button
        type="button"
        className="pm-rail-btn"
        data-active={acpOpen}
        aria-pressed={acpOpen}
        title={t('acp.title')}
        aria-label={t('acp.sidebarLabel')}
        onClick={onToggleAcp}
      >
        <Sparkles size={18} />
      </button>
      <div className="pm-rail-spacer" />
      <button
        type="button"
        className="pm-rail-btn"
        title={t('globalSearch.title')}
        aria-label={t('globalSearch.title')}
        onClick={onOpenSearch}
      >
        <Search size={18} />
      </button>
      <ThemeToggleButton variant="rail" />
      <button
        type="button"
        className="pm-rail-btn"
        title={t('common.settings')}
        aria-label={t('common.settings')}
        onClick={onOpenSettings}
      >
        <Settings size={18} />
      </button>
    </nav>
  )
}

/** Props for the sidebar panel. */
export interface SidebarProps {
  onOpenImport: (view: 'collection' | 'environment' | 'curl') => void
  onOpenSettings: () => void
  onOpenSearch: () => void
}

export function Sidebar({ onOpenImport, onOpenSettings, onOpenSearch }: SidebarProps): ReactNode {
  const { data, ui, setUi, refresh, run, openEnvironment, openCollection } = useApp()
  const [prompt, setPrompt] = useState<'collection' | 'httpCollection' | 'environment' | null>(null)
  const [clearHistoryOpen, setClearHistoryOpen] = useState(false)

  const view = ui.sidebarView
  const collections = data?.collections ?? []
  const requests = data?.requests ?? []
  const environments = data?.environments ?? []
  const activeEnvironment = environments.find(environment => environment.id === ui.activeEnvironmentId && environment.kind === 'environment')

  let title = t('sidebar.history')
  let count = data?.history.length ?? 0
  if (view === 'collections') {
    title = t('sidebar.collections')
    count = collections.length
  }
  else if (view === 'environments') {
    title = t('sidebar.environments')
    count = environments.filter(environment => environment.kind === 'environment').length
  }

  const submitPrompt = async (value: string): Promise<boolean> => {
    if (prompt === null || data === null) return false
    const ws = data.activeWorkspaceId
    if (prompt === 'collection') {
      const created = await run(() => api.post<{ id: string }>('/api/collections', { workspaceId: ws, name: value, description: '' }), { refresh: true })
      return created !== undefined
    }
    if (prompt === 'httpCollection') {
      const created = await run(
        () => api.post<import('@postman-studio/shared').Collection>('/api/collections', {
          workspaceId: ws,
          name: value,
          description: '',
          kind: 'http',
          content: HTTP_FILE_TEMPLATE,
        }),
        { refresh: true },
      )
      if (created === undefined) return false
      openCollection(created.id)
      return true
    }
    const created = await run(async () => {
      const environment = await api.post<import('@postman-studio/shared').Environment>('/api/environments', { workspaceId: ws, name: value, variables: [] })
      await refresh()
      return environment
    })
    if (created === undefined) return false
    openEnvironment(created.id)
    return true
  }

  let promptTitle = t('prompt.newCollection')
  let promptPlaceholder = t('prompt.namePlaceholder')
  if (prompt === 'environment') {
    promptTitle = t('prompt.newEnvironment')
  }
  else if (prompt === 'httpCollection') {
    promptTitle = t('prompt.newHttpFile')
    promptPlaceholder = t('prompt.httpFilePlaceholder')
  }

  return (
    <aside className="pm-sidebar" style={{ width: ui.sidebarWidth }} aria-label={title}>
      <WorkspaceSwitcher variant="sidebar" />
      <div className="pm-sidebar-header">
        <h2 className="pm-sidebar-title">
          {title}
          <span className="pm-sidebar-title-count">{count}</span>
        </h2>
        <div className="pm-sidebar-actions">
          <button
            type="button"
            className="pm-icon-btn pm-sidebar-collapse-btn"
            title={t('sidebar.collapse')}
            aria-label={t('sidebar.collapse')}
            onClick={() => { setUi({ sidebarCollapsed: true }) }}
          >
            <PanelLeftClose size={15} />
          </button>
          {view === 'collections' && (
            <>
              <button
                type="button"
                className="pm-icon-btn"
                title={t('sidebar.newHttpFile')}
                aria-label={t('sidebar.newHttpFile')}
                onClick={() => { setPrompt('httpCollection') }}
              >
                <FileCode2 size={16} />
              </button>
              <button
                type="button"
                className="pm-icon-btn"
                title={t('sidebar.newCollection')}
                aria-label={t('sidebar.newCollection')}
                onClick={() => { setPrompt('collection') }}
              >
                <Plus size={16} />
              </button>
              <button
                type="button"
                className="pm-icon-btn"
                title={t('sidebar.import')}
                aria-label={t('sidebar.import')}
                onClick={() => { onOpenImport('collection') }}
              >
                <Import size={16} />
              </button>
            </>
          )}
          {view === 'environments' && (
            <>
              <button
                type="button"
                className="pm-icon-btn"
                title={t('sidebar.newEnvironment')}
                aria-label={t('sidebar.newEnvironment')}
                onClick={() => { setPrompt('environment') }}
              >
                <Plus size={16} />
              </button>
              <button
                type="button"
                className="pm-icon-btn"
                title={t('sidebar.import')}
                aria-label={t('sidebar.import')}
                onClick={() => { onOpenImport('environment') }}
              >
                <Import size={16} />
              </button>
            </>
          )}
          {view === 'history' && (
            <button
              type="button"
              className="pm-icon-btn"
              title={t('sidebar.clearHistory')}
              aria-label={t('sidebar.clearHistory')}
              disabled={(data?.history.length ?? 0) === 0}
              onClick={() => { setClearHistoryOpen(true) }}
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      </div>
      <div className="pm-sidebar-content">
        {view === 'collections' && (
          <CollectionTree
            onNewCollection={() => { setPrompt('collection') }}
            onOpenImport={() => { onOpenImport('collection') }}
          />
        )}
        {view === 'environments' && (
          <EnvironmentPanel
            onNewEnvironment={() => { setPrompt('environment') }}
            onOpenImport={() => { onOpenImport('environment') }}
          />
        )}
        {view === 'history' && <HistoryPanel />}
      </div>
      <div className="pm-sidebar-mobile-actions">
        <button type="button" className="pm-btn" data-variant="outline" data-size="compact" onClick={onOpenSearch}>
          <Search size={14} /> {t('globalSearch.title')}
        </button>
        <ThemeToggleButton />
        <button type="button" className="pm-icon-btn" title={t('common.settings')} aria-label={t('common.settings')} onClick={onOpenSettings}>
          <Settings size={17} />
        </button>
      </div>
      <div className="pm-sidebar-footer">
        {view === 'collections' && (
          <span>{t('sidebar.footerCollections', { collections: collections.length, requests: requests.length })}</span>
        )}
        {view === 'environments' && (
          <span>{activeEnvironment === undefined ? t('environment.noneActive') : t('sidebar.footerActiveEnv', { name: activeEnvironment.name })}</span>
        )}
        {view === 'history' && (
          <span>{t('sidebar.footerHistory', { count: data?.history.length ?? 0 })}</span>
        )}
      </div>

      {prompt !== null && (
        <PromptModal
          title={promptTitle}
          label={t('common.name')}
          placeholder={promptPlaceholder}
          confirmLabel={t('common.create')}
          onSubmit={submitPrompt}
          onClose={() => { setPrompt(null) }}
        />
      )}
      {clearHistoryOpen && data !== null && (
        <ConfirmModal
          title={t('sidebar.clearHistory')}
          message={t('modal.confirmClearHistory')}
          confirmLabel={t('sidebar.clearHistory')}
          onConfirm={async () => {
            const result = await run(
              () => api.post('/api/history/clear', { workspaceId: data.activeWorkspaceId }),
              { refresh: true, successMessage: t('toast.historyCleared') },
            )
            return result !== undefined
          }}
          onClose={() => { setClearHistoryOpen(false) }}
        />
      )}
    </aside>
  )
}
