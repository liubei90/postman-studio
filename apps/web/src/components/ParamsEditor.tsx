import type { ReactNode } from 'react'
import type { RequestDefinition } from '@postman-studio/shared'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { rebuildUrlWithParams } from '../utils/url'
import { KeyValueEditor } from './KeyValueEditor'

/** Props for the Params tab. */
export interface ParamsEditorProps {
  tabId: string
  draft: RequestDefinition
}

export function ParamsEditor({ tabId, draft }: ParamsEditorProps): ReactNode {
  const { updateRequestDraft } = useApp()

  const updateParams = (rows: RequestDefinition['params']): void => {
    updateRequestDraft(tabId, current => ({
      ...current,
      params: rows,
      url: rebuildUrlWithParams(current.url, rows),
    }))
  }

  const updatePathVariables = (rows: RequestDefinition['pathVariables']): void => {
    updateRequestDraft(tabId, current => ({ ...current, pathVariables: rows }))
  }

  return (
    <div>
      <div className="pm-panel-section">
        <h3 className="pm-panel-title">{t('request.queryParams')}</h3>
        <KeyValueEditor
          rows={draft.params}
          onChange={updateParams}
          keyPlaceholder={t('request.keyPlaceholder')}
          valuePlaceholder={t('request.valuePlaceholder')}
          descriptionPlaceholder={t('request.descriptionPlaceholder')}
          enableBulk
          ariaLabel={t('request.queryParams')}
        />
      </div>
      {draft.pathVariables.length > 0 && (
        <div className="pm-panel-section">
          <h3 className="pm-panel-title">{t('request.pathVariables')}</h3>
          <KeyValueEditor
            rows={draft.pathVariables}
            onChange={updatePathVariables}
            keyPlaceholder={t('request.keyPlaceholder')}
            valuePlaceholder={t('request.valuePlaceholder')}
            descriptionPlaceholder={t('request.descriptionPlaceholder')}
            ariaLabel={t('request.pathVariables')}
          />
        </div>
      )}
    </div>
  )
}
