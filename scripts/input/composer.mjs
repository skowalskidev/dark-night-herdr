// Pi Editor and CombinedAutocompleteProvider, @earendil-works/pi-tui 1.8.0, MIT.
// Upstream repository: 125,429 stars when researched on 2026-12-03.
// https://github.com/earendil-works/pi/tree/main/packages/tui
import { backendCall, skillProvider, skillToken } from './core.mjs'
export { backendCall, skillProvider } from './core.mjs'
import { isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { Editor, matchesKey, ProcessTerminal, Text, TuiMainScreen } from '@earendil-works/pi-tui'

const beginPaste = '\x1b[200~'
const endPaste = '\x1b[201~'
const plain = text => text
const theme = {
  borderColor: plain,
  selectList: { selectedPrefix: plain, selectedText: plain, description: plain, scrollInfo: plain, noMatch: plain }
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
  let attachments = [], busy = false, message = ''
  const queued = []
  const history = new Map()
  let originalDraft
  function render() {
    const chips = attachments.map(item => '[' + item.name + ']').join(' ')
    status.setText([target, chips, message || 'Enter send · Shift+Enter newline · Ctrl+V paste'].filter(Boolean).join('  ').replace(/[\x00-\x1f\x7f-\x9f]/gu, ' '))
    tui.requestRender()
  }
  function report(text) { message = text; render() }
  editor.setAutocompleteProvider(skillProvider(call, report))
  function remember(entry) {
    if (entry.target !== target || !entry.text) return
    history.set(entry.text.trim(), entry.attachments || [])
    editor.addToHistory(entry.text)
  }
  async function run(action) {
    busy = true
    try { await action() } catch (error) { report(error.message) }
    finally {
      busy = false
      while (!busy && queued.length) input(queued.shift())
    }
  }
  let exactDraft
  editor.onSubmit = submitted => {
    const text = exactDraft ?? submitted
    if (!text.trim() && !attachments.length) return
    const entry = { target, session, text, attachments }
    originalDraft = undefined
    void run(async () => {
      try {
        report('Sending…')
        if (!(await call('send', entry)).sent) throw new Error('Send was not confirmed')
        remember(entry)
        attachments = []
        report('Sent')
      } catch (error) {
        editor.setText(text)
        throw error
      }
    })
  }
  function input(data) {
    if (busy) {
      // Discard repeat Enter while a send is in flight.
      if (!(message === 'Sending…' && matchesKey(data, 'enter'))) queued.push(data)
      return
    }
    if (matchesKey(data, 'ctrl+c')) { quit(); return }
    const bracketed = data.startsWith(beginPaste) && data.endsWith(endPaste)
    const pasteText = bracketed ? data.slice(beginPaste.length, -endPaste.length) : ''
    const files = bracketed && imageDrop(pasteText)
    if (files || matchesKey(data, 'ctrl+v')) {
      originalDraft = undefined
      void run(async () => {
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
  const field = {
    get focused() { return editor.focused },
    set focused(value) { editor.focused = value },
    render: width => editor.render(width),
    invalidate: () => editor.invalidate(),
    handleMouse: event => editor.handleMouse(event),
    handleInput: input
  }
  tui.addChild(field)
  tui.addChild(status)
  tui.setFocus(field)
  render()
  return { editor, input, async loadHistory() {
    try { for (const entry of (await call('history')).history) remember(entry) }
    catch (error) { report(error.message) }
  } }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { target: { type: 'string' }, session: { type: 'string' }, backend: { type: 'string' } } })
  if (!values.backend || !isAbsolute(values.backend)) throw new Error('An absolute --backend is required')
  const tui = new TuiMainScreen(new ProcessTerminal())
  const quit = () => { tui.stop(); process.exit(0) }
  const app = composer({ ...values, call: backendCall(values.backend, values.session), tui, quit })
  process.once('SIGTERM', quit)
  process.once('SIGHUP', quit)
  tui.start()
  await app.loadHistory()
}
