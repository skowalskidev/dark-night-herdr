// Workers on other machines: what each one runs in the background, read in one call per machine per scan, and
// what to show while a machine can't be reached. Pure functions; the Agents mod makes the call and draws.
// Same privacy as background.js: executable names only, never arguments, and only the files' times.

import { leadOf } from "./roles.js";
import { machineOf } from "./sidebar.js";
import { backgroundItems, busyProcesses, claudeProcesses, parseHolders, parsePs, parseStat, parseWaits } from "./background.js";

export const REMOTE_TIMEOUT_MS = 15000;
export const OLD_AFTER_MS = 30000;   // one missed read is no news; after this the last picture is marked old

// Runs on the other machine as `sh -c REMOTE_SCRIPT sh <terminal>...` (its own ids, without the machine name):
// everything the local scan reads, in one answer. Sections start with "@"; "@end" says it is whole.
// Only the files of records its terminals report are timed, so an old session's files cost nothing, and the
// arguments `hc get` prints are cut there: they never leave that machine.
export const REMOTE_SCRIPT = String.raw`
PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
u=$(id -u)
echo "@host $(date +%s) $u $HOME"
echo @ps
ps -A -o pid=,ppid=,pgid=,%cpu=,comm=
got=$(for k in "$@"; do printf '%s ' "$k"; hc get "$k" --json 2>/dev/null | tr -d '\n' | sed -E 's/"argv": *\[( *"([^"\\]|\\.)*" *,?)*\]/"argv":[]/g'; echo; done)
echo @get
printf '%s\n' "$got"
echo @sessions
set --
for f in "$HOME"/.claude/sessions/*.json; do
  p=${"$"}{f##*/}; p=${"$"}{p%.json}
  kill -0 "$p" 2>/dev/null || continue
  s=$(sed -n 's/.*"sessionId": *"\([A-Za-z0-9-]*\)".*/\1/p' "$f" | head -n 1)
  [ -n "$s" ] || continue
  printf '%s ' "$p"; tr -d '\n' < "$f"; echo
  for r in /tmp/claude-"$u"/*/"$s"/tasks/*.output /var/tmp/claude-"$u"/*/"$s"/tasks/*.output "$HOME"/.claude/projects/*/"$s"/subagents/agent-*.jsonl; do
    i=${"$"}{r##*/}; i=${"$"}{i%.*}; i=${"$"}{i#agent-}
    case "$got" in *"\"$i\":"*) [ -e "$r" ] && set -- "$@" "$r" ;; esac
  done
done
echo @files
if [ $# -gt 0 ]; then
  if stat -c %Y / >/dev/null 2>&1; then stat -c '%W %Y %n' "$@"; else stat -f '%B %m %N' "$@"; fi 2>/dev/null
fi
if [ -d /proc/self/fd ] && find /proc/self -maxdepth 0 -printf '' 2>/dev/null; then
  echo @held
  find /proc/[0-9]*/fd -lname '*/tasks/*.output' -printf '%p %l\n' 2>/dev/null | sed 's|^/proc/\([0-9]*\)/fd/[0-9]* |p\1 |' | tr ' ' '\n' | sed 's|^/|n/|'
elif [ $# -gt 0 ] && command -v lsof >/dev/null 2>&1; then
  echo @held
  lsof -w -F pn "$@" 2>/dev/null
fi
echo @waits
cat "$HOME"/.local/state/herdr/waits/*.json 2>/dev/null
echo; echo @end
`;

// The script's answer cut at its "@name" lines, or null when it did not arrive whole.
function sections(text) {
  const out = {};
  let name = null;
  for (const line of (text ?? "").split("\n")) {
    const m = /^@([a-z]+)(?: (.*))?$/.exec(line);
    if (m) { name = m[1]; out[name] = m[2] === undefined ? [] : [m[2]]; }
    else if (name) out[name].push(line);
  }
  return out.end && out.host ? out : null;
}

// "<key> <json>" lines → Map(key → object).
function keyed(lines) {
  const out = new Map();
  for (const line of lines ?? []) {
    const at = line.indexOf(" ");
    if (at < 1) continue;
    try { out.set(line.slice(0, at), JSON.parse(line.slice(at + 1))); } catch {}
  }
  return out;
}

