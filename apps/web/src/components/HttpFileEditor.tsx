import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { basicSetup } from 'codemirror'
import { EditorState, StateEffect, StateField, type Range, type Text } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import { FileCode2, Save } from 'lucide-react'
import {
  httpFileResponseKey,
  httpFileRequestToDefinition,
  parseHttpFile,
  resolveHttpFileVariables,
  type HttpFileDocument,
  type HttpFileRequest,
  type HttpFileResponseCapture,
  type HttpFileTabState,
  type HttpResponseData,
  type SendRequestResult,
} from '@postman-studio/shared'
import { api, errorMessage } from '../api/client'
import { t } from '../i18n'
import { useApp } from '../state/store'
import { formatDuration, formatSize } from '../utils/format'
import { localErrorResponse } from '../utils/request'
import { formatResponseBody, responseTone } from '../utils/response-display'
import { HttpFileResponseModal } from './HttpFileResponseModal'

/** Props for the HTTP-file collection editor. */
export interface HttpFileEditorProps {
  tab: HttpFileTabState
}

interface WidgetActions {
  onRun: (request: HttpFileRequest) => void
  onPreview: (request: HttpFileRequest, response: HttpResponseData) => void
}

const setInlineDecorations = StateEffect.define<DecorationSet>()

const inlineField = StateField.define<DecorationSet>({
  create: () => Decoration.set([]),
  update(decorations, transaction) {
    let next = decorations.map(transaction.changes)
    for (const effect of transaction.effects) {
      if (effect.is(setInlineDecorations)) next = effect.value
    }
    return next
  },
  provide: field => EditorView.decorations.from(field),
})

const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--pm-code-bg)',
    color: 'var(--pm-text)',
    fontSize: 'var(--pm-editor-font-size, 12px)',
  },
  '.cm-scroller': {
    fontFamily: "'JetBrains Mono', 'SFMono-Regular', Consolas, monospace",
    lineHeight: '1.65',
    overflow: 'auto',
  },
  '.cm-content': {
    caretColor: 'var(--pm-accent)',
    padding: '10px 0',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--pm-code-bg)',
    color: 'var(--pm-text-muted)',
    borderRight: '1px solid var(--pm-border)',
  },
  '.cm-activeLine': { backgroundColor: 'transparent' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--pm-bg-hover)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    backgroundColor: 'color-mix(in srgb, var(--pm-blue) 24%, transparent)',
  },
  '&.cm-focused': { outline: 'none' },
})

const tokenClasses = {
  comment: 'pm-http-tok-comment',
  variable: 'pm-http-tok-variable',
  operator: 'pm-http-tok-operator',
  keyword: 'pm-http-tok-keyword',
  url: 'pm-http-tok-url',
  property: 'pm-http-tok-property',
  string: 'pm-http-tok-string',
  number: 'pm-http-tok-number',
  varref: 'pm-http-tok-varref',
  response: 'pm-http-tok-response',
}

interface EditorDiagnostic {
  line: number
  message: string
}

/** Clamp a zero-based parser line index onto a CodeMirror document. */
function clampedLine(doc: Text, lineIndex: number) {
  const oneBased = Math.min(Math.max(lineIndex + 1, 1), doc.lines)
  return doc.line(oneBased)
}

/** Add a mark decoration when the range is valid. */
function addMark(ranges: Range<Decoration>[], doc: Text, from: number, to: number, className: string): void {
  if (from < 0 || to > doc.length || from >= to) return
  ranges.push(Decoration.mark({ class: className }).range(from, to))
}

