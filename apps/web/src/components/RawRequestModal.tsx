import { useEffect, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import type { RawHttpRequest, RequestDefinition } from '@postman-studio/shared'
import { api, errorMessage } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { copyText } from '../utils/format'
import { Modal } from './Modal'

/** Props for the raw HTTP request preview dialog. */
export interface RawRequestModalProps {
  request: RequestDefinition
  collectionId: string | null
  environmentId: string | null
  requestId: string | null
  onClose: () => void
}

export function RawRequestModal({ request, collectionId, environmentId, requestId, onClose }: RawRequestModalProps): ReactNode {
  const { data, toast } = useApp()
  const [preview, setPreview] = useState<RawHttpRequest | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const workspaceId = data?.activeWorkspaceId ?? null

  useEffect(() => {
    if (workspaceId === null) return
    const state = { cancelled: false }
    setLoading(true)
    setError(null)
    setCopied(false)
    void (async () => {
      try {
        const result = await api.post<RawHttpRequest>('/api/http/raw-request', {
          workspaceId,
          request,
          collectionId,
          environmentId,
          requestId,
        })
        if (state.cancelled) return
        setPreview(result)
        setLoading(false)
      }
      catch (caught) {
        if (state.cancelled) return
        setError(errorMessage(caught))
        setLoading(false)
      }
    })()
    return () => { state.cancelled = true }
  }, [collectionId, environmentId, request, requestId, workspaceId])

  const copy = async (): Promise<void> => {
    if (preview === null) return
    const ok = await copyText(preview.text)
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
      title={t('rawRequest.title')}
      onClose={onClose}
      size="wide"
      footer={(
        <>
          <button type="button" className="pm-btn" onClick={onClose}>{t('common.close')}</button>
          <button type="button" className="pm-btn" data-variant="primary" disabled={preview === null || loading} onClick={() => { void copy() }}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {t('rawRequest.copy')}
          </button>
        </>
      )}
    >
      <p className="pm-panel-hint">{t('rawRequest.hint')}</p>
      {loading && (
        <div className="pm-response-loading"><span className="pm-spinner" /> {t('rawRequest.loading')}</div>
      )}
      {error !== null && (
        <div className="pm-response-error-box">
          <span>{error}</span>
        </div>
      )}
      {!loading && error === null && preview !== null && (
        <>
          {preview.bodyEncoding === 'base64' && (
            <div className="pm-response-truncated" style={{ borderRadius: 6 }}>{t('rawRequest.bodyBase64')}</div>
          )}
          <pre className="pm-code-output">{preview.text}</pre>
        </>
      )}
    </Modal>
  )
}
