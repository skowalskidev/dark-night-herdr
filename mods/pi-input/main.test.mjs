import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import { machineOf } from "../sidebar.js";
import { sourceAgent as sharedSourceAgent } from "../input-target.js";

// Load pure routing glue without a Herdr host or executing a terminal command.
let code = fs.readFileSync(new URL("./main.js", import.meta.url), "utf8")
  .replace(/^import .*;$/gm, "")
  .replaceAll("export function ", "function ")
  .replace("export default class ", "class ");
code += "\n globalThis.api = { inputTerminal, sourceAgent, withInputTerminal, PiInputBridge };";
const context = vm.createContext({ View: class {}, machineOf, sourceAgent: sharedSourceAgent });
vm.runInContext(code, context);
const { sourceAgent, withInputTerminal } = context.api;

test("input focus retains its source, and switching spaces never retains another space's target", () => {
  const all = [{ address: "t7", space: "one", tab: "a" }, { address: "box/t8", space: "two", tab: "b" }];
  assert.equal(sourceAgent(all, { space: "one", tab: "a", terminal: "t7" }, null).address, "t7");
  assert.equal(sourceAgent(all, { space: "one", tab: "a", terminal: "t-input" }, "t7").address, "t7");
  assert.equal(sourceAgent(all, { space: "two", tab: "b", terminal: "t-input" }, "t7").address, "box/t8");
  assert.equal(sourceAgent(all, { space: "empty", tab: "c" }, "t7"), null);
});

test("changing the input terminal preserves the complete terminal layout and clears stale input", () => {
  const tree = { id: "root", children: [{ id: "main", content: { tab: "active" } }, { id: "pi-input-terminal", content: { mod: "pi-input" } }] };
  const changed = withInputTerminal(tree, "t-input");
  assert.equal(changed.children[1].content.terminal, "t-input");
  assert.equal(JSON.stringify(changed.children[0]), JSON.stringify(tree.children[0]));
  assert.equal(tree.children[1].content.mod, "pi-input");
  assert.equal(withInputTerminal(changed, null).children[1].content.props.placeholder, true);
});

function bridgeFixture({ displayed = null, live, verified, hc }) {
  let tree = { id: "pi-input", children: [{ id: "pi-input-manager" }] };
  if (displayed) tree = withInputTerminal(tree, displayed);
  const writes = [], tasks = [];
  const bridge = new context.api.PiInputBridge();
  Object.assign(bridge, { ready: new Map(verified), pending: new Set(), target: { address: "t4" } });
  Object.assign(context, {
    layout: () => tree, terminals: () => live, props: () => ({ root: "/root" }), hc,
    run(command, args) { assert.equal(command, "layout.set"); tree = args.layout; writes.push(tree.children.at(-1).content.terminal ?? null); }
  });
  bridge.source = () => bridge.target;
  const cx = { notify() {}, spawn(fn) { tasks.push(fn(cx)); } };
  return { bridge, writes, tasks, ensure() { bridge.ensure(bridge.target, cx); } };
}

test("switch directly to a verified live child and retain it across renders without argv", () => {
  const fixture = bridgeFixture({
    displayed: "t3", live: [{ address: "t3", state: "live" }, { address: "t5", state: "live" }],
    verified: [["t2", "t3"], ["t4", "t5"]], hc: assert.fail
  });
  fixture.ensure();
  fixture.ensure();
  assert.deepEqual(fixture.writes, ["t5"]);
});

test("reconcile a pruned footer and a missing cached child from actual hc discovery", async () => {
  const live = [{ address: "t6", state: "live", name: "pi-input-t4" }];
  const verified = { ...live[0], argv: ["python3", "/root/scripts/input/install.py", "run", "--target", "t4"] };
  const fixture = bridgeFixture({
    live, verified: [["t4", "t5"]],
    hc: async args => {
      assert.deepEqual([...args], ["get", "--json", "pi-input-t4"]);
      return { code: 0, stdout: JSON.stringify(verified) };
    }
  });
  fixture.ensure();
  await Promise.all(fixture.tasks);
  fixture.ensure();
  assert.deepEqual(fixture.writes, ["t6"]);
});