/** Add mark decorations for syntax highlighting within the current document. */
function addSyntaxDecorations(
  doc: Text,
  parsed: HttpFileDocument,
  diagnostics: readonly EditorDiagnostic[],
  ranges: Range<Decoration>[],
): void {
  const errorMessages = new Map<number, string[]>()
  for (const diagnostic of diagnostics) {
    const existing = errorMessages.get(diagnostic.line)
    if (existing === undefined) errorMessages.set(diagnostic.line, [diagnostic.message])
    else existing.push(diagnostic.message)
  }
  for (const [lineIndex, messages] of errorMessages) {
    const line = clampedLine(doc, lineIndex)
    ranges.push(Decoration.line({
      class: 'pm-http-tok-error-line',
      attributes: { title: messages.join('\n') },
    }).range(line.from))
  }
  const commentLines = new Set<number>([...parsed.comments, ...parsed.separators])

  for (const variable of parsed.variables) {
    const line = clampedLine(doc, variable.line)
    const match = /^(\s*)(@[A-Za-z_][A-Za-z0-9_.-]*)(\s*=\s*)(.*)$/u.exec(line.text)
    if (match === null) continue
    const nameStart = match[1]?.length ?? 0
    const nameLength = match[2]?.length ?? 0
    const operatorStart = nameStart + nameLength
    const operatorLength = match[3]?.length ?? 0
    const valueStart = operatorStart + operatorLength
    addMark(ranges, doc, line.from + nameStart, line.from + operatorStart, tokenClasses.variable)
    addMark(ranges, doc, line.from + operatorStart, line.from + valueStart, tokenClasses.operator)
    const valueClass = variable.isResponse ? tokenClasses.response : tokenClasses.string
    addMark(ranges, doc, line.from + valueStart, line.from + line.text.length, valueClass)
  }

  for (const lineIndex of commentLines) {
    const line = clampedLine(doc, lineIndex)
    addMark(ranges, doc, line.from, line.from + line.text.length, tokenClasses.comment)
  }

  for (const request of parsed.requests) {
    const requestLine = clampedLine(doc, request.line)
    const lineMatch = /^(\s*)([A-Za-z]+)(\s+)(.*)$/u.exec(requestLine.text)
    if (lineMatch !== null) {
      const methodStart = lineMatch[1]?.length ?? 0
      const methodLength = lineMatch[2]?.length ?? 0
      const spaceLength = lineMatch[3]?.length ?? 0
      const urlStart = methodStart + methodLength + spaceLength
      addMark(ranges, doc, requestLine.from + methodStart, requestLine.from + methodStart + methodLength, tokenClasses.keyword)
      addMark(ranges, doc, requestLine.from + urlStart, requestLine.from + requestLine.text.length, tokenClasses.url)
    }
    for (const header of request.headers) {
      const headerLine = clampedLine(doc, header.line)
      const colon = headerLine.text.indexOf(':')
      if (colon <= 0) continue
      const leading = headerLine.text.length - headerLine.text.trimStart().length
      addMark(ranges, doc, headerLine.from + leading, headerLine.from + colon, tokenClasses.property)
      addMark(ranges, doc, headerLine.from + colon + 1, headerLine.from + headerLine.text.length, tokenClasses.string)
    }
    if (request.bodyLanguage === 'json' && request.bodyStartLine !== null && request.bodyEndLine !== null) {
      const lastLine = Math.min(request.bodyEndLine, doc.lines - 1)
      for (let lineIndex = request.bodyStartLine; lineIndex <= lastLine; lineIndex += 1) {
        const bodyLine = doc.line(lineIndex + 1)
        const tokenPattern = /"(?:\\.|[^"\\])*"|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b(?:true|false|null)\b/gu
        let tokenMatch: RegExpExecArray | null = tokenPattern.exec(bodyLine.text)
        while (tokenMatch !== null) {
          const value = tokenMatch[0]
          const start = tokenMatch.index
          let className = tokenClasses.number
          if (value.startsWith('"')) className = tokenClasses.string
          else if (value === 'true' || value === 'false' || value === 'null') className = tokenClasses.property
          addMark(ranges, doc, bodyLine.from + start, bodyLine.from + start + value.length, className)
          tokenMatch = tokenPattern.exec(bodyLine.text)
        }
      }
    }
  }

  for (let lineIndex = 0; lineIndex < doc.lines; lineIndex += 1) {
    if (commentLines.has(lineIndex)) continue
    const line = doc.line(lineIndex + 1)
    const referencePattern = /\{\{[^{}]+\}\}/gu
    let referenceMatch: RegExpExecArray | null = referencePattern.exec(line.text)
    while (referenceMatch !== null) {
      const start = referenceMatch.index
      addMark(ranges, doc, line.from + start, line.from + start + referenceMatch[0].length, tokenClasses.varref)
      referenceMatch = referencePattern.exec(line.text)
    }
  }
}

/** Small DOM helper for widget buttons. */
function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button')
  element.type = 'button'
  element.className = className
  element.textContent = label
  element.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    onClick()
  })
  return element
}

class RunRequestWidget extends WidgetType {
  readonly request: HttpFileRequest
  readonly running: boolean
  readonly actions: WidgetActions

  constructor(request: HttpFileRequest, running: boolean, actions: WidgetActions) {
    super()
    this.request = request
    this.running = running
    this.actions = actions
  }

