import { useMemo, useState, type ReactNode } from 'react'
import type { Folder } from '@postman-studio/shared'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { Modal } from './Modal'

/** Props for the Save Request dialog. */
export interface SaveRequestModalProps {
  tabId: string
  initialName: string
  initialCollectionId: string | null
  initialFolderId: string | null
  onClose: () => void
}

interface FolderOption {
  id: string
  label: string
}

export function SaveRequestModal({ tabId, initialName, initialCollectionId, initialFolderId, onClose }: SaveRequestModalProps): ReactNode {
  const { data, saveRequestTabAs } = useApp()
  const collections = data?.collections ?? []
  const folders = data?.folders ?? []
  const startingCollection = initialCollectionId ?? collections[0]?.id ?? ''
  const [name, setName] = useState(initialName)
  const [collectionId, setCollectionId] = useState(startingCollection)
  const [folderId, setFolderId] = useState(() => (
    initialFolderId !== null && folders.some(folder => folder.id === initialFolderId && folder.collectionId === startingCollection)
      ? initialFolderId
      : ''
  ))
  const [busy, setBusy] = useState(false)

  const folderOptions = useMemo<FolderOption[]>(() => {
    const scoped = folders.filter(folder => folder.collectionId === collectionId)
    const children = new Map<string | null, Folder[]>()
    for (const folder of scoped) {
      const key = folder.parentFolderId
      const list = children.get(key) ?? []
      list.push(folder)
      children.set(key, list)
    }
    for (const list of children.values()) {
      list.sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name))
    }
    const out: FolderOption[] = []
    const walk = (parent: string | null, depth: number): void => {
      for (const folder of children.get(parent) ?? []) {
        out.push({ id: folder.id, label: `${'  '.repeat(depth)}${folder.name}` })
        walk(folder.id, depth + 1)
      }
    }
    walk(null, 0)
    return out
  }, [collectionId, folders])

  const submit = async (): Promise<void> => {
    if (busy || name.trim() === '' || collectionId === '') return
    setBusy(true)
    try {
      const ok = await saveRequestTabAs(tabId, {
        name: name.trim(),
        collectionId,
        folderId: folderId === '' ? null : folderId,
      })
      if (ok) onClose()
    }
    finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={t('request.saveModalTitle')}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="pm-btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" form="pm-save-request-form" className="pm-btn" data-variant="primary" disabled={busy || name.trim() === '' || collectionId === ''}>
            {t('request.saveModalSubmit')}
          </button>
        </>
      )}
    >
      <form id="pm-save-request-form" className="pm-field" onSubmit={(event) => { event.preventDefault(); void submit() }}>
        <label className="pm-field-label" htmlFor="pm-save-request-name">{t('request.saveModalName')}</label>
        <input
          id="pm-save-request-name"
          className="pm-input"
          value={name}
          autoFocus
          onChange={(event) => { setName(event.target.value) }}
        />
      </form>
      {collections.length === 0 ? (
        <p className="pm-panel-hint">{t('request.saveModalNoCollection')}</p>
      ) : (
        <>
          <div className="pm-field">
            <label className="pm-field-label" htmlFor="pm-save-request-collection">{t('request.saveModalCollection')}</label>
            <select
              id="pm-save-request-collection"
              className="pm-select"
              value={collectionId}
              onChange={(event) => {
                setCollectionId(event.target.value)
                setFolderId('')
              }}
            >
              {collections.map(collection => (
                <option key={collection.id} value={collection.id}>{collection.name}</option>
              ))}
            </select>
          </div>
          <div className="pm-field">
            <label className="pm-field-label" htmlFor="pm-save-request-folder">{t('request.saveModalFolder')}</label>
            <select
              id="pm-save-request-folder"
              className="pm-select"
              value={folderId}
              onChange={(event) => { setFolderId(event.target.value) }}
            >
              <option value="">{t('request.folderRoot')}</option>
              {folderOptions.map(option => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
          </div>
        </>
      )}
    </Modal>
  )
}
