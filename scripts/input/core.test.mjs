import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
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
