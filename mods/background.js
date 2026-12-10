// Background work an agent runs outside its own pane: Claude Code's background subagents and shell
// tasks (the records it reports to Herdr), the busy processes in its process tree, and the machine load.
// Pure functions; the Agents mod reads ps, sysctl, `hc get` and file times and passes the text in.
// Private process inspection: only a process's executable name (ps comm) is read, never its arguments.

export const STALE_MS = 30 * 60000;   // no progress for 30 min: the task is probably stuck
export const BUSY_CPU = 20;           // % of one core before a process earns a row
export const MAX_PROCESSES = 3;

// `ps -A -o pid=,ppid=,%cpu=,comm=` → [{ pid, ppid, cpu, name }]. comm is the executable path
// (it may hold spaces, never arguments); the row keeps its last segment.
export function parsePs(text) {
  const out = [];
  for (const line of (text ?? "").split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    out.push({ pid: +m[1], ppid: +m[2], cpu: +m[3], name: m[4].split("/").pop() });
  }
  return out;
}

// Every process under root (not root itself), depth first.
export function descendants(procs, root) {
  const kids = new Map();
  for (const p of procs) {
    if (!kids.has(p.ppid)) kids.set(p.ppid, []);
    kids.get(p.ppid).push(p);
  }
  const out = [];
  const seen = new Set([root]);
  const stack = [...(kids.get(root) ?? [])];
  while (stack.length) {
    const p = stack.pop();
    if (seen.has(p.pid)) continue;
    seen.add(p.pid);
    out.push(p);
    stack.push(...(kids.get(p.pid) ?? []));
  }
  return out;
}

// The Claude Code processes a terminal runs: the topmost `claude` on each branch of its tree
// (a nested `claude -p` inside a task stays part of its parent's work).
export function claudeProcesses(procs, root) {
  const tree = descendants(procs, root);
  const pids = new Set(tree.filter((p) => p.name === "claude").map((p) => p.pid));
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  return tree.filter((p) => {
    if (!pids.has(p.pid)) return false;
    for (let up = byPid.get(p.ppid); up && up.pid !== root; up = byPid.get(up.ppid)) if (pids.has(up.pid)) return false;
    return true;
  });
}

// The busiest processes in a terminal's tree, and the tree's total CPU.
export function busyProcesses(procs, root, { min = BUSY_CPU, max = MAX_PROCESSES } = {}) {
  const tree = descendants(procs, root);
  const total = tree.reduce((sum, p) => sum + p.cpu, 0);
  // ps names an exited process still waiting for its parent "(name)": it uses no CPU now.
  const top = tree.filter((p) => p.cpu >= min && !p.name.startsWith("(")).sort((a, b) => b.cpu - a.cpu).slice(0, max)
    .map(({ pid, name, cpu }) => ({ pid, name, cpu: Math.round(cpu) }));
  return { top, total: Math.round(total) };
}

// `sysctl -n vm.loadavg hw.logicalcpu` → { load, cpus }; null when unreadable.
export function parseLoad(text) {
  const m = /\{\s*([\d.]+)\s+[\d.]+\s+[\d.]+\s*\}\s*(\d+)/.exec(text ?? "");
  return m ? { load: +m[1], cpus: +m[2] } : null;
}

// ok under one runnable process per core, busy up to 1.5x, over beyond.
export function loadLevel({ load, cpus }) {
  const ratio = load / Math.max(1, cpus);
  return ratio > 1.5 ? "over" : ratio >= 1 ? "busy" : "ok";
}

// Claude Code's folder name for a project: every character but a letter or digit becomes "-".
export const projectFolder = (cwd) => (cwd ?? "").replace(/[^A-Za-z0-9]/g, "-");

// Where Claude Code keeps a record's progress: a subagent's transcript (ids start with "a"), or a
// background shell's output file. Only the files' times are read.
export function recordFile(id, { home, uid, cwd, session }) {
  const project = projectFolder(cwd);
  if (id.startsWith("a")) return `${home}/.claude/projects/${project}/${session}/subagents/agent-${id}.jsonl`;
  return `/private/tmp/claude-${uid}/${project}/${session}/tasks/${id}.output`;
}

// `stat -f "%B %m %N" <files>` → Map(path → { born, changed }) in ms.
export function parseStat(text) {
  const out = new Map();
  for (const line of (text ?? "").split("\n")) {
    const m = /^(\d+) (\d+) (.+)$/.exec(line);
    if (m) out.set(m[3], { born: +m[1] * 1000, changed: +m[2] * 1000 });
  }
  return out;
}

