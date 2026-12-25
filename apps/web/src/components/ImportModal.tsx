import { useState, type ReactNode } from 'react'
import { FileUp, Folder, Globe2, Terminal } from 'lucide-react'
import {
  newId,
  type CollectionImportResult,
  type CurlImportResult,
  type Environment,
  type RequestTabState,
} from '@postman-studio/shared'
import { api, errorMessage } from '../api/client'
import { t, type MessageKey } from '../i18n'
import { useApp } from '../state/store'
import { Modal } from './Modal'

/** Import targets available in the import dialog. */
export type ImportView = 'collection' | 'environment' | 'curl'

/** Props for the import dialog. */
export interface ImportModalProps {
  initialTab: ImportView
  onClose: () => void
}

const TAB_LABELS: Readonly<Record<ImportView, MessageKey>> = {
  collection: 'import.collection',
  environment: 'import.environment',
  curl: 'import.curl',
}

const TAB_DESCRIPTIONS: Readonly<Record<ImportView, MessageKey>> = {
  collection: 'import.collectionDescription',
  environment: 'import.environmentDescription',
  curl: 'import.curlDescription',
}

const TAB_PLACEHOLDERS: Readonly<Record<ImportView, MessageKey>> = {
  collection: 'import.placeholderCollection',
  environment: 'import.placeholderEnvironment',
  curl: 'import.placeholderCurl',
}

export function ImportModal({ initialTab, onClose }: ImportModalProps): ReactNode {
  const { data, refresh, openEnvironment, setUiUpdater, toast } = useApp()
  const [tab, setTab] = useState<ImportView>(initialTab)
  const [text, setText] = useState('')
  const [fileName, setFileName] = useState('')
  const [busy, setBusy] = useState(false)
  if (data === null) return null

  const loadFile = async (file: File): Promise<void> => {
    try {
      const content = await file.text()
      setText(content)
      setFileName(file.name)
    }
    catch (_readFailed) {
      toast(t('import.fileReadError'), 'error')
    }
  }

  const submit = async (): Promise<void> => {
    if (busy) return
    if (text.trim() === '') {
      toast(t('import.emptyInput'), 'error')
      return
    }
    setBusy(true)
    try {
      if (tab === 'collection') {
        const result = await api.post<CollectionImportResult>('/api/import/collection', {
          workspaceId: data.activeWorkspaceId,
          content: text,
        })
        await refresh()
        toast(t('import.successCollection', { name: result.name, requests: result.requestCount, folders: result.folderCount }), 'success')
        onClose()
      }
      else if (tab === 'environment') {
        const result = await api.post<Environment>('/api/import/environment', {
          workspaceId: data.activeWorkspaceId,
          content: text,
        })
        await refresh()
        toast(t('import.successEnvironment', { name: result.name }), 'success')
        openEnvironment(result.id)
        onClose()
      }
      else {
        const result = await api.post<CurlImportResult>('/api/curl/import', { text })
        const requestTab: RequestTabState = {
          id: newId(),
          kind: 'request',
          title: result.request.name,
          requestId: null,
          collectionId: null,
          folderId: null,
          draft: result.request,
          dirty: true,
        }
        setUiUpdater(previous => ({ ...previous, tabs: [...previous.tabs, requestTab], activeTabId: requestTab.id }))
        toast(t('import.successCurl'), 'success')
        onClose()
      }
    }
    catch (error) {
      toast(errorMessage(error), 'error')
    }
    finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={t('import.title')}
      onClose={onClose}
      size="wide"
      footer={(
        <>
          <button type="button" className="pm-btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="pm-btn" data-variant="primary" disabled={busy || text.trim() === ''} onClick={() => { void submit() }}>
            {busy ? t('import.importing') : t('import.action')}
          </button>
        </>
      )}
    >
      <div className="pm-body-mode-row" role="tablist" aria-label={t('import.title')} style={{ marginBottom: 0 }}>
        {(['collection', 'environment', 'curl'] as const).map(view => (
          <button
            key={view}
            type="button"
            role="tab"
            aria-selected={tab === view}
            className="pm-seg-btn"
            data-active={tab === view}
            onClick={() => { setTab(view) }}
          >
            {view === 'collection' && <Folder size={14} />}
            {view === 'environment' && <Globe2 size={14} />}
            {view === 'curl' && <Terminal size={14} />}
            {t(TAB_LABELS[view])}
          </button>
        ))}
      </div>
      <p className="pm-panel-hint">{t(TAB_DESCRIPTIONS[tab])}</p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <label className="pm-btn" data-variant="outline">
          <input
            type="file"
            className="pm-file-input-hidden"
            accept={tab === 'curl' ? 'text/plain,.txt,.sh,.curl' : '.json,application/json'}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file !== undefined) void loadFile(file)
            }}
          />
          <FileUp size={14} /> {t('import.browse')}
        </label>
        {fileName !== '' && <span className="pm-panel-hint">{fileName}</span>}
      </div>
      <div className="pm-field">
        <label className="pm-field-label" htmlFor="pm-import-text">{t('import.paste')}</label>
        <textarea
          id="pm-import-text"
          className="pm-textarea"
          style={{ minHeight: 220 }}
          value={text}
          placeholder={t(TAB_PLACEHOLDERS[tab])}
          spellCheck={false}
          onChange={(event) => { setText(event.target.value); setFileName('') }}
        />
      </div>
    </Modal>
  )
}
