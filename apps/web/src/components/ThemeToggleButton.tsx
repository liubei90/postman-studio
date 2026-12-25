import type { ReactNode } from 'react'
import { Moon, Sun } from 'lucide-react'
import { api } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'

/** Props for the quick theme toggle. */
export interface ThemeToggleButtonProps {
  variant?: 'icon' | 'rail'
}

export function ThemeToggleButton({ variant = 'icon' }: ThemeToggleButtonProps): ReactNode {
  const { data, run } = useApp()
  const theme = data?.settings.theme ?? 'light'
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  let effective: 'light' | 'dark'
  if (theme === 'system') effective = systemDark ? 'dark' : 'light'
  else effective = theme

  const toggle = async (): Promise<void> => {
    const next = effective === 'dark' ? 'light' : 'dark'
    await run(() => api.put('/api/settings', { theme: next }), { refresh: true })
  }

  const size = variant === 'rail' ? 18 : 17
  return (
    <button
      type="button"
      className={variant === 'rail' ? 'pm-rail-btn' : 'pm-icon-btn'}
      title={t('topbar.toggleTheme')}
      aria-label={t('topbar.toggleTheme')}
      onClick={() => { void toggle() }}
    >
      {effective === 'dark' ? <Sun size={size} /> : <Moon size={size} />}
    </button>
  )
}
