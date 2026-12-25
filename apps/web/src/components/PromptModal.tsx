import { useState, type ReactNode } from 'react'
import { Modal } from './Modal'
import { t } from '../i18n'

/** Props for a single-input prompt modal. */
export interface PromptModalProps {
  title: string
  label?: string
  initialValue?: string
  placeholder?: string
  confirmLabel?: string
  onSubmit: (value: string) => Promise<boolean> | boolean
  onClose: () => void
}

export function PromptModal({ title, label, initialValue = '', placeholder, confirmLabel, onSubmit, onClose }: PromptModalProps): ReactNode {
  const [value, setValue] = useState(initialValue)
  const [busy, setBusy] = useState(false)
  const trimmed = value.trim()

  const submit = async (): Promise<void> => {
    if (trimmed === '' || busy) return
    setBusy(true)
    try {
      const ok = await onSubmit(trimmed)
      if (ok) onClose()
    }
    finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="pm-btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" form="pm-prompt-form" className="pm-btn" data-variant="primary" disabled={trimmed === '' || busy}>
            {confirmLabel ?? t('common.create')}
          </button>
        </>
      )}
    >
      <form id="pm-prompt-form" className="pm-field" onSubmit={(event) => { event.preventDefault(); void submit() }}>
        <label className="pm-field-label" htmlFor="pm-prompt-input">{label ?? t('common.name')}</label>
        <input
          id="pm-prompt-input"
          className="pm-input"
          value={value}
          autoFocus
          placeholder={placeholder ?? t('prompt.namePlaceholder')}
          onChange={(event) => { setValue(event.target.value) }}
        />
      </form>
    </Modal>
  )
}
