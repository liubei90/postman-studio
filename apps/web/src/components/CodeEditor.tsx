import { useMemo, useRef, type UIEvent } from 'react'
import { useApp } from '../state/store'

/** Props for the gutter-numbered code editor. */
export interface CodeEditorProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  readOnly?: boolean
  wrap?: boolean
  compact?: boolean
  ariaLabel?: string
  onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void
}

export function CodeEditor({
  value,
  onChange,
  placeholder,
  readOnly = false,
  wrap,
  compact = false,
  ariaLabel,
  onKeyDown,
}: CodeEditorProps) {
  const { data } = useApp()
  const shouldWrap = wrap ?? data?.settings.editorWordWrap ?? true
  const gutterRef = useRef<HTMLDivElement>(null)
  const lineCount = useMemo(() => Math.max(1, value.split('\n').length), [value])

  const onScroll = (event: UIEvent<HTMLTextAreaElement>): void => {
    if (gutterRef.current !== null) gutterRef.current.scrollTop = event.currentTarget.scrollTop
  }

  return (
    <div className="pm-code-editor" data-wrap={shouldWrap} data-height={compact ? 'small' : 'default'}>
      <div ref={gutterRef} className="pm-code-gutter" aria-hidden="true">
        {Array.from({ length: lineCount }, (_, index) => String(index + 1)).join('\n')}
      </div>
      <textarea
        className="pm-code-textarea"
        value={value}
        readOnly={readOnly}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        wrap={shouldWrap ? 'soft' : 'off'}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onChange={(event) => { onChange(event.target.value) }}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
      />
    </div>
  )
}
