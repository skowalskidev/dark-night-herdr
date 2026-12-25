import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { ARCHIVE_MS, backgroundItems, busyProcesses, claudeProcesses, descendants, dueStaleAlerts, groupStillOwned, HISTORY_MAX, HISTORY_KEEP_MS, loadLevel, mergeHistory, parseHolders, parseLoad, parsePs, parseStat, parseWaits, pickPr, prBranch, prLookupsDue, prNumberIn, prQuery, projectFolder, recordFile, recordTitle, splitFinished, STALE_ALERT_MS, STALE_MS, stopGroup } from "./background.js";

const PS = `
  950     1   950 0.0 /Applications/Herdr.app/Contents/MacOS/herdr-core
 1033   950  1033 0.1 /bin/zsh
37083  1033 37083 0.0 /opt/homebrew/bin/Python
37088 37083 37088 27.2 /Users/me/.local/bin/claude
88041 37088 88041 0.0 /bin/zsh
88065 88041 88065 1.0 Python
 9280 88065  9280 380.4 /Users/me/Library/Android/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64-headless
42657 88041 42657 51.2 /Users/me/.local/bin/claude
 4242     1  4242 99.0 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
 5555 37088  5555 36.0 (Python)
`;

test("ps rows keep the executable's name only, spaces included", () => {
  const procs = parsePs(PS);
  assert.equal(procs.length, 10);
  assert.deepEqual(procs.find((p) => p.pid === 4242), { pid: 4242, ppid: 1, pgid: 4242, cpu: 99, name: "Google Chrome" });
  assert.equal(procs.find((p) => p.pid === 9280).name, "qemu-system-aarch64-headless");
});

test("a terminal's tree holds its descendants, not other sessions' processes", () => {
  const tree = descendants(parsePs(PS), 1033).map((p) => p.pid).sort((a, b) => a - b);
  assert.deepEqual(tree, [5555, 9280, 37083, 37088, 42657, 88041, 88065]);
});

test("busy processes: the emulator a subagent started is attributed to the session", () => {
  const { top, total } = busyProcesses(parsePs(PS), 1033);
  assert.deepEqual(top.map((p) => [p.name, p.cpu]), [["qemu-system-aarch64-headless", 380], ["claude", 51], ["claude", 27]]);
  assert.equal(total, 496);
  assert.equal(busyProcesses(parsePs(PS), 1033, { max: 1 }).top.length, 1);
});

test("only the topmost claude in a branch is a session", () => {
  assert.deepEqual(claudeProcesses(parsePs(PS), 1033).map((p) => p.pid), [37088]);
});

test("machine load", () => {
  assert.deepEqual(parseLoad("{ 40.12 38.00 35.10 }\n8\n"), { load: 40.12, cpus: 8 });
  assert.equal(parseLoad("garbage"), null);
  assert.equal(loadLevel({ load: 4, cpus: 8 }), "ok");
  assert.equal(loadLevel({ load: 9, cpus: 8 }), "busy");
  assert.equal(loadLevel({ load: 40, cpus: 8 }), "over");
});

test("record files follow Claude Code's project folder naming", () => {
  assert.equal(projectFolder("/Users/me/dev/app"), "-Users-me-dev-app");
  assert.equal(projectFolder("/a/.b_c"), "-a--b-c");
  const where = { home: "/Users/me", uid: 501, cwd: "/Users/me/x", session: "s1" };
  assert.equal(recordFile("a12", where), "/Users/me/.claude/projects/-Users-me-x/s1/subagents/agent-a12.jsonl");
  assert.equal(recordFile("b2he", where), "/private/tmp/claude-501/-Users-me-x/s1/tasks/b2he.output");
});

test("shell command lines never become titles", () => {
  assert.equal(recordTitle("b1", "cd ~/.agents && python3 bin/x.py --root y"), "Shell task");
  assert.equal(recordTitle("b1", "TOKEN=abc curl https://x"), "Shell task");
  assert.equal(recordTitle("b1", "Wait until the prod-read window reopens"), "Wait until the prod-read window reopens");
  assert.equal(recordTitle("a1", "Android emulator re-walk #1967"), "Android emulator re-walk #1967");
  assert.equal(recordTitle("a1", ""), "Subagent");
});