  eq(other: WidgetType): boolean {
    if (!(other instanceof RunRequestWidget)) return false
    return other.request.key === this.request.key
      && other.request.name === this.request.name
      && other.running === this.running
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'pm-http-run-wrap'
    const row = document.createElement('div')
    row.className = 'pm-http-run-row'
    const runButton = button(
      this.running ? t('httpFile.sending') : t('httpFile.send'),
      'pm-http-run-btn',
      () => { this.actions.onRun(this.request) },
    )
    runButton.disabled = this.running
    runButton.dataset.running = this.running ? 'true' : 'false'
    const label = document.createElement('span')
    label.className = 'pm-http-run-label'
    label.textContent = this.request.name === this.request.url
      ? `Request ${String(this.request.index + 1)}`
      : `Request ${String(this.request.index + 1)} · ${this.request.name}`
    row.append(runButton, label)
    wrap.append(row)
    return wrap
  }

  ignoreEvent(): boolean {
    return true
  }
}

/** Build the inline response card shared by the editor and its preview actions. */
function buildResponseCard(
  request: HttpFileRequest,
  response: HttpResponseData,
  actions: WidgetActions,
): HTMLElement {
  const card = document.createElement('div')
  card.className = 'pm-http-response-card'
  card.dataset.tone = response.error !== null && response.status === 0 ? 'error' : 'normal'

  const head = document.createElement('div')
  head.className = 'pm-http-response-head'
  const status = document.createElement('span')
  status.className = 'pm-response-status'
  status.dataset.tone = responseTone(response.status)
  const dot = document.createElement('span')
  dot.className = 'pm-response-status-dot'
  status.append(dot)
  if (response.error !== null && response.status === 0) {
    status.append(t('httpFile.requestFailed'))
  }
  else {
    status.append(`${String(response.status)} ${response.statusText}`)
  }
  const meta = document.createElement('span')
  meta.className = 'pm-http-response-meta-text'
  meta.textContent = `${formatDuration(response.durationMs)} · ${formatSize(response.sizeBytes)}`
  head.append(status, meta)

  if (response.testResults.length > 0) {
    const passed = response.testResults.filter(test => test.passed).length
    const tests = document.createElement('span')
    tests.className = 'pm-badge'
    tests.dataset.tone = passed === response.testResults.length ? 'success' : 'error'
    tests.textContent = `${String(passed)}/${String(response.testResults.length)} tests`
    head.append(tests)
  }

  const headActions = document.createElement('div')
  headActions.className = 'pm-http-response-actions'
  headActions.append(button(t('httpFile.preview'), 'pm-http-preview-btn', () => { actions.onPreview(request, response) }))
  head.append(headActions)
  card.append(head)

  if (response.error !== null) {
    const errorBox = document.createElement('div')
    errorBox.className = 'pm-http-inline-error'
    errorBox.textContent = response.error
    card.append(errorBox)
  }

  const bodyText = response.bodyEncoding === 'base64'
    ? t('httpFile.binaryBody', { bytes: response.sizeBytes })
    : formatResponseBody(response)
  const displayText = bodyText === '' ? t('httpFile.emptyBody') : bodyText
  const lines = displayText.split('\n')
  const isLarge = response.bodyEncoding !== 'base64' && (lines.length > 8 || displayText.length > 1600)

  const pre = document.createElement('pre')
  pre.className = 'pm-http-response-body'
  const footer = document.createElement('div')
  footer.className = 'pm-http-response-footer'
  const more = document.createElement('span')
  more.className = 'pm-http-response-more'
  let expanded = false

  const expandButton = button(t('httpFile.showAll'), 'pm-http-link-btn', () => {
    expanded = !expanded
    renderBody()
  })
  const previewButton = button(t('httpFile.preview'), 'pm-http-link-btn', () => { actions.onPreview(request, response) })
  footer.append(more, expandButton, previewButton)

  const renderBody = (): void => {
    if (!isLarge) {
      pre.textContent = displayText
      pre.dataset.collapsed = 'false'
      footer.hidden = true
      return
    }
    if (expanded) {
      pre.textContent = displayText
      pre.dataset.collapsed = 'false'
      more.textContent = ''
      expandButton.textContent = t('httpFile.collapse')
      return
    }
    pre.dataset.collapsed = 'true'
    if (lines.length > 8) {
      pre.textContent = `${lines.slice(0, 6).join('\n')}\n...`
      more.textContent = t('httpFile.moreLines', { count: lines.length - 6 })
    }
    else {
      const shown = displayText.slice(0, 1200)
      pre.textContent = `${shown}...`
      more.textContent = t('httpFile.moreCharacters', { count: displayText.length - 1200 })
    }
    expandButton.textContent = t('httpFile.showAll')
  }

  renderBody()
  card.append(pre, footer)
  return card
}

