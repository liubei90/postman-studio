import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Folder,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Wrench,
  X,
} from 'lucide-react'
import type {
  AcpAssistantMessage,
  AcpConfigOptionView,
  AcpToolCallView,
  AcpWorkspaceState,
} from '@postman-studio/shared'
import { api, errorMessage } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'

/** Props for the docked ACP assistant panel. */
export interface AcpPanelProps {
  workspaceId: string
  onClose: () => void
}

interface CancelGuard {
  cancelled: boolean
}

function isCancelled(guard: CancelGuard): boolean {
  return guard.cancelled
}

function statusKey(
  state: AcpWorkspaceState | null,
  loading: boolean,
  connecting: boolean,
): 'idle' | 'starting' | 'running' | 'ready' | 'error' {
  if (connecting) return 'starting'
  if (loading && state === null) return 'idle'
  if (state === null) return 'idle'
  if (state.status === 'error') return 'error'
  if (state.running) return state.status === 'starting' ? 'starting' : 'running'
  if (state.sessionId !== null) return 'ready'
  return 'idle'
}

function statusLabel(state: AcpWorkspaceState | null, loading: boolean, connecting: boolean): string {
  if (connecting) return t('acp.status.starting')
  if (loading && state === null) return t('common.loading')
  if (state === null) return t('acp.status.ready')
  if (state.status === 'error') return t('acp.status.error')
  if (state.running) return state.status === 'starting' ? t('acp.status.starting') : t('acp.status.running')
  return t('acp.status.ready')
}

function toolStatusLabel(status: string): string {
  switch (status) {
    case 'completed': return t('acp.toolStatus.completed')
    case 'failed': return t('acp.toolStatus.failed')
    case 'in_progress': return t('acp.toolStatus.inProgress')
    default: return t('acp.toolStatus.pending')
  }
}

function configOptionLabel(option: AcpConfigOptionView): string {
  if (option.id === 'model') return t('acp.config.model')
  if (option.id === 'reasoning_effort') return t('acp.config.reasoningEffort')
  return option.name
}

function configGroupLabel(group: { group: string; name: string }): string {
  const name = group.name.trim()
  if (name !== '') return name
  return group.group
}

function selectedConfigGroup(option: AcpConfigOptionView): string | null {
  if (option.type !== 'select' || typeof option.currentValue !== 'string') return null
  for (const group of option.groups) {
    if (!group.options.some(choice => choice.value === option.currentValue)) continue
    if (group.name.trim() === '' && group.group === 'default') return null
    return configGroupLabel(group)
  }
  return null
}

function ConfigOptionChoices({ option }: { option: AcpConfigOptionView }): ReactNode {
  if (option.type === 'boolean') {
    return (
      <>
        <option value="true">{t('acp.config.on')}</option>
        <option value="false">{t('acp.config.off')}</option>
      </>
    )
  }
  return (
    <>
      {option.groups.map((group) => {
        const choices = group.options.map(choice => (
          <option key={choice.value} value={choice.value}>{choice.name}</option>
        ))
        if (group.name.trim() === '' && group.group === 'default') {
          return <Fragment key={group.group}>{choices}</Fragment>
        }
        return <optgroup key={group.group} label={configGroupLabel(group)}>{choices}</optgroup>
      })}
    </>
  )
}

interface AcpConfigBarProps {
  state: AcpWorkspaceState | null
  loading: boolean
  connecting: boolean
  savingConfig: string | null
  resetting: boolean
  onConfigChange: (option: AcpConfigOptionView, rawValue: string) => void
}

function AcpConfigBar({
  state,
  loading,
  connecting,
  savingConfig,
  resetting,
  onConfigChange,
}: AcpConfigBarProps): ReactNode {
  if (connecting || (state === null && loading)) {
    return (
      <div className="pm-acp-config">
        <div className="pm-acp-config-loading" role="status">
          <span className="pm-spinner pm-spinner-xs" aria-hidden="true" />
          <span>{t('acp.config.loading')}</span>
        </div>
      </div>
    )
  }
  if (state === null || state.configOptions.length === 0) {
    return (
      <div className="pm-acp-config">
        <div className="pm-acp-config-empty">{t('acp.config.unavailable')}</div>
      </div>
    )
  }
  return (
    <div className="pm-acp-config" role="group" aria-label={t('acp.config.title')}>
      {state.configOptions.map((option) => {
        const selectedGroup = selectedConfigGroup(option)
        return (
          <label key={option.id} className="pm-acp-config-field">
            <span className="pm-acp-config-label-row">
              <span className="pm-acp-config-label">{configOptionLabel(option)}</span>
              {selectedGroup !== null && (
                <span className="pm-acp-config-group" title={selectedGroup}>{selectedGroup}</span>
              )}
            </span>
            <select
              className="pm-acp-select"
              aria-label={configOptionLabel(option)}
              value={String(option.currentValue)}
              disabled={state.running || resetting || savingConfig !== null}
              onChange={(event) => { onConfigChange(option, event.target.value) }}
            >
              <ConfigOptionChoices option={option} />
            </select>
          </label>
        )
      })}
    </div>
  )
}

