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

type PreviewTab = 'body' | 'headers' | 'rawRequest' | 'rawResponse'

export function HttpFileResponseModal({ requestLabel, response, onClose }: HttpFileResponseModalProps): ReactNode {
  const { toast } = useApp()
  const [tab, setTab] = useState<PreviewTab>('body')
  const [copied, setCopied] = useState(false)
  const bodyText = formatResponseBody(response)
  const rawText = rawResponseFallback(response)
  const rawRequest = response.rawRequest
  const headerText = response.headers.map(header => `${header.key}: ${header.value}`).join('\n')
  let copyValue = bodyText
  if (tab === 'headers') copyValue = headerText
  else if (tab === 'rawRequest') copyValue = rawRequest?.text ?? ''
  else if (tab === 'rawResponse') copyValue = rawText
  let copyLabel = t('httpFile.copyBody')
  if (tab === 'headers') copyLabel = t('httpFile.copyHeaders')
  else if (tab === 'rawRequest') copyLabel = t('response.copyRawRequest')
  else if (tab === 'rawResponse') copyLabel = t('response.copyRawResponse')

  const selectTab = (next: PreviewTab): void => {
    setTab(next)
    setCopied(false)
  }

  const copy = async (): Promise<void> => {
    const ok = await copyText(copyValue)
    if (!ok) {
      toast(t('common.copyFailed'), 'error')
      return
    }
    setCopied(true)
    toast(t('common.copiedValue'), 'success')
    setTimeout(() => { setCopied(false) }, 1600)
  }

  return (
    <Modal
      title={`${t('httpFile.responsePreview')}: ${requestLabel}`}
      onClose={onClose}
      size="wide"
      footer={(
        <>
          <button type="button" className="pm-btn" onClick={onClose}>{t('common.close')}</button>
          <button
            type="button"
            className="pm-btn"
            data-variant="primary"
            disabled={tab === 'rawRequest' && rawRequest === null}
            onClick={() => { void copy() }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copyLabel}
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
        <button type="button" className="pm-response-tab" data-active={tab === 'body'} onClick={() => { selectTab('body') }}>
          {t('httpFile.body')}
        </button>
        <button type="button" className="pm-response-tab" data-active={tab === 'headers'} onClick={() => { selectTab('headers') }}>
          {t('httpFile.headers')} {response.headers.length}
        </button>
        <button type="button" className="pm-response-tab" data-active={tab === 'rawRequest'} onClick={() => { selectTab('rawRequest') }}>
          {t('response.rawRequest')}
        </button>
        <button type="button" className="pm-response-tab" data-active={tab === 'rawResponse'} onClick={() => { selectTab('rawResponse') }}>
          {t('httpFile.rawResponse')}
        </button>
      </div>
      {tab === 'body' && (
        <pre className="pm-code-output">{response.body === '' && response.bodyEncoding !== 'base64' ? t('httpFile.emptyBody') : bodyText}</pre>
      )}
      {tab === 'headers' && (
        <pre className="pm-code-output">{headerText === '' ? t('httpFile.emptyBody') : headerText}</pre>
      )}
      {tab === 'rawRequest' && rawRequest === null && (
        <div className="pm-response-empty"><p className="pm-response-empty-hint">{t('response.rawRequestEmpty')}</p></div>
      )}
      {tab === 'rawRequest' && rawRequest !== null && (
        <>
          {rawRequest.bodyEncoding === 'base64' && (
            <div className="pm-response-truncated">{t('response.rawRequestBodyBase64')}</div>
          )}
          <pre className="pm-code-output">{rawRequest.text}</pre>
        </>
      )}
      {tab === 'rawResponse' && (
        <>
          {response.rawResponse !== null && response.rawResponse.bodyEncoding === 'base64' && (
            <div className="pm-response-truncated">{t('response.rawResponseBodyBase64')}</div>
          )}
          {response.rawResponse !== null && response.rawResponse.truncated && (
            <div className="pm-response-truncated">{t('response.rawResponseTruncated')}</div>
          )}
          <pre className="pm-code-output">{rawText}</pre>
        </>
      )}
    </Modal>
  )
}
