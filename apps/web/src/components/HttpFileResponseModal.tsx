import { useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import type { HttpResponseData } from '@postman-studio/shared'
import { t } from '../i18n'
import { copyText, formatDuration, formatSize } from '../utils/format'
import { formatResponseBody, rawResponseFallback, responseTone } from '../utils/response-display'
import { useApp } from '../state/store'
import { Modal } from './Modal'

/** Props for the full response preview dialog opened from an HTTP file. */
export interface HttpFileResponseModalProps {
  requestLabel: string
  response: HttpResponseData
  onClose: () => void
}

export function HttpFileResponseModal({ requestLabel, response, onClose }: HttpFileResponseModalProps): ReactNode {
  const { toast } = useApp()
  const [tab, setTab] = useState<'body' | 'headers' | 'raw'>('body')
  const [copied, setCopied] = useState(false)
  const bodyText = formatResponseBody(response)
  const rawText = rawResponseFallback(response)

  const copy = async (): Promise<void> => {
    const ok = await copyText(bodyText)
    if (!ok) {
      toast(t('common.copyFailed'), 'error')
      return
    }
    setCopied(true)
    toast(t('common.copiedValue'), 'success')
    setTimeout(() => { setCopied(false) }, 1600)
  }

  const headerText = response.headers.map(header => `${header.key}: ${header.value}`).join('\n')
  return (
    <Modal
      title={`${t('httpFile.responsePreview')}: ${requestLabel}`}
      onClose={onClose}
      size="wide"
      footer={(
        <>
          <button type="button" className="pm-btn" onClick={onClose}>{t('common.close')}</button>
          <button type="button" className="pm-btn" data-variant="primary" onClick={() => { void copy() }}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {t('httpFile.copyBody')}
          </button>
        </>
      )}
    >
      <div className="pm-http-preview-summary">
        <span className="pm-response-status" data-tone={responseTone(response.status)}>
          <span className="pm-response-status-dot" />
          {response.status === 0 ? t('httpFile.requestFailed') : `${String(response.status)} ${response.statusText}`}
        </span>
        <span>{formatDuration(response.durationMs)}</span>
        <span>{formatSize(response.sizeBytes)}</span>
        {response.truncated && <span className="pm-badge" data-tone="error">{t('response.truncatedBadge')}</span>}
      </div>
      {response.error !== null && <div className="pm-response-error-box">{response.error}</div>}
      <div className="pm-response-tabs pm-http-preview-tabs" role="tablist">
        <button type="button" className="pm-response-tab" data-active={tab === 'body'} onClick={() => { setTab('body') }}>
          {t('httpFile.body')}
        </button>
        <button type="button" className="pm-response-tab" data-active={tab === 'headers'} onClick={() => { setTab('headers') }}>
          {t('httpFile.headers')} {response.headers.length}
        </button>
        <button type="button" className="pm-response-tab" data-active={tab === 'raw'} onClick={() => { setTab('raw') }}>
          {t('httpFile.rawResponse')}
        </button>
      </div>
      {tab === 'body' && (
        <pre className="pm-code-output">{response.body === '' && response.bodyEncoding !== 'base64' ? t('httpFile.emptyBody') : bodyText}</pre>
      )}
      {tab === 'headers' && (
        <pre className="pm-code-output">{headerText === '' ? t('httpFile.emptyBody') : headerText}</pre>
      )}
      {tab === 'raw' && (
        <pre className="pm-code-output">{rawText}</pre>
      )}
    </Modal>
  )
}
