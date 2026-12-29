// The inline field queries this cached skill snapshot in-process.
//
// Matching is token based, like VS Code's command palette (matchesWords splits on
// whitespace, '-', '/', ':' ...), fzf (space-separated terms in any order) and
// Alfred's "any order" word matching: the query and each skill name are split on
// spaces, dashes, colons, slashes, dots and underscores, and each query token must
// prefix or substring match some name token, in any order. "/full ship",
// "/ship full", "/full-ship" and "/sk:ship full" all find sk:ship-full-...

const WORD = '[\\p{L}\\p{N}_.:-]'
// The slash token plus up to five following words on the same line, ending at the
// cursor on a word character: a trailing space closes the menu, as before.
const TOKEN = new RegExp(`(?:^|\\s)(\\/${WORD}*(?:[ \\t]+${WORD}+){0,5})$`, 'u')
const SPLIT = /[\s\-_:/.]+/u
const MAX_WORDS = 6

export const tokens = value => String(value || '').toLowerCase().split(SPLIT).filter(Boolean)

export function skillToken(line, col) {
  return line.slice(0, col).match(TOKEN)?.[1]
}

function span(text, cursor) {
  if (typeof text !== 'string' || !Number.isInteger(cursor) || cursor < 0 || cursor > text.length) return null
  const prefix = skillToken(text, cursor)
  if (!prefix) return null
  const suffix = text.slice(cursor).match(new RegExp(`^${WORD}*`, 'u'))[0]
  return { prefix, range: { location: cursor - prefix.length, length: prefix.length + suffix.length } }
}

// 3 = equal, 2 = prefix, 1 = substring, 0 = none.
function kind(word, needle) {
  if (word === needle) return 3
  if (word.startsWith(needle)) return 2
  return word.includes(needle) ? 1 : 0
}

// Each query token takes its best name token, preferring one no earlier query
// token used, so "ship ship" does not count one word twice.
export function scoreTokens(nameTokens, query, { prefixOnly = false } = {}) {
  const used = new Set(), positions = []
  let matched = 0, prefixes = 0, exact = 0
  for (const needle of query) {
    let best = 0, at = -1
    for (let j = 0; j < nameTokens.length; j++) {
      const k = kind(nameTokens[j], needle) - (used.has(j) ? 0.5 : 0)
      if (k > best) { best = k; at = j }
    }
    if (at < 0 || (prefixOnly && best < 2)) { positions.push(-1); continue }
    used.add(at); positions.push(at); matched++
    if (best >= 2) prefixes++
    if (best >= 3) exact++
  }
  let contiguous = 0
  for (let i = 1; i < positions.length; i++) if (positions[i - 1] >= 0 && positions[i] === positions[i - 1] + 1) contiguous++
  return { matched, prefixes, exact, contiguous }
}

function subsequence(text, needle) {
  let at = -1
  for (const char of needle) { at = text.indexOf(char, at + 1); if (at < 0) return false }
  return true
}

