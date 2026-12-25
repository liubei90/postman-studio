import { useEffect, useState, type ReactNode } from 'react'
import { CheckCircle2, Copy, Download, Globe2, Plus, Save, Trash2 } from 'lucide-react'
import {
  newId,
  type Environment,
  type TextExport,
  type VariableRow,
  type ViewTabState,
} from '@postman-studio/shared'
import { api } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { downloadText } from '../utils/format'
import { ConfirmModal } from './ConfirmModal'

/** Props for one environment editor tab. */
export interface EnvironmentEditorProps {
  tab: ViewTabState
}

export function EnvironmentEditor({ tab }: EnvironmentEditorProps): ReactNode {
  const { data, ui, setUi, setUiUpdater, openEnvironment, run } = useApp()
  const environment = data?.environments.find(candidate => candidate.id === tab.environmentId) ?? null
  const [name, setName] = useState(environment?.name ?? '')
  const [variables, setVariables] = useState<VariableRow[]>(() => structuredClone(environment?.variables ?? []))
  const [dirty, setDirty] = useState(false)
  const [ghostId, setGhostId] = useState(() => newId())
  const [confirmDelete, setConfirmDelete] = useState(false)
  const envUpdatedAt = environment?.updatedAt ?? null
  const envId = environment?.id ?? null

  useEffect(() => {
    if (environment === null || dirty) return
    setName(environment.name)
    setVariables(structuredClone(environment.variables))
  }, [dirty, envId, envUpdatedAt, environment])

  if (environment === null) {
    return (
      <div className="pm-view-scroll">
        <div className="pm-empty" style={{ minHeight: 320 }}>
          <p className="pm-empty-title">{t('environment.notFound')}</p>
          <p className="pm-empty-hint">{t('environment.notFoundHint')}</p>
        </div>
      </div>
    )
  }

  const isGlobal = environment.kind === 'global'
  const isActive = !isGlobal && ui.activeEnvironmentId === environment.id
  const ghost: VariableRow = { id: ghostId, key: '', initialValue: '', currentValue: '', type: 'default', enabled: true }
  const visibleRows = [...variables, ghost]

  const updateVariable = (id: string, patch: Partial<VariableRow>): void => {
    setDirty(true)
    if (id === ghostId) {
      const created: VariableRow = { ...ghost, ...patch }
      setVariables(previous => [...previous, created])
      setGhostId(newId())
      return
    }
    setVariables(previous => previous.map(row => (row.id === id ? { ...row, ...patch } : row)))
  }

  const deleteVariable = (id: string): void => {
    setDirty(true)
    setVariables(previous => previous.filter(row => row.id !== id))
  }

  const save = async (): Promise<void> => {
    const nextName = name.trim() === '' ? environment.name : name.trim()
    const payload: { name?: string; variables: VariableRow[] } = { variables }
    if (!isGlobal) payload.name = nextName
    const result = await run(
      () => api.patch<Environment>(`/api/environments/${environment.id}`, payload),
      { refresh: true, successMessage: t('toast.environmentSaved') },
    )
    if (result === undefined) return
    setDirty(false)
    if (!isGlobal) {
      setUiUpdater(previous => ({
        ...previous,
        tabs: previous.tabs.map(candidate => (
          candidate.kind === 'environment' && candidate.environmentId === environment.id
            ? { ...candidate, title: result.name }
            : candidate
        )),
      }))
    }
  }

  const exportEnvironment = async (): Promise<void> => {
    const result = await run(async () => {
      const exported = await api.get<TextExport>(`/api/environments/${environment.id}/export`)
      downloadText(exported.filename, exported.content, 'application/json')
      return exported
    }, { successMessage: t('toast.exported') })
    void result
  }

  const duplicate = async (): Promise<void> => {
    if (isGlobal) return
    const created = await run(
      async () => {
        const duplicateEnv = await api.post<Environment>(`/api/environments/${environment.id}/duplicate`)
        return duplicateEnv
      },
      { refresh: true, successMessage: t('toast.duplicated') },
    )
    if (created !== undefined) openEnvironment(created.id)
  }

  return (
    <div className="pm-env-editor">
      <div className="pm-entity-header">
        <span className="pm-entity-icon"><Globe2 size={17} /></span>
        <input
          className="pm-entity-title-input"
          value={isGlobal ? t('environment.globals') : name}
          disabled={isGlobal}
          aria-label={t('environment.namePlaceholder')}
          placeholder={t('environment.namePlaceholder')}
          onChange={(event) => {
            setName(event.target.value)
            setDirty(true)
          }}
        />
        {isActive && <span className="pm-badge" data-tone="success"><CheckCircle2 size={12} /> {t('environment.active')}</span>}
        <div className="pm-entity-actions">
          {!isGlobal && (
            <button
              type="button"
              className="pm-btn"
              data-variant="outline"
              onClick={() => { setUi({ activeEnvironmentId: isActive ? null : environment.id }) }}
            >
              {isActive ? t('context.deactivate') : t('context.makeActive')}
            </button>
          )}
          <button type="button" className="pm-icon-btn" title={t('context.export')} aria-label={t('context.export')} onClick={() => { void exportEnvironment() }}>
            <Download size={15} />
          </button>
          {!isGlobal && (
            <button type="button" className="pm-icon-btn" title={t('environment.duplicate')} aria-label={t('environment.duplicate')} onClick={() => { void duplicate() }}>
              <Copy size={15} />
            </button>
          )}
          <button
            type="button"
            className="pm-btn"
            data-variant={dirty ? 'primary' : 'outline'}
            disabled={!dirty}
            onClick={() => { void save() }}
          >
            <Save size={14} /> {t('environment.save')}
          </button>
        </div>
      </div>
      <div className="pm-env-editor-toolbar">
        <span className="pm-panel-hint">
          {isGlobal ? t('environment.globalsHint') : `${variables.length} ${t('environment.variablesCount')}`}
        </span>
        <div className="pm-env-meta">
          <button type="button" className="pm-icon-btn" data-size="small" title={t('context.delete')} aria-label={t('context.delete')} disabled={isGlobal} onClick={() => { setConfirmDelete(true) }}>
            <Trash2 size={14} />
          </button>
          <button type="button" className="pm-btn" data-size="compact" data-variant="outline" onClick={() => { updateVariable(ghostId, {}) }}>
            <Plus size={13} /> {t('environment.addVariable')}
          </button>
        </div>
      </div>
      <div className="pm-env-editor-body">
        <div className="pm-kv-wrap">
          <table className="pm-kv pm-env-table" aria-label={t('environment.variables')}>
            <colgroup>
              <col className="pm-env-col-check" />
              <col style={{ width: '24%' }} />
              <col className="pm-env-col-type" />
              <col className="pm-env-col-value" />
              <col className="pm-env-col-value" />
              <col className="pm-env-col-action" />
            </colgroup>
            <thead>
              <tr>
                <th className="pm-env-col-check" aria-label={t('common.apply')} />
                <th>{t('environment.variableName')}</th>
                <th>{t('environment.type')}</th>
                <th>{t('environment.initialValue')}</th>
                <th>{t('environment.currentValue')}</th>
                <th className="pm-env-col-action" aria-label={t('common.actions')} />
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => {
                const isGhost = row.id === ghostId
                return (
                  <tr key={row.id} data-disabled={!row.enabled}>
                    <td className="pm-env-col-check">
                      <input
                        type="checkbox"
                        className="pm-checkbox"
                        checked={row.enabled}
                        aria-label={t('common.apply')}
                        onChange={(event) => {
                          if (isGhost) return
                          updateVariable(row.id, { enabled: event.target.checked })
                        }}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        value={row.key}
                        placeholder={isGhost ? t('environment.variableName') : undefined}
                        aria-label={t('environment.variableName')}
                        spellCheck={false}
                        onChange={(event) => { updateVariable(row.id, { key: event.target.value }) }}
                      />
                    </td>
                    <td className="pm-env-col-type">
                      <select
                        value={row.type}
                        aria-label={t('environment.type')}
                        onChange={(event) => {
                          const type = event.target.value === 'secret' ? 'secret' : 'default'
                          if (isGhost) {
                            const created: VariableRow = { ...ghost, type }
                            setVariables(previous => [...previous, created])
                            setGhostId(newId())
                            setDirty(true)
                          }
                          else updateVariable(row.id, { type })
                        }}
                      >
                        <option value="default">{t('environment.defaultType')}</option>
                        <option value="secret">{t('environment.secretType')}</option>
                      </select>
                    </td>
                    <td>
                      <input
                        type="text"
                        value={row.initialValue}
                        placeholder={isGhost ? t('environment.initialValue') : undefined}
                        aria-label={t('environment.initialValue')}
                        spellCheck={false}
                        onChange={(event) => {
                          const nextInitial = event.target.value
                          if (row.currentValue === row.initialValue) {
                            updateVariable(row.id, { initialValue: nextInitial, currentValue: nextInitial })
                          }
                          else updateVariable(row.id, { initialValue: nextInitial })
                        }}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        value={row.currentValue}
                        placeholder={isGhost ? t('environment.currentValue') : undefined}
                        aria-label={t('environment.currentValue')}
                        spellCheck={false}
                        onChange={(event) => { updateVariable(row.id, { currentValue: event.target.value }) }}
                      />
                    </td>
                    <td className="pm-env-col-action">
                      {!isGhost && (
                        <button
                          type="button"
                          className="pm-icon-btn pm-kv-row-delete"
                          data-size="small"
                          aria-label={t('common.delete')}
                          title={t('common.delete')}
                          onClick={() => { deleteVariable(row.id) }}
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
        {variables.length === 0 && (
          <div className="pm-empty" style={{ paddingTop: 20 }}>
            <p className="pm-empty-hint">{t('environment.empty')}</p>
          </div>
        )}
      </div>
      {confirmDelete && !isGlobal && (
        <ConfirmModal
          title={t('common.deleteConfirmTitle', { name: environment.name })}
          message={t('modal.confirmDeleteEnvironment', { name: environment.name })}
          onConfirm={async () => {
            const result = await run(
              () => api.delete(`/api/environments/${environment.id}`),
              { refresh: true, successMessage: t('toast.environmentDeleted') },
            )
            if (result === undefined) return false
            if (ui.activeEnvironmentId === environment.id) setUi({ activeEnvironmentId: null })
            setUiUpdater((previous) => {
              const tabs = previous.tabs.filter(candidate => !(candidate.kind === 'environment' && candidate.environmentId === environment.id))
              const activeTabId = previous.activeTabId !== null && !tabs.some(candidate => candidate.id === previous.activeTabId)
                ? (tabs[0]?.id ?? null)
                : previous.activeTabId
              return { ...previous, tabs, activeTabId }
            })
            return true
          }}
          onClose={() => { setConfirmDelete(false) }}
        />
      )}
    </div>
  )
}
