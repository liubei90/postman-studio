import { useRef, useState, type ReactNode } from 'react'
import { Braces, ChevronDown, Copy, FileCode2 } from 'lucide-react'
import type { CodegenResult, RequestTabState } from '@postman-studio/shared'
import { api, errorMessage } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { useOutsideClick } from '../hooks/useOutsideClick'
import { METHOD_OPTIONS } from '../utils/methods'
import { parseQueryParams, syncPathVariables } from '../utils/url'
import { copyText } from '../utils/format'

/** Props for the request line: method, URL and send controls. */
export interface UrlBarProps {
  tab: RequestTabState
  onOpenCode: () => void
  onOpenRawRequest: () => void
}

export function UrlBar({ tab, onOpenCode, onOpenRawRequest }: UrlBarProps): ReactNode {
  const { data, ui, updateRequestDraft, sendRequestTab, sending, toast } = useApp()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  useOutsideClick(menuRef, menuOpen, () => { setMenuOpen(false) })
  const isSending = sending[tab.id] === true
  const draft = tab.draft
  const methodInList = (METHOD_OPTIONS as readonly string[]).includes(draft.method)

  const changeUrl = (value: string): void => {
    updateRequestDraft(tab.id, current => ({
      ...current,
      url: value,
      params: parseQueryParams(value, current.params),
      pathVariables: syncPathVariables(value, current.pathVariables),
    }))
  }

  const copyAsCurl = async (): Promise<void> => {
    if (data === null) return
    setMenuOpen(false)
    try {
      const snippet = await api.post<CodegenResult>('/api/codegen', {
        workspaceId: data.activeWorkspaceId,
        request: draft,
        collectionId: tab.collectionId,
        environmentId: ui.activeEnvironmentId,
        language: 'curl',
      })
      const ok = await copyText(snippet.code)
      toast(ok ? t('toast.codeCopied') : t('common.copyFailed'), ok ? 'success' : 'error')
    }
    catch (error) {
      toast(errorMessage(error), 'error')
    }
  }

  return (
    <div className="pm-url-row">
      <div className="pm-url-group">
        <div className="pm-method-select">
          <select
            className={`pm-method-${draft.method.toLowerCase()}`}
            value={draft.method}
            aria-label={t('request.methodLabel')}
            onChange={(event) => {
              const method = event.target.value
              updateRequestDraft(tab.id, current => ({ ...current, method }))
            }}
          >
            {!methodInList && <option value={draft.method}>{draft.method}</option>}
            {METHOD_OPTIONS.map(method => (
              <option key={method} value={method}>{method}</option>
            ))}
          </select>
        </div>
        <input
          className="pm-url-input"
          value={draft.url}
          placeholder={t('request.urlPlaceholder')}
          aria-label={t('request.urlPlaceholder')}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => { changeUrl(event.target.value) }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              if (!isSending) void sendRequestTab(tab.id)
            }
          }}
        />
      </div>
      <div className="pm-send-split">
        <button
          type="button"
          className="pm-send-btn"
          disabled={isSending}
          onClick={() => { void sendRequestTab(tab.id) }}
          title="Ctrl/Cmd + Enter"
        >
          {isSending && <span className="pm-spinner" style={{ width: 13, height: 13, borderTopColor: '#fff', borderColor: 'rgba(255,255,255,.35)' }} />}
          {isSending ? t('request.sending') : t('request.send')}
        </button>
        <div ref={menuRef} className="pm-send-menu">
          <button
            type="button"
            className="pm-send-arrow"
            aria-label={t('request.sendMenu')}
            title={t('request.sendMenu')}
            disabled={isSending}
            onClick={() => { setMenuOpen(previous => !previous) }}
          >
            <ChevronDown size={15} />
          </button>
          {menuOpen && (
            <div className="pm-dropdown" style={{ right: 0, top: 'calc(100% + 4px)', minWidth: 200 }} role="menu">
              <button
                type="button"
                className="pm-context-menu-item"
                onClick={() => {
                  setMenuOpen(false)
                  onOpenRawRequest()
                }}
              >
                <FileCode2 size={14} /> {t('request.viewRawRequest')}
              </button>
              <button type="button" className="pm-context-menu-item" onClick={() => { void copyAsCurl() }}>
                <Copy size={14} /> {t('context.copyAsCurl')}
              </button>
              <button
                type="button"
                className="pm-context-menu-item"
                onClick={() => {
                  setMenuOpen(false)
                  onOpenCode()
                }}
              >
                <Braces size={14} /> {t('common.code')}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
