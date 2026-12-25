import { useMemo, useState, type ReactNode } from 'react'
import { CheckCircle2, Circle, Copy, Download, Globe2, MoreHorizontal, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import type { Environment, TextExport } from '@postman-studio/shared'
import { api } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { downloadText } from '../utils/format'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { ConfirmModal } from './ConfirmModal'
import { PromptModal } from './PromptModal'

/** Props for the environment list panel. */
export interface EnvironmentPanelProps {
  onNewEnvironment: () => void
  onOpenImport: () => void
}

interface MenuState {
  x: number
  y: number
  items: ContextMenuItem[]
}

export function EnvironmentPanel({ onNewEnvironment, onOpenImport }: EnvironmentPanelProps): ReactNode {
  const { data, ui, setUi, setUiUpdater, setResponse, openEnvironment, run } = useApp()
  const [search, setSearch] = useState('')
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [rename, setRename] = useState<Environment | null>(null)
  const [remove, setRemove] = useState<Environment | null>(null)

  const environments = data?.environments ?? []
  const regular = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return environments
      .filter(environment => environment.kind === 'environment')
      .filter(environment => needle === '' || environment.name.toLowerCase().includes(needle))
      .sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name))
  }, [environments, search])
  const globals = environments.find(environment => environment.kind === 'global') ?? null

  const setActive = (environment: Environment): void => {
    if (environment.kind === 'global') return
    setUi({ activeEnvironmentId: ui.activeEnvironmentId === environment.id ? null : environment.id })
  }

  const removeEnvironmentTabs = (environmentId: string): void => {
    const removed = ui.tabs
      .filter(tab => tab.kind === 'environment' && tab.environmentId === environmentId)
      .map(tab => tab.id)
    if (removed.length === 0) return
    const removedSet = new Set(removed)
    setUiUpdater((previous) => {
      const tabs = previous.tabs.filter(tab => !removedSet.has(tab.id))
      const activeTabId = previous.activeTabId !== null && removedSet.has(previous.activeTabId)
        ? (tabs[0]?.id ?? null)
        : previous.activeTabId
      return { ...previous, tabs, activeTabId }
    })
    for (const id of removed) setResponse(id, null)
  }

  const envMenu = (environment: Environment): ContextMenuItem[] => {
    const isGlobal = environment.kind === 'global'
    const items: ContextMenuItem[] = [
      { label: t('context.open'), icon: <Globe2 size={14} />, onClick: () => { openEnvironment(environment.id) } },
    ]
    if (!isGlobal) {
      const active = ui.activeEnvironmentId === environment.id
      items.push({
        label: active ? t('context.deactivate') : t('context.makeActive'),
        icon: <CheckCircle2 size={14} />,
        onClick: () => { setActive(environment) },
      })
      items.push({
        label: t('context.duplicate'),
        icon: <Copy size={14} />,
        onClick: () => {
          void run(async () => {
            const created = await api.post<Environment>(`/api/environments/${environment.id}/duplicate`)
            return created
          }, { refresh: true, successMessage: t('toast.duplicated') })
        },
      })
    }
    items.push({
      label: t('context.export'),
      icon: <Download size={14} />,
      onClick: () => {
        void run(async () => {
          const exported = await api.get<TextExport>(`/api/environments/${environment.id}/export`)
          downloadText(exported.filename, exported.content, 'application/json')
          return exported
        }, { successMessage: t('toast.exported') })
      },
    })
    if (!isGlobal) {
      items.push({ label: t('context.rename'), icon: <Pencil size={14} />, separatorBefore: true, onClick: () => { setRename(environment) } })
      items.push({ label: t('context.delete'), icon: <Trash2 size={14} />, danger: true, separatorBefore: true, onClick: () => { setRemove(environment) } })
    }
    return items
  }

  const openMenuAt = (event: React.MouseEvent, environment: Environment): void => {
    event.preventDefault()
    event.stopPropagation()
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    setMenu({ x: rect.right - 10, y: rect.bottom + 4, items: envMenu(environment) })
  }

  const renderRow = (environment: Environment): ReactNode => {
    const isGlobal = environment.kind === 'global'
    const active = !isGlobal && ui.activeEnvironmentId === environment.id
    const checkLabel = active ? t('sidebar.deactivate') : t('sidebar.makeActive')
    const checkIcon = active ? <CheckCircle2 size={16} /> : <Circle size={15} />
    return (
      <div key={environment.id} className="pm-env-row" data-active={active}>
        {isGlobal ? (
          <span className="pm-env-check" data-available="false" aria-hidden="true" />
        ) : (
          <button
            type="button"
            className="pm-env-check"
            data-selected={active}
            aria-label={checkLabel}
            title={checkLabel}
            onClick={() => { setActive(environment) }}
          >
            {checkIcon}
          </button>
        )}
        <button
          type="button"
          className="pm-env-open"
          onClick={() => { openEnvironment(environment.id) }}
          onContextMenu={(event) => {
            event.preventDefault()
            setMenu({ x: event.clientX, y: event.clientY, items: envMenu(environment) })
          }}
        >
          <Globe2 size={15} />
          <span className="pm-env-name">{isGlobal ? t('environment.globals') : environment.name}</span>
          {active && <span className="pm-badge" data-tone="success">{t('environment.active')}</span>}
        </button>
        <div className="pm-tree-row-actions" data-actions-open="true">
          <button
            type="button"
            className="pm-icon-btn"
            data-size="small"
            aria-label={t('common.more')}
            onClick={(event) => { openMenuAt(event, environment) }}
          >
            <MoreHorizontal size={14} />
          </button>
        </div>
      </div>
    )
  }

  const submitRename = async (value: string): Promise<boolean> => {
    if (rename === null) return false
    const result = await run(() => api.patch(`/api/environments/${rename.id}`, { name: value }), { refresh: true })
    if (result === undefined) return false
    setUiUpdater(previous => ({
      ...previous,
      tabs: previous.tabs.map(tab => (
        tab.kind === 'environment' && tab.environmentId === rename.id ? { ...tab, title: value } : tab
      )),
    }))
    return true
  }

  return (
    <div>
      {environments.some(environment => environment.kind === 'environment') && (
        <div className="pm-tree-toolbar">
          <div className="pm-search" style={{ flex: 1 }}>
            <Search size={14} />
            <input
              value={search}
              placeholder={t('sidebar.searchCollections')}
              aria-label={t('sidebar.searchCollections')}
              onChange={(event) => { setSearch(event.target.value) }}
            />
          </div>
        </div>
      )}
      {regular.length === 0 && search === '' ? (
        <div className="pm-tree-empty">
          <div className="pm-empty-art"><Globe2 size={30} /></div>
          <p className="pm-empty-title">{t('sidebar.emptyEnvironmentsTitle')}</p>
          <p className="pm-empty-hint">{t('sidebar.emptyEnvironmentsHint')}</p>
          <button type="button" className="pm-btn" data-variant="primary" onClick={onNewEnvironment}>
            <Plus size={14} /> {t('sidebar.newEnvironment')}
          </button>
          <button type="button" className="pm-btn" onClick={onOpenImport}>
            {t('sidebar.import')}
          </button>
        </div>
      ) : (
        <div className="pm-env-list">
          {regular.length === 0 && <div className="pm-sidebar-section-hint">{t('sidebar.searchNoResults')}</div>}
          {regular.map(renderRow)}
        </div>
      )}
      {globals !== null && (
        <>
          <div className="pm-env-globals-divider" />
          <div className="pm-env-list">{renderRow(globals)}</div>
          <div className="pm-sidebar-section-hint">{t('environment.globalsHint')}</div>
        </>
      )}
      {menu !== null && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => { setMenu(null) }} />}
      {rename !== null && (
        <PromptModal
          title={t('prompt.renameEnvironment')}
          label={t('common.name')}
          initialValue={rename.name}
          confirmLabel={t('common.save')}
          onSubmit={submitRename}
          onClose={() => { setRename(null) }}
        />
      )}
      {remove !== null && (
        <ConfirmModal
          title={t('common.deleteConfirmTitle', { name: remove.name })}
          message={t('modal.confirmDeleteEnvironment', { name: remove.name })}
          onConfirm={async () => {
            const environment = remove
            const result = await run(async () => {
              await api.delete(`/api/environments/${environment.id}`)
              return true
            }, { refresh: true, successMessage: t('toast.environmentDeleted') })
            if (result === undefined) return false
            if (ui.activeEnvironmentId === environment.id) setUi({ activeEnvironmentId: null })
            removeEnvironmentTabs(environment.id)
            return true
          }}
          onClose={() => { setRemove(null) }}
        />
      )}
    </div>
  )
}
