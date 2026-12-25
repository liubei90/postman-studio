import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import {
  Braces,
  ChevronDown,
  Cookie,
  FileCode2,
  Globe2,
  Save,
} from 'lucide-react'
import type { RequestBody, RequestDefinition, RequestTabState } from '@postman-studio/shared'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { AuthEditor } from './AuthEditor'
import { BodyEditor } from './BodyEditor'
import { CodeModal } from './CodeModal'
import { KeyValueEditor } from './KeyValueEditor'
import { ParamsEditor } from './ParamsEditor'
import { RequestSettingsEditor } from './RequestSettingsEditor'
import { RawRequestModal } from './RawRequestModal'
import { ResponsePane } from './ResponsePane'
import { SaveRequestModal } from './SaveRequestModal'
import { ScriptEditor } from './ScriptEditor'
import { UrlBar } from './UrlBar'
import { useOutsideClick } from '../hooks/useOutsideClick'

/** Props for one request tab workspace. */
export interface RequestWorkspaceProps {
  tab: RequestTabState
  onOpenCookies: () => void
}

type RequestTabKey = 'params' | 'authorization' | 'headers' | 'body' | 'preRequest' | 'tests' | 'settings'

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function bodyHasContent(body: RequestBody): boolean {
  if (body.mode === 'none') return false
  if (body.mode === 'raw') return body.raw.trim() !== ''
  if (body.mode === 'urlencoded') return body.urlencoded.some(row => row.enabled && row.key.trim() !== '')
  if (body.mode === 'form-data') return body.formData.some(row => row.enabled && row.key.trim() !== '')
  if (body.mode === 'binary') return body.binary !== null && body.binary.dataBase64 !== ''
  return body.graphql.query.trim() !== ''
}

