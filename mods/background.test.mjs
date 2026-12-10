import assert from "node:assert/strict";
import test from "node:test";
import { backgroundItems, busyProcesses, claudeProcesses, descendants, loadLevel, parseHolders, parseLoad, parsePs, parseStat, parseWaits, projectFolder, recordFile, recordTitle, STALE_MS } from "./background.js";

const PS = `
  950     1   0.0 /Applications/Herdr.app/Contents/MacOS/herdr-core
 1033   950   0.1 /bin/zsh
37083  1033   0.0 /opt/homebrew/bin/Python
37088 37083  27.2 /Users/me/.local/bin/claude
88041 37088   0.0 /bin/zsh
88065 88041   1.0 Python
 9280 88065 380.4 /Users/me/Library/Android/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64-headless
42657 88041  51.2 /Users/me/.local/bin/claude
 4242     1  99.0 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome
 5555 37088  36.0 (Python)
`;

test("ps rows keep the executable's name only, spaces included", () => {
  const procs = parsePs(PS);
  assert.equal(procs.length, 10);
  assert.deepEqual(procs.find((p) => p.pid === 4242), { pid: 4242, ppid: 1, cpu: 99, name: "Google Chrome" });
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
  const procs = parsePs(" 100 1 0.0 zsh\n 101 100 0.0 Python\n 102 101 0.0 Python\n 200 1 0.0 zsh\n 400 1 0.0 zsh\n");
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