function ToolCallCard({ tool }: { tool: AcpToolCallView }): ReactNode {
  let icon: ReactNode
  switch (tool.status) {
    case 'completed':
      icon = <CheckCircle2 className="pm-acp-tool-icon" size={13} aria-hidden="true" />
      break
    case 'failed':
      icon = <AlertCircle className="pm-acp-tool-icon" size={13} aria-hidden="true" />
      break
    case 'in_progress':
    case 'pending':
      icon = <span className="pm-spinner pm-spinner-xs pm-acp-tool-icon" aria-hidden="true" />
      break
    default:
      icon = <Wrench className="pm-acp-tool-icon" size={13} aria-hidden="true" />
  }
  return (
    <div className="pm-acp-tool" data-status={tool.status}>
      <div className="pm-acp-tool-row">
        {icon}
        <span className="pm-acp-tool-title">{tool.title}</span>
        <span className="pm-acp-tool-status">{toolStatusLabel(tool.status)}</span>
      </div>
      {tool.detail !== null && tool.detail !== '' && (
        <details className="pm-acp-tool-detail">
          <summary>{t('acp.toolDetails')}</summary>
          <pre className="pm-acp-tool-pre">{tool.detail}</pre>
        </details>
      )}
    </div>
  )
}

function AssistantTurn({ message }: { message: AcpAssistantMessage }): ReactNode {
  return (
    <div className="pm-acp-message" data-role="assistant">
      {message.thought !== '' && (
        <details className="pm-acp-thought">
          <summary>{t('acp.thought')}</summary>
          <p className="pm-acp-thought-body">{message.thought}</p>
        </details>
      )}
      {message.text !== '' && <p className="pm-acp-assistant-text">{message.text}</p>}
      {message.toolCalls.length > 0 && (
        <div className="pm-acp-tools">
          {message.toolCalls.map(tool => <ToolCallCard key={tool.toolCallId} tool={tool} />)}
        </div>
      )}
      {message.status === 'streaming' && (
        <div className="pm-acp-progress" role="status">
          <span className="pm-spinner pm-spinner-xs" aria-hidden="true" />
          <span>{t('acp.working')}</span>
        </div>
      )}
      {message.status === 'error' && message.error !== null && (
        <div className="pm-acp-message-error" role="alert">
          <AlertCircle size={13} aria-hidden="true" />
          <span>{message.error}</span>
        </div>
      )}
      {message.status === 'cancelled' && (
        <div className="pm-acp-message-note">{t('acp.turnCancelled')}</div>
      )}
    </div>
  )
}

/**
 * Right-side ACP assistant conversation for the active workspace. Transcript state lives on
 * the host; this panel polls while a turn runs and refreshes the workspace snapshot after tools act.
 * @param props - Bound workspace and close callback.
 * @returns Docked assistant panel.
 */
