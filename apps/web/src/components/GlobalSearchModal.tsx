import { useMemo, useState, type ReactNode } from 'react'
import { Folder, Globe2, Search } from 'lucide-react'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { methodClass } from '../utils/methods'
import { Modal } from './Modal'

/** Props for the global workspace search dialog. */
export interface GlobalSearchModalProps {
  onClose: () => void
}

export function GlobalSearchModal({ onClose }: GlobalSearchModalProps): ReactNode {
  const { data, openRequest, openEnvironment, setUiUpdater } = useApp()
  const [query, setQuery] = useState('')
  const results = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (needle === '' || data === null) return { requests: [], collections: [], environments: [] }
    return {
      requests: data.requests
        .filter(request => (
          request.name.toLowerCase().includes(needle)
          || request.url.toLowerCase().includes(needle)
          || request.method.toLowerCase().includes(needle)
        ))
        .slice(0, 8),
      collections: data.collections.filter(collection => collection.name.toLowerCase().includes(needle)).slice(0, 4),
      environments: data.environments.filter(environment => environment.name.toLowerCase().includes(needle)).slice(0, 4),
    }
  }, [data, query])

  if (data === null) return null
  const empty = results.requests.length === 0 && results.collections.length === 0 && results.environments.length === 0

  const openCollection = (collectionId: string): void => {
    const first = data.requests
      .filter(request => request.collectionId === collectionId)
      .sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name))[0]
    if (first !== undefined) openRequest(first.id)
    else setUiUpdater(previous => ({ ...previous, sidebarView: 'collections', sidebarCollapsed: false }))
    onClose()
  }

  return (
    <Modal title={t('globalSearch.title')} onClose={onClose} size="wide">
      <div className="pm-search">
        <Search size={15} />
        <input
          autoFocus
          value={query}
          placeholder={t('topbar.searchPlaceholder')}
          aria-label={t('topbar.searchPlaceholder')}
          onChange={(event) => { setQuery(event.target.value) }}
        />
      </div>
      {query.trim() === '' ? (
        <p className="pm-panel-hint">{t('globalSearch.hint')}</p>
      ) : (
        <div className="pm-search-results">
          {empty && <div className="pm-global-search-empty">{t('sidebar.searchNoResults')}</div>}
          {results.requests.length > 0 && (
            <>
              <div className="pm-global-search-group">{t('globalSearch.requests')}</div>
              {results.requests.map(request => (
                <button
                  key={request.id}
                  type="button"
                  className="pm-global-search-item"
                  onClick={() => { openRequest(request.id); onClose() }}
                >
                  <span className={methodClass(request.method)} style={{ fontWeight: 700, fontSize: 10, width: 38 }}>{request.method}</span>
                  <span className="pm-truncate" style={{ flex: 1 }}>{request.name}</span>
                  <span className="pm-truncate" style={{ color: 'var(--pm-text-muted)', maxWidth: 220 }}>{request.url}</span>
                </button>
              ))}
            </>
          )}
          {results.collections.length > 0 && (
            <>
              <div className="pm-global-search-group">{t('globalSearch.collections')}</div>
              {results.collections.map(collection => (
                <button key={collection.id} type="button" className="pm-global-search-item" onClick={() => { openCollection(collection.id) }}>
                  <Folder size={14} />
                  <span className="pm-truncate">{collection.name}</span>
                </button>
              ))}
            </>
          )}
          {results.environments.length > 0 && (
            <>
              <div className="pm-global-search-group">{t('globalSearch.environments')}</div>
              {results.environments.map(environment => (
                <button
                  key={environment.id}
                  type="button"
                  className="pm-global-search-item"
                  onClick={() => { openEnvironment(environment.id); onClose() }}
                >
                  <Globe2 size={14} />
                  <span className="pm-truncate">{environment.name}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </Modal>
  )
}
