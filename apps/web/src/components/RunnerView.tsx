import { useMemo, useState, type ReactNode } from 'react'
import { AlertCircle, CheckCircle2, FileUp, Play, RotateCw } from 'lucide-react'
import type { Environment, RunnerResult, ViewTabState } from '@postman-studio/shared'
import { api } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { formatDuration, formatSize } from '../utils/format'

/** Props for the collection runner tab. */
export interface RunnerViewProps {
  tab: ViewTabState
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index)
    if (inQuotes) {
      if (char === '"') {
        if (text.charAt(index + 1) === '"') {
          field += '"'
          index += 1
        }
        else inQuotes = false
      }
      else field += char
      continue
    }
    if (char === '"') {
      inQuotes = true
      continue
    }
    if (char === ',') {
      row.push(field)
      field = ''
      continue
    }
    if (char === '\n' || char === '\r') {
      if (char === '\r' && text.charAt(index + 1) === '\n') index += 1
      row.push(field)
      field = ''
      if (row.some(cell => cell.trim() !== '')) rows.push(row)
      row = []
      continue
    }
    field += char
  }
  row.push(field)
  if (row.some(cell => cell.trim() !== '')) rows.push(row)
  return rows
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value)
}

function parseDataRows(text: string, fileName: string): Record<string, string>[] | null {
  if (fileName.toLowerCase().endsWith('.json')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    }
    catch (_invalidJson) {
      return null
    }
    if (!isUnknownArray(parsed)) return null
    const rows: Record<string, string>[] = []
    for (const item of parsed) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return null
      const row: Record<string, string> = {}
      const record: Record<string, unknown> = { ...item }
      for (const [key, value] of Object.entries(record)) {
        if (typeof value === 'string') row[key] = value
        else if (typeof value === 'number' || typeof value === 'boolean') row[key] = String(value)
        else if (value !== null && typeof value === 'object') row[key] = JSON.stringify(value)
        else row[key] = ''
      }
      rows.push(row)
    }
    return rows
  }
  const table = parseCsv(text)
  if (table.length < 2) return null
  const headers = (table[0] ?? []).map(cell => cell.trim())
  if (headers.every(header => header === '')) return null
  const rows: Record<string, string>[] = []
  for (const line of table.slice(1)) {
    const row: Record<string, string> = {}
    for (let index = 0; index < headers.length; index += 1) {
      const header = headers[index]
      if (header === undefined || header === '') continue
      row[header] = line[index] ?? ''
    }
    rows.push(row)
  }
  return rows
}