class ResponseWidget extends WidgetType {
  readonly request: HttpFileRequest
  readonly response: HttpResponseData
  readonly actions: WidgetActions

  constructor(request: HttpFileRequest, response: HttpResponseData, actions: WidgetActions) {
    super()
    this.request = request
    this.response = response
    this.actions = actions
  }

  eq(other: WidgetType): boolean {
    if (!(other instanceof ResponseWidget)) return false
    return other.request.key === this.request.key && other.response === this.response
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'pm-http-response-wrap'
    wrap.append(buildResponseCard(this.request, this.response, this.actions))
    return wrap
  }

  ignoreEvent(): boolean {
    return true
  }
}

/** Use a readable request label for the response preview dialog. */
function previewLabelFor(request: HttpFileRequest, response: HttpResponseData): string {
  if (request.name === request.url && response.request.url !== '') {
    return `${response.request.method} ${response.request.url}`
  }
  return request.name
}

/** Construct the decoration set inserted into the CodeMirror document. */
function buildInlineDecorations(
  doc: Text,
  parsed: HttpFileDocument,
  diagnostics: readonly EditorDiagnostic[],
  running: Record<string, boolean>,
  responses: Record<string, HttpResponseData>,
  actions: WidgetActions,
): DecorationSet {
  const ranges: Range<Decoration>[] = []
  addSyntaxDecorations(doc, parsed, diagnostics, ranges)

  for (const request of parsed.requests) {
    const requestLine = clampedLine(doc, request.line)
    const runWidget = new RunRequestWidget(request, running[request.key] === true, actions)
    ranges.push(Decoration.widget({ widget: runWidget, block: true, side: -1 }).range(requestLine.from))

    const response = responses[request.key]
    if (response !== undefined) {
      const responseWidget = new ResponseWidget(request, response, actions)
      const lastLine = doc.line(Math.min(request.endLine + 1, doc.lines))
      ranges.push(Decoration.widget({ widget: responseWidget, block: true, side: 1 }).range(lastLine.to))
    }
  }

  return Decoration.set(ranges, true)
}

