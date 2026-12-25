import { useState, type ReactNode } from 'react'
import { Terminal, Trash2, X } from 'lucide-react'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { formatClock } from '../utils/format'

export function ConsoleDrawer(): ReactNode {
  const { activeTab, responses, setConsoleOpen } = useApp()
  const response = activeTab !== null && activeTab.kind === 'request' ? responses[activeTab.id] ?? null : null
  const executedAt = response?.executedAt ?? null
  const [clearedFor, setClearedFor] = useState<string | null>(null)
  const logs = response === null || clearedFor === executedAt ? [] : response.consoleLogs

  return (
    <div className="pm-console-drawer" aria-label={t('response.console')}>
      <div className="pm-console-header">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Terminal size={14} /> {t('response.console')}</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            type="button"
            className="pm-btn"
            data-size="compact"
            disabled={logs.length === 0}
            onClick={() => { setClearedFor(executedAt) }}
          >
            <Trash2 size={12} /> {t('response.clearConsole')}
          </button>
          <button type="button" className="pm-icon-btn" data-size="small" aria-label={t('common.close')} onClick={() => { setConsoleOpen(false) }}>
            <X size={14} />
          </button>
        </div>
      </div>
      <div className="pm-console-body">
        {logs.length === 0 ? (
          <div className="pm-console-empty">{t('response.consoleEmpty')}</div>
        ) : (
          logs.map((entry, index) => (
            <div key={`${entry.timestamp}-${String(index)}`} className="pm-console-line" data-level={entry.level}>
              <span className="pm-console-time">{formatClock(entry.timestamp)}</span>
              <span>{entry.message}</span>
            </div>
          ))
        )}
      </div>
    </div>
  )
}
