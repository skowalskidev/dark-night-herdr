// Shared completion adapter for the Pi and AppKit editors.
import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { CombinedAutocompleteProvider, fuzzyMatch } from '@earendil-works/pi-tui'

export function backendCall(backend, session) {
  return (command, payload, signal) => new Promise((resolve, reject) => {
    const args = [backend, command]
    if (payload) args.push('--input-json')
    else if (command !== 'skills' && command !== 'target') args.push('--session', session)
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

// Pi identifies command names at the start of a message. Give its provider just the
// active token, then translate its replacement back into the original line.
export function skillToken(line, col) {
  return line.slice(0, col).match(/(?:^|\s)(\/[\p{L}\p{N}_.:-]*)$/u)?.[1]
}

function tokenSuffix(line, col) {
  return line.slice(col).match(/^[\p{L}\p{N}_.:-]*/u)[0]
}

function rankSkills(items, query) {
  if (!query) return items
  const needle = query.toLowerCase()
  const ranked = []
  for (const item of items) {
    const nameWords = item.value.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []
    const descriptionWords = (item.description || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []
    const words = [...nameWords, ...descriptionWords]
    const exactName = item.value.toLowerCase() === needle || nameWords.includes(needle)
    const exactDescription = descriptionWords.includes(needle)
    const scores = [item.value, ...words].map(word => fuzzyMatch(needle, word)).filter(hit => hit.matches)
    if (scores.length) ranked.push({ item, exactName, exactDescription, score: Math.min(...scores.map(hit => hit.score)) })
  }
  ranked.sort((a, b) => Number(b.exactName) - Number(a.exactName) ||
    Number(b.exactDescription) - Number(a.exactDescription) || a.score - b.score)
  return ranked.map(hit => hit.item)
}

export function skillProvider(call, report) {
  const base = new CombinedAutocompleteProvider([], process.cwd())
  let generation = 0
  return {
    applyCompletion(lines, row, col, item, prefix) {
      if (!prefix || prefix !== skillToken(lines[row], col)) return base.applyCompletion(lines, row, col, item, prefix)
      const before = lines[row].slice(0, col - prefix.length)
      const after = lines[row].slice(col + tokenSuffix(lines[row], col).length)
      const completed = base.applyCompletion([prefix], 0, prefix.length, item, prefix)
      // Use an existing separator once. Preserve all remaining text and indentation.
      const insert = completed.lines[0]
      const suffix = after.startsWith(' ') ? after.slice(1) : after
      const next = [...lines]
      next[row] = before + insert + suffix
      return { lines: next, cursorLine: row, cursorCol: before.length + completed.cursorCol }
    },
    shouldTriggerFileCompletion: base.shouldTriggerFileCompletion.bind(base),
    async getSuggestions(lines, row, col, options) {
      const request = ++generation
      const prefix = skillToken(lines[row], col)
      if (!prefix) return base.getSuggestions(lines, row, col, options)
      try {
        const { skills } = await call('skills', undefined, options.signal)
        if (request !== generation || options.signal.aborted) return null
        const provider = new CombinedAutocompleteProvider(skills, process.cwd())
        const all = await provider.getSuggestions(['/'], 0, 1, { ...options, force: false })
        const items = rankSkills(all?.items || [], prefix.slice(1))
        return items.length && request === generation && !options.signal.aborted ? { prefix, items } : null
      } catch (error) {
        if (request === generation && !options.signal.aborted) report(error.message)
        return null
      }
    }
  }
}

export async function completeDraft(action, { text, cursor, item }, provider) {
  if (!['complete', 'apply'].includes(action) || typeof text !== 'string' ||
      !Number.isInteger(cursor) || cursor < 0 || cursor > text.length) throw Error('Invalid completion request')
  const lines = text.split('\n')
  const start = cursor > 0 ? text.lastIndexOf('\n', cursor - 1) + 1 : 0
  const row = text.slice(0, start).split('\n').length - 1
  const col = cursor - start
  const prefix = skillToken(lines[row], col)
  if (action === 'apply') {
    if (!prefix || !item || typeof item.value !== 'string' || !/^[\p{L}\p{N}_.:-]+$/u.test(item.value)) {
      throw Error('Choose a skill for the current slash token')
    }
    const applied = provider.applyCompletion(lines, row, col, item, prefix)
    return { text: applied.lines.join('\n'), cursor: start + applied.cursorCol }
  }
  const options = { signal: new AbortController().signal }
  const result = prefix && await provider.getSuggestions(lines, row, col, options)
  if (!result) return { items: [], prefix: '', range: { location: cursor, length: 0 } }
  return { items: result.items, prefix, range: { location: cursor - prefix.length,
    length: prefix.length + tokenSuffix(lines[row], col).length } }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { backend: { type: 'string' } } })
    if (positionals.length !== 1 || !values.backend || !isAbsolute(values.backend)) throw Error('An absolute --backend is required')
    process.stdin.setEncoding('utf8')
    let input = ''
    for await (const chunk of process.stdin) input += chunk
    const provider = skillProvider(backendCall(values.backend), message => { throw Error(message) })
    const result = await completeDraft(positionals[0], JSON.parse(input), provider)
    console.log(JSON.stringify(result))
  } catch {
    console.log(JSON.stringify({ error: 'Could not complete the current slash token.' }))
    process.exitCode = 1
  }
}
