// Shared completion adapter for the Pi and GPUI editors.
import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { lstat, open, realpath, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, basename, join, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { CombinedAutocompleteProvider } from '@earendil-works/pi-tui'

import { createSkillIndex, skillToken } from '../../mods/skill-index.js'
export { skillToken }

export function backendCall(backend, session) {
  return (command, payload, signal) => new Promise((resolve, reject) => {
    const args = [backend, command]
    if (payload) args.push('--input-json')
    else if (command !== 'skills' && command !== 'target' && command !== 'appearance') args.push('--session', session)
    const child = execFile('python3', args, { signal, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
      let result
      try { result = JSON.parse(stdout) } catch { /* A startup failure may have no JSON. */ }
      if (error || !result || result.error) reject(new Error(result?.error || error?.message || 'Invalid backend response'))
      else resolve(result)
    })
    child.stdin.on('error', reject)
    child.stdin.end(payload ? JSON.stringify(payload) : undefined)
  })
}

// Pi still owns file, argument and ordinary editor completions. Slash skills
// use the same synchronous snapshot and replacement spans as the native field.
export function skillProvider(index) {
  const base = new CombinedAutocompleteProvider([], process.cwd())
  return {
    shouldTriggerFileCompletion: base.shouldTriggerFileCompletion.bind(base),
    getSuggestions(lines, row, col, options) {
      if (!skillToken(lines[row], col)) return base.getSuggestions(lines, row, col, options)
      const result = index.complete(lines[row], col)
      return result.items.length ? result : null
    },
    applyCompletion(lines, row, col, item, prefix) {
      if (prefix !== skillToken(lines[row], col)) return base.applyCompletion(lines, row, col, item, prefix)
      const applied = index.apply(lines[row], col, item)
      const next = [...lines]
      next[row] = applied.text
      return {lines: next, cursorLine: row, cursorCol: applied.cursor}
    }
  }
}

// Compatibility for one-shot CLI callers. Neither editor uses this route for keystrokes.
async function completeDraft(action, payload, backend) {
  const index = createSkillIndex({load: () => backendCall(backend)('skills'), onError: error => { throw error }})
  if (action === 'apply') return index.apply(payload.text, payload.cursor, payload.item)
  if (action !== 'complete') throw Error('Invalid completion request.')
  await index.start()
  return index.complete(payload.text, payload.cursor)
}

const maximumRequestBytes = 4 * 1024 * 1024

async function readRequest(file) {
  if (!file || !isAbsolute(file)) throw Error('Missing request file.')
  const state = process.env.XDG_STATE_HOME
  const root = await realpath(join(state && isAbsolute(state) ? state : join(homedir(), '.local/state'),
    'dark-night-herdr/input/requests'))
  const dir = dirname(file)
  const parent = await lstat(dir)
  if (!parent.isDirectory() || parent.uid !== process.getuid() || (parent.mode & 0o777) !== 0o700 ||
      dirname(await realpath(dir)) !== root || !basename(dir).startsWith('view-')) throw Error('Invalid request directory.')

  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1) throw Error('Invalid request file.')
    await handle.chmod(0o600)
    // Claim this one-shot request before dispatch. A concurrent reader loses at unlink.
    await unlink(file)
    if (!stat.size || stat.size > maximumRequestBytes) throw Error('Invalid request size.')
    const buffer = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) throw Error('Incomplete request.')
      offset += bytesRead
    }
    if ((await handle.stat()).size !== buffer.length) throw Error('Request size changed.')
    return JSON.parse(buffer.toString('utf8'))
  } finally { await handle.close() }
}

async function dispatchRequest(backend, { action, session, payload }) {
  if (action === 'skills' || action === 'appearance') return backendCall(backend)(action)
  if (typeof session !== 'string' || !/^(?:[A-Za-z0-9][\w.-]*\/)?t[0-9a-z]+$/u.test(session)) {
    throw Error('Select an explicit terminal address.')
  }
  const call = backendCall(backend, session)
  if (action === 'complete' || action === 'apply') return completeDraft(action, payload, backend)
  if (action === 'send' || action === 'attach' || action === 'preview') {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
        (payload.session !== undefined && payload.session !== session) ||
        (action === 'send' && payload.target !== session)) throw Error('The selected terminal changed.')
    return call(action, { ...payload, session })
  }
  if (['history', 'paste', 'capture-folder'].includes(action)) return call(action)
  throw Error('Unsupported composer request.')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let failure = 'Could not complete the current slash token.'
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: {
      backend: { type: 'string' }, 'request-file': { type: 'string' }
    } })
    if (positionals.length !== 1 || !values.backend || !isAbsolute(values.backend)) throw Error('An absolute --backend is required')
    let result
    if (positionals[0] === 'request') {
      failure = 'Invalid or unavailable composer request file.'
      const request = await readRequest(values['request-file'])
      try { result = await dispatchRequest(values.backend, request) } catch (error) {
        // Backend validation messages include recovery instructions for partly delivered sends.
        failure = error.message
        throw error
      }
    } else {
      process.stdin.setEncoding('utf8')
      let input = ''
      for await (const chunk of process.stdin) input += chunk
      result = await completeDraft(positionals[0], JSON.parse(input), values.backend)
    }
    console.log(JSON.stringify(result))
  } catch {
    console.log(JSON.stringify({ error: failure }))
    process.exitCode = 1
  }
}
