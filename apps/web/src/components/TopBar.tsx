import { useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Boxes,
  Check,
  ChevronDown,
  Folder,
  Globe2,
  Home,
  Menu,
  Moon,
  Plus,
  Rocket,
  Search,
  Settings,
  Sun,
} from 'lucide-react'
import { newId, type Workspace } from '@postman-studio/shared'
import { api } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { useOutsideClick } from '../hooks/useOutsideClick'
import { PromptModal } from './PromptModal'

/** Top application bar with workspace switching and global search. */
export interface TopBarProps {
  onOpenSettings: () => void
  onToggleSidebar: () => void
}

export function TopBar({ onOpenSettings, onToggleSidebar }: TopBarProps): ReactNode {
  const { data, ui, setUiUpdater, openRequest, openEnvironment, run, switchWorkspace } = useApp()
  const [workspaceOpen, setWorkspaceOpen] = useState(false)
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false)
  const [query, setQuery] = useState('')
  const workspaceRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLDivElement>(null)
  useOutsideClick(workspaceRef, workspaceOpen, () => { setWorkspaceOpen(false) })
  useOutsideClick(searchRef, query.trim() !== '', () => { setQuery('') })

  const workspace = data?.workspaces.find(candidate => candidate.id === data.activeWorkspaceId)
  const theme = data?.settings.theme ?? 'light'
  const systemDark = typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
  let effectiveTheme: 'light' | 'dark'
  if (theme === 'system') effectiveTheme = systemDark ? 'dark' : 'light'
  else effectiveTheme = theme

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (needle === '' || data === null) return { requests: [], collections: [], environments: [] }
    return {
      requests: data.requests
        .filter(request => (
          request.name.toLowerCase().includes(needle)
          || request.url.toLowerCase().includes(needle)
          || request.method.toLowerCase().includes(needle)
        ))
        .slice(0, 8),
      collections: data.collections.filter(collection => collection.name.toLowerCase().includes(needle)).slice(0, 4),
      environments: data.environments.filter(environment => environment.name.toLowerCase().includes(needle)).slice(0, 4),
    }
  }, [data, query])

  const openHome = (): void => {
    setUiUpdater((previous) => {
      const existing = previous.tabs.find(tab => tab.kind === 'home')
      if (existing !== undefined) return { ...previous, activeTabId: existing.id }
      const tab = { id: newId(), kind: 'home' as const, title: t('topbar.home'), collectionId: null, environmentId: null }
      return { ...previous, tabs: [...previous.tabs, tab], activeTabId: tab.id }
    })
    setQuery('')
  }

  const toggleTheme = async (): Promise<void> => {
    const next = effectiveTheme === 'dark' ? 'light' : 'dark'
    await run(() => api.put('/api/settings', { theme: next }), { refresh: true })
  }

  const createWorkspace = async (name: string): Promise<boolean> => {
    const created = await run(() => api.post<Workspace>('/api/workspaces', { name, description: '' }))
    if (created === undefined) return false
    setWorkspaceOpen(false)
    await switchWorkspace(created.id)
    return true
  }

  const openCollection = (collectionId: string): void => {
    const first = data?.requests
      .filter(request => request.collectionId === collectionId)
      .sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name))[0]
    if (first !== undefined) openRequest(first.id)
    else setUiUpdater(previous => ({ ...previous, sidebarView: 'collections' }))
    setQuery('')
  }

  return (
    <header className="pm-topbar">
      <div className="pm-topbar-left">
        <button type="button" className="pm-icon-btn pm-mobile-menu" aria-label={t('sidebar.collections')} onClick={onToggleSidebar}>
          <Menu size={18} />
        </button>
        <button type="button" className="pm-brand" onClick={openHome} aria-label={t('common.appName')}>
          <span className="pm-brand-mark"><Rocket size={17} strokeWidth={2.4} /></span>
          <span className="pm-brand-name">{t('common.appName')}</span>
        </button>
        <button type="button" className="pm-topbar-nav" data-active={ui.sidebarView === 'collections'} onClick={() => { setUiUpdater(previous => ({ ...previous, sidebarView: 'collections' })) }}>
          <Home size={15} />
          <span>{t('topbar.home')}</span>
        </button>
        <div ref={workspaceRef} style={{ position: 'relative' }}>
          <button
            type="button"
            className="pm-topbar-nav"
            aria-haspopup="menu"
            aria-expanded={workspaceOpen}
            onClick={() => { setWorkspaceOpen(previous => !previous) }}
          >
            <Boxes size={15} />
            <span className="pm-truncate" style={{ maxWidth: 180 }}>{workspace?.name ?? t('common.myWorkspace')}</span>
            <ChevronDown size={13} />
          </button>
          {workspaceOpen && (
            <div className="pm-dropdown" role="menu" style={{ left: 0, top: 'calc(100% + 6px)', minWidth: 260 }}>
              <div className="pm-global-search-group">{t('topbar.workspaces')}</div>
              {(data?.workspaces ?? []).map(item => (
                <button
                  key={item.id}
                  type="button"
                  className="pm-global-search-item"
                  role="menuitem"
                  onClick={() => {
                    setWorkspaceOpen(false)
                    void switchWorkspace(item.id)
                  }}
                >
                  <Boxes size={14} />
                  <span className="pm-truncate" style={{ flex: 1 }}>{item.name}</span>
                  {item.id === data?.activeWorkspaceId && <Check size={14} />}
                </button>
              ))}
              <div className="pm-context-menu-separator" />
              <button
                type="button"
                className="pm-global-search-item"
                role="menuitem"
                onClick={() => {
                  setWorkspaceOpen(false)
                  setCreateWorkspaceOpen(true)
                }}
              >
                <Plus size={14} />
                <span>{t('topbar.newWorkspace')}</span>
              </button>
              <div className="pm-sidebar-section-hint" style={{ paddingTop: 6 }}>{t('workspace.localOnly')}</div>
            </div>
          )}
        </div>
      </div>

      <div className="pm-topbar-center">
        <div ref={searchRef} className="pm-global-search">
          <div className="pm-global-search-input">
            <Search size={15} />
            <input
              value={query}
              placeholder={t('topbar.searchPlaceholder')}
              aria-label={t('topbar.searchPlaceholder')}
              onChange={(event) => { setQuery(event.target.value) }}
              onFocus={() => undefined}
            />
          </div>
          {query.trim() !== '' && (
            <div className="pm-global-search-results">
              {results.requests.length === 0 && results.collections.length === 0 && results.environments.length === 0 && (
                <div className="pm-global-search-empty">{t('sidebar.searchNoResults')}</div>
              )}
              {results.requests.length > 0 && (
                <>
                  <div className="pm-global-search-group">Requests</div>
                  {results.requests.map(request => (
                    <button
                      key={request.id}
                      type="button"
                      className="pm-global-search-item"
                      onClick={() => {
                        openRequest(request.id)
                        setQuery('')
                      }}
                    >
                      <span className={`pm-method-${request.method.toLowerCase()}`} style={{ fontWeight: 700, fontSize: 10, width: 38 }}>{request.method}</span>
                      <span className="pm-truncate" style={{ flex: 1 }}>{request.name}</span>
                      <span className="pm-truncate" style={{ color: 'var(--pm-text-muted)', maxWidth: 220 }}>{request.url}</span>
                    </button>
                  ))}
                </>
              )}
              {results.collections.length > 0 && (
                <>
                  <div className="pm-global-search-group">Collections</div>
                  {results.collections.map(collection => (
                    <button
                      key={collection.id}
                      type="button"
                      className="pm-global-search-item"
                      onClick={() => { openCollection(collection.id) }}
                    >
                      <Folder size={14} />
                      <span className="pm-truncate">{collection.name}</span>
                    </button>
                  ))}
                </>
              )}
              {results.environments.length > 0 && (
                <>
                  <div className="pm-global-search-group">Environments</div>
                  {results.environments.map(environment => (
                    <button
                      key={environment.id}
                      type="button"
                      className="pm-global-search-item"
                      onClick={() => {
                        openEnvironment(environment.id)
                        setQuery('')
                      }}
                    >
                      <Globe2 size={14} />
                      <span className="pm-truncate">{environment.name}</span>
                    </button>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="pm-topbar-right">
        <button type="button" className="pm-icon-btn" title={t('topbar.toggleTheme')} aria-label={t('topbar.toggleTheme')} onClick={() => { void toggleTheme() }}>
          {effectiveTheme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </button>
        <button type="button" className="pm-icon-btn" title={t('topbar.settings')} aria-label={t('topbar.settings')} onClick={onOpenSettings}>
          <Settings size={17} />
        </button>
      </div>

      {createWorkspaceOpen && (
        <PromptModal
          title={t('prompt.newWorkspace')}
          label={t('common.name')}
          placeholder={t('prompt.workspacePlaceholder')}
          confirmLabel={t('common.create')}
          onSubmit={createWorkspace}
          onClose={() => { setCreateWorkspaceOpen(false) }}
        />
      )}
    </header>
  )
}