export function AcpPanel({ workspaceId, onClose }: AcpPanelProps): ReactNode {
  const { data, refresh } = useApp()
  const [state, setState] = useState<AcpWorkspaceState | null>(null)
  const [loading, setLoading] = useState(true)
  const [connecting, setConnecting] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const [requestError, setRequestError] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [savingConfig, setSavingConfig] = useState<string | null>(null)
  const messageListRef = useRef<HTMLDivElement | null>(null)
  const wasRunning = useRef(false)
  const running = state?.running === true
  const workspaceName = data?.workspaces.find(item => item.id === workspaceId)?.name ?? t('common.workspace')
  const dotStatus = statusKey(state, loading, connecting)

  useEffect(() => {
    const guard = { cancelled: false }
    setLoading(true)
    void (async () => {
      try {
        const next = await api.get<AcpWorkspaceState>('/api/acp/state?workspaceId=' + encodeURIComponent(workspaceId))
        if (isCancelled(guard)) return
        setState(next)
        setRequestError(null)
        setLoading(false)
        if (!isCancelled(guard) && next.status === 'idle' && next.sessionId === null && !next.running) {
          setConnecting(true)
          try {
            const connected = await api.post<AcpWorkspaceState>('/api/acp/connect', { workspaceId })
            if (isCancelled(guard)) return
            setState(connected)
            setRequestError(null)
          }
          catch (error) {
            if (!isCancelled(guard)) setRequestError(errorMessage(error))
          }
          finally {
            if (!isCancelled(guard)) setConnecting(false)
          }
        }
      }
      catch (error) {
        if (isCancelled(guard)) return
        setRequestError(errorMessage(error))
        setLoading(false)
      }
    })()
    return () => { guard.cancelled = true }
  }, [workspaceId, reloadToken])

  useEffect(() => {
    if (!running) return undefined
    const guard = { cancelled: false }
    let inFlight = false
    const poll = async (): Promise<void> => {
      if (isCancelled(guard) || inFlight) return
      inFlight = true
      try {
        const next = await api.get<AcpWorkspaceState>('/api/acp/state?workspaceId=' + encodeURIComponent(workspaceId))
        if (isCancelled(guard)) return
        setState(next)
        setRequestError(null)
      }
      catch (error) {
        if (!isCancelled(guard)) setRequestError(errorMessage(error))
      }
      finally {
        inFlight = false
      }
    }
    const timer = setInterval(() => { void poll() }, 500)
    return () => {
      guard.cancelled = true
      clearInterval(timer)
    }
  }, [running, workspaceId])

  const syncWorkspace = useCallback(async (): Promise<void> => {
    try {
      await refresh()
    }
    catch (_refreshError) {
      // The next ACP poll or user refresh retries the workspace snapshot.
    }
  }, [refresh])

  useEffect(() => {
    const previousRunning = wasRunning.current
    wasRunning.current = running
    if (running) {
      const timer = setInterval(() => { void syncWorkspace() }, 1500)
      return () => { clearInterval(timer) }
    }
    if (previousRunning) void syncWorkspace()
    return undefined
  }, [running, syncWorkspace])

  useEffect(() => {
    if (!running) setCancelling(false)
  }, [running])

  const progressKey = useMemo(() => {
    if (state === null) return ''
    const last = state.messages[state.messages.length - 1]
    if (last === undefined) return ''
    if (last.role === 'user') return last.id
    const tools = last.toolCalls.map(tool => tool.toolCallId + ':' + tool.status + ':' + String(tool.detail?.length ?? 0)).join(',')
    return last.id + ':' + last.status + ':' + String(last.text.length) + ':' + String(last.thought.length) + ':' + tools
  }, [state])

  useEffect(() => {
    const list = messageListRef.current
    if (list !== null) list.scrollTop = list.scrollHeight
  }, [progressKey])

  const submitPrompt = async (): Promise<void> => {
    const text = draft.trim()
    if (text === '' || submitting || state?.running === true) return
    setSubmitting(true)
    try {
      const next = await api.post<AcpWorkspaceState>('/api/acp/send', { workspaceId, text })
      setState(next)
      setDraft('')
      setRequestError(null)
    }
    catch (error) {
      setRequestError(errorMessage(error))
    }
    finally {
      setSubmitting(false)
    }
  }

  const cancelTurn = async (): Promise<void> => {
    if (state?.running !== true || cancelling) return
    setCancelling(true)
    try {
      const next = await api.post<AcpWorkspaceState>('/api/acp/cancel', { workspaceId })
      setState(next)
      setRequestError(null)
    }
    catch (error) {
      setRequestError(errorMessage(error))
      setCancelling(false)
    }
  }

  const resetConversation = async (): Promise<void> => {
    if (state === null || resetting || state.running) return
    setResetting(true)
    try {
      const next = await api.post<AcpWorkspaceState>('/api/acp/reset', { workspaceId })
      setState(next)
      setDraft('')
      setRequestError(null)
      setCancelling(false)
      if (next.status === 'idle' && !next.running) {
        setConnecting(true)
        try {
          const connected = await api.post<AcpWorkspaceState>('/api/acp/connect', { workspaceId })
          setState(connected)
          setRequestError(null)
        }
        catch (error) {
          setRequestError(errorMessage(error))
        }
        finally {
          setConnecting(false)
        }
      }
    }
    catch (error) {
      setRequestError(errorMessage(error))
    }
    finally {
      setResetting(false)
    }
  }

  const changeConfig = async (option: AcpConfigOptionView, rawValue: string): Promise<void> => {
    if (savingConfig !== null || state?.running === true) return
    const value: string | boolean = option.type === 'boolean' ? rawValue === 'true' : rawValue
    setSavingConfig(option.id)
    try {
      const next = await api.post<AcpWorkspaceState>('/api/acp/config', {
        workspaceId,
        configId: option.id,
        value,
      })
      setState(next)
      setRequestError(null)
    }
    catch (error) {
      setRequestError(errorMessage(error))
    }
    finally {
      setSavingConfig(null)
    }
  }

  const handleDraftKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter' || event.shiftKey) return
    event.preventDefault()
    if (event.nativeEvent.isComposing) return
    void submitPrompt()
  }

  const initialLoadFailed = state === null && !loading && requestError !== null
  const hasAssistantError = state?.error !== null && state?.error !== undefined
    && state.messages.some(item => item.role === 'assistant' && item.error === state.error)
  const bannerError = requestError ?? (state?.error !== null && state?.error !== undefined && !hasAssistantError ? state.error : null)
  const emptyConversation = state !== null && state.messages.length === 0

  return (
    <aside className="pm-acp-panel" aria-label={t('acp.title')}>
      <div className="pm-acp-header">
        <div className="pm-acp-heading">
          <div className="pm-acp-title-row">
            <Sparkles size={15} aria-hidden="true" />
            <h2 className="pm-acp-title">{t('acp.title')}</h2>
          </div>
          <div className="pm-acp-subtitle">
            <span className="pm-acp-dot" data-status={dotStatus} aria-hidden="true" />
            <span>{statusLabel(state, loading, connecting)}</span>
          </div>
        </div>
        <div className="pm-acp-header-actions">
          <button
            type="button"
            className="pm-icon-btn"
            data-size="small"
            title={t('acp.newConversation')}
            aria-label={t('acp.newConversation')}
            disabled={state === null || resetting || state.running || (emptyConversation && state.error === null)}
            onClick={() => { void resetConversation() }}
          >
            <RotateCcw size={14} />
          </button>
          <button
            type="button"
            className="pm-icon-btn"
            data-size="small"
            title={t('acp.close')}
            aria-label={t('acp.close')}
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>
      </div>
      <div className="pm-acp-scope" title={workspaceName}>
        <Folder size={12} aria-hidden="true" />
        <span className="pm-acp-scope-label">{t('acp.workspaceScope', { name: workspaceName })}</span>
      </div>
      <AcpConfigBar
        state={state}
        loading={loading}
        connecting={connecting}
        savingConfig={savingConfig}
        resetting={resetting}
        onConfigChange={(option, value) => { void changeConfig(option, value) }}
      />
      <div className="pm-acp-body" ref={messageListRef} role="log" aria-live="polite" aria-busy={loading || running}>
        {state === null && loading && (
          <div className="pm-acp-centered" role="status">
            <span className="pm-spinner" aria-hidden="true" />
            <span>{t('common.loading')}</span>
          </div>
        )}
        {initialLoadFailed && (
          <div className="pm-acp-centered pm-acp-centered-error" role="alert">
            <AlertCircle size={20} aria-hidden="true" />
            <p className="pm-acp-empty-hint">{requestError}</p>
            <button type="button" className="pm-btn" data-size="compact" onClick={() => { setReloadToken(previous => previous + 1) }}>
              {t('common.retry')}
            </button>
          </div>
        )}
        {state !== null && (
          <>
            {bannerError !== null && (
              <div className="pm-acp-notice" role="alert">
                <AlertCircle size={13} aria-hidden="true" />
                <span>{bannerError}</span>
              </div>
            )}
            {emptyConversation && (
              <div className="pm-acp-empty">
                <div className="pm-acp-empty-icon" aria-hidden="true">
                  <Sparkles size={18} />
                </div>
                <p className="pm-acp-empty-title">{t('acp.emptyTitle')}</p>
                <p className="pm-acp-empty-hint">{t('acp.emptyHint')}</p>
              </div>
            )}
            {state.messages.map(message => (
              message.role === 'user'
                ? (
                  <div key={message.id} className="pm-acp-message" data-role="user">
                    <div className="pm-acp-user-bubble">{message.text}</div>
                  </div>
                )
                : <AssistantTurn key={message.id} message={message} />
            ))}
          </>
        )}
      </div>
      <div className="pm-acp-composer">
        <textarea
          className="pm-acp-textarea"
          value={draft}
          rows={2}
          placeholder={t('acp.placeholder')}
          aria-label={t('acp.placeholder')}
          onChange={(event) => { setDraft(event.target.value) }}
          onKeyDown={handleDraftKeyDown}
          disabled={state === null && loading}
        />
        <div className="pm-acp-composer-row">
          <span className="pm-acp-kbd-hint">{t('acp.keyboardHint')}</span>
          <div className="pm-acp-composer-actions">
            {running && (
              <button
                type="button"
                className="pm-btn"
                data-size="compact"
                data-variant="outline"
                disabled={cancelling}
                onClick={() => { void cancelTurn() }}
              >
                <Square size={11} aria-hidden="true" /> {cancelling ? t('acp.stopping') : t('acp.stop')}
              </button>
            )}
            <button
              type="button"
              className="pm-btn"
              data-size="compact"
              data-variant="primary"
              disabled={draft.trim() === '' || submitting || state?.running === true || (state === null && loading)}
              onClick={() => { void submitPrompt() }}
            >
              <Send size={12} aria-hidden="true" /> {submitting ? t('common.sending') : t('acp.sendButton')}
            </button>
          </div>
        </div>
      </div>
    </aside>
  )
}