// REMOTE_SCRIPT's answer → Map(address → { items, busy, claude }), the shape the local scan makes; null when
// unreadable. `workers`: the terminals asked about. Times are moved to this computer's clock. `claude` and the
// holders stay empty: their pids belong to the other machine, so no Stop can ever signal one here.
export function parseRemote(text, workers, now) {
  const s = sections(text);
  const host = /^(\d+) (\d+) (.+)$/.exec(s?.host[0] ?? "");
  if (!host) return null;
  const there = +host[1] * 1000, shift = now - there;
  const [uid, home] = host.slice(2);
  // Its temporary folder may be another one (/tmp, /var/tmp): name every output file as recordFile does.
  const files = (lines) => (lines ?? []).join("\n").replace(/\/\S*(\/claude-\d+\/\S+\/tasks\/\S+\.output)$/gm, "/private/tmp$1");
  const sessions = keyed(s.sessions);
  // Claude Code's executable is named after its version on Linux ("2.1.0"): a session file, or that shape, names it.
  // Node's own processes are called MainThread there.
  const procs = parsePs((s.ps ?? []).join("\n"))
    .map((p) => ({ ...p, name: sessions.has(String(p.pid)) || /^\d+\.\d+\.\d+$/.test(p.name) ? "claude" : p.name === "MainThread" ? "node" : p.name }));
  const times = parseStat(files(s.files));
  const holders = s.held ? parseHolders(files(s.held)) : null;
  const waits = parseWaits((s.waits ?? []).join("\n"), there, procs);
  const terminals = keyed(s.get);
  const out = new Map();
  for (const w of workers) {
    const info = terminals.get(idOf(w));
    // Another hc session on that machine can use the same ids: the start time tells them apart.
    if (!info?.pid || (w.created_ms && info.created_ms && w.created_ms !== info.created_ms)) continue;
    // A worker's program is often the terminal's own process: count it in its tree.
    const tree = procs.map((p) => (p.pid === info.pid ? { ...p, ppid: -1 } : p));
    const session = sessions.get(String(claudeProcesses(tree, -1)[0]?.pid));
    const where = session?.sessionId && session.cwd ? { home, uid, cwd: session.cwd, session: session.sessionId } : null;
    const at = (ms) => (ms === null ? null : ms + shift);
    out.set(w.address, {
      items: backgroundItems(info.records, times, there, where, { holders, procs, waits })
        .map((i) => ({ ...i, holders: null, born: at(i.born), changed: at(i.changed), wait: i.wait && { ...i.wait, since: at(i.wait.since) } })),
      busy: busyProcesses(tree, -1),
      claude: null,
    });
  }
  return out;
}

const idOf = (k) => k.address.slice(machineOf(k).length + 1);
// The arguments for one machine's call.
export const remoteArgs = (workers) => ["-c", REMOTE_SCRIPT, "sh", ...workers.map(idOf)];

// A live terminal on another machine whose program reports a status, or is an agent.
export const isRemoteWorker = (k) => k.state === "live" && Boolean(machineOf(k)) && Boolean(k.status || k.program?.agent);

// What is known of each machine: { workers, seen, at, failed, asking, work }. Refreshes the workers of every
// machine that lists some; a machine that stopped listing them keeps the last ones while it can't be reached,
// and is forgotten once it answers without them or was removed. layouts: Herdr's machines().
export function followMachines(known, terminals, layouts, now) {
  const listed = new Map();
  for (const k of terminals) {
    if (!isRemoteWorker(k)) continue;
    const m = machineOf(k);
    if (!listed.has(m)) listed.set(m, []);
    listed.get(m).push(k);
  }
  for (const m of known.keys()) if (!listed.has(m) && reachable(layouts, m)) known.delete(m);
  for (const [m, workers] of listed) {
    const was = known.get(m);
    known.set(m, Object.assign(was ?? { at: null, failed: null, asking: false, work: new Map() }, { workers, seen: now }));
  }
  return listed;
}
// Ready, or no longer one of the machines: nothing to keep a last picture for.
const reachable = (layouts, m) => { const l = layouts.find((x) => x.name === m); return !l || l.layout === "ready"; };

// Since when a machine's rows are only its last known state (ms), or null while they are current.
export function oldSince(known, machine, terminals, layouts, now) {
  const k = known.get(machine);
  if (!k) return null;
  if (!terminals.some((x) => machineOf(x) === machine)) return reachable(layouts, machine) ? null : Math.max(k.seen, k.at ?? 0);
  if (k.failed === null) return null;
  // Never read well: old only when Herdr itself has lost the machine.
  if (k.at === null) return reachable(layouts, machine) ? null : k.failed;
  return now - k.at > OLD_AFTER_MS ? k.at : null;
}

// Herdr's terminals, plus the last known workers of each machine it has lost.
export function withLastKnown(terminals, known, layouts) {
  const listed = new Set(terminals.map(machineOf));
  const lost = [...known].filter(([m]) => !listed.has(m) && !reachable(layouts, m)).flatMap(([, k]) => k.workers);
  return lost.length ? [...terminals, ...lost] : terminals;
}

// Remote workers no row shows: no pane of their own and not under a listed agent (their lead ended, or runs
// without a pane). Only the topmost of each tree. shown: a Set of addresses.
export function unplacedWorkers(terminals, shown) {
  const left = terminals.filter((k) => isRemoteWorker(k) && !shown.has(k.address));
  const own = new Set(left.map((k) => k.address)), byAddress = new Map(terminals.map((k) => [k.address, k]));
  return left.filter((k) => !own.has(leadOf(k, byAddress)));
}
