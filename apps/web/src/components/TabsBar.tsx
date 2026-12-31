import { useRef, useState, type ReactNode } from 'react'
import { environmentIdSchema } from '@postman-studio/shared'
import { ChevronDown, FileCode2, Folder, Globe2, Home, Menu, MoreHorizontal, PlayCircle, Plus, Settings, X } from 'lucide-react'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { useOutsideClick } from '../hooks/useOutsideClick'

export interface TabsBarProps {
  onToggleSidebar: () => void
}

export function TabsBar({ onToggleSidebar }: TabsBarProps): ReactNode {
  const { data, ui, activeTab, setUi, closeTab, closeOtherTabs, closeAllTabs, openNewRequest } = useApp()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  useOutsideClick(menuRef, menuOpen, () => { setMenuOpen(false) })

  const environments = (data?.environments ?? [])
    .filter(environment => environment.kind === 'environment')
    .sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name))

  return (
    <div className="pm-tabbar">
      <button
        type="button"
        className="pm-icon-btn pm-mobile-menu"
        aria-label={t('sidebar.collections')}
        onClick={onToggleSidebar}
      >
        <Menu size={18} />
      </button>
      <div className="pm-tabs-scroll" role="tablist" aria-label={t('tabs.openTabs')}>
        {ui.tabs.map((tab) => {
          const active = tab.id === ui.activeTabId
          return (
            <div
              key={tab.id}
              className="pm-tab"
              data-active={active}
              role="tab"
              aria-selected={active}
              tabIndex={0}
              onClick={() => { setUi({ activeTabId: tab.id }) }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  setUi({ activeTabId: tab.id })
                }
              }}
              onAuxClick={(event) => {
                if (event.button === 1) {
                  event.preventDefault()
                  closeTab(tab.id)
                }
              }}
              title={tab.title}
            >
              {tab.kind === 'request' && (
                <>
                  <span className={`pm-tab-method pm-method-${tab.draft.method.toLowerCase()}`}>{tab.draft.method}</span>
                  <span className="pm-tab-name">{tab.title}</span>
                  {tab.dirty && <span className="pm-tab-dirty" title={t('tabs.unsaved')} />}
                </>
              )}
              {tab.kind === 'home' && (
                <>
                  <span className="pm-tab-icon"><Home size={14} /></span>
                  <span className="pm-tab-name">{tab.title}</span>
                </>
              )}
              {tab.kind === 'environment' && (
                <>
                  <span className="pm-tab-icon"><Globe2 size={14} /></span>
                  <span className="pm-tab-name">{tab.title}</span>
                </>
              )}
              {tab.kind === 'runner' && (
                <>
                  <span className="pm-tab-icon"><PlayCircle size={14} /></span>
                  <span className="pm-tab-name">{tab.title}</span>
                </>
              )}
              {tab.kind === 'settings' && (
                <>
                  <span className="pm-tab-icon"><Settings size={14} /></span>
                  <span className="pm-tab-name">{tab.title}</span>
                </>
              )}
              {tab.kind === 'collection' && (
                <>
                  <span className="pm-tab-icon"><Folder size={14} /></span>
                  <span className="pm-tab-name">{tab.title}</span>
                </>
              )}
              {tab.kind === 'httpFile' && (
                <>
                  <span className="pm-tab-icon"><FileCode2 size={14} /></span>
                  <span className="pm-tab-name">{tab.title}</span>
                  {tab.dirty && <span className="pm-tab-dirty" title={t('tabs.unsaved')} />}
                </>
              )}
              <button
                type="button"
                className="pm-tab-close"
                aria-label={t('tabs.closeTab')}
                onClick={(event) => {
                  event.stopPropagation()
                  closeTab(tab.id)
                }}
              >
                <X size={13} />
              </button>
            </div>
          )
        })}
      </div>
      <button
        type="button"
        className="pm-tab-add"
        title={t('tabs.newTab')}
        aria-label={t('tabs.newTab')}
        onClick={() => { openNewRequest(null, null) }}
      >
        <Plus size={16} />
      </button>
      <div ref={menuRef} style={{ position: 'relative' }}>
        <button
          type="button"
          className="pm-tab-add"
          aria-label={t('common.more')}
          title={t('common.more')}
          onClick={() => { setMenuOpen(previous => !previous) }}
        >
          <MoreHorizontal size={16} />
        </button>
        {menuOpen && (
          <div className="pm-dropdown" style={{ right: 0, top: 'calc(100% + 2px)' }} role="menu">
            <button
              type="button"
              className="pm-context-menu-item"
              disabled={activeTab === null || ui.tabs.length <= 1}
              onClick={() => {
                if (activeTab !== null) closeOtherTabs(activeTab.id)
                setMenuOpen(false)
              }}
            >
              {t('tabs.closeOtherTabs')}
            </button>
            <button
              type="button"
              className="pm-context-menu-item"
              disabled={ui.tabs.length === 0}
              onClick={() => {
                closeAllTabs()
                setMenuOpen(false)
              }}
            >
              {t('tabs.closeAllTabs')}
            </button>
          </div>
        )}
      </div>
      <div className="pm-tabbar-right">
        <div className="pm-env-picker">
          <Globe2 size={14} />
          <select
            aria-label={t('request.envSelector')}
            value={ui.activeEnvironmentId ?? ''}
            onChange={(event) => {
              setUi({ activeEnvironmentId: event.target.value === '' ? null : environmentIdSchema.parse(event.target.value) })
            }}
          >
            <option value="">{t('common.noEnvironment')}</option>
            {environments.map(environment => (
              <option key={environment.id} value={environment.id}>{environment.name}</option>
            ))}
          </select>
          <ChevronDown size={12} style={{ marginLeft: -18, pointerEvents: 'none' }} />
        </div>
      </div>
    </div>
  )
}
