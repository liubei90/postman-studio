import { useMemo, type ReactNode } from 'react'

const TOKEN = /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/gs

function renderTokens(json: string): ReactNode[] {
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let index = 0
  for (const match of json.matchAll(TOKEN)) {
    const token = match[0]
    const start = match.index
    if (start > lastIndex) nodes.push(json.slice(lastIndex, start))
    let className = 'pm-json-number'
    if (token.startsWith('"')) {
      className = token.trimEnd().endsWith(':') ? 'pm-json-key' : 'pm-json-string'
    }
    else if (token === 'true' || token === 'false') className = 'pm-json-boolean'
    else if (token === 'null') className = 'pm-json-null'
    nodes.push(<span key={index} className={className}>{token}</span>)
    index += 1
    lastIndex = start + token.length
  }
  if (lastIndex < json.length) nodes.push(json.slice(lastIndex))
  return nodes
}

/** Syntax-colored JSON preformatted block. */
export function JsonView({ value, wrap }: { value: string; wrap: boolean }): ReactNode {
  const content = useMemo(() => renderTokens(value), [value])
  return <pre className="pm-response-json" data-wrap={wrap}>{content}</pre>
}

/** Fallback plain preformatted block. */
export function PlainPre({ value, wrap }: { value: string; wrap: boolean }): ReactNode {
  return <pre className="pm-response-pre" data-wrap={wrap}>{value}</pre>
}
