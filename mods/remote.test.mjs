import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { stopGroup } from "./background.js";
import { followMachines, isRemoteWorker, OLD_AFTER_MS, oldSince, parseRemote, remoteArgs, unplacedWorkers, withLastKnown } from "./remote.js";

const NOW = 2_000_000_000_000;
const worker = (address, over = {}) => ({ address, state: "live", status: "working", parent: "t1", ...over });
const READY = [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }];
const LOST = [{ name: null, layout: "ready" }, { name: "box", layout: "unavailable" }];

// One Linux machine's answer, its clock 100 s ahead: t3 runs Claude Code as the terminal's own process (named
// after its version), with one held shell, one shell nobody holds, one waiting shell and one subagent.
const there = NOW / 1000 + 100;
const out = (id) => `/var/tmp/claude-1000/-srv-app/s-1/tasks/${id}.output`;
const ANSWER = [
  `@host ${there} 1000 /home/me`,
  "@ps", " 30 1 30 5.0 2.1.0", " 31 30 31 0.0 bash", " 32 31 31 80.0 MainThread", " 33 30 33 0.0 bash", " 40 1 40 99.0 other",
  "@get",
  `t3 ${JSON.stringify({ pid: 30, created_ms: 5, records: {
    b1run: { state: "working", title: "Build the site" }, b2gone: { state: "working", title: "Old run" },
    b3wait: { state: "working", title: "Land it" }, a1sub: { state: "working", title: "Read the docs" } } })}`,
  "t4 ",
  "@sessions", `30 ${JSON.stringify({ pid: 30, sessionId: "s-1", cwd: "/srv/app" })}`,
  "@files",
  `${there - 600} ${there - 60} ${out("b1run")}`, `0 ${there - 300} ${out("b2gone")}`, `${there - 900} ${there - 800} ${out("b3wait")}`,
  `${there - 120} ${there - 5} /home/me/.claude/projects/-srv-app/s-1/subagents/agent-a1sub.jsonl`,
  "@held", "p31", `n${out("b1run")}`, "p33", `n${out("b3wait")}`,
  "@waits", JSON.stringify({ pid: 33, reason: "a lease", since: there - 700, beat: there - 10, every: 60 }),
  "", "@end", "",
].join("\n");

test("a remote worker's background work reads like a local one's, on this computer's clock", () => {
  const got = parseRemote(ANSWER, [worker("box/t3", { created_ms: 5 }), worker("box/t4")], NOW);
  assert.deepEqual([...got.keys()], ["box/t3"], "a terminal without an answer has no rows");
  const w = got.get("box/t3");
  assert.deepEqual(w.items.map((i) => [i.id, i.phase]), [["a1sub", "working"], ["b3wait", "queued"], ["b1run", "working"], ["b2gone", "finished"]]);
  const by = Object.fromEntries(w.items.map((i) => [i.id, i]));
  assert.equal(by.b1run.born, NOW - 600000);
  assert.equal(by.b1run.changed, NOW - 60000);
  assert.equal(by.b2gone.born, null, "no creation time on that file system");
  assert.deepEqual([by.b3wait.wait.reason, by.b3wait.wait.since], ["a lease", NOW - 700000]);
  assert.deepEqual(w.busy.top.map((p) => [p.name, p.cpu]), [["node", 80]]);
  assert.equal(w.busy.total, 85, "its own process counts, another program's doesn't");
});

test("nothing remote can be stopped: no process of the other machine is kept", () => {
  const w = parseRemote(ANSWER, [worker("box/t3")], NOW).get("box/t3");
  assert.equal(w.claude, null);
  assert.ok(w.items.every((i) => i.holders === null));
  const local = [{ pid: 30, ppid: 1, pgid: 30, cpu: 0, name: "claude" }, { pid: 31, ppid: 30, pgid: 31, cpu: 0, name: "bash" }];
  for (const i of w.items) assert.equal(stopGroup({ ...i, phase: "stale" }, local, w.claude), null);
});

test("an answer cut short, empty or from another hc session is not used", () => {
  assert.equal(parseRemote("", [worker("box/t3")], NOW), null);
  assert.equal(parseRemote(ANSWER.replace("@end", ""), [worker("box/t3")], NOW), null);
  assert.equal(parseRemote(ANSWER, [worker("box/t3", { created_ms: 6 })], NOW).size, 0);
});

test("without a holders list no shell is called finished", () => {
  const blind = ANSWER.replace(/@held\n[^@]*/, "");
  const by = Object.fromEntries(parseRemote(blind, [worker("box/t3")], NOW).get("box/t3").items.map((i) => [i.id, i.phase]));
  assert.equal(by.b2gone, "working");
});

test("workers are live remote terminals that report a status; local ones never count", () => {
  assert.equal(isRemoteWorker(worker("box/t3")), true);
  assert.equal(isRemoteWorker(worker("t3")), false);
  assert.equal(isRemoteWorker(worker("box/t3", { state: "finished" })), false);
  assert.equal(isRemoteWorker(worker("box/t3", { status: null })), false, "a plain shell");
  assert.deepEqual(remoteArgs([worker("box/t3"), worker("box/t4")]).slice(2), ["sh", "t3", "t4"]);
});

