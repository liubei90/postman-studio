import { useRef, useState, type ReactNode } from 'react'
import { Braces, ChevronDown } from 'lucide-react'
import type { RequestScripts } from '@postman-studio/shared'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { useOutsideClick } from '../hooks/useOutsideClick'
import { CodeEditor } from './CodeEditor'

/** Props for the Pre-request Script and Tests editors. */
export interface ScriptEditorProps {
  tabId: string
  kind: keyof RequestScripts
  scripts: RequestScripts
}

interface Snippet {
  labelKey: string
  code: string
}

const PRE_SNIPPETS: Snippet[] = [
  { labelKey: 'request.snippetSetEnv', code: 'pm.environment.set("variable_key", "variable_value");' },
  { labelKey: 'request.snippetAddHeader', code: 'pm.request.headers.add({ key: "X-Custom-Header", value: "value" });' },
  { labelKey: 'request.snippetTimestamp', code: 'pm.variables.set("timestamp", Date.now().toString());' },
]

const TEST_SNIPPETS: Snippet[] = [
  { labelKey: 'request.snippetStatus200', code: 'pm.test("Status code is 200", () => {\n  pm.response.to.have.status(200);\n});' },
  { labelKey: 'request.snippetJson', code: 'pm.test("Response body is JSON", () => {\n  const json = pm.response.json();\n  pm.expect(json).to.be.an("object");\n});' },
  { labelKey: 'request.snippetResponseTime', code: 'pm.test("Response time is less than 500ms", () => {\n  pm.expect(pm.response.responseTime).to.be.below(500);\n});' },
  { labelKey: 'request.snippetBodyContains', code: 'pm.test("Body contains expected text", () => {\n  pm.expect(pm.response.text()).to.include("expected");\n});' },
]

export function ScriptEditor({ tabId, kind, scripts }: ScriptEditorProps): ReactNode {
  const { updateRequestDraft } = useApp()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  useOutsideClick(menuRef, menuOpen, () => { setMenuOpen(false) })
  const snippets = kind === 'preRequest' ? PRE_SNIPPETS : TEST_SNIPPETS
  const value = scripts[kind]
  const placeholder = kind === 'preRequest' ? t('request.scriptPrePlaceholder') : t('request.scriptTestPlaceholder')

  const setScript = (next: string): void => {
    updateRequestDraft(tabId, draft => ({ ...draft, scripts: { ...draft.scripts, [kind]: next } }))
  }

  const insertSnippet = (code: string): void => {
    let prefix = ''
    if (value.trim() !== '' && !value.endsWith('\n')) prefix = '\n'
    setScript(`${value}${prefix}${code}\n`)
    setMenuOpen(false)
  }

  return (
    <div className="pm-script-panel">
      <div className="pm-script-toolbar">
        <span className="pm-script-toolbar-hint">{t('request.scriptHint')}</span>
        <div ref={menuRef} className="pm-snippets">
          <button
            type="button"
            className="pm-btn"
            data-size="compact"
            data-variant="outline"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => { setMenuOpen(previous => !previous) }}
          >
            <Braces size={13} /> {t('request.scriptSnippets')} <ChevronDown size={12} />
          </button>
          {menuOpen && (
            <div className="pm-snippets-menu" role="menu">
              {snippets.map(snippet => (
                <button
                  key={snippet.labelKey}
                  type="button"
                  role="menuitem"
                  onClick={() => { insertSnippet(snippet.code) }}
                >
                  {t(snippet.labelKey as Parameters<typeof t>[0])}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      <CodeEditor
        value={value}
        onChange={setScript}
        placeholder={placeholder}
        ariaLabel={kind === 'preRequest' ? t('request.preRequestScript') : t('request.tests')}
      />
    </div>
  )
}
