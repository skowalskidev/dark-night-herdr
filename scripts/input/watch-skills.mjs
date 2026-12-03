import { watch } from 'node:fs'

// Directory notifications can arrive in bursts during plugin updates. Keep input
// synchronous and coalesce background rebuilds. Retry a replaced/unavailable root.
export function watchSkillDirectory(path, dirty) {
  let watcher, pending, retry, stopped = false
  function changed() {
    clearTimeout(pending)
    pending = setTimeout(dirty, 90)
    pending.unref()
  }
  function unavailable() {
    watcher?.close()
    clearTimeout(retry)
    if (stopped) return
    changed()
    retry = setTimeout(attach, 15000)
    retry.unref()
  }
  function attach() {
    try {
      watcher = watch(path, { recursive: true, persistent: false }, changed)
      watcher.on('error', unavailable)
    } catch { unavailable() }
  }
  attach()
  return () => { stopped = true; watcher?.close(); clearTimeout(pending); clearTimeout(retry) }
}
