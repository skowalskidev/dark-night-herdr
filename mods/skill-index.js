// Both editors query this snapshot in-process. The pinned Pi matcher is installed unchanged.
import { fuzzyMatch } from './pi-fuzzy.js'

export function skillToken(line, col) {
  return line.slice(0, col).match(/(?:^|\s)(\/[\p{L}\p{N}_.:-]*)$/u)?.[1]
}

function span(text, cursor) {
  if (typeof text !== 'string' || !Number.isInteger(cursor) || cursor < 0 || cursor > text.length) return null
  const prefix = skillToken(text, cursor)
  if (!prefix) return null
  const suffix = text.slice(cursor).match(/^[\p{L}\p{N}_.:-]*/u)[0]
  return { prefix, range: { location: cursor - prefix.length, length: prefix.length + suffix.length } }
}

const words = value => value.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []

function build(skills) {
  const entries = skills.map(({ name, description }) => ({
    item: { value: name, label: name, ...(description && { description }) },
    name: name.toLowerCase(), nameWords: words(name), descriptionWords: words(description || '')
  }))
  const all = entries.map(entry => entry.item)
  const cache = new Map()
  return query => {
    const needle = query.toLowerCase()
    if (!needle) return all
    if (cache.has(needle)) return cache.get(needle)
    const ranked = []
    const scores = new Map()
    for (const entry of entries) {
      const exactName = entry.name === needle || entry.nameWords.includes(needle)
      const exactDescription = entry.descriptionWords.includes(needle)
      let best = Infinity
      for (const group of [[entry.name], entry.nameWords, entry.descriptionWords]) {
        for (const word of group) {
          let hit = scores.get(word)
          if (!hit) { hit = fuzzyMatch(needle, word); scores.set(word, hit) }
          if (hit.matches && hit.score < best) best = hit.score
        }
      }
      if (best !== Infinity) ranked.push({ item: entry.item, exactName, exactDescription, best })
    }
    ranked.sort((a, b) => Number(b.exactName) - Number(a.exactName) ||
      Number(b.exactDescription) - Number(a.exactDescription) || a.best - b.best)
    const items = ranked.map(hit => hit.item)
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

  function refresh() {
    if (closed) return Promise.resolve()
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
