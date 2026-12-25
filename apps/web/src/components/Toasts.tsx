import type { ReactNode } from 'react'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { useApp } from '../state/store'
import { t } from '../i18n'

export function Toasts(): ReactNode {
  const { toasts, dismissToast } = useApp()
  if (toasts.length === 0) return null
  return (
    <div className="pm-toasts" role="status" aria-live="polite">
      {toasts.map(toast => (
        <div key={toast.id} className="pm-toast" data-tone={toast.tone}>
          {toast.tone === 'success' && <CheckCircle2 size={16} />}
          {toast.tone === 'error' && <AlertCircle size={16} />}
          {toast.tone === 'info' && <Info size={16} />}
          <span className="pm-toast-message">{toast.message}</span>
          <button type="button" className="pm-icon-btn" data-size="small" aria-label={t('common.close')} onClick={() => { dismissToast(toast.id) }}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}
