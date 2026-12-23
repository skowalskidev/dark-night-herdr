// Background work an agent runs outside its own pane: Claude Code's background subagents and shell
// tasks (the records it reports to Herdr), the busy processes in its process tree, and the machine load.
// Pure functions; the Agents mod reads ps, sysctl, `hc get` and file times and passes the text in.
// Private process inspection: only a process's executable name (ps comm) is read, never its arguments.

export const STALE_MS = 30 * 60000;   // no progress for 30 min: the task is probably stuck
export const STALE_ALERT_MS = STALE_MS + 60 * 60000;   // stale for over an hour: one toast
export const ARCHIVE_MS = 24 * 3600000;   // finished over a day ago: out of the live list, into History
export const HISTORY_KEEP_MS = 30 * 86400000;
export const HISTORY_MAX = 200;
export const UNDO_MS = 10000;   // a Stop waits this long, so Undo can still cancel it
export const PR_TTL_MS = 5 * 60000;   // a branch's PR is asked of gh at most once per 5 min
export const PR_LOOKUPS_PER_SCAN = 4;
export const BUSY_CPU = 20;           // % of one core before a process earns a row
export const MAX_PROCESSES = 3;

// `ps -A -o pid=,ppid=,pgid=,%cpu=,comm=` → [{ pid, ppid, pgid, cpu, name }]. comm is the executable path
// (it may hold spaces, never arguments); the row keeps its last segment.
export function parsePs(text) {
  const out = [];
  for (const line of (text ?? "").split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    out.push({ pid: +m[1], ppid: +m[2], pgid: +m[3], cpu: +m[4], name: m[5].split("/").pop() });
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

// `stat -f "%B %m %N" <files>` → Map(path → { born, changed }) in ms; a file system that keeps no
// creation time says 0: born is null.
export function parseStat(text) {
  const out = new Map();
  for (const line of (text ?? "").split("\n")) {
    const m = /^(\d+) (\d+) (.+)$/.exec(line);
    if (m) out.set(m[3], { born: +m[1] * 1000 || null, changed: +m[2] * 1000 });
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
      holders,
      born: time?.born ?? null,
      changed: time?.changed ?? null,
      stale,
    });
  }
  return items.sort((x, y) => (x.kind === y.kind ? 0 : x.kind === "agent" ? -1 : 1) || (x.born ?? Infinity) - (y.born ?? Infinity));
}

// When a finished task finished: its file's last change (the last output line), else when it started.
export const finishedAt = (i) => i.changed ?? i.born ?? null;

// Finished tasks: the last day's stay in the live "N finished" row; older ones go to History only.
export function splitFinished(items, now) {
  const recent = [], archived = [];
  for (const i of items ?? []) {
    if (i.phase !== "finished") continue;
    const at = finishedAt(i);
    (at !== null && now - at > ARCHIVE_MS ? archived : recent).push(i);
  }
  return { recent, archived };
}

// History entries (newest first): what was kept, plus each agent's archived tasks, by agent:id. Entries
// stay after their agent ends (the records go with it) and drop after HISTORY_KEEP_MS or past HISTORY_MAX.
export function mergeHistory(kept, fresh, now) {
  const byKey = new Map();
  for (const e of Array.isArray(kept) ? kept : []) if (e && typeof e.key === "string" && Number.isFinite(e.finished)) byKey.set(e.key, e);
  for (const e of fresh ?? []) byKey.set(e.key, e);
  return [...byKey.values()].filter((e) => now - e.finished <= HISTORY_KEEP_MS)
    .sort((a, b) => b.finished - a.finished).slice(0, HISTORY_MAX);
}

// The process group a Stop may signal: the task's own group, led by the shell Claude Code started for it
// (a direct child of the agent's claude process, in a group of its own). Never the claude process's group,
// never a group led by something outside the agent's tree. Only a stale shell task has one.
export function stopGroup(item, procs, claudePid) {
  if (item?.kind !== "shell" || item.phase !== "stale" || !item.holders?.length || !claudePid) return null;
  const byPid = new Map((procs ?? []).map((p) => [p.pid, p]));
  const claude = byPid.get(claudePid);
  if (!claude) return null;
  for (const pid of item.holders) {
    let p = byPid.get(pid);
    for (let hops = 0; p && p.ppid !== claudePid && hops < 64; hops++) p = byPid.get(p.ppid);
    if (!p || p.ppid !== claudePid) continue;
    if (p.pgid !== p.pid || p.pgid === claude.pgid) continue;
    return { pgid: p.pgid, leader: p.pid, name: p.name, claude: claudePid };
  }
  return null;
}

