import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  FileText,
  PanelRight,
  WrapText,
} from 'lucide-react'
import {
  headerValue,
  isJsonContentType,
} from '@postman-studio/shared'
import type { HttpResponseData, RequestDefinition } from '@postman-studio/shared'
import { t, type MessageKey } from '../i18n'
import { useApp } from '../state/store'
import { base64ToBytes, copyText, downloadBlob, formatClock, formatDuration, formatSize, safeFileStem } from '../utils/format'
import { useOutsideClick } from '../hooks/useOutsideClick'
import { JsonView, PlainPre } from './JsonView'

/** Props for the response viewer. */
export interface ResponsePaneProps {
  response: HttpResponseData | null
  sending: boolean
  request: RequestDefinition
}

type ResponseTab = 'body' | 'rawRequest' | 'rawResponse' | 'cookies' | 'headers' | 'tests'
type ViewMode = 'pretty' | 'raw' | 'preview'

const VIEW_LABEL_KEYS: Readonly<Record<ViewMode, MessageKey>> = {
  pretty: 'response.pretty',
  raw: 'response.raw',
  preview: 'response.preview',
}

function statusTone(status: number): 'success' | 'redirect' | 'warn' | 'error' {
  if (status >= 500) return 'error'
  if (status >= 400) return 'warn'
  if (status >= 300) return 'redirect'
  return 'success'
}

function statusTextClass(status: number): string {
  if (status >= 400) return 'pm-response-status pm-method-delete'
  if (status >= 300) return 'pm-response-status pm-method-put'
  return 'pm-response-status pm-method-get'
}

function extensionForContentType(contentType: string): string {
  const essence = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (essence.includes('json')) return 'json'
  if (essence.includes('xml')) return 'xml'
  if (essence.includes('html')) return 'html'
  if (essence.startsWith('image/png')) return 'png'
  if (essence.startsWith('image/jpeg')) return 'jpg'
  if (essence.startsWith('image/gif')) return 'gif'
  if (essence.startsWith('image/webp')) return 'webp'
  if (essence.startsWith('image/svg')) return 'svg'
  if (essence.startsWith('text/plain')) return 'txt'
  return 'bin'
}

function looksLikeJson(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false
  try {
    JSON.parse(trimmed)
    return true
  }
  catch (_invalidJson) {
    return false
  }
}

function csvEscape(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) return `"${value.replaceAll('"', '""')}"`
  return value
}