test("items: subagents first, oldest first, stale after 30 min without progress", () => {
  const now = 10 * 3600000;
  const where = { home: "/h", uid: 501, cwd: "/p", session: "s" };
  const times = parseStat([
    `${(now - 5 * 3600000) / 1000} ${(now - 2 * 3600000) / 1000} /private/tmp/claude-501/-p/s/tasks/b1.output`,
    `${(now - 3600000) / 1000} ${(now - 60000) / 1000} /h/.claude/projects/-p/s/subagents/agent-a2.jsonl`,
    `${(now - 7200000) / 1000} ${(now - STALE_MS - 1000) / 1000} /h/.claude/projects/-p/s/subagents/agent-a1.jsonl`,
  ].join("\n"));
  const items = backgroundItems({
    b1: { state: "working", title: "Wait for CI" },
    a2: { state: "working", title: "Re-walk" },
    a1: { state: "working", title: "Old" },
    junk: { state: "working" },
    b9: { state: "done", title: "Gone file" },
  }, times, now, where);
  assert.deepEqual(items.map((i) => [i.id, i.stale]), [["a1", true], ["a2", false], ["b1", true], ["b9", false]]);
  assert.equal(items[1].born, now - 3600000);
  assert.equal(items[3].born, null);
});

test("lsof holders: pids per file, a file nobody holds is absent", () => {
  const h = parseHolders("p10\nn/t/b1.output\np11\nn/t/b1.output\nn/t/b2.output\n");
  assert.deepEqual(h.get("/t/b1.output"), [10, 11]);
  assert.deepEqual(h.get("/t/b2.output"), [11]);
  assert.equal(h.get("/t/b3.output"), undefined);
});

test("wait beacons: live only while the pid runs and the beat is fresh", () => {
  const now = 1_000_000_000;
  const procs = [{ pid: 7 }, { pid: 8 }];
  const text = [
    JSON.stringify({ v: 1, pid: 7, what: "config suite", reason: "heavy slot 1 held by ab12", since: now / 1000 - 600, beat: now / 1000 - 100, every: 180 }),
    JSON.stringify({ v: 1, pid: 8, what: "old", reason: "x", beat: now / 1000 - 500, every: 180 }),
    JSON.stringify({ v: 1, pid: 9, what: "gone", reason: "x", beat: now / 1000, every: 60 }),
    "not json",
  ].join("\n");
  const w = parseWaits(text, now, procs);
  assert.deepEqual([...w.keys()], [7]);
  assert.equal(w.get(7).reason, "heavy slot 1 held by ab12");
  assert.equal(w.get(7).since, now - 600000);
});

test("phases: finished, queued with its reason, stale only with no heartbeat and no progress", () => {
  const now = 10 * 3600000;
  const where = { home: "/h", uid: 501, cwd: "/p", session: "s" };
  const f = (id) => `/private/tmp/claude-501/-p/s/tasks/${id}.output`;
  const old = (now - 2 * 3600000) / 1000;
  const times = parseStat(["b1", "b2", "b3", "b4"].map((id) => `${old} ${old} ${f(id)}`).join("\n"));
  const procs = parsePs(" 100 1 100 0.0 zsh\n 101 100 100 0.0 Python\n 102 101 100 0.0 Python\n 200 1 200 0.0 zsh\n 400 1 400 0.0 zsh\n");
  const holders = parseHolders(`p100\nn${f("b1")}\np200\nn${f("b2")}\np400\nn${f("b4")}\n`);
  const waits = parseWaits(JSON.stringify({ pid: 102, what: "config suite", reason: "heavy slot 1 held by ab12", beat: now / 1000, every: 180 }), now, procs);
  const items = backgroundItems({
    b1: { state: "working", title: "Land the config change" },
    b2: { state: "working", title: "Wait for CI" },
    b3: { state: "working", title: "Exited helper" },
    b4: { state: "done", title: "Done" },
  }, times, now, where, { holders, procs, waits });
  const by = Object.fromEntries(items.map((i) => [i.id, i]));
  assert.equal(by.b1.phase, "queued");
  assert.equal(by.b1.wait.reason, "heavy slot 1 held by ab12");
  assert.equal(by.b1.stale, false);
  assert.equal(by.b2.phase, "stale");
  assert.equal(by.b3.phase, "finished", "no process holds its output: the shell exited");
  assert.equal(by.b4.phase, "finished");
  // lsof unreadable: never call a working shell finished.
  const blind = backgroundItems({ b3: { state: "working", title: "x" } }, times, now, where, { holders: null, procs, waits });
  assert.equal(blind[0].phase, "stale");
});

