import { useMemo, useState, type ReactNode } from 'react'
import { ExternalLink, History, Search, Trash2 } from 'lucide-react'
import type { HistorySummary } from '@postman-studio/shared'
import { api } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { formatClock, formatDuration, historyDayGroup } from '../utils/format'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'

function statusTone(entry: HistorySummary): 'success' | 'redirect' | 'warn' | 'error' {
  if (entry.error !== null || entry.status === null) return 'error'
  if (entry.status >= 500) return 'error'
  if (entry.status >= 400) return 'warn'
  if (entry.status >= 300) return 'redirect'
  return 'success'
}

export function HistoryPanel(): ReactNode {
  const { data, openHistoryEntry, run } = useApp()
  const [search, setSearch] = useState('')
  const [menu, setMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null)

  const history = data?.history ?? []
  const groups = useMemo(() => {
    const needle = search.trim().toLowerCase()
    const filtered = needle === ''
      ? history
      : history.filter(entry => (
        entry.name.toLowerCase().includes(needle)
        || entry.url.toLowerCase().includes(needle)
        || entry.method.toLowerCase().includes(needle)
      ))
    const grouped: Record<'today' | 'yesterday' | 'earlier', HistorySummary[]> = { today: [], yesterday: [], earlier: [] }
    for (const entry of filtered) grouped[historyDayGroup(entry.sentAt)].push(entry)
    return grouped
  }, [history, search])

  const deleteEntry = async (entry: HistorySummary): Promise<void> => {
    await run(() => api.delete(`/api/history/${entry.id}`), { refresh: true })
  }

  const entryMenu = (entry: HistorySummary): ContextMenuItem[] => [
    { label: t('history.open'), icon: <ExternalLink size={14} />, onClick: () => { void openHistoryEntry(entry.id) } },
    { label: t('history.delete'), icon: <Trash2 size={14} />, danger: true, separatorBefore: true, onClick: () => { void deleteEntry(entry) } },
  ]

  const renderItem = (entry: HistorySummary): ReactNode => (
    <div
      key={entry.id}
      className="pm-history-item"
      role="button"
      tabIndex={0}
      onClick={() => { void openHistoryEntry(entry.id) }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          void openHistoryEntry(entry.id)
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        setMenu({ x: event.clientX, y: event.clientY, items: entryMenu(entry) })
      }}
    >
      <div className="pm-history-main">
        <div className="pm-history-top">
          <span className={`pm-history-method pm-method-${entry.method.toLowerCase()}`}>{entry.method}</span>
          <span className="pm-history-name">{entry.name}</span>
          <span className="pm-history-time">{formatClock(entry.sentAt)}</span>
        </div>
        <div className="pm-history-url">{entry.url}</div>
        <div className="pm-history-meta">
          <span className="pm-history-status" data-state={statusTone(entry)}>
            {entry.status === null ? t('common.failed') : `${String(entry.status)} ${entry.statusText}`}
          </span>
          <span>{formatDuration(entry.durationMs)}</span>
        </div>
      </div>
      <button
        type="button"
        className="pm-icon-btn pm-history-delete"
        data-size="small"
        aria-label={t('history.delete')}
        title={t('history.delete')}
        onClick={(event) => {
          event.stopPropagation()
          void deleteEntry(entry)
        }}
      >
        <Trash2 size={14} />
      </button>
    </div>
  )

  return (
    <div>
      {history.length > 0 && (
        <div className="pm-tree-toolbar">
          <div className="pm-search" style={{ flex: 1 }}>
            <Search size={14} />
            <input
              value={search}
              placeholder={t('sidebar.searchHistory')}
              aria-label={t('sidebar.searchHistory')}
              onChange={(event) => { setSearch(event.target.value) }}
            />
          </div>
        </div>
      )}
      {history.length === 0 ? (
        <div className="pm-tree-empty">
          <div className="pm-empty-art"><History size={30} /></div>
          <p className="pm-empty-title">{t('sidebar.emptyHistoryTitle')}</p>
          <p className="pm-empty-hint">{t('sidebar.emptyHistoryHint')}</p>
        </div>
      ) : (
        <div className="pm-history-groups">
          {groups.today.length > 0 && (
            <div>
              <div className="pm-history-group-label">{t('sidebar.historyToday')}</div>
              {groups.today.map(renderItem)}
            </div>
          )}
          {groups.yesterday.length > 0 && (
            <div>
              <div className="pm-history-group-label">{t('sidebar.historyYesterday')}</div>
              {groups.yesterday.map(renderItem)}
            </div>
          )}
          {groups.earlier.length > 0 && (
            <div>
              <div className="pm-history-group-label">{t('sidebar.historyEarlier')}</div>
              {groups.earlier.map(renderItem)}
            </div>
          )}
          {groups.today.length === 0 && groups.yesterday.length === 0 && groups.earlier.length === 0 && (
            <div className="pm-sidebar-section-hint">{t('sidebar.searchNoResults')}</div>
          )}
        </div>
      )}
      {menu !== null && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => { setMenu(null) }} />}
    </div>
  )
}
