import assert from 'node:assert/strict'
import test from 'node:test'
import { createSkillIndex } from '../../mods/skill-index.js'
import { composer, imageDrop, skillProvider } from './composer.mjs'

const tick = () => new Promise(resolve => setImmediate(resolve))
const paste = text => '\x1b[200~' + text + '\x1b[201~'
function fixture(handler, {skills = false} = {}) {
  const calls = []
  const tui = { terminal: { columns: 80, rows: 10 }, requestRender() {}, setLayoutRoot(root) { this.root = root }, setFocus(field) { field.focused = true; this.field = field } }
  const app = composer({ target: 't7', session: 't7', tui, quit() {}, call: async (cmd, data) => {
    if (cmd === 'skills' && !skills) return { skills: [] }
    calls.push([cmd, data])
    return handler(cmd, data)
  } })
  return { ...app, calls, tui }
}

test('image-only drop decodes shell quoting without executing it', () => {
  assert.deepEqual(imageDrop("'/tmp/my cat.png' /tmp/cat\\ pic.JPG "), ['/tmp/my cat.png', '/tmp/cat pic.JPG'])
  for (const value of ['use /tmp/x.png', '/tmp/a.txt', '/tmp/x.png\n/other.png', "'/tmp/x.png", 'cat.png']) assert.equal(imageDrop(value), null)
})

test('native editor retains multiline draft and attachments on delivery failure, then sends exactly to pinned pane', async () => {
  const attachment = { name: 'x.png', path: '/private/tmp/managed/x.png' }
  let attempt = 0
  const { editor, input, calls } = fixture(cmd => {
    if (cmd === 'paste') return { attachments: [attachment] }
    if (cmd === 'send' && ++attempt === 1) throw Error('offline')
    return { sent: true }
  })
  input(paste(' first'))
  input('\x1b[13;2~')
  input(paste('second '))
  input('\x16')
  await tick()
  assert.deepEqual(calls.map(([cmd]) => cmd), ['paste'])
  input('\r')
  await tick()
  assert.equal(editor.getExpandedText(), ' first\nsecond ')
  input('\r')
  await tick()
  const expected = { session: 't7', target: 't7', text: ' first\nsecond ', attachments: [attachment] }
  assert.deepEqual(calls.slice(1), [['send', expected], ['send', expected]])
  assert.equal(editor.getText(), '')
})

test('bracketed text and failed file drops remain editable and never send', async () => {
  const { editor, input, calls } = fixture(() => { throw Error('file missing') })
  input(paste('notes\n/tmp/a.png'))
  input(paste("'/tmp/a b.png'"))
  await tick()
  assert.deepEqual(calls, [['attach', { session: 't7', attachments: ['/tmp/a b.png'] }]])
  assert.equal(editor.getExpandedText(), "notes\n/tmp/a.png'/tmp/a b.png'")
})

test('Pi completion reads warmed data without starting another discovery', async () => {
  let calls = 0
  const index = createSkillIndex({load: async () => { calls++; return {skills:[{name:'demo:ship', description:'Ship it'}]} }})
  await index.start()
  const provider = skillProvider(index)
  const options = {signal: new AbortController().signal}
  for (const prefix of ['/', '/s', '/sh']) {
    assert.deepEqual(provider.getSuggestions([prefix],0,prefix.length,options).items,
      [{label:'demo:ship',value:'demo:ship',description:'Ship it'}])
  }
  assert.equal(calls,1)
})

test('Enter selects an open Pi menu, then a separate Enter sends', async () => {
  const { editor, input, calls } = fixture(cmd => cmd === 'skills' ? { skills: [{ name: 'demo:ship', description: 'Ship' }] } : { sent: true }, {skills:true})
  input('/')
  for (let i = 0; i < 100 && !editor.isShowingAutocomplete(); i++) await new Promise(r => setTimeout(r, 5))
  assert.equal(editor.isShowingAutocomplete(), true)
  input('\r')
  assert.equal(editor.getText(), '/demo:ship ')
  assert.ok(calls.every(([cmd]) => cmd === 'skills'))
  input('\r')
  await tick()
  assert.equal(calls.at(-1)[0], 'send')
})

test('Pi history recalls the pinned session’s text and attachment together', async () => {
  const attachment = { name: 'image.png', path: '/managed/image.png' }
  const { input, editor, loadHistory, calls } = fixture(cmd => cmd === 'history'
    ? { history: [{ target: 't7', text: ' caption ', attachments: [attachment] }, { target: 't9', text: 'other pane' }] }
    : { sent: true })
  await loadHistory()
  input('\x1b[A')
  assert.equal(editor.getText(), 'caption')
  input('\r')
  await tick()
  assert.deepEqual(calls.at(-1)[1].attachments, [attachment])
})

