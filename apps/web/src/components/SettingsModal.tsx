import { useState, type ReactNode } from 'react'
import { createDefaultSettings, type AppSettings } from '@postman-studio/shared'
import { api } from '../api/client'
import { t, type MessageKey } from '../i18n'
import { useApp } from '../state/store'
import { ConfirmModal } from './ConfirmModal'
import { Modal } from './Modal'

/** Props for the global settings modal. */
export interface SettingsModalProps {
  onClose: () => void
}

const THEME_KEYS: Readonly<Record<'light' | 'dark' | 'system', MessageKey>> = {
  light: 'settings.themeLight',
  dark: 'settings.themeDark',
  system: 'settings.themeSystem',
}

export function SettingsModal({ onClose }: SettingsModalProps): ReactNode {
  const { data, run } = useApp()
  const [draft, setDraft] = useState<AppSettings>(() => structuredClone(data?.settings ?? createDefaultSettings()))
  const [confirm, setConfirm] = useState<'history' | 'cookies' | null>(null)
  if (data === null) return null

  const patch = (values: Partial<AppSettings>): void => {
    setDraft(previous => ({ ...previous, ...values }))
  }

  const save = async (): Promise<void> => {
    const result = await run(
      () => api.put<AppSettings>('/api/settings', draft),
      { refresh: true, successMessage: t('toast.settingsSaved') },
    )
    if (result !== undefined) onClose()
  }

  return (
    <>
      <Modal
        title={t('settings.title')}
        onClose={onClose}
        size="wide"
        footer={(
          <>
            <button type="button" className="pm-btn" style={{ marginRight: 'auto' }} onClick={() => { setDraft(createDefaultSettings()) }}>
              {t('settings.reset')}
            </button>
            <button type="button" className="pm-btn" onClick={onClose}>{t('common.cancel')}</button>
            <button type="button" className="pm-btn" data-variant="primary" onClick={() => { void save() }}>
              {t('settings.save')}
            </button>
          </>
        )}
      >
        <section className="pm-panel-section">
          <h3 className="pm-panel-title">{t('settings.appearance')}</h3>
          <div className="pm-setting-list">
            <div className="pm-setting-row">
              <label className="pm-setting-label" htmlFor="pm-setting-theme"><span>{t('settings.theme')}</span></label>
              <div className="pm-setting-control">
                <select
                  id="pm-setting-theme"
                  className="pm-select"
                  style={{ width: 180 }}
                  value={draft.theme}
                  onChange={(event) => {
                    const value = event.target.value
                    if (value === 'dark') patch({ theme: 'dark' })
                    else if (value === 'light') patch({ theme: 'light' })
                    else patch({ theme: 'system' })
                  }}
                >
                  {(['light', 'dark', 'system'] as const).map(theme => (
                    <option key={theme} value={theme}>{t(THEME_KEYS[theme])}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </section>

        <section className="pm-panel-section">
          <h3 className="pm-panel-title">{t('settings.editor')}</h3>
          <div className="pm-setting-list">
            <div className="pm-setting-row">
              <label className="pm-setting-label" htmlFor="pm-setting-font-size"><span>{t('settings.fontSize')}</span></label>
              <div className="pm-setting-control">
                <input
                  id="pm-setting-font-size"
                  className="pm-input"
                  type="number"
                  min={10}
                  max={24}
                  value={draft.editorFontSize}
                  style={{ width: 90 }}
                  onChange={(event) => {
                    const next = Number(event.target.value)
                    if (Number.isFinite(next)) patch({ editorFontSize: Math.max(10, Math.min(24, Math.round(next))) })
                  }}
                />
              </div>
            </div>
            <div className="pm-setting-row">
              <span className="pm-setting-label"><span>{t('settings.wordWrap')}</span></span>
              <div className="pm-setting-control">
                <input
                  type="checkbox"
                  className="pm-checkbox"
                  checked={draft.editorWordWrap}
                  aria-label={t('settings.wordWrap')}
                  onChange={(event) => { patch({ editorWordWrap: event.target.checked }) }}
                />
              </div>
            </div>
          </div>
        </section>

        <section className="pm-panel-section">
          <h3 className="pm-panel-title">{t('settings.requestDefaults')}</h3>
          <div className="pm-setting-list">
            <div className="pm-setting-row">
              <label className="pm-setting-label" htmlFor="pm-setting-timeout"><span>{t('settings.defaultTimeout')}</span></label>
              <div className="pm-setting-control">
                <input
                  id="pm-setting-timeout"
                  className="pm-input"
                  type="number"
                  min={0}
                  max={600000}
                  step={1000}
                  value={draft.defaultTimeoutMs}
                  style={{ width: 140 }}
                  onChange={(event) => {
                    const next = Number(event.target.value)
                    if (Number.isFinite(next)) patch({ defaultTimeoutMs: Math.max(0, Math.min(600000, Math.round(next))) })
                  }}
                />
              </div>
            </div>
            <div className="pm-setting-row">
              <label className="pm-setting-label" htmlFor="pm-setting-max-bytes"><span>{t('settings.maxResponseBytes')}</span></label>
              <div className="pm-setting-control">
                <input
                  id="pm-setting-max-bytes"
                  className="pm-input"
                  type="number"
                  min={1024}
                  max={104857600}
                  step={1048576}
                  value={draft.maxResponseBytes}
                  style={{ width: 160 }}
                  onChange={(event) => {
                    const next = Number(event.target.value)
                    if (Number.isFinite(next)) patch({ maxResponseBytes: Math.max(1024, Math.min(104857600, Math.round(next))) })
                  }}
                />
              </div>
            </div>
            <div className="pm-setting-row" data-stacked="true">
              <label className="pm-setting-label" htmlFor="pm-setting-proxy">
                <span>{t('settings.proxyUrl')}</span>
                <small>{t('settings.proxyHint')}</small>
              </label>
              <div className="pm-setting-control pm-setting-control-wide">
                <input
                  id="pm-setting-proxy"
                  className="pm-input pm-mono-input"
                  value={draft.proxyUrl}
                  placeholder="http://127.0.0.1:8080"
                  spellCheck={false}
                  onChange={(event) => { patch({ proxyUrl: event.target.value }) }}
                />
              </div>
            </div>
            <div className="pm-setting-row">
              <span className="pm-setting-label">
                <span>{t('settings.strictSSL')}</span>
                <small>{t('settings.strictSSLHint')}</small>
              </span>
              <div className="pm-setting-control">
                <input
                  type="checkbox"
                  className="pm-checkbox"
                  checked={draft.strictSSL}
                  aria-label={t('settings.strictSSL')}
                  onChange={(event) => { patch({ strictSSL: event.target.checked }) }}
                />
              </div>
            </div>
          </div>
        </section>

        <section className="pm-panel-section">
          <h3 className="pm-panel-title">{t('settings.data')}</h3>
          <p className="pm-panel-hint">{t('settings.dataHint')}</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="pm-btn" data-variant="outline" onClick={() => { setConfirm('history') }}>
              {t('sidebar.clearHistory')}
            </button>
            <button type="button" className="pm-btn" data-variant="outline" onClick={() => { setConfirm('cookies') }}>
              {t('cookies.clear')}
            </button>
          </div>
        </section>
      </Modal>
      {confirm !== null && (
        <ConfirmModal
          title={confirm === 'history' ? t('sidebar.clearHistory') : t('cookies.clear')}
          message={confirm === 'history' ? t('modal.confirmClearHistory') : t('modal.confirmClearCookies')}
          confirmLabel={t('common.clear')}
          onConfirm={async () => {
            const result = confirm === 'history'
              ? await run(() => api.post('/api/history/clear', { workspaceId: data.activeWorkspaceId }), { refresh: true, successMessage: t('toast.historyCleared') })
              : await run(() => api.post('/api/cookies/clear', { workspaceId: data.activeWorkspaceId }), { refresh: true, successMessage: t('toast.cookiesCleared') })
            return result !== undefined
          }}
          onClose={() => { setConfirm(null) }}
        />
      )}
    </>
  )
}
