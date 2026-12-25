import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { t } from '../i18n'

/** Accessible modal shell rendered in a portal. */
export interface ModalProps {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  size?: 'default' | 'wide' | 'xlarge'
}

export function Modal({ title, onClose, children, footer, size = 'default' }: ModalProps): ReactNode {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [onClose])

  return createPortal(
    <div
      className="pm-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="pm-modal" data-size={size} role="dialog" aria-modal="true" aria-label={title}>
        <div className="pm-modal-header">
          <h2 className="pm-modal-title">{title}</h2>
          <button type="button" className="pm-icon-btn" aria-label={t('common.close')} onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="pm-modal-body">{children}</div>
        {footer !== undefined && <div className="pm-modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}