// 1. Auto-archive: finished tasks older than a day leave the live list and go to History.
test("finished tasks over a day old are archived, recent ones stay in the live row", () => {
  const now = 100 * 3600000;
  const items = [
    { id: "b1", phase: "finished", changed: now - ARCHIVE_MS - 1 },
    { id: "b2", phase: "finished", changed: now - 3600000 },
    { id: "a1", phase: "finished", changed: null, born: now - 2 * ARCHIVE_MS },
    { id: "b3", phase: "finished", changed: null, born: null },
    { id: "b4", phase: "stale", changed: now - 2 * ARCHIVE_MS },
  ];
  const { recent, archived } = splitFinished(items, now);
  assert.deepEqual(recent.map((i) => i.id), ["b2", "b3"], "no time known: kept live, never hidden");
  assert.deepEqual(archived.map((i) => i.id), ["b1", "a1"]);
});

test("history keeps entries after their agent ends, newest first, bounded by age and count", () => {
  const now = 1000 * 86400000;
  const kept = [
    { key: "t1:b1", title: "Kept", finished: now - 86400000 * 2 },
    { key: "t1:b0", title: "Too old", finished: now - HISTORY_KEEP_MS - 1 },
    { nonsense: true },
  ];
  const merged = mergeHistory(kept, [{ key: "t2:a1", title: "New", finished: now - 86400000 * 1.5 }, { key: "t1:b1", title: "Kept, renamed", finished: now - 86400000 * 2 }], now);
  assert.deepEqual(merged.map((e) => [e.key, e.title]), [["t2:a1", "New"], ["t1:b1", "Kept, renamed"]]);
  const many = Array.from({ length: HISTORY_MAX + 5 }, (_, i) => ({ key: `t:${i}`, finished: now - i }));
  assert.equal(mergeHistory([], many, now).length, HISTORY_MAX);
  assert.deepEqual(mergeHistory("garbage", [], now), []);
});

// 2. Stop: only the stale task's own process group, never the agent's or anything outside its tree.
const STOP_PS = parsePs([
  "  900     1   900 0.0 zsh",            // the agent's terminal shell
  "37083   900 37083 0.0 Python",         // launcher
  "37088 37083 37083 2.0 claude",         // the agent's claude, in the launcher's group
  "16671 37088 16671 0.0 zsh",            // a background shell, its own group
  "16700 16671 16671 9.0 Python",         // its child, same group
  "25473 37088 37088 0.0 zsh",            // a shell that never got its own group
  "  777     1   777 0.0 zsh",            // someone else's shell
].join("\n"));
const staleShell = (holders) => ({ kind: "shell", phase: "stale", holders });

test("stop targets the task's own group, led by a direct child of the agent's claude", () => {
  assert.deepEqual(stopGroup(staleShell([16700, 16671]), STOP_PS, 37088), { pgid: 16671, leader: 16671, name: "zsh", claude: 37088 });
  assert.equal(stopGroup(staleShell([25473]), STOP_PS, 37088), null, "shares the claude group: never signalled");
  assert.equal(stopGroup(staleShell([777]), STOP_PS, 37088), null, "outside the agent's tree");
  assert.equal(stopGroup(staleShell([16671]), STOP_PS, 99999), null, "no claude process");
  const sameGroup = STOP_PS.map((p) => (p.pid === 37088 ? { ...p, pgid: 16671 } : p));
  assert.equal(stopGroup(staleShell([16671]), sameGroup, 37088), null, "the agent's own group: never signalled");
});

test("stop shows only on stale shell rows with known holders", () => {
  assert.equal(stopGroup({ ...staleShell([16671]), phase: "working" }, STOP_PS, 37088), null);
  assert.equal(stopGroup({ ...staleShell([16671]), phase: "queued" }, STOP_PS, 37088), null);
  assert.equal(stopGroup({ ...staleShell([16671]), kind: "agent" }, STOP_PS, 37088), null, "a subagent runs inside claude: no group of its own");
  assert.equal(stopGroup(staleShell(null), STOP_PS, 37088), null, "lsof unreadable");
});

