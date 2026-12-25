import { useState, type ReactNode } from 'react'
import { FileUp, Paperclip, Trash2, WandSparkles, X } from 'lucide-react'
import {
  BODY_MODES,
  RAW_LANGUAGES,
  newId,
  type BodyMode,
  type FormDataRow,
  type RawLanguage,
  type RequestBody,
} from '@postman-studio/shared'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { fileToBase64, formatSize } from '../utils/format'
import { CodeEditor } from './CodeEditor'
import { KeyValueEditor } from './KeyValueEditor'

/** Props for the request Body tab. */
export interface BodyEditorProps {
  tabId: string
  body: RequestBody
}

const RAW_LANGUAGE_LABELS: Readonly<Record<RawLanguage, string>> = {
  text: 'Text',
  json: 'JSON',
  xml: 'XML',
  html: 'HTML',
  javascript: 'JavaScript',
  graphql: 'GraphQL',
  yaml: 'YAML',
}

const MODE_LABELS: Readonly<Record<BodyMode, string>> = {
  none: 'none',
  'form-data': 'form-data',
  urlencoded: 'x-www-form-urlencoded',
  raw: 'raw',
  binary: 'binary',
  graphql: 'GraphQL',
}

export function BodyEditor({ tabId, body }: BodyEditorProps): ReactNode {
  const { updateRequestDraft, toast } = useApp()
  const [ghostId, setGhostId] = useState(() => newId())

  const updateBody = (updater: (body: RequestBody) => RequestBody): void => {
    updateRequestDraft(tabId, draft => ({ ...draft, body: updater(draft.body) }))
  }

  const readFile = async (file: File): Promise<{ fileName: string; contentType: string; dataBase64: string } | null> => {
    try {
      const dataBase64 = await fileToBase64(file)
      return { fileName: file.name, contentType: file.type === '' ? 'application/octet-stream' : file.type, dataBase64 }
    }
    catch (_readFailed) {
      toast(t('common.failed'), 'error')
      return null
    }
  }

  const beautify = (): void => {
    if (body.rawLanguage !== 'json') return
    try {
      const parsed: unknown = JSON.parse(body.raw)
      updateBody(current => ({ ...current, raw: JSON.stringify(parsed, null, 2) }))
    }
    catch (_invalidJson) {
      toast(t('request.beautifyFailed'), 'error')
    }
  }

  const formRows = body.formData
  const ghost: FormDataRow = {
    id: ghostId,
    key: '',
    type: 'text',
    value: '',
    fileName: '',
    contentType: '',
    contentBase64: '',
    description: '',
    enabled: true,
  }
  const visibleFormRows = [...formRows, ghost]

  const updateFormRow = (id: string, patch: Partial<FormDataRow>): void => {
    if (id === ghostId) {
      updateBody(current => ({ ...current, formData: [...current.formData, { ...ghost, ...patch }] }))
      setGhostId(newId())
      return
    }
    updateBody(current => ({
      ...current,
      formData: current.formData.map(row => (row.id === id ? { ...row, ...patch } : row)),
    }))
  }

  const deleteFormRow = (id: string): void => {
    updateBody(current => ({ ...current, formData: current.formData.filter(row => row.id !== id) }))
  }

  const addFileRow = (): void => {
    updateBody(current => ({
      ...current,
      formData: [...current.formData, { ...ghost, id: newId(), type: 'file' }],
    }))
  }

  const selectFormFile = async (row: FormDataRow, isGhost: boolean, file: File): Promise<void> => {
    const loaded = await readFile(file)
    if (loaded === null) return
    if (isGhost) {
      const id = ghostId
      updateBody(current => ({
        ...current,
        formData: [...current.formData, { ...ghost, id, type: 'file', key: row.key, ...loaded }],
      }))
      setGhostId(newId())
      return
    }
    updateFormRow(row.id, { fileName: loaded.fileName, contentType: loaded.contentType, contentBase64: loaded.dataBase64 })
  }

  const selectBinary = async (file: File): Promise<void> => {
    const loaded = await readFile(file)
    if (loaded === null) return
    updateBody(current => ({ ...current, binary: { ...loaded } }))
  }

  return (
    <div>
      <div className="pm-body-mode-row" role="tablist" aria-label={t('request.body')}>
        {BODY_MODES.map(mode => (
          <button
            key={mode}
            type="button"
            role="tab"
            aria-selected={body.mode === mode}
            className="pm-seg-btn"
            data-active={body.mode === mode}
            onClick={() => {
              updateBody(current => ({ ...current, mode }))
            }}
          >
            {MODE_LABELS[mode]}
          </button>
        ))}
      </div>

      {body.mode === 'none' && (
        <p className="pm-panel-hint">{t('request.bodyNoneHint')}</p>
      )}

      {body.mode === 'raw' && (
        <div>
          <div className="pm-body-toolbar">
            <div className="pm-body-toolbar-left">
              <label className="pm-field-label" htmlFor="pm-raw-language">{t('request.rawLanguage')}</label>
              <select
                id="pm-raw-language"
                className="pm-inline-select"
                value={body.rawLanguage}
                onChange={(event) => {
                  const language = event.target.value as RawLanguage
                  updateBody(current => ({ ...current, rawLanguage: language }))
                }}
              >
                {RAW_LANGUAGES.map(language => (
                  <option key={language} value={language}>{RAW_LANGUAGE_LABELS[language]}</option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="pm-btn"
              data-size="compact"
              data-variant="outline"
              disabled={body.rawLanguage !== 'json'}
              onClick={beautify}
            >
              <WandSparkles size={13} /> {t('request.beautify')}
            </button>
          </div>
          <CodeEditor
            value={body.raw}
            onChange={(value) => { updateBody(current => ({ ...current, raw: value })) }}
            placeholder={t('request.rawPlaceholder')}
            ariaLabel={t('request.rawPlaceholder')}
          />
        </div>
      )}

      {body.mode === 'urlencoded' && (
        <KeyValueEditor
          rows={body.urlencoded}
          onChange={(rows) => { updateBody(current => ({ ...current, urlencoded: rows })) }}
          keyPlaceholder={t('request.keyPlaceholder')}
          valuePlaceholder={t('request.valuePlaceholder')}
          descriptionPlaceholder={t('request.descriptionPlaceholder')}
          enableBulk
          ariaLabel={t('request.bodyUrlEncoded')}
        />
      )}

      {body.mode === 'form-data' && (
        <div>
          <div className="pm-kv-wrap">
            <table className="pm-kv" aria-label={t('request.bodyFormData')}>
              <colgroup>
                <col className="pm-kv-col-check" />
                <col style={{ width: '24%' }} />
                <col className="pm-kv-col-type" />
                <col style={{ width: '28%' }} />
                <col className="pm-kv-col-desc" />
                <col className="pm-kv-col-action" />
              </colgroup>
              <thead>
                <tr>
                  <th className="pm-kv-col-check" aria-label={t('common.apply')} />
                  <th>{t('request.keyPlaceholder')}</th>
                  <th>{t('request.formDataType')}</th>
                  <th>{t('request.valuePlaceholder')}</th>
                  <th>{t('request.descriptionPlaceholder')}</th>
                  <th className="pm-kv-col-action" aria-label={t('common.actions')} />
                </tr>
              </thead>
              <tbody>
                {visibleFormRows.map((row) => {
                  const isGhost = row.id === ghostId
                  const valuePlaceholder = isGhost ? t('request.valuePlaceholder') : undefined
                  const fileLabel = row.fileName === '' ? t('request.selectFile') : row.fileName
                  return (
                    <tr key={row.id} data-disabled={!row.enabled}>
                      <td className="pm-kv-col-check">
                        <input
                          type="checkbox"
                          className="pm-checkbox"
                          checked={row.enabled}
                          aria-label={t('common.apply')}
                          onChange={(event) => {
                            if (isGhost) return
                            updateFormRow(row.id, { enabled: event.target.checked })
                          }}
                        />
                      </td>
                      <td>
                        <input
                          type="text"
                          value={row.key}
                          placeholder={isGhost ? t('request.keyPlaceholder') : undefined}
                          aria-label={t('request.keyPlaceholder')}
                          onChange={(event) => { updateFormRow(row.id, { key: event.target.value }) }}
                        />
                      </td>
                      <td>
                        <select
                          value={row.type}
                          aria-label={t('request.formDataType')}
                          onChange={(event) => {
                            const type = event.target.value === 'file' ? 'file' : 'text'
                            updateFormRow(row.id, { type, value: '', fileName: '', contentType: '', contentBase64: '' })
                          }}
                        >
                          <option value="text">{t('request.formDataText')}</option>
                          <option value="file">{t('request.formDataFile')}</option>
                        </select>
                      </td>
                      <td>
                        {row.type === 'text' ? (
                          <input
                            type="text"
                            value={row.value}
                            placeholder={valuePlaceholder}
                            aria-label={t('request.valuePlaceholder')}
                            onChange={(event) => { updateFormRow(row.id, { value: event.target.value }) }}
                          />
                        ) : (
                          <label className="pm-file-label" style={{ margin: '0 6px' }} title={fileLabel}>
                            <Paperclip size={12} />
                            <span className="pm-truncate" style={{ maxWidth: 130 }}>
                              {fileLabel}
                            </span>
                            <input
                              type="file"
                              className="pm-file-input-hidden"
                              onChange={(event) => {
                                const file = event.target.files?.[0]
                                event.target.value = ''
                                if (file !== undefined) void selectFormFile(row, isGhost, file)
                              }}
                            />
                          </label>
                        )}
                      </td>
                      <td>
                        <input
                          type="text"
                          value={row.description}
                          placeholder={isGhost ? t('request.descriptionPlaceholder') : undefined}
                          aria-label={t('request.descriptionPlaceholder')}
                          onChange={(event) => { updateFormRow(row.id, { description: event.target.value }) }}
                        />
                      </td>
                      <td className="pm-kv-col-action">
                        {!isGhost && (
                          <button
                            type="button"
                            className="pm-icon-btn pm-kv-row-delete"
                            data-size="small"
                            aria-label={t('common.delete')}
                            onClick={() => { deleteFormRow(row.id) }}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div style={{ marginTop: 8 }}>
            <button type="button" className="pm-btn" data-size="compact" data-variant="outline" onClick={addFileRow}>
              <FileUp size={13} /> {t('request.addFileField')}
            </button>
          </div>
        </div>
      )}

      {body.mode === 'binary' && (
        <div className="pm-file-drop">
          <FileUp size={22} />
          <div className="pm-file-drop-text">
            <div className="pm-file-drop-name">
              {body.binary !== null && body.binary.fileName !== '' ? body.binary.fileName : t('request.noFileSelected')}
            </div>
            <div className="pm-file-drop-meta">
              {body.binary !== null && body.binary.dataBase64 !== ''
                ? `${body.binary.contentType} · ${formatSize(Math.floor(body.binary.dataBase64.length * 3 / 4))}`
                : t('request.bodyBinary')}
            </div>
          </div>
          {body.binary !== null && body.binary.dataBase64 !== '' && (
            <button
              type="button"
              className="pm-icon-btn"
              aria-label={t('common.delete')}
              title={t('common.delete')}
              onClick={() => { updateBody(current => ({ ...current, binary: null })) }}
            >
              <X size={15} />
            </button>
          )}
          <label className="pm-btn" data-variant="outline">
            <input
              type="file"
              className="pm-file-input-hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file !== undefined) void selectBinary(file)
              }}
            />
            {t('request.selectFile')}
          </label>
        </div>
      )}

      {body.mode === 'graphql' && (
        <div className="pm-json-body">
          <div className="pm-field">
            <label className="pm-field-label" htmlFor="pm-graphql-query">{t('request.graphqlQuery')}</label>
            <CodeEditor
              value={body.graphql.query}
              compact
              wrap={false}
              onChange={(value) => { updateBody(current => ({ ...current, graphql: { ...current.graphql, query: value } })) }}
              placeholder="query { ... }"
              ariaLabel={t('request.graphqlQuery')}
            />
          </div>
          <div className="pm-field">
            <label className="pm-field-label" htmlFor="pm-graphql-variables">{t('request.graphqlVariables')}</label>
            <CodeEditor
              value={body.graphql.variables}
              compact
              onChange={(value) => { updateBody(current => ({ ...current, graphql: { ...current.graphql, variables: value } })) }}
              placeholder="{}"
              ariaLabel={t('request.graphqlVariables')}
            />
          </div>
        </div>
      )}
    </div>
  )
}
