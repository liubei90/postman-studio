import { useMemo, useState, type ReactNode } from 'react'
import { Search, Trash2 } from 'lucide-react'
import { api } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { formatDateTime } from '../utils/format'
import { ConfirmModal } from './ConfirmModal'
import { Modal } from './Modal'

/** Props for the cookie manager modal. */
export interface CookiesModalProps {
  onClose: () => void
}

export function CookiesModal({ onClose }: CookiesModalProps): ReactNode {
  const { data, run } = useApp()
  const [search, setSearch] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const cookies = data?.cookies ?? []
  const emptyMessage = cookies.length === 0 ? t('cookies.empty') : t('sidebar.searchNoResults')
  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase()
    if (needle === '') return cookies
    return cookies.filter(cookie => (
      cookie.name.toLowerCase().includes(needle)
      || cookie.domain.toLowerCase().includes(needle)
      || cookie.path.toLowerCase().includes(needle)
    ))
  }, [cookies, search])
  if (data === null) return null

  return (
    <>
      <Modal
        title={t('cookies.title')}
        onClose={onClose}
        size="xlarge"
        footer={<button type="button" className="pm-btn" onClick={onClose}>{t('common.close')}</button>}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div className="pm-search" style={{ flex: 1 }}>
            <Search size={14} />
            <input
              value={search}
              placeholder={t('cookies.searchPlaceholder')}
              aria-label={t('cookies.searchPlaceholder')}
              onChange={(event) => { setSearch(event.target.value) }}
            />
          </div>
          <span className="pm-badge">{cookies.length} {t('cookies.count')}</span>
          <button type="button" className="pm-btn" data-variant="outline" disabled={cookies.length === 0} onClick={() => { setConfirmClear(true) }}>
            <Trash2 size={14} /> {t('cookies.clear')}
          </button>
        </div>
        {filtered.length === 0 ? (
          <div className="pm-empty">
            <p className="pm-empty-hint">{emptyMessage}</p>
          </div>
        ) : (
          <div className="pm-response-table">
            <table className="pm-table">
              <thead>
                <tr>
                  <th>{t('cookies.domain')}</th>
                  <th>{t('cookies.name')}</th>
                  <th>{t('cookies.value')}</th>
                  <th>{t('cookies.path')}</th>
                  <th>{t('cookies.expires')}</th>
                  <th>{t('cookies.secure')}</th>
                  <th>{t('cookies.httpOnly')}</th>
                  <th>{t('cookies.sameSite')}</th>
                  <th aria-label={t('common.actions')} />
                </tr>
              </thead>
              <tbody>
                {filtered.map(cookie => (
                  <tr key={cookie.id}>
                    <td>{cookie.domain}</td>
                    <td>{cookie.name}</td>
                    <td>{cookie.value}</td>
                    <td>{cookie.path}</td>
                    <td>{cookie.expires === null ? t('cookies.session') : formatDateTime(cookie.expires)}</td>
                    <td>{cookie.secure ? t('common.yes') : t('common.no')}</td>
                    <td>{cookie.httpOnly ? t('common.yes') : t('common.no')}</td>
                    <td>{cookie.sameSite ?? '—'}</td>
                    <td>
                      <button
                        type="button"
                        className="pm-icon-btn"
                        data-size="small"
                        aria-label={t('cookies.delete')}
                        title={t('cookies.delete')}
                        onClick={() => { void run(() => api.delete(`/api/cookies/${cookie.id}`), { refresh: true, successMessage: t('toast.cookieDeleted') }) }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
      {confirmClear && (
        <ConfirmModal
          title={t('cookies.clear')}
          message={t('modal.confirmClearCookies')}
          confirmLabel={t('common.clear')}
          onConfirm={async () => {
            const result = await run(
              () => api.post('/api/cookies/clear', { workspaceId: data.activeWorkspaceId }),
              { refresh: true, successMessage: t('toast.cookiesCleared') },
            )
            return result !== undefined
          }}
          onClose={() => { setConfirmClear(false) }}
        />
      )}
    </>
  )
}
