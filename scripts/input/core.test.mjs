import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync, existsSync, symlinkSync, truncateSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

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
  assert.match(send('release', { session: 't4', delivery: 'fixture-delivery' }, 1).error, /terminal changed/u)
  assert.deepEqual(send('release', { delivery: 'fixture-delivery' }), { released: false })
  assert.match(send('release', { delivery: '../t4' }, 1).error, /identifier/u)
  assert.ok(send('unrecognized', {}, 1).error)
  const skill = join(home, '.agents/skills/tile')
  mkdirSync(skill, { recursive: true })
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: tile\n---\n')
  const { skills } = send('skills')
  assert.equal(skills[0].name, 'tile')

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
