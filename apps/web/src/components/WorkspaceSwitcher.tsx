import { useRef, useState, type ReactNode } from 'react'
import { Boxes, Check, ChevronDown, Plus } from 'lucide-react'
import type { Workspace } from '@postman-studio/shared'
import { api } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { useOutsideClick } from '../hooks/useOutsideClick'
import { PromptModal } from './PromptModal'

/** Props for the workspace switcher rendered in the rail or sidebar. */
export interface WorkspaceSwitcherProps {
  variant: 'rail' | 'sidebar'
}

export function WorkspaceSwitcher({ variant }: WorkspaceSwitcherProps): ReactNode {
  const { data, run, switchWorkspace } = useApp()
  const [open, setOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useOutsideClick(ref, open, () => { setOpen(false) })
  const workspace = data?.workspaces.find(candidate => candidate.id === data.activeWorkspaceId)

  const createWorkspace = async (name: string): Promise<boolean> => {
    const created = await run(() => api.post<Workspace>('/api/workspaces', { name, description: '' }))
    if (created === undefined) return false
    setOpen(false)
    await switchWorkspace(created.id)
    return true
  }

  const label = `${t('topbar.workspaces')}: ${workspace?.name ?? t('common.myWorkspace')}`
  return (
    <div ref={ref} className="pm-workspace-switcher" data-variant={variant}>
      <button
        type="button"
        className={variant === 'rail' ? 'pm-rail-btn' : 'pm-workspace-btn'}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => { setOpen(previous => !previous) }}
      >
        <Boxes size={variant === 'rail' ? 18 : 16} />
        {variant === 'sidebar' && (
          <>
            <span className="pm-workspace-btn-name">{workspace?.name ?? t('common.myWorkspace')}</span>
            <ChevronDown size={14} />
          </>
        )}
      </button>
      {open && (
        <div className="pm-dropdown pm-workspace-menu" role="menu">
          <div className="pm-global-search-group">{t('topbar.workspaces')}</div>
          {(data?.workspaces ?? []).map(item => (
            <button
              key={item.id}
              type="button"
              className="pm-global-search-item"
              role="menuitem"
              onClick={() => {
                setOpen(false)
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
              setOpen(false)
              setCreateOpen(true)
            }}
          >
            <Plus size={14} />
            <span>{t('topbar.newWorkspace')}</span>
          </button>
          <div className="pm-sidebar-section-hint" style={{ paddingTop: 6 }}>{t('workspace.localOnly')}</div>
        </div>
      )}
      {createOpen && (
        <PromptModal
          title={t('prompt.newWorkspace')}
          label={t('common.name')}
          placeholder={t('prompt.workspacePlaceholder')}
          confirmLabel={t('common.create')}
          onSubmit={createWorkspace}
          onClose={() => { setCreateOpen(false) }}
        />
      )}
    </div>
  )
}
