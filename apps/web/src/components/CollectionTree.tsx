import { useMemo, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Folder,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Rocket,
  Search,
  Trash2,
} from 'lucide-react'
import { HTTP_FILE_TEMPLATE, type Collection, type CollectionId, type Folder as FolderModel, type FolderId, type RequestId, type RequestMoveInput, type SavedRequest, type TextExport } from '@postman-studio/shared'
import { api } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { definitionFromSaved } from '../utils/request'
import { downloadText } from '../utils/format'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { PromptModal } from './PromptModal'
import { ConfirmModal } from './ConfirmModal'

/** Props for the collection tree panel. */
export interface CollectionTreeProps {
  onNewCollection: () => void
  onOpenImport: () => void
}

type PromptState =
  | { kind: 'new-http-file'; collectionId: string; folderId: string | null; title: string; initialValue: string }
  | { kind: 'new-folder'; collectionId: string; parentFolderId: string | null; title: string; initialValue: string }
  | { kind: 'rename-collection'; collection: Collection }
  | { kind: 'rename-folder'; folder: FolderModel }
  | { kind: 'rename-request'; request: SavedRequest }

interface ConfirmState {
  title: string
  message: string
  run: () => Promise<boolean>
}

interface MenuState {
  x: number
  y: number
  items: ContextMenuItem[]
}

type TreeNode =
  | { sortOrder: number; name: string; kind: 'folder'; folder: FolderModel }
  | { sortOrder: number; name: string; kind: 'request'; request: SavedRequest }