export function RunnerView({ tab }: RunnerViewProps): ReactNode {
  const { data, ui, run, toast } = useApp()
  const [environmentId, setEnvironmentId] = useState(() => ui.activeEnvironmentId ?? '')
  const [iterations, setIterations] = useState(1)
  const [delayMs, setDelayMs] = useState(0)
  const [stopOnError, setStopOnError] = useState(false)
  const [dataRows, setDataRows] = useState<Record<string, string>[]>([])
  const [dataFileName, setDataFileName] = useState('')
  const [running, setRunning] = useState(false)
  const [results, setResults] = useState<RunnerResult | null>(null)

  const collection = data?.collections.find(candidate => candidate.id === tab.collectionId) ?? null
  const environments = useMemo<Environment[]>(() => (data?.environments ?? []).filter(environment => environment.kind === 'environment'), [data])
  const requestCount = (data?.requests ?? []).filter(request => request.collectionId === tab.collectionId).length

  if (data === null) return null
  if (collection === null) {
    return (
      <div className="pm-view-scroll">
        <div className="pm-empty" style={{ minHeight: 320 }}>
          <p className="pm-empty-title">{t('runner.noCollection')}</p>
          <p className="pm-empty-hint">{t('sidebar.emptyCollectionsHint')}</p>
        </div>
      </div>
    )
  }

  const loadDataFile = async (file: File): Promise<void> => {
    let text: string
    try {
      text = await file.text()
    }
    catch (_readFailed) {
      toast(t('import.fileReadError'), 'error')
      return
    }
    const rows = parseDataRows(text, file.name)
    if (rows === null) {
      toast(t('runner.parseError'), 'error')
      return
    }
    setDataRows(rows)
    setDataFileName(file.name)
    if (rows.length > 0) setIterations(Math.min(1000, rows.length))
    toast(t('runner.dataLoaded', { count: rows.length }), 'success')
  }

  const executeRun = async (): Promise<void> => {
    if (running) return
    setRunning(true)
    setResults(null)
    try {
      const result = await run(() => api.post<RunnerResult>('/api/runner/run', {
        workspaceId: data.activeWorkspaceId,
        collectionId: collection.id,
        environmentId: environmentId === '' ? null : environmentId,
        requestIds: null,
        iterations: Math.max(1, Math.min(1000, Math.round(iterations))),
        delayMs: Math.max(0, Math.min(60000, Math.round(delayMs))),
        dataRows,
        stopOnError,
        saveResponses: false,
      }), { refresh: true })
      if (result !== undefined) setResults(result)
    }
    finally {
      setRunning(false)
    }
  }

  return (
    <div className="pm-view-scroll">
      <div className="pm-runner">
        <div>
          <h1 className="pm-runner-title">{t('runner.title')}</h1>
          <p className="pm-runner-subtitle">{collection.name} · {requestCount} {t('runner.total').toLowerCase()}</p>
        </div>

        <section>
          <h2 className="pm-panel-title">{t('runner.configure')}</h2>
          <div className="pm-runner-grid">
            <div className="pm-field">
              <label className="pm-field-label" htmlFor="pm-runner-collection">{t('runner.collection')}</label>
              <input id="pm-runner-collection" className="pm-input" value={collection.name} readOnly />
            </div>
            <div className="pm-field">
              <label className="pm-field-label" htmlFor="pm-runner-env">{t('runner.environment')}</label>
              <select
                id="pm-runner-env"
                className="pm-select"
                value={environmentId}
                onChange={(event) => { setEnvironmentId(event.target.value) }}
              >
                <option value="">{t('common.noEnvironment')}</option>
                {environments.map(environment => (
                  <option key={environment.id} value={environment.id}>{environment.name}</option>
                ))}
              </select>
            </div>
            <div className="pm-field">
              <label className="pm-field-label" htmlFor="pm-runner-iterations">{t('runner.iterations')}</label>
              <input
                id="pm-runner-iterations"
                className="pm-input"
                type="number"
                min={1}
                max={1000}
                value={iterations}
                onChange={(event) => {
                  const next = Number(event.target.value)
                  if (Number.isFinite(next)) setIterations(Math.max(1, Math.min(1000, Math.round(next))))
                }}
              />
            </div>
            <div className="pm-field">
              <label className="pm-field-label" htmlFor="pm-runner-delay">{t('runner.delay')}</label>
              <input
                id="pm-runner-delay"
                className="pm-input"
                type="number"
                min={0}
                max={60000}
                value={delayMs}
                onChange={(event) => {
                  const next = Number(event.target.value)
                  if (Number.isFinite(next)) setDelayMs(Math.max(0, Math.min(60000, Math.round(next))))
                }}
              />
            </div>
            <div className="pm-field" data-span="2">
              <span className="pm-field-label">{t('runner.dataFile')}</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <label className="pm-btn" data-variant="outline">
                  <input
                    id="pm-runner-data-file"
                    type="file"
                    className="pm-file-input-hidden"
                    accept=".json,.csv,application/json,text/csv"
                    onChange={(event) => {
                      const file = event.target.files?.[0]
                      event.target.value = ''
                      if (file !== undefined) void loadDataFile(file)
                    }}
                  />
                  <FileUp size={14} /> {t('runner.chooseFile')}
                </label>
                {dataFileName !== '' && (
                  <span className="pm-panel-hint">{dataFileName} · {dataRows.length} {t('runner.dataRows')}</span>
                )}
                {dataRows.length > 0 && (
                  <button type="button" className="pm-btn" data-size="compact" onClick={() => { setDataRows([]); setDataFileName('') }}>
                    {t('common.clear')}
                  </button>
                )}
              </div>
              <span className="pm-field-hint">{t('runner.dataFileHint')}</span>
            </div>
            <div className="pm-field" data-span="2">
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  className="pm-checkbox"
                  checked={stopOnError}
                  onChange={(event) => { setStopOnError(event.target.checked) }}
                />
                <span>{t('runner.stopOnError')}</span>
              </label>
            </div>
          </div>
          <div className="pm-runner-actions" style={{ marginTop: 12 }}>
            <button type="button" className="pm-btn" data-variant="primary" data-size="large" disabled={running} onClick={() => { void executeRun() }}>
              {running ? <span className="pm-spinner" style={{ width: 14, height: 14, borderTopColor: '#fff', borderColor: 'rgba(255,255,255,.35)' }} /> : <Play size={15} />}
              {running ? t('runner.running') : t('runner.run')}
            </button>
            {results !== null && (
              <button type="button" className="pm-btn" data-variant="outline" disabled={running} onClick={() => { void executeRun() }}>
                <RotateCw size={14} /> {t('runner.run')}
              </button>
            )}
          </div>
        </section>

        <section>
          <h2 className="pm-panel-title">{t('runner.results')}</h2>
          {results === null ? (
            <div className="pm-empty" style={{ padding: '28px 16px' }}>
              <p className="pm-empty-hint">{t('runner.noResults')}</p>
            </div>
          ) : (
            <>
              <div className="pm-runner-card" style={{ marginBottom: 12 }}>
                <div className="pm-stat-card">
                  <div className="pm-stat-label">{t('runner.total')}</div>
                  <div className="pm-stat-value">{results.summary.total}</div>
                </div>
                <div className="pm-stat-card">
                  <div className="pm-stat-label">{t('runner.passed')}</div>
                  <div className="pm-stat-value" style={{ color: 'var(--pm-green)' }}>{results.summary.passed}</div>
                </div>
                <div className="pm-stat-card">
                  <div className="pm-stat-label">{t('runner.failed')}</div>
                  <div className="pm-stat-value" style={{ color: 'var(--pm-yellow)' }}>{results.summary.failed}</div>
                </div>
                <div className="pm-stat-card">
                  <div className="pm-stat-label">{t('runner.errors')}</div>
                  <div className="pm-stat-value" style={{ color: 'var(--pm-red)' }}>{results.summary.errors}</div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, flexWrap: 'wrap' }}>
                <span className="pm-badge">{t('runner.summary', {
                  total: results.summary.total,
                  passed: results.summary.passed,
                  failed: results.summary.failed,
                  errors: results.summary.errors,
                })}</span>
                <span className="pm-panel-hint">{formatDuration(results.durationMs)}</span>
                {results.stopped && <span className="pm-badge" data-tone="warning">{t('runner.stopped')}</span>}
              </div>
              <div className="pm-table-wrap">
                <table className="pm-table">
                  <thead>
                    <tr>
                      <th>{t('runner.iteration')}</th>
                      <th>{t('runner.request')}</th>
                      <th>{t('runner.status')}</th>
                      <th>{t('runner.time')}</th>
                      <th>{t('runner.size')}</th>
                      <th>{t('runner.tests')}</th>
                      <th>{t('runner.error')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.results.map((result, index) => {
                      const passed = result.tests.filter(test => test.passed).length
                      const failed = result.tests.length - passed
                      let tone: 'ok' | 'warn' | 'error' = 'ok'
                      if (result.error !== null) tone = 'error'
                      else if (failed > 0) tone = 'warn'
                      let statusLabel: string | number = '—'
                      if (result.error !== null) statusLabel = t('common.failed')
                      else if (result.status !== null) statusLabel = result.status
                      return (
                        <tr key={`${String(result.iteration)}-${result.requestId ?? String(index)}`}>
                          <td>{result.iteration}</td>
                          <td>
                            <div className="pm-runner-request">
                              <span className={`pm-method-${result.method.toLowerCase()}`} style={{ fontWeight: 700, fontSize: 10, width: 40 }}>{result.method}</span>
                              <span className="pm-runner-request-name">{result.name}</span>
                            </div>
                          </td>
                          <td>
                            <span className="pm-runner-status" data-tone={tone}>
                              {statusLabel}
                            </span>
                          </td>
                          <td>{formatDuration(result.durationMs)}</td>
                          <td>{formatSize(result.sizeBytes)}</td>
                          <td>
                            <div className="pm-runner-tests">
                              {result.tests.length === 0 ? (
                                <span className="pm-panel-hint">—</span>
                              ) : (
                                <>
                                  <span style={{ color: 'var(--pm-green)', display: 'inline-flex', alignItems: 'center', gap: 3 }}><CheckCircle2 size={13} /> {passed}</span>
                                  {failed > 0 && <span style={{ color: 'var(--pm-red)', display: 'inline-flex', alignItems: 'center', gap: 3 }}><AlertCircle size={13} /> {failed}</span>}
                                </>
                              )}
                            </div>
                          </td>
                          <td>
                            {result.error === null ? (
                              <span className="pm-panel-hint">—</span>
                            ) : (
                              <span className="pm-runner-error" title={result.error}>{result.error}</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  )
}