test("a lost machine keeps its last workers, marked old; one that answers without them forgets them", () => {
  const known = new Map();
  const local = worker("t2"), far = worker("box/t3");
  assert.deepEqual([...followMachines(known, [local, far], READY, NOW).keys()], ["box"]);
  assert.equal(oldSince(known, "box", [local, far], READY, NOW), null);
  assert.deepEqual([...followMachines(known, [local], LOST, NOW + 60000).keys()], [], "a lost machine is not asked");
  assert.deepEqual(withLastKnown([local], known, LOST).map((k) => k.address), ["t2", "box/t3"]);
  assert.equal(oldSince(known, "box", [local], LOST, NOW + 60000), NOW);
  followMachines(known, [local], READY, NOW + 70000);
  assert.equal(known.size, 0);
  const same = [local];
  assert.equal(withLastKnown(same, known, READY), same, "nothing lost: the list itself");
});

test("a failed read marks the machine old only after a while", () => {
  const known = new Map(), all = [worker("box/t3")];
  followMachines(known, all, READY, NOW);
  Object.assign(known.get("box"), { at: NOW, failed: NOW + 10000 });
  assert.equal(oldSince(known, "box", all, READY, NOW + 10000), null);
  assert.equal(oldSince(known, "box", all, READY, NOW + OLD_AFTER_MS + 1), NOW);
  Object.assign(known.get("box"), { at: null });
  assert.equal(oldSince(known, "box", all, READY, NOW + 3600000), null, "never read, still connected: its status is live");
  assert.equal(oldSince(known, "box", all, LOST, NOW + 3600000), NOW + 10000);
});

test("unplaced: remote workers no tree shows, only the topmost, never a local one", () => {
  const all = [worker("t2", { parent: "t99" }), worker("box/t3"), worker("box/t5", { parent: "box/t99" }), worker("box/t6", { parent: "box/t5" })];
  assert.deepEqual(unplacedWorkers(all, new Set(["t1", "box/t3"])).map((k) => k.address), ["box/t5"]);
});

test("the script on a real shell: whole answer, held and finished shells told apart, no arguments sent", async () => {
  const home = mkdtempSync(join(tmpdir(), "remote-")), session = `test-${process.pid}-${Date.now()}`;
  const root = `/tmp/claude-${process.getuid()}`, project = `${root}/-remote-test-${process.pid}`, tasks = `${project}/${session}/tasks`;   // the folder is projectFolder(cwd)
  let held;
  try {
    for (const d of [join(home, ".local/bin"), join(home, ".claude/sessions"), tasks]) mkdirSync(d, { recursive: true });
    const cwd = `/remote/test/${process.pid}`;
    writeFileSync(join(home, ".claude/sessions", `${process.pid}.json`), JSON.stringify({ sessionId: session, cwd }));
    const info = { pid: process.pid, argv: ["claude", 'SECRET "quoted" [x] \\ end'], foreground: { argv: ["SECRET"], pid: process.pid },
      records: { b1held: { state: "working", title: "Held" }, b2free: { state: "working", title: "Free" } } };
    writeFileSync(join(home, "answer.json"), JSON.stringify(info));
    writeFileSync(join(home, ".local/bin/hc"), '#!/bin/sh\ncat "$HOME/answer.json"\n', { mode: 0o755 });
    for (const id of ["b1held", "b2free", "b9other"]) writeFileSync(`${tasks}/${id}.output`, "");
    utimesSync(`${tasks}/b2free.output`, new Date(), new Date(Date.now() - 120000));
    held = openSync(`${tasks}/b1held.output`, "r");   // this test process plays the running shell
    // The arguments the mod passes, run here instead of on another machine.
    const text = await new Promise((ok, no) => execFile("sh", remoteArgs([worker("box/t3")]), { env: { ...process.env, HOME: home }, maxBuffer: 1 << 25 }, (e, o) => (e ? no(e) : ok(o))));
    assert.doesNotMatch(text, /SECRET/);
    const timed = text.slice(text.indexOf("\n@files\n"), text.indexOf("\n@held\n"));
    assert.match(timed, /b2free\.output/);
    assert.doesNotMatch(timed, /b9other/, "only reported records are timed");
    const w = parseRemote(text, [worker("box/t3")], Date.now()).get("box/t3");
    const by = Object.fromEntries(w.items.map((i) => [i.id, i]));
    assert.equal(by.b1held.phase, "working");
    assert.equal(by.b2free.phase, "finished");
    assert.ok(Math.abs(Date.now() - by.b2free.changed - 120000) < 10000);
  } finally {
    if (held !== undefined) closeSync(held);
    rmSync(home, { recursive: true, force: true });
    rmSync(project, { recursive: true, force: true });
  }
});