export function CollectionTree({ onNewCollection, onOpenImport }: CollectionTreeProps): ReactNode {
  const { data, ui, activeTab, openRequest, openCollection, openNewRequest, openRunner, setUiUpdater, setResponse, run, toast } = useApp()
  const [search, setSearch] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [draggingId, setDraggingId] = useState<RequestId | null>(null)
  const [dropHint, setDropHint] = useState<{ key: string; position: 'before' | 'after' | 'inside' } | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [prompt, setPrompt] = useState<PromptState | null>(null)
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)

  const collections = data?.collections ?? []
  const folders = data?.folders ?? []
  const requests = data?.requests ?? []
  const activeRequestId = activeTab !== null && activeTab.kind === 'request' ? activeTab.requestId : null
  const activeHttpFileId = activeTab !== null && activeTab.kind === 'httpFile' ? String(activeTab.requestId ?? activeTab.collectionId) : null

  const searchResults = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (needle === '') return null
    return {
      requests: requests.filter(request => (
        request.name.toLowerCase().includes(needle)
        || request.url.toLowerCase().includes(needle)
        || request.method.toLowerCase().includes(needle)
      )),
      collections: collections.filter(collection => collection.name.toLowerCase().includes(needle)),
    }
  }, [collections, requests, search])

  const toggle = (id: string): void => {
    setCollapsed((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const removeTabsFor = (
    removedRequestIds: ReadonlySet<string>,
    removedCollectionId: string | null,
    removedEnvironmentId: string | null = null,
  ): void => {
    const removedTabIds = ui.tabs
      .filter(tab => (
        (tab.kind === 'request' && (
          (tab.requestId !== null && removedRequestIds.has(tab.requestId))
          || (removedCollectionId !== null && tab.collectionId === removedCollectionId)
        ))
        || (tab.kind === 'runner' && removedCollectionId !== null && tab.collectionId === removedCollectionId)
        || (tab.kind === 'httpFile' && (
          (tab.requestId !== null && removedRequestIds.has(tab.requestId))
          || (tab.requestId === null && removedRequestIds.has(String(tab.collectionId)))
          || (removedCollectionId !== null && tab.collectionId === removedCollectionId)
        ))
        || (tab.kind === 'environment' && removedEnvironmentId !== null && tab.environmentId === removedEnvironmentId)
      ))
      .map(tab => tab.id)
    if (removedTabIds.length === 0) return
    const removed = new Set(removedTabIds)
    setUiUpdater((previous) => {
      const tabs = previous.tabs.filter(tab => !removed.has(tab.id))
      const activeTabId = previous.activeTabId !== null && removed.has(previous.activeTabId)
        ? (tabs[0]?.id ?? null)
        : previous.activeTabId
      return { ...previous, tabs, activeTabId }
    })
    for (const tabId of removedTabIds) setResponse(tabId, null)
  }

  const requestIdsInFolder = (folderId: string): Set<string> => {
    const folderIds = new Set<string>([folderId])
    let changed = true
    while (changed) {
      changed = false
      for (const folder of folders) {
        if (folder.parentFolderId !== null && folderIds.has(folder.parentFolderId) && !folderIds.has(folder.id)) {
          folderIds.add(folder.id)
          changed = true
        }
      }
    }
    return new Set(requests.filter(request => request.folderId !== null && folderIds.has(request.folderId)).map(request => request.id))
  }

  const deleteCollectionItem = (collection: Collection): ContextMenuItem => ({
    label: t('context.delete'),
    icon: <Trash2 size={14} />,
    danger: true,
    separatorBefore: true,
    onClick: () => {
      setConfirm({
        title: t('common.deleteConfirmTitle', { name: collection.name }),
        message: t('modal.confirmDeleteCollection', { name: collection.name }),
        run: async () => {
          const result = await run(async () => {
            await api.delete(`/api/collections/${collection.id}`)
            return true
          }, { refresh: true, successMessage: t('toast.collectionDeleted') })
          if (result !== undefined) removeTabsFor(new Set(), collection.id)
          return result !== undefined
        },
      })
    },
  })

  const collectionMenu = (collection: Collection): ContextMenuItem[] => {
    return [
      { label: t('context.editCollection'), icon: <Pencil size={14} />, onClick: () => { openCollection(collection.id) } },
      { label: t('context.addRequest'), icon: <Plus size={14} />, onClick: () => { openNewRequest(collection.id, null) } },
      {
        label: t('context.addHttpFile'),
        icon: <FileCode2 size={14} />,
        onClick: () => {
          setPrompt({ kind: 'new-http-file', collectionId: collection.id, folderId: null, title: t('prompt.newHttpFile'), initialValue: '' })
        },
      },
      {
        label: t('context.addFolder'),
        icon: <FolderPlus size={14} />,
        onClick: () => { setPrompt({ kind: 'new-folder', collectionId: collection.id, parentFolderId: null, title: t('prompt.newFolder'), initialValue: '' }) },
      },
      { label: t('context.rename'), icon: <Pencil size={14} />, separatorBefore: true, onClick: () => { setPrompt({ kind: 'rename-collection', collection }) } },
      {
        label: t('context.duplicate'),
        icon: <Copy size={14} />,
        onClick: () => {
          void run(async () => {
            await api.post(`/api/collections/${collection.id}/duplicate`)
            return true
          }, { refresh: true, successMessage: t('toast.duplicated') })
        },
      },
      {
        label: t('context.export'),
        icon: <Download size={14} />,
        onClick: () => {
          void run(async () => {
            const exported = await api.get<TextExport>(`/api/collections/${collection.id}/export`)
            downloadText(exported.filename, exported.content, 'application/json')
            return exported
          }, { successMessage: t('toast.exported') })
        },
      },
      { label: t('context.run'), icon: <Play size={14} />, onClick: () => { openRunner(collection.id) } },
      deleteCollectionItem(collection),
    ]
  }


  const folderMenu = (folder: FolderModel): ContextMenuItem[] => [
    { label: t('context.addRequest'), icon: <Plus size={14} />, onClick: () => { openNewRequest(folder.collectionId, folder.id) } },
    {
      label: t('context.addHttpFile'),
      icon: <FileCode2 size={14} />,
      onClick: () => {
        setPrompt({ kind: 'new-http-file', collectionId: folder.collectionId, folderId: folder.id, title: t('prompt.newHttpFile'), initialValue: '' })
      },
    },
    {
      label: t('context.addFolder'),
      icon: <FolderPlus size={14} />,
      onClick: () => { setPrompt({ kind: 'new-folder', collectionId: folder.collectionId, parentFolderId: folder.id, title: t('prompt.newFolder'), initialValue: '' }) },
    },
    { label: t('context.rename'), icon: <Pencil size={14} />, separatorBefore: true, onClick: () => { setPrompt({ kind: 'rename-folder', folder }) } },
    {
      label: t('context.duplicate'),
      icon: <Copy size={14} />,
      onClick: () => {
        void run(async () => {
          await api.post(`/api/folders/${folder.id}/duplicate`)
          return true
        }, { refresh: true, successMessage: t('toast.duplicated') })
      },
    },
    {
      label: t('context.delete'),
      icon: <Trash2 size={14} />,
      danger: true,
      separatorBefore: true,
      onClick: () => {
        setConfirm({
          title: t('common.deleteConfirmTitle', { name: folder.name }),
          message: t('modal.confirmDeleteFolder', { name: folder.name }),
          run: async () => {
            const removedIds = requestIdsInFolder(folder.id)
            const result = await run(async () => {
              await api.delete(`/api/folders/${folder.id}`)
              return true
            }, { refresh: true, successMessage: t('toast.folderDeleted') })
            if (result !== undefined) removeTabsFor(removedIds, null)
            return result !== undefined
          },
        })
      },
    },
  ]

  const requestMenu = (request: SavedRequest): ContextMenuItem[] => {
    const items: ContextMenuItem[] = [
      { label: t('context.open'), icon: <ExternalLink size={14} />, onClick: () => { openRequest(request.id) } },
      {
        label: t('context.rename'),
        icon: <Pencil size={14} />,
        onClick: () => { setPrompt({ kind: 'rename-request', request }) },
      },
      {
        label: t('context.duplicate'),
        icon: <Copy size={14} />,
        onClick: () => {
          void run(async () => {
            await api.post(`/api/requests/${request.id}/duplicate`)
            return true
          }, { refresh: true, successMessage: t('toast.duplicated') })
        },
      },
    ]
    if (request.kind === 'http') {
      items.push({
        label: t('context.export'),
        icon: <Download size={14} />,
        onClick: () => {
          const filename = request.name.endsWith('.http') ? request.name : `${request.name}.http`
          downloadText(filename, request.content, 'text/plain;charset=utf-8')
          toast(t('toast.exported'), 'success')
        },
      })
    }
    items.push({
      label: t('context.delete'),
      icon: <Trash2 size={14} />,
      danger: true,
      separatorBefore: true,
      onClick: () => {
        setConfirm({
          title: t('common.deleteConfirmTitle', { name: request.name }),
          message: t('modal.confirmDeleteRequest', { name: request.name }),
          run: async () => {
            const removedIds = new Set<string>([request.id])
            const result = await run(async () => {
              await api.delete(`/api/requests/${request.id}`)
              return true
            }, { refresh: true, successMessage: t('toast.requestDeleted') })
            if (result !== undefined) removeTabsFor(removedIds, null)
            return result !== undefined
          },
        })
      },
    })
    return items
  }

  const openMenu = (event: React.MouseEvent, items: ContextMenuItem[]): void => {
    event.preventDefault()
    event.stopPropagation()
    setMenu({ x: event.clientX, y: event.clientY, items })
  }

  const openMenuAt = (event: React.MouseEvent, items: ContextMenuItem[]): void => {
    event.preventDefault()
    event.stopPropagation()
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    setMenu({ x: rect.right - 10, y: rect.bottom + 4, items })
  }

  const clearDragState = (): void => {
    setDraggingId(null)
    setDropHint(null)
  }

  const moveRequest = async (requestId: RequestId, input: RequestMoveInput): Promise<void> => {
    const moved = await run(async () => {
      await api.post(`/api/requests/${requestId}/move`, input)
      return true
    }, { refresh: true })
    if (moved !== true) return
    setUiUpdater(previous => ({
      ...previous,
      tabs: previous.tabs.map((tab) => {
        if (tab.kind === 'request' && tab.requestId === requestId) {
          return { ...tab, collectionId: input.collectionId, folderId: input.folderId }
        }
        if (tab.kind === 'httpFile' && (tab.requestId === requestId || (tab.requestId === null && String(tab.collectionId) === String(requestId)))) {
          return { ...tab, requestId, collectionId: input.collectionId }
        }
        return tab
      }),
    }))
  }

  const requestDropPosition = (event: React.DragEvent<HTMLElement>): 'before' | 'after' => {
    const rect = event.currentTarget.getBoundingClientRect()
    return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
  }

  const handleRequestDragOver = (event: React.DragEvent<HTMLElement>, request: SavedRequest): void => {
    if (draggingId === null || draggingId === request.id) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'move'
    setDropHint({ key: `request:${request.id}`, position: requestDropPosition(event) })
  }

  const handleRequestDrop = (event: React.DragEvent<HTMLElement>, target: SavedRequest): void => {
    if (draggingId === null) return
    event.preventDefault()
    event.stopPropagation()
    const movedId = draggingId
    const position = requestDropPosition(event)
    clearDragState()
    if (movedId === target.id) return
    void moveRequest(movedId, {
      collectionId: target.collectionId,
      folderId: target.folderId,
      ...(position === 'before' ? { beforeRequestId: target.id } : { afterRequestId: target.id }),
    })
  }

  const handleContainerDragOver = (event: React.DragEvent<HTMLElement>, key: string): void => {
    if (draggingId === null) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'move'
    setDropHint({ key, position: 'inside' })
  }

  const handleContainerDrop = (event: React.DragEvent<HTMLElement>, collectionId: CollectionId, folderId: FolderId | null): void => {
    if (draggingId === null) return
    event.preventDefault()
    event.stopPropagation()
    const movedId = draggingId
    clearDragState()
    void moveRequest(movedId, { collectionId, folderId })
  }

  const renderRequestRow = (request: SavedRequest, depth: number): ReactNode => {
    const isHttpFile = request.kind === 'http'
    const dropPosition = dropHint?.key === `request:${request.id}` ? dropHint.position : undefined
    return (
      <div
        key={request.id}
        className="pm-tree-row"
        data-kind={isHttpFile ? 'httpFile' : 'request'}
        data-selected={activeRequestId === request.id || activeHttpFileId === String(request.id)}
        data-drop={dropPosition}
        draggable
        style={{ paddingLeft: 4 + depth * 14 }}
        onContextMenu={(event) => { openMenu(event, requestMenu(request)) }}
        onDragStart={(event) => {
          event.stopPropagation()
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', request.id)
          setDraggingId(request.id)
        }}
        onDragEnd={clearDragState}
        onDragOver={(event) => { handleRequestDragOver(event, request) }}
        onDrop={(event) => { handleRequestDrop(event, request) }}
      >
        <button type="button" className="pm-tree-row-main" onClick={() => { openRequest(request.id) }}>
          <span className="pm-tree-caret" aria-hidden="true" />
          {isHttpFile
            ? (
              <>
                <span className="pm-tree-icon"><FileCode2 size={14} /></span>
                <span className="pm-tree-label">{request.name}</span>
                <span className="pm-tree-kind">HTTP</span>
              </>
            )
            : (
              <>
                <span className={`pm-tree-method pm-method-${request.method.toLowerCase()}`}>{request.method}</span>
                <span className="pm-tree-label">{request.name}</span>
              </>
            )}
        </button>
        <div className="pm-tree-row-actions">
          <button
            type="button"
            className="pm-icon-btn"
            data-size="small"
            aria-label={t('common.more')}
            onClick={(event) => { openMenuAt(event, requestMenu(request)) }}
          >
            <MoreHorizontal size={14} />
          </button>
        </div>
      </div>
    )
  }

  const renderFolderRow = (folder: FolderModel, depth: number): ReactNode => {
    const isCollapsed = collapsed.has(folder.id)
    return (
      <div key={`folder-${folder.id}`}>
        <div
          className="pm-tree-row"
          data-kind="folder"
          data-drop={dropHint?.key === `folder:${folder.id}` ? dropHint.position : undefined}
          style={{ paddingLeft: 4 + depth * 14 }}
          onContextMenu={(event) => { openMenu(event, folderMenu(folder)) }}
          onDragOver={(event) => { handleContainerDragOver(event, `folder:${folder.id}`) }}
          onDrop={(event) => { handleContainerDrop(event, folder.collectionId, folder.id) }}
        >
          <button type="button" className="pm-tree-row-main" onClick={() => { toggle(folder.id) }} aria-expanded={!isCollapsed}>
            <span className="pm-tree-caret">{isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</span>
            <span className="pm-tree-icon"><Folder size={14} /></span>
            <span className="pm-tree-label">{folder.name}</span>
          </button>
          <div className="pm-tree-row-actions">
            <button
              type="button"
              className="pm-icon-btn"
              data-size="small"
              title={t('context.addRequest')}
              aria-label={t('context.addRequest')}
              onClick={(event) => {
                event.stopPropagation()
                openNewRequest(folder.collectionId, folder.id)
              }}
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              className="pm-icon-btn"
              data-size="small"
              aria-label={t('common.more')}
              onClick={(event) => { openMenuAt(event, folderMenu(folder)) }}
            >
              <MoreHorizontal size={14} />
            </button>
          </div>
        </div>
        {!isCollapsed && <div className="pm-tree-children">{renderNodes(folder.collectionId, folder.id, depth + 1)}</div>}
      </div>
    )
  }

  const renderNodes = (collectionId: string, parentFolderId: string | null, depth: number): ReactNode[] => {
    const nodes: TreeNode[] = [
      ...folders
        .filter(folder => folder.collectionId === collectionId && folder.parentFolderId === parentFolderId)
        .map(folder => ({ sortOrder: folder.sortOrder, name: folder.name, kind: 'folder' as const, folder })),
      ...requests
        .filter(request => request.collectionId === collectionId && request.folderId === parentFolderId)
        .map(request => ({ sortOrder: request.sortOrder, name: request.name, kind: 'request' as const, request })),
    ]
    nodes.sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name))
    return nodes.map(node => (
      node.kind === 'folder' ? renderFolderRow(node.folder, depth) : renderRequestRow(node.request, depth)
    ))
  }

  const renderCollection = (collection: Collection): ReactNode => {
    const items = collectionMenu(collection)
    const isCollapsed = collapsed.has(collection.id)
    return (
      <div key={collection.id}>
        <div
          className="pm-tree-row"
          data-kind="collection"
          data-drop={dropHint?.key === `collection:${collection.id}` ? dropHint.position : undefined}
          onContextMenu={(event) => { openMenu(event, items) }}
          onDragOver={(event) => { handleContainerDragOver(event, `collection:${collection.id}`) }}
          onDrop={(event) => { handleContainerDrop(event, collection.id, null) }}
        >
          <button type="button" className="pm-tree-row-main" onClick={() => { toggle(collection.id) }} aria-expanded={!isCollapsed}>
            <span className="pm-tree-caret">{isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</span>
            <span className="pm-tree-icon"><Folder size={15} /></span>
            <span className="pm-tree-label">{collection.name}</span>
          </button>
          <div className="pm-tree-row-actions">
            <button
              type="button"
              className="pm-icon-btn"
              data-size="small"
              title={t('context.addRequest')}
              aria-label={t('context.addRequest')}
              onClick={(event) => {
                event.stopPropagation()
                openNewRequest(collection.id, null)
              }}
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              className="pm-icon-btn"
              data-size="small"
              aria-label={t('common.more')}
              onClick={(event) => { openMenuAt(event, items) }}
            >
              <MoreHorizontal size={14} />
            </button>
          </div>
        </div>
        {!isCollapsed && (
          <div className="pm-tree-children">{renderNodes(collection.id, null, 1)}</div>
        )}
      </div>
    )
  }

  const submitPrompt = async (value: string): Promise<boolean> => {
    if (prompt === null || data === null) return false
    if (prompt.kind === 'new-http-file') {
      const created = await run(
        () => api.post<SavedRequest>('/api/requests', {
          collectionId: prompt.collectionId,
          folderId: prompt.folderId,
          name: value,
          kind: 'http',
          content: HTTP_FILE_TEMPLATE,
        }),
        { refresh: true },
      )
      if (created === undefined) return false
      setCollapsed((previous) => {
        const next = new Set(previous)
        next.delete(prompt.collectionId)
        if (prompt.folderId !== null) next.delete(prompt.folderId)
        return next
      })
      openRequest(created.id)
      return true
    }
    if (prompt.kind === 'new-folder') {
      const result = await run(
        () => api.post('/api/folders', { collectionId: prompt.collectionId, parentFolderId: prompt.parentFolderId, name: value, description: '' }),
        { refresh: true },
      )
      if (result === undefined) return false
      setCollapsed((previous) => {
        const next = new Set(previous)
        next.delete(prompt.collectionId)
        if (prompt.parentFolderId !== null) next.delete(prompt.parentFolderId)
        return next
      })
      return true
    }
    if (prompt.kind === 'rename-collection') {
      const collectionId = prompt.collection.id
      const result = await run(
        () => api.patch(`/api/collections/${collectionId}`, { name: value }),
        { refresh: true, successMessage: t('toast.collectionSaved') },
      )
      if (result === undefined) return false
      setUiUpdater(previous => ({
        ...previous,
        tabs: previous.tabs.map(tab => (
          tab.kind === 'collection' && tab.collectionId === collectionId
            ? { ...tab, title: value }
            : tab
        )),
      }))
      return true
    }
    if (prompt.kind === 'rename-folder') {
      const result = await run(
        () => api.patch(`/api/folders/${prompt.folder.id}`, { name: value }),
        { refresh: true },
      )
      return result !== undefined
    }
    const request = prompt.request
    const definition = { ...definitionFromSaved(request), name: value }
    const result = await run(
      () => api.patch(`/api/requests/${request.id}`, { definition, folderId: request.folderId }),
      { refresh: true },
    )
    if (result === undefined) return false
    setUiUpdater(previous => ({
      ...previous,
      tabs: previous.tabs.map(tab => (
        tab.kind === 'request' && tab.requestId === request.id
          ? { ...tab, title: value, draft: { ...tab.draft, name: value } }
          : tab.kind === 'httpFile' && (tab.requestId === request.id || (tab.requestId === null && String(tab.collectionId) === String(request.id)))
            ? { ...tab, title: value, requestId: request.id, collectionId: request.collectionId }
            : tab
      )),
    }))
    return true
  }

  let promptTitle = ''
  let promptInitial = ''
  if (prompt !== null) {
    if (prompt.kind === 'new-folder' || prompt.kind === 'new-http-file') {
      promptTitle = prompt.title
      promptInitial = prompt.initialValue
    }
    else if (prompt.kind === 'rename-collection') {
      promptTitle = t('prompt.renameCollection')
      promptInitial = prompt.collection.name
    }
    else if (prompt.kind === 'rename-folder') {
      promptTitle = t('prompt.renameFolder')
      promptInitial = prompt.folder.name
    }
    else {
      promptTitle = t('prompt.renameRequest')
      promptInitial = prompt.request.name
    }
  }

  const renderBody = (): ReactNode => {
    if (searchResults !== null) {
      return (
        <div className="pm-tree">
          {searchResults.requests.length === 0 && searchResults.collections.length === 0 && (
            <div className="pm-sidebar-section-hint">{t('sidebar.searchNoResults')}</div>
          )}
          {searchResults.collections.map(collection => (
            <div key={collection.id} className="pm-tree-row" data-kind="collection">
              <button
                type="button"
                className="pm-tree-row-main"
                onClick={() => {
                  toggle(collection.id)
                  setSearch('')
                }}
              >
                <span className="pm-tree-caret" aria-hidden="true" />
                <span className="pm-tree-icon"><Folder size={15} /></span>
                <span className="pm-tree-label">{collection.name}</span>
              </button>
            </div>
          ))}
          {searchResults.requests.map(request => renderRequestRow(request, 0))}
        </div>
      )
    }
    if (collections.length === 0) {
      return (
        <div className="pm-tree-empty">
          <div className="pm-empty-art"><Rocket size={30} /></div>
          <p className="pm-empty-title">{t('sidebar.emptyCollectionsTitle')}</p>
          <p className="pm-empty-hint">{t('sidebar.emptyCollectionsHint')}</p>
          <button type="button" className="pm-btn" data-variant="primary" onClick={onNewCollection}>
            {t('sidebar.emptyCollectionsCta')}
          </button>
          <button type="button" className="pm-btn" onClick={onOpenImport}>
            {t('sidebar.import')}
          </button>
        </div>
      )
    }
    return <div className="pm-tree">{collections.map(renderCollection)}</div>
  }

  return (
    <div>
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
      {renderBody()}
      {menu !== null && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => { setMenu(null) }} />}
      {prompt !== null && (
        <PromptModal
          title={promptTitle}
          label={t('common.name')}
          initialValue={promptInitial}
          confirmLabel={prompt.kind === 'new-folder' || prompt.kind === 'new-http-file' ? t('common.create') : t('common.save')}
          onSubmit={submitPrompt}
          onClose={() => { setPrompt(null) }}
        />
      )}
      {confirm !== null && (
        <ConfirmModal
          title={confirm.title}
          message={confirm.message}
          onConfirm={confirm.run}
          onClose={() => { setConfirm(null) }}
        />
      )}
    </div>
  )
}
