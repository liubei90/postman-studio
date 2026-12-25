import type { ReactNode } from 'react'
import { Info } from 'lucide-react'
import type { AuthConfig, AuthType } from '@postman-studio/shared'
import { t, type MessageKey } from '../i18n'
import { useApp } from '../state/store'

/** Props for the controlled authorization form. */
export interface AuthFieldsProps {
  auth: AuthConfig
  onChange: (auth: AuthConfig) => void
  allowInherit?: boolean
}

const REQUEST_TYPES: AuthType[] = ['inherit', 'none', 'bearer', 'basic', 'apikey', 'oauth2']
const COLLECTION_TYPES: AuthType[] = ['none', 'bearer', 'basic', 'apikey', 'oauth2']

const TYPE_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  inherit: 'request.authInherit',
  none: 'request.authNone',
  bearer: 'request.authBearer',
  basic: 'request.authBasic',
  apikey: 'request.authApiKey',
  oauth2: 'request.authOAuth2',
}

const AUTH_HELP_KEYS: Readonly<Record<string, MessageKey>> = {
  inherit: 'request.authHelpInherit',
  none: 'request.authHelpNone',
  bearer: 'request.authHelpBearer',
  basic: 'request.authHelpBasic',
  apikey: 'request.authHelpApiKey',
  oauth2: 'request.authHelpOAuth2',
}

/** Shared controlled authorization editor used by requests and collections. */
export function AuthFields({ auth, onChange, allowInherit = true }: AuthFieldsProps): ReactNode {
  const supported = allowInherit ? REQUEST_TYPES : COLLECTION_TYPES
  const helpKey = AUTH_HELP_KEYS[auth.type] ?? 'request.authHelpNone'

  const setType = (type: AuthType): void => {
    onChange({ ...auth, type })
  }

  const setParam = (key: string, value: string): void => {
    onChange({ ...auth, params: { ...auth.params, [key]: value } })
  }

  const param = (key: string): string => auth.params[key] ?? ''

  return (
    <div className="pm-auth-box">
      <div className="pm-auth-type-row">
        <label className="pm-field-label" htmlFor="pm-auth-type" style={{ whiteSpace: 'nowrap' }}>{t('request.authType')}</label>
        <select
          id="pm-auth-type"
          className="pm-select"
          value={auth.type}
          onChange={(event) => { setType(event.target.value as AuthType) }}
        >
          {supported.map(type => (
            <option key={type} value={type}>{t(TYPE_LABEL_KEYS[type] ?? 'request.authNone')}</option>
          ))}
        </select>
      </div>

      <div className="pm-auth-help">
        <Info size={14} />
        <span>{t(helpKey)}</span>
      </div>

      {auth.type === 'bearer' && (
        <div className="pm-auth-fields">
          <div className="pm-field">
            <label className="pm-field-label" htmlFor="pm-auth-token">{t('request.authToken')}</label>
            <input
              id="pm-auth-token"
              className="pm-input pm-mono-input"
              type="text"
              value={param('token')}
              placeholder={t('request.authTokenPlaceholder')}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => { setParam('token', event.target.value) }}
            />
          </div>
        </div>
      )}

      {auth.type === 'basic' && (
        <div className="pm-auth-fields">
          <div className="pm-form-grid">
            <div className="pm-field">
              <label className="pm-field-label" htmlFor="pm-auth-username">{t('request.authUsername')}</label>
              <input
                id="pm-auth-username"
                className="pm-input"
                value={param('username')}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => { setParam('username', event.target.value) }}
              />
            </div>
            <div className="pm-field">
              <label className="pm-field-label" htmlFor="pm-auth-password">{t('request.authPassword')}</label>
              <input
                id="pm-auth-password"
                className="pm-input"
                type="password"
                value={param('password')}
                autoComplete="new-password"
                onChange={(event) => { setParam('password', event.target.value) }}
              />
            </div>
          </div>
        </div>
      )}

      {auth.type === 'apikey' && (
        <div className="pm-auth-fields">
          <div className="pm-form-grid">
            <div className="pm-field">
              <label className="pm-field-label" htmlFor="pm-auth-key">{t('request.authKey')}</label>
              <input
                id="pm-auth-key"
                className="pm-input pm-mono-input"
                value={param('key')}
                placeholder="X-API-Key"
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => { setParam('key', event.target.value) }}
              />
            </div>
            <div className="pm-field">
              <label className="pm-field-label" htmlFor="pm-auth-value">{t('request.authValue')}</label>
              <input
                id="pm-auth-value"
                className="pm-input pm-mono-input"
                value={param('value')}
                placeholder="{{apiKey}}"
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => { setParam('value', event.target.value) }}
              />
            </div>
            <div className="pm-field">
              <label className="pm-field-label" htmlFor="pm-auth-in">{t('request.authIn')}</label>
              <select
                id="pm-auth-in"
                className="pm-select"
                value={param('in') === 'query' ? 'query' : 'header'}
                onChange={(event) => { setParam('in', event.target.value) }}
              >
                <option value="header">{t('request.authHeader')}</option>
                <option value="query">{t('request.authQuery')}</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {auth.type === 'oauth2' && (
        <div className="pm-auth-fields">
          <div className="pm-field">
            <label className="pm-field-label" htmlFor="pm-auth-access-token">{t('request.authAccessToken')}</label>
            <input
              id="pm-auth-access-token"
              className="pm-input pm-mono-input"
              value={param('accessToken')}
              placeholder={t('request.authTokenPlaceholder')}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => { setParam('accessToken', event.target.value) }}
            />
          </div>
          <div className="pm-form-grid">
            <div className="pm-field">
              <label className="pm-field-label" htmlFor="pm-auth-add-token-to">{t('request.authAddTokenTo')}</label>
              <select
                id="pm-auth-add-token-to"
                className="pm-select"
                value={param('addTokenTo') === 'query' ? 'query' : 'header'}
                onChange={(event) => { setParam('addTokenTo', event.target.value) }}
              >
                <option value="header">{t('request.authHeader')}</option>
                <option value="query">{t('request.authQuery')}</option>
              </select>
            </div>
            <div className="pm-field">
              <label className="pm-field-label" htmlFor="pm-auth-header-prefix">{t('request.authHeaderPrefix')}</label>
              <input
                id="pm-auth-header-prefix"
                className="pm-input pm-mono-input"
                value={param('headerPrefix')}
                placeholder="Bearer"
                spellCheck={false}
                onChange={(event) => { setParam('headerPrefix', event.target.value) }}
              />
            </div>
            <div className="pm-field">
              <label className="pm-field-label" htmlFor="pm-auth-token-type">{t('request.authTokenType')}</label>
              <input
                id="pm-auth-token-type"
                className="pm-input pm-mono-input"
                value={param('tokenType')}
                placeholder="Bearer"
                spellCheck={false}
                onChange={(event) => { setParam('tokenType', event.target.value) }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** Props for the Authorization tab. */
export interface AuthEditorProps {
  tabId: string
  auth: AuthConfig
}

export function AuthEditor({ tabId, auth }: AuthEditorProps): ReactNode {
  const { updateRequestDraft } = useApp()
  return (
    <AuthFields
      auth={auth}
      onChange={(next) => { updateRequestDraft(tabId, draft => ({ ...draft, auth: next })) }}
    />
  )
}