test('slash results rank exact name and description words before fuzzy matches', async () => {
  const skills = [
    { name: 'diagram', description: 'Perform a full review' }, { name: 'demo:fulfillment' },
    { name: 'demo:ship-full' }, { name: 'demo:work-full' }, { name: 'demo:ship-verify' }
  ]
  const index = createSkillIndex({load: async () => ({skills})})
  await index.start()
  const provider = skillProvider(index)
  const suggest = async query => (await provider.getSuggestions(['please /' + query], 0, 8 + query.length,
    { signal: new AbortController().signal })).items.map(item => item.value)
  const full = await suggest('full')
  assert.deepEqual(new Set(full.slice(0, 2)), new Set(['demo:ship-full', 'demo:work-full']))
  assert.equal(full[2], 'diagram')
  assert.equal(full[3], 'demo:fulfillment')
  assert.deepEqual(await suggest('verify'), ['demo:ship-verify'])
  assert.deepEqual(await suggest('prfrm'), ['diagram'])
})

test('token completion preserves other lines, earlier text and later text when editing inside a token', async () => {
  let discovers = 0
  const index = createSkillIndex({load: async () => { discovers++; return {skills:[{name:'demo:ship-verify'}]} }})
  await index.start()
  const provider = skillProvider(index)
  const lines = ['first line', '  /demo:one then /verXX and keep this', 'last line']
  const col = lines[1].indexOf('XX')
  const options = { signal: new AbortController().signal }
  const found = await provider.getSuggestions(lines, 1, col, options)
  const applied = provider.applyCompletion(lines, 1, col, found.items[0], found.prefix)
  assert.deepEqual(applied.lines, ['first line', '  /demo:one then /demo:ship-verify and keep this', 'last line'])
  assert.equal(applied.cursorCol, applied.lines[1].indexOf('and'))
  const url = 'keep https://example.com/verify'
  await provider.getSuggestions([url], 0, url.length, options)
  assert.equal(discovers, 1)
})

test('native Pi editor opens and chains two mid-message completions without submitting', async () => {
  const { editor, input, calls } = fixture(() => ({ skills: [{ name: 'demo:work-full' }, { name: 'demo:ship-verify' }] }), {skills:true})
  input(paste('first line\nplease '))
  for (const token of ['/full', '/verify']) {
    for (const char of token) input(char)
    for (let i = 0; i < 100 && !editor.isShowingAutocomplete(); i++) await new Promise(r => setTimeout(r, 5))
    assert.equal(editor.isShowingAutocomplete(), true)
    input('\r')
  }
  assert.equal(editor.getExpandedText(), 'first line\nplease /demo:work-full /demo:ship-verify ')
  assert.ok(calls.every(([cmd]) => cmd === 'skills'))
})

test('typing and a second explicit Enter work while the recipient acknowledgement is pending', async () => {
  const acknowledgements = []
  const { input, editor, calls } = fixture(() => new Promise(resolve => acknowledgements.push(resolve)))
  input(paste('first'))
  input('\r')
  input('\r')
  input(paste('second'))
  assert.equal(editor.getText(), 'second')
  input('\r')
  input(paste('third draft'))
  await tick()
  assert.deepEqual(calls.map(([, data]) => data.text), ['first'])
  acknowledgements.shift()({ sent: true })
  await tick()
  assert.deepEqual(calls.map(([, data]) => data.text), ['first', 'second'])
  acknowledgements.shift()({ sent: true })
  await tick()
  assert.equal(editor.getText(), 'third draft')
})

test('failed delivery restores its draft, queued follow-up and current edits without sending again', async () => {
  let rejectFirst
  const attachment = { name: 'image.png', path: '/managed/image.png' }
  const { input, editor, calls } = fixture(cmd => cmd === 'paste'
    ? { attachments: [attachment] }
    : new Promise((_, reject) => { rejectFirst = reject }))
  input(paste('first'))
  input('\x16')
  await tick()
  input('\r')
  input(paste('second'))
  input('\r')
  input(paste('third'))
  await tick()
  rejectFirst(new Error('Unconfirmed'))
  await tick()
  assert.equal(editor.getExpandedText(), 'first\nsecond\nthird')
  assert.deepEqual(calls.map(([cmd]) => cmd), ['paste', 'send'])
  input('\r')
  await tick()
  assert.deepEqual(calls.at(-1)[1].attachments, [attachment])
})

test('native editor cursor and selected choice both remain visible in a short multiline pane', async () => {
  const { tui, input, editor } = fixture(() => ({ skills: Array.from({ length: 10 }, (_, i) => ({ name: 'full-' + i })) }), {skills:true})
  tui.terminal.rows = 4
  tui.terminal.columns = 30
  input(paste('one\ntwo\nthree '))
  for (const ch of '/full') input(ch)
  for (let i = 0; i < 100 && !editor.isShowingAutocomplete(); i++) await new Promise(r => setTimeout(r, 5))
  assert.equal(editor.isShowingAutocomplete(), true)
  for (let i = 0; i < 4; i++) input('\x1b[B')
  const rows = tui.field.render(tui.terminal.columns)
  assert.ok(rows.length <= 3)
  assert.ok(rows.some(row => row.includes('three /full')))
  assert.ok(rows.some(row => row.includes('→ full-4')))
})
