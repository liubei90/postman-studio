import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** One action in a context menu. */
export interface ContextMenuItem {
  label: string
  icon?: ReactNode
  onClick: () => void
  danger?: boolean
  disabled?: boolean
  separatorBefore?: boolean
}

/** Props for the global-positioned context menu. */
export interface ContextMenuProps {
  x: number
  y: number
  items: ContextMenuItem[]
  onClose: () => void
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps): ReactNode {
  const menuRef = useRef<HTMLDivElement>(null)
  const position = useMemo(() => {
    const width = 220
    const height = items.reduce((total, item) => total + (item.separatorBefore === true ? 11 : 30), 12)
    const left = Math.max(8, Math.min(x, window.innerWidth - width - 8))
    const top = Math.max(8, Math.min(y, window.innerHeight - height - 8))
    return { left, top }
  }, [x, y, items])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      if (menuRef.current !== null && event.target instanceof Node && menuRef.current.contains(event.target)) return
      onClose()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', onClose)
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])

  return createPortal(
    <div ref={menuRef} className="pm-context-menu" style={{ left: position.left, top: position.top }} role="menu">
      {items.map((item, index) => (
        <div key={`${item.label}-${String(index)}`}>
          {item.separatorBefore === true && <div className="pm-context-menu-separator" />}
          <button
            type="button"
            className="pm-context-menu-item"
            role="menuitem"
            data-danger={item.danger === true}
            disabled={item.disabled === true}
            onClick={() => {
              onClose()
              item.onClick()
            }}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        </div>
      ))}
    </div>,
    document.body,
  )
}