function build(skills) {
  const entries = skills.map(({ name, description }) => ({
    item: { value: name, label: name, ...(description && { description }) },
    name: name.toLowerCase(), compact: tokens(name).join(''), words: tokens(name), descriptionWords: tokens(description)
  }))
  const all = entries.map(entry => entry.item)
  const names = new Set(entries.map(entry => entry.name))
  const cache = new Map()
  return raw => {
    const needle = raw.toLowerCase()
    if (!needle.trim()) return all
    if (cache.has(needle)) return cache.get(needle)
    const query = tokens(needle).slice(0, MAX_WORDS * 2)
    const spaced = /\s/u.test(needle.trim())
    // "/verify the result" after an exact skill name is a sentence, not a search:
    // only names that start-match every word still show.
    const strict = spaced && names.has(needle.trim().split(/\s+/u)[0])
    const need = strict ? query.length : Math.max(1, query.length - 1)
    const phrase = query.join('')
    const ranked = []
    for (const entry of entries) {
      const score = scoreTokens(entry.words, query, { prefixOnly: strict })
      let description = 0
      if (!spaced && query.length === 1 && !score.matched)
        description = entry.descriptionWords.some(word => word.startsWith(query[0])) ? 1 : 0
      if (score.matched < need && !description) continue
      ranked.push({ entry, ...score, description, exactName: entry.name === needle.trim() || entry.compact === phrase,
        phrase: entry.compact.includes(phrase) })
    }
    if (!ranked.length && query.length === 1 && query[0].length > 1) {
      for (const entry of entries) if (subsequence(entry.compact, query[0]))
        ranked.push({ entry, matched: 0, prefixes: 0, exact: 0, contiguous: 0, description: 0, exactName: false, phrase: false })
    }
    ranked.sort((a, b) => Number(b.exactName) - Number(a.exactName) || b.matched - a.matched ||
      b.description - a.description || b.prefixes - a.prefixes || b.exact - a.exact ||
      Number(b.phrase) - Number(a.phrase) || b.contiguous - a.contiguous ||
      a.entry.name.length - b.entry.name.length || (a.entry.name < b.entry.name ? -1 : 1))
    const items = ranked.map(hit => hit.entry.item)
    if (cache.size >= 32) cache.delete(cache.keys().next().value)
    cache.set(needle, items)
    return items
  }
}

export function createSkillIndex({load, watch, fallback, onChange = () => {}, onError = () => {}}) {
  let query = build([]), closed = false, started = false, revision = 0, running
  const watchers = new Map()
  let cancelFallback
  function needFallback(needed) {
    if (needed && !cancelFallback && fallback) cancelFallback = fallback(refresh)
    else if (!needed && cancelFallback) { cancelFallback(); cancelFallback = undefined }
  }

  async function rebuild() {
    do {
      const version = revision
      try {
        const { skills, watchPaths = [], missingWatchPaths = [] } = await load()
        if (closed) return
        if (version !== revision) continue
        const next = build(skills)
        const wanted = new Set(watchPaths)
        for (const [path, cancel] of watchers) {
          if (!wanted.has(path)) { cancel(); watchers.delete(path) }
        }
        let watchFailed = false
        for (const path of wanted) {
          if (watch && !watchers.has(path)) {
            try { watchers.set(path, watch(path, refresh)) }
            catch (error) { watchFailed = true; onError(error) }
          }
        }
        needFallback(watchFailed || missingWatchPaths.length > 0)
        query = next
        onChange()
      } catch (error) {
        if (!closed && version === revision) { needFallback(true); onError(error) }
      }
      if (version === revision) return
    } while (!closed)
  }

  function refresh({ join = false } = {}) {
    if (closed) return Promise.resolve()
    if (join && running) return running
    revision++
    if (!running) running = rebuild().finally(() => { running = undefined })
    return running
  }
  return {
    start() {
      if (started) return running || Promise.resolve()
      started = true
      return refresh()
    },
    refresh,
    complete(text, cursor) {
      const token = span(text, cursor)
      const items = token ? query(token.prefix.slice(1)) : []
      return items.length ? { items, ...token } : { items, prefix: '', range: { location: cursor, length: 0 } }
    },
    apply(text, cursor, item) {
      const token = span(text, cursor)
      if (!token || typeof item?.value !== 'string' || !/^[\p{L}\p{N}_.:-]+$/u.test(item.value)) throw Error('Choose a skill for the current slash token')
      const { location, length } = token.range
      const end = location + length
      const replacement = '/' + item.value + ' '
      return { text: text.slice(0, location) + replacement + text.slice(end + Number(text[end] === ' ')),
        cursor: location + replacement.length }
    },
    close() {
      closed = true
      needFallback(false)
      for (const cancel of watchers.values()) cancel()
      watchers.clear()
    }
  }
}