test("before the signal the group must still be the same task", () => {
  const target = stopGroup(staleShell([16671]), STOP_PS, 37088);
  assert.equal(groupStillOwned(target, STOP_PS), true);
  assert.equal(groupStillOwned(target, STOP_PS.filter((p) => p.pid !== 16671)), false, "ended during Undo");
  const reused = STOP_PS.map((p) => (p.pid === 16671 ? { ...p, ppid: 1, name: "ssh" } : p));
  assert.equal(groupStillOwned(target, reused), false, "pid reused by another program");
  const renamed = STOP_PS.map((p) => (p.pid === 16671 ? { ...p, name: "ssh" } : p));
  assert.equal(groupStillOwned(target, renamed), false, "same parent, another program");
  assert.equal(groupStillOwned(null, STOP_PS), false);
});

// 3. PR link: open first, else newest merged; closed and default branches show nothing; gh asked sparingly.
test("PR pick: open beats merged, draft named, closed ignored, junk is null", () => {
  const rows = [
    { number: 10, state: "MERGED", url: "https://github.com/o/r/pull/10", isDraft: false },
    { number: 12, state: "OPEN", url: "https://github.com/o/r/pull/12", isDraft: true },
    { number: 14, state: "CLOSED", url: "https://github.com/o/r/pull/14", isDraft: false },
  ];
  assert.deepEqual(pickPr(JSON.stringify(rows)), { number: 12, url: "https://github.com/o/r/pull/12", state: "draft" });
  assert.deepEqual(pickPr(JSON.stringify(rows.filter((r) => r.state !== "OPEN").concat({ number: 11, state: "MERGED", url: "https://github.com/o/r/pull/11" }))),
    { number: 11, url: "https://github.com/o/r/pull/11", state: "merged" });
  assert.equal(pickPr(JSON.stringify([rows[2]])), null);
  assert.equal(pickPr(JSON.stringify([{ number: 3, state: "OPEN", url: "javascript:alert(1)" }])), null);
  assert.equal(pickPr("not json"), null);
  assert.equal(pickPr("{}"), null);
});

test("default branches and detached heads have no PR", () => {
  assert.equal(prBranch("main"), null);
  assert.equal(prBranch("master"), null);
  assert.equal(prBranch("HEAD"), null);
  assert.equal(prBranch(null), null);
  assert.equal(prBranch("feat/sidebar-extras"), "feat/sidebar-extras");
});

test("gh lookups: cached for the TTL, a few per scan, none twice, none while one is pending", () => {
  const now = 1_000_000;
  const wanted = Array.from({ length: 10 }, (_, i) => ({ key: `k${i}` }));
  const cache = new Map([["k0", { at: now - 1000, pr: null }], ["k1", { at: now - 10 * 60000, pr: null }], ["k2", { pending: true }]]);
  assert.deepEqual(prLookupsDue([...wanted, { key: "k3" }], cache, now, { ttl: 5 * 60000, max: 4 }).map((w) => w.key), ["k1", "k3", "k4", "k5"]);
  const warm = new Map(wanted.map((w) => [w.key, { at: now, pr: null }]));
  assert.deepEqual(prLookupsDue(wanted, warm, now + 60000), [], "a warm cache asks gh nothing");
});

// 4. Stale alert: once per task after it has been stale for over an hour.
test("stale alerts fire once per task, only past an hour of staleness", () => {
  const now = 100 * 3600000;
  const work = new Map([
    ["t1", { items: [
      { id: "b1", phase: "stale", changed: now - STALE_ALERT_MS - 1 },
      { id: "b2", phase: "stale", changed: now - STALE_MS - 60000 },
      { id: "b3", phase: "queued", changed: now - 5 * 3600000 },
      { id: "b4", phase: "stale", changed: now - 5 * 3600000 },
    ] }],
    ["vps/t2", { items: [{ id: "b1", phase: "stale", changed: now - 5 * 3600000 }] }],
  ]);
  assert.deepEqual(dueStaleAlerts(work, {}, now).map((d) => d.key), ["t1:b1", "t1:b4", "vps/t2:b1"]);
  assert.deepEqual(dueStaleAlerts(work, { "t1:b1": now, "t1:b4": now, "vps/t2:b1": now }, now), [], "already shown");
  assert.equal(STALE_ALERT_MS, STALE_MS + 3600000);
});