// Right before the signal: the leader still runs, under the same claude, as the same program, leading
// the same group. A pid reused in the 10 s of Undo fails this.
export function groupStillOwned(target, procs) {
  const p = (procs ?? []).find((x) => x.pid === target?.leader);
  return Boolean(p && p.ppid === target.claude && p.pgid === target.pgid && p.pid === target.pgid && p.name === target.name);
}

// Stale for over an hour and not yet announced → [{ key, address, item }]. `sent`: { key: ms }.
export function dueStaleAlerts(work, sent, now) {
  const due = [];
  for (const [address, w] of work ?? []) {
    for (const item of w.items ?? []) {
      const key = `${address}:${item.id}`;
      if (item.phase === "stale" && item.changed && now - item.changed > STALE_ALERT_MS && !(key in (sent ?? {}))) due.push({ key, address, item });
    }
  }
  return due;
}

// The branch a worker's PR lives on; none for a default branch or a detached head.
export const prBranch = (branch) => (branch && !/^(?:main|master|HEAD)$/.test(branch) ? branch : null);

// A PR number a worker's name gives ("pr-123-ship", "pr47", "#66"), else null.
export function prNumberIn(name) {
  const m = /(?:^|[^a-z0-9])(?:pr[-_ ]?#?|#)(\d{1,6})(?!\d)/i.exec(name ?? "");
  return m ? +m[1] : null;
}

// The gh question for a worker: its branch's PR (`pr list --head`), else, on a default branch or with no
// branch known (a sub-agent runs from the main checkout), the PR its name gives (`pr view`). Either way the
// row shows only what gh confirms open or merged. → { key, cwd, args } or null.
export function prQuery({ cwd, branch, name }) {
  if (!cwd) return null;
  const json = ["--json", "number,state,url,isDraft"];
  const b = prBranch(branch);
  if (b) return { key: `${cwd}\u0000b:${b}`, cwd, args: ["pr", "list", "--head", b, "--state", "all", ...json, "--limit", "5"] };
  const n = prNumberIn(name);
  return n ? { key: `${cwd}\u0000#${n}`, cwd, args: ["pr", "view", String(n), ...json] } : null;
}

// `gh pr list --head <branch> --state all --json number,state,url,isDraft` → { number, url, state } for the
// open PR, else the newest merged one; closed-unmerged PRs are not shown. state: open, draft or merged.
export function pickPr(text) {
  let rows;
  try { rows = JSON.parse(text); } catch { return null; }
  if (rows && typeof rows === "object" && !Array.isArray(rows) && "number" in rows) rows = [rows];   // gh pr view
  if (!Array.isArray(rows)) return null;
  const ok = rows.filter((r) => Number.isInteger(r?.number) && (r.state === "OPEN" || r.state === "MERGED")
    && typeof r.url === "string" && r.url.startsWith("https://github.com/"));
  const pick = ok.find((r) => r.state === "OPEN") ?? ok.sort((a, b) => b.number - a.number)[0];
  if (!pick) return null;
  return { number: pick.number, url: pick.url, state: pick.state === "MERGED" ? "merged" : pick.isDraft ? "draft" : "open" };
}

// Which branches to ask gh about now: missing or older than the TTL, not already asked, at most `max`.
export function prLookupsDue(wanted, cache, now, { ttl = PR_TTL_MS, max = PR_LOOKUPS_PER_SCAN } = {}) {
  const due = [];
  for (const w of wanted ?? []) {
    const c = cache.get(w.key);
    if (c && (c.pending || now - c.at < ttl)) continue;
    if (due.some((d) => d.key === w.key)) continue;
    due.push(w);
    if (due.length >= max) break;
  }
  return due;
}
