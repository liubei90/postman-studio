import type { ReactNode } from 'react'
import type { RequestSettings } from '@postman-studio/shared'
import { t } from '../i18n'
import { useApp } from '../state/store'

/** Props for the per-request Settings tab. */
export interface RequestSettingsEditorProps {
  tabId: string
  settings: RequestSettings
}

export function RequestSettingsEditor({ tabId, settings }: RequestSettingsEditorProps): ReactNode {
  const { updateRequestDraft } = useApp()

  const patch = (values: Partial<RequestSettings>): void => {
    updateRequestDraft(tabId, draft => ({ ...draft, settings: { ...draft.settings, ...values } }))
  }

  const boolRow = (key: keyof RequestSettings, labelKey: Parameters<typeof t>[0]): ReactNode => (
    <div className="pm-setting-row" key={key}>
      <span className="pm-setting-label"><span>{t(labelKey)}</span></span>
      <div className="pm-setting-control">
        <input
          type="checkbox"
          className="pm-checkbox"
          checked={Boolean(settings[key])}
          aria-label={t(labelKey)}
          onChange={(event) => { patch({ [key]: event.target.checked }) }}
        />
      </div>
    </div>
  )

  return (
    <div className="pm-setting-list">
      {boolRow('followRedirects', 'request.settingFollowRedirects')}
      {boolRow('followOriginalHttpMethod', 'request.settingFollowOriginal')}
      {boolRow('removeRefererHeaderOnRedirect', 'request.settingRemoveReferer')}
      {boolRow('strictSSL', 'request.settingStrictSSL')}
      {boolRow('sendCookies', 'request.settingSendCookies')}
      {boolRow('encodeUrl', 'request.settingEncodeUrl')}
      <div className="pm-setting-row">
        <label className="pm-setting-label" htmlFor="pm-setting-max-redirects"><span>{t('request.settingMaxRedirects')}</span></label>
        <div className="pm-setting-control">
          <input
            id="pm-setting-max-redirects"
            className="pm-input"
            type="number"
            min={0}
            max={50}
            value={settings.maxRedirects}
            onChange={(event) => {
              const next = Number(event.target.value)
              if (Number.isFinite(next)) patch({ maxRedirects: Math.max(0, Math.min(50, Math.round(next))) })
            }}
          />
        </div>
      </div>
      <div className="pm-setting-row" data-stacked="true">
        <label className="pm-setting-label" htmlFor="pm-setting-timeout">
          <span>{t('request.settingTimeout')}</span>
          <small>{t('request.settingTimeoutHint')}</small>
        </label>
        <div className="pm-setting-control pm-setting-control-wide">
          <input
            id="pm-setting-timeout"
            className="pm-input"
            type="number"
            min={0}
            max={600000}
            value={settings.timeoutMs}
            onChange={(event) => {
              const next = Number(event.target.value)
              if (Number.isFinite(next)) patch({ timeoutMs: Math.max(0, Math.min(600000, Math.round(next))) })
            }}
          />
        </div>
      </div>
    </div>
  )
}
