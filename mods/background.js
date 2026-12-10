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

// The records `hc get` reports for a terminal → rows: subagents first, then shells, oldest first.
// stale: still "working" with no new transcript or output line for STALE_MS.
export function backgroundItems(records, times, now, where) {
  const items = [];
  for (const [id, r] of Object.entries(records ?? {})) {
    if (!/^[ab][a-z0-9]+$/.test(id)) continue;
    const time = where ? times.get(recordFile(id, where)) : undefined;
    const working = r?.state === "working";
    items.push({
      id,
      kind: id.startsWith("a") ? "agent" : "shell",
      title: recordTitle(id, r?.title),
      state: r?.state ?? "idle",
      born: time?.born ?? null,
      changed: time?.changed ?? null,
      stale: Boolean(working && time && now - time.changed > STALE_MS),
    });
  }
  return items.sort((x, y) => (x.kind === y.kind ? 0 : x.kind === "agent" ? -1 : 1) || (x.born ?? Infinity) - (y.born ?? Infinity));
}
