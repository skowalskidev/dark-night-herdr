import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync, existsSync, symlinkSync, truncateSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

test('native JSON commands share Pi skill discovery and replacement using UTF-16 offsets', t => {
  const home = mkdtempSync(join(tmpdir(), 'composer-core-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const skill = join(home, '.agents/skills/one')
  mkdirSync(skill, { recursive: true })
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: verify\ndescription: Inspect a fixture\n---\n')
  function run(action, input) {
    const cli = fileURLToPath(new URL('./core.mjs', import.meta.url))
    const backend = fileURLToPath(new URL('./backend.py', import.meta.url))
    const child = spawnSync(process.execPath, [cli, action, '--backend', backend], {
      env: { ...process.env, HOME: home }, input: JSON.stringify(input), encoding: 'utf8'
    })
    assert.equal(child.status, 0, child.stdout)
    return JSON.parse(child.stdout)
  }
  const text = '🐈\nPlease 🦊 /verXX then send.'
  const cursor = text.indexOf('XX')
  const result = run('complete', { text, cursor })
  assert.deepEqual(result, { items: [{ value: 'verify', label: 'verify', description: 'Inspect a fixture' }],
    prefix: '/ver', range: { location: cursor - 4, length: 6 } })
  const applied = run('apply', { text, cursor, item: result.items[0] })
  assert.equal(applied.text, '🐈\nPlease 🦊 /verify then send.')
  assert.equal(applied.cursor, applied.text.indexOf('then'))
  assert.deepEqual(run('complete', { text: 'https://sample', cursor: 14 }),
    { items: [], prefix: '', range: { location: 14, length: 0 } })
})

test('private GUI requests are consumed once, use pinned sessions and share completion', t => {
  const home = mkdtempSync(join(tmpdir(), 'composer-request-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const cli = fileURLToPath(new URL('./core.mjs', import.meta.url))
  const backend = fileURLToPath(new URL('./backend.py', import.meta.url))
  const env = { ...process.env, HOME: home, XDG_STATE_HOME: join(home, 'state') }
  const created = spawnSync('python3', [backend, 'request-folder'], { env, encoding: 'utf8' })
  assert.equal(created.status, 0)
  const folder = JSON.parse(created.stdout).destination
  const file = join(folder, '1.json')
  function dispatch(path = file, status = 0) {
    const child = spawnSync(process.execPath, [cli, 'request', '--backend', backend, '--request-file', path],
      { env, encoding: 'utf8' })
    assert.equal(child.status, status, child.stdout)
    return JSON.parse(child.stdout)
  }
  function send(action, payload, status = 0) {
    writeFileSync(file, JSON.stringify({ action, session: 't3', payload }), { mode: 0o644 })
    const result = dispatch(file, status)
    assert.equal(existsSync(file), false)
    return result
  }
  assert.deepEqual(send('history'), { history: [] })
  assert.ok(dispatch(file, 1).error)
  assert.match(send('capture-folder').destination, /\/t3\//u)
  assert.match(send('send', { target: 't4', text: 'secret' }, 1).error, /terminal changed/u)
  assert.match(send('attach', { session: 't4', attachments: [] }, 1).error, /terminal changed/u)
  assert.ok(send('unrecognized', {}, 1).error)
  const skill = join(home, '.agents/skills/tile')
  mkdirSync(skill, { recursive: true })
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: tile\n---\n')
  const draft = { text: 'please /ti', cursor: 10 }
  const { items } = send('complete', draft)
  assert.equal(items[0].value, 'tile')
  assert.deepEqual(send('apply', { ...draft, item: items[0] }), { text: 'please /tile ', cursor: 13 })

  const outside = join(home, 'unrelated.json')
  writeFileSync(outside, '{"action":"history","session":"t3"}')
  assert.ok(dispatch(outside, 1).error)
  symlinkSync(outside, file)
  assert.ok(dispatch(file, 1).error)
  assert.ok(existsSync(outside))
  rmSync(file)
  writeFileSync(file, '')
  chmodSync(folder, 0o755)
  assert.ok(dispatch(file, 1).error)
  assert.ok(existsSync(file))
  chmodSync(folder, 0o700)
  truncateSync(file, 4 * 1024 * 1024 + 1)
  assert.ok(dispatch(file, 1).error)
  assert.equal(existsSync(file), false)
})
