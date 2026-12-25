import { useEffect, type RefObject } from 'react'

/**
 * Close a popover when a pointer event lands outside its container or Escape is pressed.
 * @param ref - Container ref.
 * @param active - Whether the listener is enabled.
 * @param onOutside - Close callback.
 */
export function useOutsideClick<T extends HTMLElement>(ref: RefObject<T | null>, active: boolean, onOutside: () => void): void {
  useEffect(() => {
    if (!active) return
    const onPointerDown = (event: PointerEvent): void => {
      if (ref.current !== null && event.target instanceof Node && ref.current.contains(event.target)) return
      onOutside()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onOutside()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [active, onOutside, ref])
}
