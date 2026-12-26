import { useEffect, useState, type ReactNode } from 'react'
import { AlertCircle, Cookie, Globe2, Lock, Sparkles, Terminal } from 'lucide-react'
import { t } from './i18n'
import { useApp } from './state/store'
import { Sidebar, SidebarRail } from './components/Sidebar'
import { TabsBar } from './components/TabsBar'
import { Welcome } from './components/Welcome'
import { RequestWorkspace } from './components/RequestWorkspace'
import { EnvironmentEditor } from './components/EnvironmentEditor'
import { CollectionEditor } from './components/CollectionEditor'
import { HttpFileEditor } from './components/HttpFileEditor'
import { RunnerView } from './components/RunnerView'
import { ConsoleDrawer } from './components/ConsoleDrawer'
import { Toasts } from './components/Toasts'
import { SettingsModal } from './components/SettingsModal'
import { ImportModal, type ImportView } from './components/ImportModal'
import { CookiesModal } from './components/CookiesModal'
import { GlobalSearchModal } from './components/GlobalSearchModal'
import { AcpPanel } from './components/AcpPanel'

function Footer({
  onOpenCookies,
  acpOpen,
  onToggleAcp,
}: {
  onOpenCookies: () => void
  acpOpen: boolean
  onToggleAcp: () => void
}): ReactNode {
  const { data, ui, consoleOpen, setConsoleOpen } = useApp()
  const activeEnvironment = data?.environments.find(environment => environment.id === ui.activeEnvironmentId)
  return (
    <footer className="pm-footer">
      <div className="pm-footer-left">
        <button
          type="button"
          className="pm-footer-btn"
          data-active={consoleOpen}
          aria-pressed={consoleOpen}
          onClick={() => { setConsoleOpen(!consoleOpen) }}
        >
          <Terminal size={13} /> {t('response.console')}
        </button>
        <button
          type="button"
          className="pm-footer-btn"
          data-active={acpOpen}
          aria-pressed={acpOpen}
          onClick={onToggleAcp}
        >
          <Sparkles size={13} /> {t('acp.footerLabel')}
        </button>
        <span className="pm-footer-divider" />
        <button type="button" className="pm-footer-btn" onClick={onOpenCookies}>
          <Cookie size={13} /> {data?.cookies.length ?? 0} {t('cookies.count')}
        </button>
      </div>
      <div className="pm-footer-right">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <Globe2 size={12} /> {activeEnvironment === undefined ? t('common.noEnvironment') : activeEnvironment.name}
        </span>
        <span className="pm-footer-divider pm-footer-hide-mobile" />
        <span className="pm-footer-hide-mobile" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <Lock size={12} /> {t('common.offline')}
        </span>
      </div>
    </footer>
  )
}

export function App(): ReactNode {
  const {
    loading,
    loadError,
    data,
    ui,
    activeTab,
    consoleOpen,
  } = useApp()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [cookiesOpen, setCookiesOpen] = useState(false)
  const [importView, setImportView] = useState<ImportView | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [acpOpen, setAcpOpen] = useState(false)

  const themeSetting = data?.settings.theme ?? 'light'
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const applyTheme = (): void => {
      let resolved: 'light' | 'dark'
      if (themeSetting === 'system') resolved = media.matches ? 'dark' : 'light'
      else resolved = themeSetting
      document.documentElement.dataset.theme = resolved
    }
    applyTheme()
    if (themeSetting !== 'system') return undefined
    media.addEventListener('change', applyTheme)
    return () => { media.removeEventListener('change', applyTheme) }
  }, [themeSetting])

  const editorFontSize = data?.settings.editorFontSize ?? 12
  useEffect(() => {
    document.documentElement.style.setProperty('--pm-editor-font-size', `${String(editorFontSize)}px`)
  }, [editorFontSize])

  useEffect(() => {
    setSidebarOpen(false)
  }, [ui.activeTabId])

  if (loading) {
    return (
      <div className="pm-loading-screen">
        <span className="pm-spinner" />
        <span>{t('common.loading')}</span>
      </div>
    )
  }

  if (loadError !== null || data === null) {
    return (
      <div className="pm-error-screen">
        <AlertCircle size={34} color="var(--pm-red)" />
        <h1>{t('toast.loadFailed')}</h1>
        <p>{loadError ?? t('toast.actionFailed')}</p>
        <button type="button" className="pm-btn" data-variant="primary" onClick={() => { window.location.reload() }}>
          {t('common.retry')}
        </button>
      </div>
    )
  }

  const openImport = (view: ImportView): void => { setImportView(view) }
  const renderActive = (): ReactNode => {
    if (activeTab === null || activeTab.kind === 'home' || activeTab.kind === 'settings') {
      return <Welcome onOpenImport={openImport} />
    }
    if (activeTab.kind === 'collection') {
      return <CollectionEditor key={activeTab.id} tab={activeTab} />
    }
    if (activeTab.kind === 'httpFile') {
      return <HttpFileEditor key={activeTab.id} tab={activeTab} />
    }
    if (activeTab.kind === 'request') {
      return <RequestWorkspace key={activeTab.id} tab={activeTab} onOpenCookies={() => { setCookiesOpen(true) }} />
    }
    if (activeTab.kind === 'environment') {
      return <EnvironmentEditor key={activeTab.id} tab={activeTab} />
    }
    return <RunnerView key={activeTab.id} tab={activeTab} />
  }

  return (
    <div className="pm-app" data-sidebar-open={sidebarOpen}>
      <div className="pm-main">
        <SidebarRail
          acpOpen={acpOpen}
          onToggleAcp={() => { setAcpOpen(previous => !previous) }}
          onOpenSettings={() => { setSettingsOpen(true) }}
          onOpenCookies={() => { setCookiesOpen(true) }}
          onOpenSearch={() => { setSearchOpen(true) }}
        />
        {(!ui.sidebarCollapsed || sidebarOpen) && (
          <Sidebar
            onOpenImport={openImport}
            onOpenSettings={() => { setSettingsOpen(true) }}
            onOpenSearch={() => { setSearchOpen(true) }}
          />
        )}
        {sidebarOpen && (
          <button
            type="button"
            className="pm-sidebar-backdrop"
            aria-label={t('common.close')}
            onClick={() => { setSidebarOpen(false) }}
          />
        )}
        <div className="pm-main-area">
          <TabsBar onToggleSidebar={() => { setSidebarOpen(previous => !previous) }} />
          <div className="pm-workspace-shell">
            {renderActive()}
          </div>
          {consoleOpen && <ConsoleDrawer />}
        </div>
        {acpOpen && (
          <AcpPanel
            key={data.activeWorkspaceId}
            workspaceId={data.activeWorkspaceId}
            onClose={() => { setAcpOpen(false) }}
          />
        )}
      </div>
      <Footer
        acpOpen={acpOpen}
        onToggleAcp={() => { setAcpOpen(previous => !previous) }}
        onOpenCookies={() => { setCookiesOpen(true) }}
      />
      <Toasts />
      {settingsOpen && <SettingsModal onClose={() => { setSettingsOpen(false) }} />}
      {cookiesOpen && <CookiesModal onClose={() => { setCookiesOpen(false) }} />}
      {importView !== null && <ImportModal initialTab={importView} onClose={() => { setImportView(null) }} />}
      {searchOpen && <GlobalSearchModal onClose={() => { setSearchOpen(false) }} />}
    </div>
  )
}