export function ResponsePane({ response, sending, request }: ResponsePaneProps): ReactNode {
  const { ui, setUi, toast } = useApp()
  const [tab, setTab] = useState<ResponseTab>('body')
  const [view, setView] = useState<ViewMode>('pretty')
  const [wrap, setWrap] = useState(true)
  const [saveOpen, setSaveOpen] = useState(false)
  const saveRef = useRef<HTMLDivElement>(null)
  useOutsideClick(saveRef, saveOpen, () => { setSaveOpen(false) })

  const executedAt = response?.executedAt ?? null
  useEffect(() => {
    setTab('body')
    setView('pretty')
  }, [executedAt])

  const contentType = response === null ? '' : headerValue(response.headers, 'content-type') ?? ''
  const isJson = response !== null && response.bodyEncoding === 'utf8' && (isJsonContentType(contentType) || looksLikeJson(response.body))
  const prettyBody = useMemo(() => {
    if (response === null || response.bodyEncoding !== 'utf8' || !isJson) return response?.body ?? ''
    try {
      const parsed: unknown = JSON.parse(response.body)
      return JSON.stringify(parsed, null, 2)
    }
    catch (_invalidJson) {
      return response.body
    }
  }, [isJson, response])

  if (sending) {
    return (
      <div className="pm-response-pane">
        <div className="pm-response-toolbar">
          <div className="pm-response-toolbar-left">
            <span className="pm-response-title">{t('response.title')}</span>
          </div>
        </div>
        <div className="pm-response-empty">
          <div className="pm-response-loading"><span className="pm-spinner" /> {t('response.loading')}</div>
        </div>
      </div>
    )
  }

  if (response === null) {
    return (
      <div className="pm-response-pane">
        <div className="pm-response-toolbar">
          <div className="pm-response-toolbar-left">
            <span className="pm-response-title">{t('response.title')}</span>
          </div>
          <div className="pm-response-toolbar-right">
            <button
              type="button"
              className="pm-icon-btn"
              title={ui.responseLayout === 'vertical' ? t('response.layoutHorizontal') : t('response.layoutVertical')}
              aria-label={ui.responseLayout === 'vertical' ? t('response.layoutHorizontal') : t('response.layoutVertical')}
              onClick={() => { setUi({ responseLayout: ui.responseLayout === 'vertical' ? 'horizontal' : 'vertical' }) }}
            >
              <PanelRight size={16} />
            </button>
          </div>
        </div>
        <div className="pm-response-empty">
          <div className="pm-response-empty-art"><FileText size={34} /></div>
          <p className="pm-response-empty-title">{t('response.emptyTitle')}</p>
          <p className="pm-response-empty-hint">{t('response.emptyHint')}</p>
        </div>
      </div>
    )
  }

  const hasError = response.error !== null
  const statusToneValue = statusTone(response.status)
  const activeTabButton = (value: ResponseTab, label: ReactNode, count?: ReactNode): ReactNode => (
    <button
      type="button"
      className="pm-response-tab"
      data-active={tab === value}
      role="tab"
      aria-selected={tab === value}
      onClick={() => { setTab(value) }}
    >
      {label}
      {count !== undefined && <span className="pm-response-tab-count">{count}</span>}
    </button>
  )

  const passedTests = response.testResults.filter(test => test.passed).length
  const failedTests = response.testResults.length - passedTests
  const testBadgeTone = failedTests > 0 ? 'error' : 'success'
  const rawRequest = response.rawRequest ?? null
  const rawResponse = response.rawResponse ?? null
  const testCountBadge = response.testResults.length === 0
    ? undefined
    : <span className="pm-badge" data-tone={testBadgeTone}>{passedTests}/{response.testResults.length}</span>

  const downloadBody = (): void => {
    const stem = safeFileStem(request.name)
    const ext = extensionForContentType(contentType)
    setSaveOpen(false)
    if (response.bodyEncoding === 'base64') {
      const bytes = base64ToBytes(response.body)
      downloadBlob(`${stem}.${ext}`, new Blob([bytes], { type: contentType === '' ? 'application/octet-stream' : contentType }))
    }
    else {
      downloadBlob(`${stem}.${ext}`, new Blob([response.body], { type: contentType === '' ? 'text/plain' : contentType }))
    }
    toast(t('toast.exported'), 'success')
  }

  const saveResponseJson = (): void => {
    setSaveOpen(false)
    const exported = JSON.stringify({
      request: request,
      response: {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
        cookies: response.cookies,
        body: response.body,
        bodyEncoding: response.bodyEncoding,
        durationMs: response.durationMs,
        sizeBytes: response.sizeBytes,
        executedAt: response.executedAt,
        testResults: response.testResults,
      },
    }, null, 2)
    downloadBlob(`${safeFileStem(request.name)}.response.json`, new Blob([exported], { type: 'application/json' }))
    toast(t('toast.exported'), 'success')
  }

  const saveHeadersCsv = (): void => {
    setSaveOpen(false)
    const rows = ['key,value', ...response.headers.map(header => `${csvEscape(header.key)},${csvEscape(header.value)}`)]
    downloadBlob(`${safeFileStem(request.name)}.headers.csv`, new Blob([rows.join('\n')], { type: 'text/csv' }))
    toast(t('toast.exported'), 'success')
  }

  const copyBody = async (): Promise<void> => {
    const ok = await copyText(response.bodyEncoding === 'base64' ? '[二进制响应体]' : response.body)
    toast(ok ? t('common.copiedValue') : t('common.copyFailed'), ok ? 'success' : 'error')
  }

  const copyRawRequest = async (): Promise<void> => {
    if (rawRequest === null) return
    const ok = await copyText(rawRequest.text)
    toast(ok ? t('common.copiedValue') : t('common.copyFailed'), ok ? 'success' : 'error')
  }

  const copyRawResponse = async (): Promise<void> => {
    if (rawResponse === null) return
    const ok = await copyText(rawResponse.text)
    toast(ok ? t('common.copiedValue') : t('common.copyFailed'), ok ? 'success' : 'error')
  }

  const renderBodyContent = (): ReactNode => {
    if (hasError) {
      return (
        <div className="pm-response-error-panel">
          <div className="pm-response-error-box">
            <AlertCircle size={18} />
            <div>
              <div className="pm-response-error-title">{t('response.errorTitle')}</div>
              <div className="pm-response-error-message">{response.error}</div>
              {response.request.url !== '' && (
                <div className="pm-response-error-message" style={{ marginTop: 6 }}>{response.request.url}</div>
              )}
            </div>
          </div>
        </div>
      )
    }
    if (response.body === '') {
      return (
        <div className="pm-response-empty">
          <p className="pm-response-empty-title">{t('response.noBody')}</p>
        </div>
      )
    }
    if (view === 'preview') {
      if (response.bodyEncoding === 'base64' && contentType.startsWith('image/')) {
        return (
          <div className="pm-response-image-wrap">
            <img className="pm-response-image" src={`data:${contentType};base64,${response.body}`} alt={t('response.preview')} />
          </div>
        )
      }
      if (response.bodyEncoding === 'utf8' && contentType.toLowerCase().includes('html')) {
        return <iframe className="pm-response-frame" title={t('response.preview')} sandbox="" srcDoc={response.body} />
      }
      if (response.bodyEncoding === 'base64') {
        return (
          <div className="pm-response-empty">
            <p className="pm-response-empty-hint">{t('response.binaryBody')}</p>
          </div>
        )
      }
      if (isJson) return <JsonView value={prettyBody} wrap={wrap} />
      return <PlainPre value={response.body} wrap={wrap} />
    }
    if (view === 'raw') {
      if (response.bodyEncoding === 'base64') {
        return <PlainPre value={response.body} wrap={wrap} />
      }
      return <PlainPre value={response.body} wrap={wrap} />
    }
    if (response.bodyEncoding === 'base64') {
      return (
        <div className="pm-response-empty">
          <p className="pm-response-empty-hint">{t('response.binaryBody')}</p>
        </div>
      )
    }
    if (isJson) return <JsonView value={prettyBody} wrap={wrap} />
    return <PlainPre value={response.body} wrap={wrap} />
  }

  return (
    <div className="pm-response-pane">
      <div className="pm-response-toolbar">
        <div className="pm-response-toolbar-left">
          <span className="pm-response-title">{t('response.title')}</span>
          {hasError ? (
            <span className="pm-response-status pm-method-delete" data-tone="error">
              <span className="pm-response-status-dot" />
              {t('common.failed')}
            </span>
          ) : (
            <>
              <span className={statusTextClass(response.status)} data-tone={statusToneValue}>
                <span className="pm-response-status-dot" />
                {response.status} {response.statusText}
              </span>
              <span className="pm-response-meta">
                <span className="pm-response-meta-item"><Clock size={13} /> {formatDuration(response.durationMs)}</span>
                <span className="pm-response-meta-item"><FileText size={13} /> {formatSize(response.sizeBytes)}</span>
                {response.redirects.length > 0 && (
                  <span className="pm-response-meta-item">{response.redirects.length} {t('response.redirects')}</span>
                )}
              </span>
            </>
          )}
        </div>
        <div className="pm-response-toolbar-right">
          <div ref={saveRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className="pm-btn"
              data-size="compact"
              aria-haspopup="menu"
              aria-expanded={saveOpen}
              onClick={() => { setSaveOpen(previous => !previous) }}
            >
              <Download size={13} /> {t('common.saveResponse')} <ChevronDown size={12} />
            </button>
            {saveOpen && (
              <div className="pm-dropdown" style={{ right: 0, top: 'calc(100% + 4px)', minWidth: 220 }} role="menu">
                <button type="button" className="pm-context-menu-item" onClick={downloadBody}>
                  <Download size={14} /> {t('response.saveResponseBody')}
                </button>
                <button type="button" className="pm-context-menu-item" onClick={saveResponseJson}>
                  <FileText size={14} /> {t('response.saveResponseJson')}
                </button>
                <button type="button" className="pm-context-menu-item" onClick={saveHeadersCsv}>
                  <FileText size={14} /> {t('response.saveResponseHeaders')}
                </button>
              </div>
            )}
          </div>
          <button type="button" className="pm-icon-btn" title={t('response.copyBody')} aria-label={t('response.copyBody')} onClick={() => { void copyBody() }}>
            <Copy size={15} />
          </button>
          <button
            type="button"
            className="pm-icon-btn"
            title={ui.responseLayout === 'vertical' ? t('response.layoutHorizontal') : t('response.layoutVertical')}
            aria-label={ui.responseLayout === 'vertical' ? t('response.layoutHorizontal') : t('response.layoutVertical')}
            onClick={() => { setUi({ responseLayout: ui.responseLayout === 'vertical' ? 'horizontal' : 'vertical' }) }}
          >
            <PanelRight size={16} />
          </button>
        </div>
      </div>

      <div className="pm-response-tabs" role="tablist" aria-label={t('response.title')}>
        {activeTabButton('body', t('response.body'))}
        {activeTabButton('rawRequest', t('response.rawRequest'))}
        {activeTabButton('rawResponse', t('response.rawResponse'))}
        {activeTabButton('cookies', t('response.cookies'), response.cookies.length)}
        {activeTabButton('headers', t('response.headers'), response.headers.length)}
        {activeTabButton(
          'tests',
          t('response.testResults'),
          testCountBadge,
        )}
      </div>

      {response.truncated && tab === 'body' && (
        <div className="pm-response-truncated">{t('response.truncated')}</div>
      )}

      {tab === 'body' && (
        <div className="pm-response-body">
          <div className="pm-response-view-toolbar">
            <div className="pm-view-seg" role="tablist" aria-label={t('response.viewMode')}>
              {(['pretty', 'raw', 'preview'] as const).map(mode => (
                <button
                  key={mode}
                  type="button"
                  className="pm-view-seg-btn"
                  data-active={view === mode}
                  onClick={() => { setView(mode) }}
                >
                  {t(VIEW_LABEL_KEYS[mode])}
                </button>
              ))}
            </div>
            <div className="pm-response-view-actions">
              <button
                type="button"
                className="pm-icon-btn"
                data-size="small"
                data-active={wrap}
                title={t('response.wrap')}
                aria-label={t('response.wrap')}
                aria-pressed={wrap}
                onClick={() => { setWrap(previous => !previous) }}
              >
                <WrapText size={14} />
              </button>
              <button
                type="button"
                className="pm-icon-btn"
                data-size="small"
                title={t('response.copyBody')}
                aria-label={t('response.copyBody')}
                onClick={() => { void copyBody() }}
              >
                <Copy size={14} />
              </button>
            </div>
          </div>
          {response.redirects.length > 0 && (
            <div className="pm-response-redirect-note">
              <span>{response.redirects.length} {t('response.redirects')}:</span>
              <code>{response.redirects.map(step => `${step.status} → ${step.location ?? ''}`).join('  ·  ')}</code>
            </div>
          )}
          <div className="pm-response-content">
            {renderBodyContent()}
          </div>
        </div>
      )}

      {tab === 'rawRequest' && (
        <div className="pm-response-body">
          <div className="pm-response-view-toolbar">
            <span className="pm-panel-hint">{t('response.rawRequest')}</span>
            <div className="pm-response-view-actions">
              <button
                type="button"
                className="pm-icon-btn"
                data-size="small"
                title={t('response.copyRawRequest')}
                aria-label={t('response.copyRawRequest')}
                disabled={rawRequest === null}
                onClick={() => { void copyRawRequest() }}
              >
                <Copy size={14} />
              </button>
            </div>
          </div>
          {rawRequest !== null && rawRequest.bodyEncoding === 'base64' && (
            <div className="pm-response-truncated">{t('response.rawRequestBodyBase64')}</div>
          )}
          <div className="pm-response-content">
            {rawRequest === null ? (
              <div className="pm-response-empty">
                <p className="pm-response-empty-hint">{t('response.rawRequestEmpty')}</p>
              </div>
            ) : (
              <PlainPre value={rawRequest.text} wrap={wrap} />
            )}
          </div>
        </div>
      )}

      {tab === 'rawResponse' && (
        <div className="pm-response-body">
          <div className="pm-response-view-toolbar">
            <span className="pm-panel-hint">{t('response.rawResponse')}</span>
            <div className="pm-response-view-actions">
              <button
                type="button"
                className="pm-icon-btn"
                data-size="small"
                title={t('response.copyRawResponse')}
                aria-label={t('response.copyRawResponse')}
                disabled={rawResponse === null}
                onClick={() => { void copyRawResponse() }}
              >
                <Copy size={14} />
              </button>
            </div>
          </div>
          {rawResponse !== null && rawResponse.bodyEncoding === 'base64' && (
            <div className="pm-response-truncated">{t('response.rawResponseBodyBase64')}</div>
          )}
          {rawResponse !== null && rawResponse.truncated && (
            <div className="pm-response-truncated">{t('response.rawResponseTruncated')}</div>
          )}
          <div className="pm-response-content">
            {rawResponse === null ? (
              <div className="pm-response-empty">
                <p className="pm-response-empty-hint">{t('response.rawResponseEmpty')}</p>
              </div>
            ) : (
              <PlainPre value={rawResponse.text} wrap={wrap} />
            )}
          </div>
        </div>
      )}

      {tab === 'cookies' && (
        <div className="pm-response-body">
          <div className="pm-response-content">
            {response.cookies.length === 0 ? (
              <div className="pm-response-empty">
                <p className="pm-response-empty-hint">{t('response.cookiesEmpty')}</p>
              </div>
            ) : (
              <div className="pm-response-table-wrap">
                <div className="pm-response-table">
                  <table className="pm-table">
                    <thead>
                      <tr>
                        <th>{t('cookies.domain')}</th>
                        <th>{t('cookies.path')}</th>
                        <th>{t('cookies.name')}</th>
                        <th>{t('cookies.value')}</th>
                        <th>{t('cookies.expires')}</th>
                        <th>{t('cookies.secure')}</th>
                        <th>{t('cookies.httpOnly')}</th>
                        <th>{t('cookies.sameSite')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {response.cookies.map((cookie, index) => (
                        <tr key={`${cookie.name}-${cookie.domain}-${cookie.path}-${String(index)}`}>
                          <td>{cookie.domain}</td>
                          <td>{cookie.path}</td>
                          <td>{cookie.name}</td>
                          <td>{cookie.value}</td>
                          <td>{cookie.expires === null ? t('cookies.session') : formatClock(cookie.expires)}</td>
                          <td>{cookie.secure ? t('common.yes') : t('common.no')}</td>
                          <td>{cookie.httpOnly ? t('common.yes') : t('common.no')}</td>
                          <td>{cookie.sameSite ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'headers' && (
        <div className="pm-response-body">
          <div className="pm-response-content">
            {response.headers.length === 0 ? (
              <div className="pm-response-empty">
                <p className="pm-response-empty-hint">{t('response.headersEmpty')}</p>
              </div>
            ) : (
              <div className="pm-response-table-wrap">
                <div className="pm-response-table">
                  <table className="pm-table">
                    <thead>
                      <tr>
                        <th>{t('request.keyPlaceholder')}</th>
                        <th>{t('request.valuePlaceholder')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {response.headers.map((header, index) => (
                        <tr key={`${header.key}-${String(index)}`}>
                          <td>{header.key}</td>
                          <td>{header.value}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'tests' && (
        <div className="pm-response-body">
          <div className="pm-response-content">
            {response.scriptError !== null && (
              <div className="pm-response-inline-error">
                <AlertCircle size={16} />
                <div>
                  <div className="pm-response-inline-error-title">{t('response.scriptErrorTitle')}</div>
                  <div className="pm-response-inline-error-text">{response.scriptError}</div>
                </div>
              </div>
            )}
            {response.testResults.length === 0 ? (
              <div className="pm-response-empty">
                <p className="pm-response-empty-hint">{t('response.testResultsEmpty')}</p>
              </div>
            ) : (
              <>
                <div className="pm-test-summary">
                  <span>{t('response.testResults')}</span>
                  <span className="pm-badge" data-tone="success">{passedTests} {t('response.testsPassed')}</span>
                  {failedTests > 0 && <span className="pm-badge" data-tone="error">{failedTests} {t('response.testsFailed')}</span>}
                </div>
                <div className="pm-test-list">
                  {response.testResults.map((test, index) => (
                    <div key={`${test.name}-${String(index)}`} className="pm-test-row" data-passed={test.passed}>
                      <span className="pm-test-icon" data-passed={test.passed}>
                        {test.passed ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
                      </span>
                      <div className="pm-test-content">
                        <div className="pm-test-name">{test.name}</div>
                        {!test.passed && test.error !== null && <div className="pm-test-error">{test.error}</div>}
                      </div>
                      <span className="pm-badge" data-tone={test.passed ? 'success' : 'error'}>
                        {test.passed ? t('response.testPassed') : t('response.testFailed')}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
