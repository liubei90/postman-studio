import { useEffect, useState, type ReactNode } from 'react'
import { Braces, FileText, Folder, Info, Lock, Save, Trash2 } from 'lucide-react'
import {
  authConfigSchema,
  newId,
  type AuthConfig,
  type Collection,
  type RequestScripts,
  type VariableRow,
  type ViewTabState,
} from '@postman-studio/shared'
import { api } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { AuthFields } from './AuthEditor'
import { CodeEditor } from './CodeEditor'

/** Props for the collection editor tab. */
export interface CollectionEditorProps {
  tab: ViewTabState
}

type CollectionTab = 'overview' | 'authorization' | 'variables' | 'scripts'

export function CollectionEditor({ tab }: CollectionEditorProps): ReactNode {
  const { data, run, setUiUpdater } = useApp()
  const collection = data?.collections.find(candidate => candidate.id === tab.collectionId) ?? null
  const [section, setSection] = useState<CollectionTab>('overview')
  const [name, setName] = useState(collection?.name ?? '')
  const [description, setDescription] = useState(collection?.description ?? '')
  const [auth, setAuth] = useState<AuthConfig>(() => structuredClone(collection?.auth ?? authConfigSchema.parse({})))
  const [variables, setVariables] = useState<VariableRow[]>(() => structuredClone(collection?.variables ?? []))
  const [scripts, setScripts] = useState<RequestScripts>(() => structuredClone(collection?.scripts ?? { preRequest: '', test: '' }))
  const [dirty, setDirty] = useState(false)
  const [ghostId, setGhostId] = useState(() => newId())
  const collectionId = collection?.id ?? null
  const collectionUpdatedAt = collection?.updatedAt ?? null

  useEffect(() => {
    if (collection === null || dirty) return
    setName(collection.name)
    setDescription(collection.description)
    setAuth(structuredClone(collection.auth))
    setVariables(structuredClone(collection.variables))
    setScripts(structuredClone(collection.scripts))
  }, [collection, collectionId, collectionUpdatedAt, dirty])

  if (data === null) return null
  if (collection === null) {
    return (
      <div className="pm-welcome">
        <div className="pm-empty" style={{ minHeight: 320 }}>
          <div className="pm-empty-art"><Folder size={30} /></div>
          <p className="pm-empty-title">{t('collection.notFound')}</p>
          <p className="pm-empty-hint">{t('collection.notFoundHint')}</p>
        </div>
      </div>
    )
  }

  const requestCount = data.requests.filter(request => request.collectionId === collection.id).length
  const folderCount = data.folders.filter(folder => folder.collectionId === collection.id).length
  const effectiveAuth: AuthConfig = auth.type === 'inherit' ? { ...auth, type: 'none' } : auth
  const ghost: VariableRow = { id: ghostId, key: '', initialValue: '', currentValue: '', type: 'default', enabled: true }
  const visibleRows = [...variables, ghost]

  const updateVariable = (id: string, patch: Partial<VariableRow>): void => {
    setDirty(true)
    if (id === ghostId) {
      setVariables(previous => [...previous, { ...ghost, ...patch }])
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
    const nextName = name.trim() === '' ? collection.name : name.trim()
    const result = await run(
      () => api.patch<Collection>(`/api/collections/${collection.id}`, {
        name: nextName,
        description,
        auth: effectiveAuth,
        variables,
        scripts,
      }),
      { refresh: true, successMessage: t('toast.collectionSaved') },
    )
    if (result === undefined) return
    setDirty(false)
    setUiUpdater(previous => ({
      ...previous,
      tabs: previous.tabs.map(candidate => (
        candidate.kind === 'collection' && candidate.collectionId === collection.id
          ? { ...candidate, title: result.name }
          : candidate
      )),
    }))
  }

  const sectionButton = (key: CollectionTab, label: string, icon: ReactNode): ReactNode => (
    <button
      type="button"
      className="pm-subtab"
      data-active={section === key}
      role="tab"
      aria-selected={section === key}
      onClick={() => { setSection(key) }}
    >
      {icon}
      {label}
    </button>
  )

  return (
    <div className="pm-env-editor">
      <div className="pm-entity-header">
        <span className="pm-entity-icon"><Folder size={17} /></span>
        <input
          className="pm-entity-title-input"
          value={name}
          aria-label={t('common.name')}
          placeholder={t('prompt.namePlaceholder')}
          onChange={(event) => { setName(event.target.value); setDirty(true) }}
        />
        <span className="pm-badge">{requestCount} {t('collection.requests')}</span>
        <span className="pm-badge">{folderCount} {t('collection.folders')}</span>
        <div className="pm-entity-actions">
          <button type="button" className="pm-btn" data-variant={dirty ? 'primary' : 'outline'} disabled={!dirty} onClick={() => { void save() }}>
            <Save size={14} /> {t('collection.save')}
          </button>
        </div>
      </div>
      <div className="pm-request-subtabs" role="tablist" aria-label={t('collection.settings')}>
        {sectionButton('overview', t('collection.overview'), <Info size={14} />)}
        {sectionButton('authorization', t('request.authorization'), <Lock size={14} />)}
        {sectionButton('variables', t('collection.variables'), <FileText size={14} />)}
        {sectionButton('scripts', t('collection.scripts'), <Braces size={14} />)}
      </div>
      <div className="pm-env-editor-body">
        {section === 'overview' && (
          <div className="pm-panel-section" style={{ maxWidth: 760 }}>
            <label className="pm-field-label" htmlFor="pm-collection-description">{t('common.description')}</label>
            <textarea
              id="pm-collection-description"
              className="pm-textarea"
              style={{ minHeight: 140, fontFamily: 'Inter, sans-serif', fontSize: 12 }}
              value={description}
              placeholder={t('collection.descriptionPlaceholder')}
              onChange={(event) => { setDescription(event.target.value); setDirty(true) }}
            />
            <p className="pm-panel-hint">{t('collection.overviewHint')}</p>
          </div>
        )}

        {section === 'authorization' && (
          <AuthFields
            auth={effectiveAuth}
            allowInherit={false}
            onChange={(next) => { setAuth(next); setDirty(true) }}
          />
        )}

        {section === 'variables' && (
          <div>
            <p className="pm-panel-hint" style={{ marginBottom: 10 }}>{t('collection.variablesHint')}</p>
            <div className="pm-kv-wrap">
              <table className="pm-kv pm-env-table" aria-label={t('collection.variables')}>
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
                              updateVariable(row.id, { type })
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
          </div>
        )}

        {section === 'scripts' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div>
              <label className="pm-field-label" htmlFor="pm-collection-pre-script" style={{ display: 'block', marginBottom: 6 }}>{t('collection.preRequestScript')}</label>
              <CodeEditor
                value={scripts.preRequest}
                onChange={(value) => { setScripts(previous => ({ ...previous, preRequest: value })); setDirty(true) }}
                placeholder={t('request.scriptPrePlaceholder')}
                ariaLabel={t('collection.preRequestScript')}
                compact
              />
            </div>
            <div>
              <label className="pm-field-label" htmlFor="pm-collection-test-script" style={{ display: 'block', marginBottom: 6 }}>{t('collection.testScript')}</label>
              <CodeEditor
                value={scripts.test}
                onChange={(value) => { setScripts(previous => ({ ...previous, test: value })); setDirty(true) }}
                placeholder={t('request.scriptTestPlaceholder')}
                ariaLabel={t('collection.testScript')}
                compact
              />
            </div>
            <p className="pm-panel-hint">{t('collection.scriptsHint')}</p>
          </div>
        )}
      </div>
    </div>
  )
}
