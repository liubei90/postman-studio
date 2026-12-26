import { useState, type ReactNode } from 'react'
import { FileCode2, FileUp, FolderPlus, Import, Rocket, Send } from 'lucide-react'
import { HTTP_FILE_TEMPLATE, type Collection } from '@postman-studio/shared'
import { api } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { PromptModal } from './PromptModal'

/** Props for the welcome view. */
export interface WelcomeProps {
  onOpenImport: (view: 'collection' | 'environment' | 'curl') => void
}

export function Welcome({ onOpenImport }: WelcomeProps): ReactNode {
  const { data, openNewRequest, openCollection, run } = useApp()
  const [newCollectionOpen, setNewCollectionOpen] = useState(false)

  const createCollection = async (name: string): Promise<boolean> => {
    if (data === null) return false
    const created = await run(
      () => api.post('/api/collections', { workspaceId: data.activeWorkspaceId, name, description: '' }),
      { refresh: true },
    )
    return created !== undefined
  }

  const createHttpFile = async (): Promise<void> => {
    if (data === null) return
    const created = await run(
      () => api.post<Collection>('/api/collections', {
        workspaceId: data.activeWorkspaceId,
        name: t('sidebar.newHttpFile'),
        description: '',
        kind: 'http',
        content: HTTP_FILE_TEMPLATE,
      }),
      { refresh: true },
    )
    if (created !== undefined) openCollection(created.id)
  }

  return (
    <div className="pm-welcome">
      <div className="pm-welcome-inner">
        <div className="pm-welcome-hero">
          <div className="pm-welcome-mark"><Rocket size={31} /></div>
          <div className="pm-welcome-copy">
            <span className="pm-welcome-eyebrow">{t('welcome.eyebrow')}</span>
            <h1 className="pm-welcome-title">{t('welcome.title')}</h1>
            <p className="pm-welcome-subtitle">{t('welcome.subtitle')}</p>
          </div>
        </div>
        <div className="pm-welcome-actions">
          <button type="button" className="pm-welcome-card" onClick={() => { openNewRequest(null, null) }}>
            <span className="pm-welcome-card-icon"><Send size={16} /></span>
            <span className="pm-welcome-card-title">{t('welcome.newRequest')}</span>
            <span className="pm-welcome-card-hint">{t('request.urlPlaceholder')}</span>
          </button>
          <button type="button" className="pm-welcome-card" onClick={() => { setNewCollectionOpen(true) }}>
            <span className="pm-welcome-card-icon"><FolderPlus size={16} /></span>
            <span className="pm-welcome-card-title">{t('welcome.newCollection')}</span>
            <span className="pm-welcome-card-hint">{t('sidebar.emptyCollectionsHint')}</span>
          </button>
          <button type="button" className="pm-welcome-card" onClick={() => { onOpenImport('collection') }}>
            <span className="pm-welcome-card-icon"><Import size={16} /></span>
            <span className="pm-welcome-card-title">{t('welcome.import')}</span>
            <span className="pm-welcome-card-hint">{t('import.collectionDescription')}</span>
          </button>
          <button type="button" className="pm-welcome-card" onClick={() => { void createHttpFile() }}>
            <span className="pm-welcome-card-icon" data-tone="blue"><FileCode2 size={17} /></span>
            <span className="pm-welcome-card-title">{t('sidebar.newHttpFile')}</span>
            <span className="pm-welcome-card-hint">{t('welcome.newHttpFileHint')}</span>
          </button>
        </div>
        <div className="pm-welcome-tips">
          <h2 className="pm-welcome-tips-title">{t('welcome.shortcutsTitle')}</h2>
          <ul className="pm-welcome-tip-list">
            <li><span className="pm-kbd">Ctrl/Cmd + Enter</span> {t('welcome.tipSend')}</li>
            <li><span className="pm-kbd">Ctrl/Cmd + S</span> {t('welcome.tipSave')}</li>
            <li><span className="pm-kbd">{'{{variable}}'}</span> {t('welcome.tipVariables')}</li>
          </ul>
        </div>
        <div className="pm-welcome-footer">
          <FileUp size={13} />
          <span>{t('welcome.storage')}</span>
        </div>
      </div>
      {newCollectionOpen && (
        <PromptModal
          title={t('prompt.newCollection')}
          label={t('common.name')}
          placeholder={t('prompt.namePlaceholder')}
          confirmLabel={t('common.create')}
          onSubmit={createCollection}
          onClose={() => { setNewCollectionOpen(false) }}
        />
      )}
    </div>
  )
}
