// Pi Editor and CombinedAutocompleteProvider, @earendil-works/pi-tui 1.8.0, MIT.
// Upstream repository: 125,429 stars when researched on 2026-12-03.
// https://github.com/earendil-works/pi/tree/main/packages/tui
import { createDelivery, recoveryDraft } from '../../mods/input-delivery.js'
import { createSkillIndex } from '../../mods/skill-index.js'
import { watchSkillDirectory } from './watch-skills.mjs'
import { backendCall, skillProvider, skillToken } from './core.mjs'
export { backendCall, skillProvider } from './core.mjs'
import { isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { CURSOR_MARKER, Editor, matchesKey, ProcessTerminal, Text, TuiAltScreen, VStack } from '@earendil-works/pi-tui'

const beginPaste = '\x1b[200~'
const endPaste = '\x1b[201~'
const plain = text => text
const selectedStyle = '\x1b[1;4m'
const theme = {
  borderColor: plain,
  selectList: { selectedPrefix: plain, selectedText: text => selectedStyle + text + '\x1b[0m', description: plain, scrollInfo: plain, noMatch: plain }
}

// Accept complete, absolute image filenames. Decode terminal shell quoting without evaluating it.
export function imageDrop(text) {
  if (/[\x00-\x1f\x7f]/u.test(text)) return null
  const words = []
  let word = '', quote = '', escaped = false
  for (const char of text.trim()) {
    if (escaped) { word += char; escaped = false }
    else if (char === '\\' && quote !== "'") escaped = true
    else if (quote) { if (char === quote) quote = ''; else word += char }
    else if (char === '"' || char === "'") quote = char
    else if (char === ' ') { if (word) words.push(word); word = '' }
    else word += char
  }
  if (quote || escaped) return null
  if (word) words.push(word)
  return words.length && words.every(value => isAbsolute(value) && /\.(png|jpe?g|webp|gif|heic|heif|bmp|tiff?)$/iu.test(value)) ? words : null
}

export function composer({ target, session, call, tui, quit }) {
  if (!target || target !== session) throw new Error('Session must match the explicit pane target')
  const editor = new Editor(tui, theme)
  const status = new Text('', 0, 0)
  let attachments = [], readingPaste = false, pending = 0, message = ''
  const queued = []
  const history = new Map()
  let originalDraft
  function render() {
    const chips = attachments.map(item => '[' + item.name + ']').join(' ')
    const state = pending ? `${pending} pending · Editing ready` : message
    status.setText([target, chips, state || 'Enter send · Shift+Enter newline · Ctrl+V paste'].filter(Boolean).join('  ').replace(/[\x00-\x1f\x7f-\x9f]/gu, ' '))
    tui.requestRender()
  }
  function report(text) { message = text; render() }
  const index = createSkillIndex({load: () => call('skills'), watch: watchSkillDirectory,
    fallback(refresh) {
      const timer = setInterval(refresh, 60000)
      timer.unref()
      return () => clearInterval(timer)
    },
    onError: error => report(error.message),
    onChange() {
      const {line, col} = editor.getCursor()
      if (skillToken(editor.getLines()[line], col)) editor.tryTriggerAutocomplete()
    }})
  editor.setAutocompleteProvider(skillProvider(index))
  void index.start()
  function remember(entry) {
    if (entry.target !== target || !entry.text) return
    history.set(entry.text.trim(), entry.attachments || [])
    editor.addToHistory(entry.text)
  }
  async function readPaste(action) {
    readingPaste = true
    try { await action() } catch (error) { report(error.message) }
    finally {
      readingPaste = false
      while (!readingPaste && queued.length) input(queued.shift())
    }
  }
  const delivery = createDelivery({
    send: entry => call('send', entry),
    onChange(state) { pending = state.pending; render() },
    onDelivered(entry, result) { remember(entry); report(result.warning || 'Sent') },
    onFailure({ error, entries }) {
      const restored = recoveryDraft(entries, { text: editor.getExpandedText(), attachments })
      attachments = restored.attachments
      editor.setText(restored.text)
      originalDraft = undefined
      report(`${error.message} · Draft restored; check recipient before retry.`)
    }
  })
  let exactDraft
  editor.onSubmit = submitted => {
    const text = exactDraft ?? submitted
    if (!text.trim() && !attachments.length) return
    const entry = { target, session, text, attachments }
    attachments = []
    originalDraft = undefined
    message = ''
    delivery.submit(entry)
  }
  function input(data) {
    // An image/text capture must finish before later input can submit its draft.
    // A delivery acknowledgment can arrive independently while composing.
    if (readingPaste) { queued.push(data); return }
    if (matchesKey(data, 'ctrl+c')) { index.close(); quit(); return }
    const bracketed = data.startsWith(beginPaste) && data.endsWith(endPaste)
    const pasteText = bracketed ? data.slice(beginPaste.length, -endPaste.length) : ''
    const files = bracketed && imageDrop(pasteText)
    if (files || matchesKey(data, 'ctrl+v')) {
      originalDraft = undefined
      void readPaste(async () => {
        try {
          const result = files ? await call('attach', { session, attachments: files }) : await call('paste')
          attachments = [...attachments, ...result.attachments]
          if (result.text) editor.insertTextAtCursor(result.text)
          report('')
        } catch (error) {
          if (files) editor.insertTextAtCursor(pasteText)
          throw error
        }
      })
      return
    }
    const enter = matchesKey(data, 'enter')
    const selecting = editor.isShowingAutocomplete()
    const browsing = !selecting && ['up', 'down', 'ctrl+p', 'ctrl+n'].some(key => matchesKey(data, key))
    const prior = editor.getExpandedText()
    exactDraft = enter ? prior : undefined
    editor.handleInput(enter && selecting ? '\t' : data)
    exactDraft = undefined
    const current = editor.getExpandedText()
    if (!selecting && current !== prior && !bracketed && !enter) {
      const { line, col } = editor.getCursor()
      const activeLine = editor.getLines()[line]
      const token = skillToken(activeLine, col)
      // The pinned Pi Editor excludes "/" from custom trigger characters. Use its
      // regular (non-Tab) request so a sole match still waits for selection.
      if (token && (line > 0 || activeLine.slice(0, col - token.length).trim())) editor.tryTriggerAutocomplete()
    }
    if (browsing && current !== prior) {
      originalDraft ??= { text: prior, attachments }
      attachments = current === originalDraft.text ? originalDraft.attachments : history.get(current) || []
    } else if (current !== prior && !enter) originalDraft = undefined
    render()
  }
  // Pi lays out and selects every row. Clip the native rendering in a short
  // pane while keeping its cursor and highlighted choice visible.
  let visibleRows = []
  const field = {
    get focused() { return editor.focused },
    set focused(value) { editor.focused = value },
    get capturesViewportInput() { return editor.capturesViewportInput },
    render(width) {
      const height = Math.max(1, tui.terminal.rows - Number(tui.terminal.rows >= 3))
      editor.setAutocompleteMaxVisible(Math.max(3, Math.min(5, height - 3)))
      const rows = editor.render(width)
      const cursor = Math.max(0, rows.findIndex(row => row.includes(CURSOR_MARKER)))
      const selected = editor.isShowingAutocomplete() ? rows.findIndex(row => row.startsWith(selectedStyle)) : -1
      const start = Math.max(0, cursor - height + 1)
      const indices = rows.map((_, i) => i)
      visibleRows = indices.slice(start, start + height)
      if (height > 1 && selected >= start + height) {
        const draftRows = Math.min(cursor + 1, Math.max(1, height - 2))
        const menuRows = height - draftRows
        visibleRows = [
          ...indices.slice(cursor - draftRows + 1, cursor + 1),
          ...indices.slice(selected - menuRows + 1, selected + 1)
        ]
      }
      return visibleRows.map(row => rows[row])
    },
    invalidate: () => editor.invalidate(),
    handleMouse: event => visibleRows[event.y] === undefined ? undefined :
      editor.handleMouse({ ...event, y: visibleRows[event.y] }),
    handleInput: input
  }
  tui.setLayoutRoot(new VStack([
    { component: field, basis: 0, grow: 1, minSize: 1 },
    { component: status, basis: 1, minSize: 1, maxSize: 1, visible: viewport => viewport.height >= 3 }
  ]))
  tui.setFocus(field)
  render()
  return { editor, input, close: () => index.close(), async loadHistory() {
    try { for (const entry of (await call('history')).history) remember(entry) }
    catch (error) { report(error.message) }
  } }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { target: { type: 'string' }, session: { type: 'string' }, backend: { type: 'string' } } })
  if (!values.backend || !isAbsolute(values.backend)) throw new Error('An absolute --backend is required')
  const tui = new TuiAltScreen(new ProcessTerminal(), false, undefined, { copyOnSelect: false })
  const quit = () => { app.close(); tui.stop(); process.exit(0) }
  const app = composer({ ...values, call: backendCall(values.backend, values.session), tui, quit })
  process.once('SIGTERM', quit)
  process.once('SIGHUP', quit)
  tui.start()
  await app.loadHistory()
}
