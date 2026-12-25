import { useEffect, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { CODE_LANGUAGES, type CodeLanguage, type CodegenResult, type RequestDefinition } from '@postman-studio/shared'
import { api, errorMessage } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { copyText } from '../utils/format'
import { Modal } from './Modal'

/** Props for the code snippet modal. */
export interface CodeModalProps {
  request: RequestDefinition
  collectionId: string | null
  environmentId: string | null
  onClose: () => void
}

const LANGUAGE_LABELS: Readonly<Record<CodeLanguage, string>> = {
  curl: 'cURL',
  http: 'HTTP',
  'javascript-fetch': 'JavaScript - Fetch',
  'javascript-axios': 'JavaScript - Axios',
  'javascript-xhr': 'JavaScript - XHR',
  'node-fetch': 'Node.js - node-fetch',
  'python-requests': 'Python - Requests',
  go: 'Go - net/http',
  'java-okhttp': 'Java - OkHttp',
  'csharp-restsharp': 'C# - RestSharp',
  'php-curl': 'PHP - cURL',
  ruby: 'Ruby - Net::HTTP',
  swift: 'Swift - URLSession',
  kotlin: 'Kotlin - OkHttp',
}

export function CodeModal({ request, collectionId, environmentId, onClose }: CodeModalProps): ReactNode {
  const { data, toast } = useApp()
  const [language, setLanguage] = useState<CodeLanguage>('curl')
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (data === null) return
    const state = { cancelled: false }
    setLoading(true)
    setError(null)
    setCopied(false)
    void (async () => {
      try {
        const result = await api.post<CodegenResult>('/api/codegen', {
          workspaceId: data.activeWorkspaceId,
          request,
          collectionId,
          environmentId,
          language,
        })
        if (state.cancelled) return
        setCode(result.code)
        setLoading(false)
      }
      catch (caught) {
        if (state.cancelled) return
        setError(errorMessage(caught))
        setLoading(false)
      }
    })()
    return () => { state.cancelled = true }
  }, [collectionId, data, environmentId, language, request])

  const copy = async (): Promise<void> => {
    const ok = await copyText(code)
    if (!ok) {
      toast(t('common.copyFailed'), 'error')
      return
    }
    setCopied(true)
    toast(t('toast.codeCopied'), 'success')
    setTimeout(() => { setCopied(false) }, 1600)
  }

  return (
    <Modal
      title={t('code.title')}
      onClose={onClose}
      size="wide"
      footer={(
        <>
          <button type="button" className="pm-btn" onClick={onClose}>{t('common.close')}</button>
          <button type="button" className="pm-btn" data-variant="primary" disabled={loading || code === ''} onClick={() => { void copy() }}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {t('code.copy')}
          </button>
        </>
      )}
    >
      <div className="pm-field">
        <label className="pm-field-label" htmlFor="pm-code-language">{t('code.language')}</label>
        <select
          id="pm-code-language"
          className="pm-select"
          style={{ maxWidth: 280 }}
          value={language}
          onChange={(event) => { setLanguage(event.target.value as CodeLanguage) }}
        >
          {CODE_LANGUAGES.map(option => (
            <option key={option} value={option}>{LANGUAGE_LABELS[option]}</option>
          ))}
        </select>
      </div>
      {loading && (
        <div className="pm-response-loading"><span className="pm-spinner" /> {t('code.loading')}</div>
      )}
      {error !== null && <div className="pm-response-error-box"><span>{error}</span></div>}
      {!loading && error === null && (
        <pre className="pm-code-output">{code}</pre>
      )}
    </Modal>
  )
}