/** Editable HTTP-file view with inline Run widgets and inline response cards. */
export function HttpFileEditor({ tab }: HttpFileEditorProps): ReactNode {
  const {
    data,
    ui,
    updateHttpFileDraft,
    saveHttpFileTab,
    httpFileResponses,
    setHttpFileResponse,
    refresh,
    toast,
  } = useApp()
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const parsed = useMemo(() => parseHttpFile(tab.draft), [tab.draft])
  const parsedRef = useRef(parsed)
  parsedRef.current = parsed
  const tabRef = useRef(tab)
  tabRef.current = tab
  const dataRef = useRef(data)
  dataRef.current = data
  const uiRef = useRef(ui)
  uiRef.current = ui
  const responses = httpFileResponses[tab.id] ?? {}
  const runtimeErrors = useMemo(() => {
    const captures: Record<string, HttpFileResponseCapture> = {}
    for (const request of parsed.requests) {
      const response = responses[request.key]
      if (response === undefined) continue
      captures[httpFileResponseKey(request)] = {
        body: response.body,
        bodyEncoding: response.bodyEncoding,
        error: response.error,
      }
    }
    return resolveHttpFileVariables(parsed, captures).errors.filter(error => (
      error.kind !== 'missing-response'
      && error.kind !== 'stale-response'
      && error.kind !== 'duplicate-response'
      && error.kind !== 'invalid-reference'
    ))
  }, [parsed, responses])
  const diagnostics = useMemo<EditorDiagnostic[]>(() => {
    const combined: EditorDiagnostic[] = parsed.errors.map(error => ({ line: error.line, message: error.message }))
    for (const error of runtimeErrors) combined.push({ line: error.line, message: error.message })
    return combined
  }, [parsed, runtimeErrors])
  const [running, setRunning] = useState<Record<string, boolean>>({})
  const runningRef = useRef<Set<string>>(new Set())
  const [preview, setPreview] = useState<{ request: HttpFileRequest; response: HttpResponseData } | null>(null)

  const runRequest = useCallback(async (request: HttpFileRequest): Promise<void> => {
    const currentData = dataRef.current
    const currentUi = uiRef.current
    const currentTab = tabRef.current
    if (currentData === null || runningRef.current.has(request.key)) return
    runningRef.current.add(request.key)
    setRunning(previous => ({ ...previous, [request.key]: true }))
    try {
      const result = await api.post<SendRequestResult>('/api/http-file/send', {
        workspaceId: currentData.activeWorkspaceId,
        collectionId: currentTab.collectionId,
        requestIndex: request.index,
        environmentId: currentUi.activeEnvironmentId,
        content: currentTab.draft,
      })
      setHttpFileResponse(currentTab.id, request.key, result.response)
      try {
        await refresh()
      }
      catch (error) {
        toast(errorMessage(error), 'error')
      }
    }
    catch (error) {
      const definition = httpFileRequestToDefinition(request)
      setHttpFileResponse(currentTab.id, request.key, localErrorResponse(definition, errorMessage(error)))
    }
    finally {
      runningRef.current.delete(request.key)
      setRunning((previous) => {
        const next: Record<string, boolean> = {}
        for (const [key, value] of Object.entries(previous)) {
          if (key !== request.key) next[key] = value
        }
        return next
      })
    }
  }, [refresh, setHttpFileResponse, toast])

  const actionsRef = useRef<WidgetActions>({
    onRun: () => undefined,
    onPreview: () => undefined,
  })
  actionsRef.current = {
    onRun: (request) => { void runRequest(request) },
    onPreview: (request, response) => { setPreview({ request, response }) },
  }
  const onChangeRef = useRef((value: string) => { updateHttpFileDraft(tab.id, value) })
  onChangeRef.current = (value: string) => { updateHttpFileDraft(tab.id, value) }

  useEffect(() => {
    const host = hostRef.current
    if (host === null) return undefined
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: tabRef.current.draft,
        extensions: [
          basicSetup,
          EditorView.lineWrapping,
          inlineField,
          editorTheme,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString())
          }),
        ],
      }),
    })
    viewRef.current = view
    return () => {
      view.destroy()
      viewRef.current = null
    }
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (view === null) return
    const current = view.state.doc.toString()
    if (current !== tab.draft) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: tab.draft } })
    }
  }, [tab.draft])

  useEffect(() => {
    const view = viewRef.current
    if (view === null) return
    const decorations = buildInlineDecorations(view.state.doc, parsed, diagnostics, running, responses, actionsRef.current)
    view.dispatch({ effects: setInlineDecorations.of(decorations) })
  }, [parsed, diagnostics, running, responses])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void saveHttpFileTab(tab.id)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [saveHttpFileTab, tab.id])

  return (
    <div className="pm-httpfile">
      <div className="pm-httpfile-header">
        <div className="pm-httpfile-title">
          <span className="pm-httpfile-icon"><FileCode2 size={17} /></span>
          <h2>{tab.title}</h2>
          <span className="pm-badge" data-tone="info">HTTP File</span>
        </div>
        <div className="pm-httpfile-actions">
          <span className="pm-httpfile-state" data-dirty={tab.dirty}>{tab.dirty ? t('httpFile.unsaved') : t('httpFile.saved')}</span>
          <button
            type="button"
            className="pm-btn"
            data-variant="primary"
            disabled={!tab.dirty}
            onClick={() => { void saveHttpFileTab(tab.id) }}
          >
            <Save size={14} /> {t('httpFile.saveFile')}
          </button>
        </div>
      </div>
      <div className="pm-httpfile-meta">
        <span>{t('httpFile.editorHint')}</span>
        <span className="pm-httpfile-counts">
          {t('httpFile.variables', { count: parsed.variables.length })}
          {' · '}
          {t('httpFile.requests', { count: parsed.requests.length })}
        </span>
      </div>
      {diagnostics.length > 0 && (
        <div className="pm-httpfile-errors">
          {diagnostics.map(error => (
            <div key={`${String(error.line)}-${error.message}`}>
              {t('httpFile.line', { line: error.line + 1 })}: {error.message}
            </div>
          ))}
        </div>
      )}
      {parsed.requests.length === 0 && (
        <div className="pm-httpfile-empty">{t('httpFile.noRequests')}</div>
      )}
      <div className="pm-httpfile-editor" ref={hostRef} />
      {preview !== null && (
        <HttpFileResponseModal
          requestLabel={previewLabelFor(preview.request, preview.response)}
          response={preview.response}
          onClose={() => { setPreview(null) }}
        />
      )}
    </div>
  )
}