// A shell task reported without a description carries its command line as the title: keep that private.
const COMMAND = /[/~|&;$=<>`\\]|^\s*(?:cd|python3?|node|npm|npx|deno|bash|sh|zsh|git|gh|timeout|env|sleep|curl|hc)\b/;
export function recordTitle(id, title) {
  const t = (title ?? "").trim();
  if (id.startsWith("a")) return t || "Subagent";
  return !t || COMMAND.test(t) ? "Shell task" : t;
}

// `lsof -F pn <files>` → Map(path → [pid]) for the record files some process still holds open. A background
// shell keeps its output file open until it exits, so a shell file nobody holds belongs to a finished task.
// Only pids and the given file names are read.
export function parseHolders(text) {
  const out = new Map();
  let pid = null;
  for (const line of (text ?? "").split("\n")) {
    if (line.startsWith("p")) pid = +line.slice(1);
    else if (line.startsWith("n") && pid) {
      const path = line.slice(1);
      if (!out.has(path)) out.set(path, []);
      if (!out.get(path).includes(pid)) out.get(path).push(pid);
    }
  }
  return out;
}

// Wait beacons (~/.local/state/herdr/waits/<pid>.json, one JSON object per line, written by a process that
// waits on purpose: a queue, a lease, a CI run) → Map(pid → beacon) of the live ones: the pid still runs and
// the last beat is newer than two intervals plus a minute. Same idea as systemd's WATCHDOG=1 keep-alive and
// Sidekiq's heartbeat with a 60 s expiry: a quiet process that keeps beating is waiting, not stuck.
export function parseWaits(text, now, procs) {
  const running = new Set((procs ?? []).map((p) => p.pid));
  const out = new Map();
  for (const line of (text ?? "").split("\n")) {
    let w;
    try { w = JSON.parse(line); } catch { continue; }
    if (!w || typeof w !== "object" || !Number.isInteger(w.pid) || !running.has(w.pid)) continue;
    const every = Number.isFinite(w.every) && w.every > 0 ? w.every : 60;
    if (!Number.isFinite(w.beat) || now - w.beat * 1000 > (2 * every + 60) * 1000) continue;
    const label = (v) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    out.set(w.pid, { what: label(w.what), reason: label(w.reason), since: Number.isFinite(w.since) ? w.since * 1000 : null });
  }
  return out;
}

// The live wait beacon inside a record's processes (the holders of its file and everything under them).
function waitOf(holders, procs, waits) {
  if (!holders?.length || !waits?.size) return null;
  for (const pid of holders) {
    if (waits.has(pid)) return waits.get(pid);
    for (const p of descendants(procs ?? [], pid)) if (waits.has(p.pid)) return waits.get(p.pid);
  }
  return null;
}

// The records `hc get` reports for a terminal → rows: subagents first, then shells, oldest first.
// phase: "finished" (no longer working, or a shell whose output file no process holds: it exited),
// "queued" (a live wait beacon in its processes says why it waits), "stale" (working, no beacon and no new
// transcript or output line for STALE_MS), else "working". `seen` = { holders, procs, waits }; without
// holders (lsof failed) a shell is never called finished.
export function backgroundItems(records, times, now, where, seen = {}) {
  const items = [];
  for (const [id, r] of Object.entries(records ?? {})) {
    if (!/^[ab][a-z0-9]+$/.test(id)) continue;
    const file = where ? recordFile(id, where) : null;
    const time = file ? times.get(file) : undefined;
    const kind = id.startsWith("a") ? "agent" : "shell";
    const holders = file && seen.holders ? seen.holders.get(file) ?? [] : null;
    const exited = kind === "shell" && holders !== null && time !== undefined && holders.length === 0;
    const working = r?.state === "working" && !exited;
    const wait = working ? waitOf(holders, seen.procs, seen.waits) : null;
    const stale = Boolean(working && !wait && time && now - time.changed > STALE_MS);
    items.push({
      id,
      kind,
      title: recordTitle(id, r?.title),
      state: r?.state ?? "idle",
      phase: !working ? "finished" : wait ? "queued" : stale ? "stale" : "working",
      wait,
      born: time?.born ?? null,
      changed: time?.changed ?? null,
      stale,
    });
  }
  return items.sort((x, y) => (x.kind === y.kind ? 0 : x.kind === "agent" ? -1 : 1) || (x.born ?? Infinity) - (y.born ?? Infinity));
}
