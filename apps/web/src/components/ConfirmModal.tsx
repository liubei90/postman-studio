import { useState, type ReactNode } from 'react'
import { Modal } from './Modal'
import { t } from '../i18n'

/** Props for a confirmation modal. */
export interface ConfirmModalProps {
  title: string
  message: string
  confirmLabel?: string
  onConfirm: () => Promise<boolean> | boolean
  onClose: () => void
}

export function ConfirmModal({ title, message, confirmLabel, onConfirm, onClose }: ConfirmModalProps): ReactNode {
  const [busy, setBusy] = useState(false)

  const confirm = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      const ok = await onConfirm()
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
          <button type="button" className="pm-btn" data-variant="danger" disabled={busy} onClick={() => { void confirm() }}>
            {confirmLabel ?? t('common.delete')}
          </button>
        </>
      )}
    >
      <p className="pm-panel-hint" style={{ fontSize: 12.5 }}>{message}</p>
    </Modal>
  )
}