export function RequestWorkspace({ tab, onOpenCookies }: RequestWorkspaceProps): ReactNode {
  const {
    data,
    ui,
    responses,
    sending,
    updateRequestDraft,
    saveRequestTab,
    sendRequestTab,
    setUi,
  } = useApp()
  const [subtab, setSubtab] = useState<RequestTabKey>('params')
  const [saveMenuOpen, setSaveMenuOpen] = useState(false)
  const [saveModal, setSaveModal] = useState<{ initialName: string } | null>(null)
  const [codeOpen, setCodeOpen] = useState(false)
  const [rawRequestOpen, setRawRequestOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  const saveMenuRef = useRef<HTMLDivElement>(null)
  const splitRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ startX: number; startY: number; startSplit: number; layout: 'vertical' | 'horizontal' } | null>(null)
  useOutsideClick(saveMenuRef, saveMenuOpen, () => { setSaveMenuOpen(false) })

  const draft = tab.draft
  const isSaving = sending[tab.id] === true
  const response = responses[tab.id] ?? null
  const collection = data?.collections.find(candidate => candidate.id === tab.collectionId) ?? null
  const dirty = tab.dirty

  const save = async (): Promise<void> => {
    if (tab.requestId === null) {
      setSaveModal({ initialName: draft.name })
      return
    }
    if (!dirty) return
    await saveRequestTab(tab.id)
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey)) return
      if (event.key === 'Enter') {
        event.preventDefault()
        void sendRequestTab(tab.id)
      }
      if (event.key.toLowerCase() === 's') {
        event.preventDefault()
        if (tab.requestId === null) setSaveModal({ initialName: tab.draft.name })
        else if (tab.dirty) void saveRequestTab(tab.id)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [saveRequestTab, sendRequestTab, tab.draft.name, tab.dirty, tab.id, tab.requestId])

  const onSplitPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      startSplit: ui.responseSplit,
      layout: ui.responseLayout,
    }
    setDragging(true)
  }

  const onSplitPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    const rect = splitRef.current?.getBoundingClientRect()
    if (drag === null || rect === undefined) return
    if (drag.layout === 'vertical') {
      const delta = ((event.clientY - drag.startY) / rect.height) * 100
      setUi({ responseSplit: clamp(drag.startSplit - delta, 15, 85) })
    }
    else {
      const delta = ((event.clientX - drag.startX) / rect.width) * 100
      setUi({ responseSplit: clamp(drag.startSplit - delta, 20, 80) })
    }
  }

  const onSplitPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    dragRef.current = null
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const updateHeaders = (rows: RequestDefinition['headers']): void => {
    updateRequestDraft(tab.id, current => ({ ...current, headers: rows }))
  }

  const tabDefs: Array<{ key: RequestTabKey; label: string; count?: number; dot?: boolean }> = [
    { key: 'params', label: t('request.params'), count: draft.params.filter(row => row.enabled && row.key.trim() !== '').length },
    { key: 'authorization', label: t('request.authorization') },
    { key: 'headers', label: t('request.headers'), count: draft.headers.filter(row => row.enabled && row.key.trim() !== '').length },
    { key: 'body', label: t('request.body'), dot: bodyHasContent(draft.body) },
    { key: 'preRequest', label: t('request.preRequestScript'), dot: draft.scripts.preRequest.trim() !== '' },
    { key: 'tests', label: t('request.tests'), dot: draft.scripts.test.trim() !== '' },
    { key: 'settings', label: t('request.settings') },
  ]

  const renderPanel = (): ReactNode => {
    if (subtab === 'params') return <ParamsEditor tabId={tab.id} draft={draft} />
    if (subtab === 'authorization') return <AuthEditor tabId={tab.id} auth={draft.auth} />
    if (subtab === 'headers') {
      return (
        <div>
          <KeyValueEditor
            rows={draft.headers}
            onChange={updateHeaders}
            keyPlaceholder={t('request.keyPlaceholder')}
            valuePlaceholder={t('request.valuePlaceholder')}
            descriptionPlaceholder={t('request.descriptionPlaceholder')}
            enableBulk
            ariaLabel={t('request.headers')}
          />
          <p className="pm-panel-hint" style={{ marginTop: 8 }}>{t('request.headersHint')}</p>
        </div>
      )
    }
    if (subtab === 'body') return <BodyEditor tabId={tab.id} body={draft.body} />
    if (subtab === 'preRequest') return <ScriptEditor tabId={tab.id} kind="preRequest" scripts={draft.scripts} />
    if (subtab === 'tests') return <ScriptEditor tabId={tab.id} kind="test" scripts={draft.scripts} />
    return <RequestSettingsEditor tabId={tab.id} settings={draft.settings} />
  }

  return (
    <div className="pm-request-view">
      <div className="pm-entity-header">
        <span className="pm-entity-icon"><Globe2 size={17} /></span>
        <input
          className="pm-entity-title-input"
          value={draft.name}
          placeholder={t('request.untitledName')}
          aria-label={t('request.namePlaceholder')}
          onChange={(event) => {
            const name = event.target.value
            updateRequestDraft(tab.id, current => ({ ...current, name }))
          }}
          onBlur={() => {
            if (draft.name.trim() === '') {
              updateRequestDraft(tab.id, current => ({ ...current, name: t('request.untitledName') }))
            }
          }}
        />
        {collection !== null && <span className="pm-badge">{collection.name}</span>}
        <div className="pm-entity-actions">
          <button
            type="button"
            className="pm-btn"
            data-variant={dirty || tab.requestId === null ? 'primary' : 'outline'}
            disabled={tab.requestId !== null && !dirty}
            onClick={() => { void save() }}
            title="Ctrl/Cmd + S"
          >
            <Save size={14} /> {t('request.save')}
          </button>
          <div ref={saveMenuRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className="pm-icon-btn"
              aria-label={t('common.more')}
              aria-haspopup="menu"
              aria-expanded={saveMenuOpen}
              onClick={() => { setSaveMenuOpen(previous => !previous) }}
            >
              <ChevronDown size={15} />
            </button>
            {saveMenuOpen && (
              <div className="pm-dropdown" style={{ right: 0, top: 'calc(100% + 4px)', minWidth: 180 }} role="menu">
                <button
                  type="button"
                  className="pm-context-menu-item"
                  onClick={() => {
                    setSaveMenuOpen(false)
                    setSaveModal({ initialName: draft.name })
                  }}
                >
                  {t('request.saveAs')}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="pm-request-body">
        <div ref={splitRef} className="pm-split" data-layout={ui.responseLayout}>
          <div className="pm-request-pane" style={{ flex: `${100 - ui.responseSplit} 1 0%` }}>
            <UrlBar tab={tab} onOpenCode={() => { setCodeOpen(true) }} onOpenRawRequest={() => { setRawRequestOpen(true) }} />
            <div className="pm-request-subtabs" role="tablist" aria-label={t('request.settings')}>
              {tabDefs.map(item => (
                <button
                  key={item.key}
                  type="button"
                  className="pm-subtab"
                  data-active={subtab === item.key}
                  role="tab"
                  aria-selected={subtab === item.key}
                  onClick={() => { setSubtab(item.key) }}
                >
                  {item.label}
                  {item.count !== undefined && item.count > 0 && <span className="pm-subtab-count">{item.count}</span>}
                  {item.dot === true && <span className="pm-subtab-dot" />}
                </button>
              ))}
              <div className="pm-subtabs-spacer" />
              <button type="button" className="pm-subtab-link" onClick={onOpenCookies}>
                <Cookie size={13} /> {t('request.cookies')}
              </button>
            </div>
            <div className="pm-request-panel">{renderPanel()}</div>
          </div>
          <div
            className="pm-split-handle"
            data-dragging={dragging}
            role="separator"
            aria-orientation={ui.responseLayout === 'vertical' ? 'horizontal' : 'vertical'}
            aria-label="Resize request and response panes"
            onPointerDown={onSplitPointerDown}
            onPointerMove={onSplitPointerMove}
            onPointerUp={onSplitPointerUp}
            onPointerCancel={onSplitPointerUp}
          />
          <div className="pm-response-container" style={{ flex: `${ui.responseSplit} 1 0%` }}>
            <ResponsePane response={response} sending={isSaving} request={draft} />
          </div>
        </div>
        <div className="pm-request-rail" aria-label={t('common.actions')}>
          <button
            type="button"
            className="pm-icon-btn"
            title={t('rawRequest.title')}
            aria-label={t('rawRequest.title')}
            onClick={() => { setRawRequestOpen(true) }}
          >
            <FileCode2 size={17} />
          </button>
          <button
            type="button"
            className="pm-icon-btn"
            title={t('code.title')}
            aria-label={t('code.title')}
            onClick={() => { setCodeOpen(true) }}
          >
            <Braces size={17} />
          </button>
          <button
            type="button"
            className="pm-icon-btn"
            title={t('common.cookies')}
            aria-label={t('common.cookies')}
            onClick={onOpenCookies}
          >
            <Cookie size={17} />
          </button>
        </div>
      </div>

      {saveModal !== null && (
        <SaveRequestModal
          tabId={tab.id}
          initialName={saveModal.initialName}
          initialCollectionId={tab.collectionId}
          initialFolderId={tab.folderId}
          onClose={() => { setSaveModal(null) }}
        />
      )}
      {rawRequestOpen && (
        <RawRequestModal
          request={draft}
          collectionId={tab.collectionId}
          environmentId={ui.activeEnvironmentId}
          requestId={tab.requestId}
          onClose={() => { setRawRequestOpen(false) }}
        />
      )}
      {codeOpen && (
        <CodeModal
          request={draft}
          collectionId={tab.collectionId}
          environmentId={ui.activeEnvironmentId}
          onClose={() => { setCodeOpen(false) }}
        />
      )}
    </div>
  )
}
