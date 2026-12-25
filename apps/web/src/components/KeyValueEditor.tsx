import { useRef, useState, type ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import { createKeyValueRow, newId, type KeyValueRow } from '@postman-studio/shared'
import { t } from '../i18n'

/** Props for a Postman-style key/value table. */
export interface KeyValueEditorProps {
  rows: KeyValueRow[]
  onChange: (rows: KeyValueRow[]) => void
  keyPlaceholder?: string
  valuePlaceholder?: string
  descriptionPlaceholder?: string
  showDescription?: boolean
  enableBulk?: boolean
  ariaLabel?: string
  toolbarLabel?: string
}

export function KeyValueEditor({
  rows,
  onChange,
  keyPlaceholder,
  valuePlaceholder,
  descriptionPlaceholder,
  showDescription = true,
  enableBulk = false,
  ariaLabel,
  toolbarLabel,
}: KeyValueEditorProps): ReactNode {
  const [bulk, setBulk] = useState(false)
  const [bulkText, setBulkText] = useState('')
  const ghostIdRef = useRef(newId())

  const ghostId = ghostIdRef.current
  const keyColumnWidth = showDescription ? '30%' : '40%'
  const valueColumnWidth = showDescription ? '30%' : 'auto'
  const ghost: KeyValueRow = { id: ghostId, key: '', value: '', description: '', enabled: true }
  const renderRows = [...rows, ghost]

  const updateRow = (id: string, patch: Partial<KeyValueRow>): void => {
    if (id === ghostId) {
      const created: KeyValueRow = { ...ghost, ...patch }
      onChange([...rows, created])
      ghostIdRef.current = newId()
      return
    }
    onChange(rows.map(row => (row.id === id ? { ...row, ...patch } : row)))
  }

  const deleteRow = (id: string): void => {
    onChange(rows.filter(row => row.id !== id))
  }

  const toggleBulk = (): void => {
    if (bulk) {
      setBulk(false)
      return
    }
    setBulkText(rows.filter(row => row.key !== '' || row.value !== '').map(row => `${row.key}: ${row.value}`).join('\n'))
    setBulk(true)
  }

  const onBulkChange = (text: string): void => {
    setBulkText(text)
    const next: KeyValueRow[] = []
    for (const line of text.split('\n')) {
      const trimmed = line.trim()
      if (trimmed === '' || trimmed.startsWith('//')) continue
      const colon = line.indexOf(':')
      const key = (colon === -1 ? line : line.slice(0, colon)).trim()
      const value = colon === -1 ? '' : line.slice(colon + 1).trimStart()
      if (key === '' && value === '') continue
      next.push({ ...createKeyValueRow(), id: newId(), key, value })
    }
    onChange(next)
  }

  return (
    <div>
      {enableBulk && (
        <div className="pm-kv-toolbar" style={{ marginBottom: 6 }}>
          <span className="pm-panel-hint">{toolbarLabel ?? ''}</span>
          <button type="button" className="pm-btn" data-size="compact" data-variant={bulk ? 'secondary' : 'outline'} aria-pressed={bulk} onClick={toggleBulk}>
            {t('request.bulkEdit')}
          </button>
        </div>
      )}
      <div className="pm-kv-wrap">
        {bulk ? (
          <textarea
            className="pm-kv-bulk"
            value={bulkText}
            aria-label={t('request.bulkEdit')}
            spellCheck={false}
            placeholder="key: value"
            onChange={(event) => { onBulkChange(event.target.value) }}
          />
        ) : (
          <table className="pm-kv" aria-label={ariaLabel}>
            <colgroup>
              <col className="pm-kv-col-check" />
              <col style={{ width: keyColumnWidth }} />
              <col style={{ width: valueColumnWidth }} />
              {showDescription && <col className="pm-kv-col-desc" />}
              <col className="pm-kv-col-action" />
            </colgroup>
            <thead>
              <tr>
                <th className="pm-kv-col-check" aria-label={t('common.apply')} />
                <th>{keyPlaceholder ?? t('request.keyPlaceholder')}</th>
                <th>{valuePlaceholder ?? t('request.valuePlaceholder')}</th>
                {showDescription && <th>{descriptionPlaceholder ?? t('request.descriptionPlaceholder')}</th>}
                <th className="pm-kv-col-action" aria-label={t('common.actions')} />
              </tr>
            </thead>
            <tbody>
              {renderRows.map((row) => {
                const isGhost = row.id === ghostId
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
                          updateRow(row.id, { enabled: event.target.checked })
                        }}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        value={row.key}
                        placeholder={isGhost ? (keyPlaceholder ?? t('request.keyPlaceholder')) : undefined}
                        spellCheck={false}
                        aria-label={keyPlaceholder ?? t('request.keyPlaceholder')}
                        onChange={(event) => { updateRow(row.id, { key: event.target.value }) }}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        value={row.value}
                        placeholder={isGhost ? (valuePlaceholder ?? t('request.valuePlaceholder')) : undefined}
                        spellCheck={false}
                        aria-label={valuePlaceholder ?? t('request.valuePlaceholder')}
                        onChange={(event) => { updateRow(row.id, { value: event.target.value }) }}
                      />
                    </td>
                    {showDescription && (
                      <td>
                        <input
                          type="text"
                          value={row.description}
                          placeholder={isGhost ? (descriptionPlaceholder ?? t('request.descriptionPlaceholder')) : undefined}
                          aria-label={descriptionPlaceholder ?? t('request.descriptionPlaceholder')}
                          onChange={(event) => { updateRow(row.id, { description: event.target.value }) }}
                        />
                      </td>
                    )}
                    <td className="pm-kv-col-action">
                      {!isGhost && (
                        <button
                          type="button"
                          className="pm-icon-btn pm-kv-row-delete"
                          data-size="small"
                          aria-label={t('common.delete')}
                          title={t('common.delete')}
                          onClick={() => { deleteRow(row.id) }}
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
        )}
      </div>
    </div>
  )
}