test("a worker's name gives a PR number only with a pr or # prefix", () => {
  assert.equal(prNumberIn("pr-123-ship"), 123);
  assert.equal(prNumberIn("pr47"), 47);
  assert.equal(prNumberIn("PR #66 follow-up"), 66);
  assert.equal(prNumberIn("fix-42c"), null);
  assert.equal(prNumberIn("poi-77-live-timing"), null);
  assert.equal(prNumberIn("express-2"), null);
  assert.equal(prNumberIn(null), null);
});

test("gh query: the branch's PR first, the name's PR on a default branch, none without a folder", () => {
  const j = ["--json", "number,state,url,isDraft"];
  assert.deepEqual(prQuery({ cwd: "/r", branch: "feat/x", name: "pr-12" }), { key: "/r\u0000b:feat/x", cwd: "/r", args: ["pr", "list", "--head", "feat/x", "--state", "all", ...j, "--limit", "5"] });
  assert.deepEqual(prQuery({ cwd: "/r", branch: "main", name: "pr-123-ship" }), { key: "/r\u0000#123", cwd: "/r", args: ["pr", "view", "123", ...j] });
  assert.equal(prQuery({ cwd: "/r", branch: "main", name: "ios-home-bugs" }), null);
  assert.equal(prQuery({ cwd: null, branch: "feat/x", name: "pr-1" }), null);
  assert.deepEqual(pickPr(JSON.stringify({ number: 123, state: "MERGED", url: "https://github.com/o/r/pull/123", isDraft: false })),
    { number: 123, url: "https://github.com/o/r/pull/123", state: "merged" }, "gh pr view answers one object");
});

test("stop on real processes: SIGTERM reaches the task's group and nothing else", async () => {
  const { spawn, execFileSync } = await import("node:child_process");
  // This test process plays the agent's claude; a detached shell leads a group of its own, with a child in it.
  const task = spawn("/bin/sh", ["-c", "sleep 30 & wait"], { detached: true, stdio: "ignore" });
  const sibling = spawn("/bin/sh", ["-c", "sleep 30"], { stdio: "ignore" });   // in this process's group
  try {
    await new Promise((r) => setTimeout(r, 300));
    const procs = parsePs(execFileSync("ps", ["-A", "-o", "pid=,ppid=,pgid=,%cpu=,comm="], { encoding: "utf8" }));
    const child = procs.find((p) => p.ppid === task.pid);
    assert.ok(child, "the task's sleep runs");
    const target = stopGroup({ kind: "shell", phase: "stale", holders: [child.pid] }, procs, process.pid);
    assert.deepEqual([target?.pgid, target?.leader], [task.pid, task.pid]);
    assert.equal(stopGroup({ kind: "shell", phase: "stale", holders: [sibling.pid] }, procs, process.pid), null, "shares the agent's group");
    assert.equal(groupStillOwned(target, procs), true);
    execFileSync("kill", ["-TERM", `-${target.pgid}`]);
    await new Promise((r) => setTimeout(r, 300));
    const after = parsePs(execFileSync("ps", ["-A", "-o", "pid=,ppid=,pgid=,%cpu=,comm="], { encoding: "utf8" }));
    assert.equal(after.some((p) => p.pgid === target.pgid && !p.name.startsWith("(")), false, "the whole task group ended");
    assert.ok(after.some((p) => p.pid === sibling.pid), "the agent's own group is untouched");
  } finally {
    try { process.kill(-task.pid, "SIGKILL"); } catch {}
    sibling.kill("SIGKILL");
  }
});

test("the sample in docs/wait-beacon.md is read as described there", () => {
  const text = readFileSync(new URL("../docs/wait-beacon.sample.json", import.meta.url), "utf8");
  const sample = JSON.parse(text), procs = [{ pid: sample.pid }];
  const limit = (sample.beat + 2 * sample.every + 60) * 1000;
  assert.deepEqual([...parseWaits(text, limit, procs)],
    [[sample.pid, { what: sample.what, reason: sample.reason, since: sample.since * 1000 }]]);
  assert.equal(parseWaits(text, limit + 1, procs).size, 0, "an old beat is ignored");
  assert.equal(parseWaits(text, limit, []).size, 0, "a process that ended is ignored");
});