test("an unverified previous child is hidden while the new target resolves", () => {
  const fixture = bridgeFixture({
    displayed: "t3", live: [{ address: "t3", state: "live", name: "pi-input-t2" }],
    verified: [["t2", "t3"]], hc: assert.fail
  });
  fixture.ensure();
  assert.deepEqual(fixture.writes, [null]);
});

test("native checker initializes the manager before a layout exists", () => {
  Object.assign(context, { checking: () => true, layout: assert.fail, props: assert.fail });
  const bridge = new context.api.PiInputBridge();
  bridge.init({}, { spawn: assert.fail });
  assert.equal(bridge.displayed, null);
  assert.equal(context.api.inputTerminal(null), null);
});

test("late discovery after a space switch never displays or focuses the old target", async () => {
  let resolve;
  const fixture = bridgeFixture({ live: [], verified: [], hc: () => new Promise(r => { resolve = r; }) });
  fixture.ensure();
  fixture.bridge.target = { address: "t1" };
  resolve({ code: 0, stdout: JSON.stringify({ state: "live", name: "pi-input-t4", address: "t8",
    argv: ["python3", "/root/scripts/input/install.py", "run", "--target", "t4"] }) });
  await Promise.all(fixture.tasks);
  assert.deepEqual(fixture.writes, []);
  assert.equal(fixture.bridge.activeChild(), null);
});

test("native launch pins the chosen source before scheduling and runs only on demand", async () => {
  const calls = [], tasks = [];
  let selected = { address: "remote/t9" };
  const bridge = new context.api.PiInputBridge();
  bridge.source = () => selected;
  Object.assign(context, { checking: () => false, props: () => ({ root: "/local/config" }),
    exec: async (program, args) => { calls.push([program, ...args]); return { code: 0 }; } });
  const cx = { spawn(fn) { tasks.push(fn); }, notify() {} };
  bridge.openNative(cx);
  selected = null;
  bridge.openNative(cx);
  assert.equal(tasks.length, 1);
  await tasks[0](cx);
  assert.deepEqual(calls, [["python3", "/local/config/scripts/input/install.py", "native", "--target", "remote/t9"]]);
  selected = { address: "t4" };
  context.props = () => ({});
  bridge.openNative(cx);
  await tasks[1](cx);
  assert.match(bridge.nativeError.message, /installation root is missing/);
  assert.equal(calls.length, 1);
  context.checking = () => true;
  bridge.source = assert.fail;
  bridge.openNative(cx);
  assert.equal(tasks.length, 2);
});

test("paste command preserves shell paste and suppresses stale companion paste during a switch", async () => {
  const bridge = new context.api.PiInputBridge();
  const actions = [];
  let focusedTerminal = { pane: "p1", terminal: "t3" };
  let tree = { id: "root", children: [] };
  let live = [{ address: "t3", name: "shell" }];
  bridge.ready = new Map();
  Object.assign(context, {
    focused: () => focusedTerminal, layout: () => tree, terminals: () => live,
    run: name => actions.push(name), hc: async args => actions.push([...args])
  });
  await bridge.paste(null);
  assert.deepEqual(actions, ["terminal.paste"]);
  focusedTerminal = { pane: null, terminal: "t5" };
  live = [{ address: "t5", name: "pi-input-box-t2" }];
  await bridge.paste(null);
  live = [];
  tree = { id: "pi-input-terminal", content: { terminal: "t5" } };
  await bridge.paste(null);
  tree = { id: "root" };
  bridge.ready.set("box/t2", "t5");
  await bridge.paste(null);
  assert.deepEqual(actions, ["terminal.paste"]);
  await bridge.paste("t5");
  assert.deepEqual(actions, ["terminal.paste", ["keys", "t5", "ctrl+v"]]);
});
