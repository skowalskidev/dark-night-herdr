// The Agents sidebar drawn with stand-in host functions: remote workers' rows, and local rows left as they were.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as background from "./background.js";
import * as profiles from "./profiles.js";
import * as remote from "./remote.js";
import * as roles from "./roles.js";
import * as settle from "./settle.js";
import * as sidebar from "./sidebar.js";

const source = readFileSync(new URL("dark-night-agents/main.js", import.meta.url), "utf8")
  .replace(/^import .*;$/gm, "").replace("export default class ", "class ");

// A drawn element: its calls in order, with children nested. Handlers are left out.
function element(kind, ...args) {
  const node = { kind, args, calls: [], children: [] };
  const self = new Proxy({ node }, { get(o, name) {
    if (name === "node") return node;
    return (...a) => {
      if (name === "when") { if (a[0]) a[1](self); }
      else if (name === "child") node.children.push(a[0]?.node ?? a[0]);
      else if (name === "children") node.children.push(...[...a[0]].map((c) => c?.node ?? c));
      else node.calls.push([name, ...a.filter((x) => typeof x !== "function")]);
      return self;
    };
  } });
  return self;
}
const theme = () => new Proxy({ working: "#112233" }, { get: (o, k) => o[k] ?? "#808080" });
const call = (node, name) => node.calls.find((c) => c[0] === name)?.slice(1);
const walk = (node, seen = []) => { if (node && typeof node === "object") { seen.push(node); node.children.forEach((c) => walk(c, seen)); } return seen; };
const text = (node) => walk(node).flatMap((n) => n.children.filter((c) => typeof c === "string")).join(" ");
const spins = (node) => walk(node).some((n) => call(n, "spin"));

const claude = { name: "Claude Code", agent: true };
const lead = { address: "t1", pane: "p1", space: "s1", space_name: "Lead", tab: "b1", tab_name: "1", status: "working", program: claude, title: "Lead", seq: 1, pinned: false, focused: false };
const term = (address, over = {}) => ({ address, state: "live", status: "working", parent: "t1", name: address, labels: {}, program: claude, ...over });
const T1 = term("t1", { parent: null }), LOCAL = term("t2"), FAR = term("box/t3", { name: "far-build" });

function answer(id) {
  return [`@host ${Math.floor(Date.now() / 1000)} 1000 /home/me`, "@ps", " 30 1 30 0.0 claude", "@get",
    `${id} ${JSON.stringify({ pid: 30, records: { b1x: { state: "working", title: "Remote site build" } } })}`, "@sessions", "@files", "@waits", "@end", ""].join("\n");
}

// far: what the call to the other machine returns (a promise, or a value).
function fixture({ far = () => ({ code: 0, stdout: answer("t3") }) } = {}) {
  const live = { terminals: [T1, FAR, LOCAL], machines: [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }] };
  const asked = [], pending = [];
  const said = (stdout, code = 0) => Promise.resolve({ code, stdout, stderr: "" });
  const store = new Map();
  const names = {
    ...background, ...profiles, ...remote, ...roles, ...settle, ...sidebar,
    followRoles: async () => {},
    View: class {}, div: () => element("div"), svg: (p) => element("svg", p), image: (p) => element("image", p),
    v_flex: () => element("v_flex"), h_flex: () => element("h_flex"),
    InputState: { new: () => ({ on() {}, value: () => "", focus() {}, blur() {} }) },
    profileHeader: () => element("profile"), profileDivider: () => element("rule"), openProfileMenu() {}, saveProfileLabel() {},
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    agents: () => [{ ...lead }], terminals: () => live.terminals, machines: () => live.machines, panes: () => [], spaces: () => [],
    focused: () => null, run() {}, theme, shared: () => undefined, setShared() {}, setAgentOrder() {}, openOverlay() {}, closeOverlay() {},
    props: () => null, window: () => ({ visible: true }), layout: () => ({ id: "sidebar", size: { px: 268 } }),
    watchFolder() {}, readTextFile: async () => null, home: () => "/h", appHome: () => "/h/app", checking: () => false, notify() {},
    hc: () => said(JSON.stringify({ pid: 10, records: { b1l: { state: "working", title: "Local tests" } } })),
    exec: (command, args, options) => {
      if (options?.on) { asked.push([options.on, ...args.slice(3)]); return Promise.resolve().then(far); }
      return said(command === "ps" ? " 10 1 10 0.0 zsh\n 11 10 11 0.0 claude" : command === "id" ? "501" : "");
    },
  };
  const Agents = new Function(...Object.keys(names), `${source}\nreturn Agents;`)(...Object.values(names));
  const cx = { notify() {}, timer: { every() {}, after() {} }, spawn(fn) { const p = Promise.resolve(fn(cx)); pending.push(p); return p; } };
  const app = new Agents();
  app.init({}, cx);
  // Every row in drawing order: id → element.
  const rows = () => new Map(walk(app.render(cx).node).filter((n) => /^(?:ag|sub|bg)-|^elsewhere$/.test(call(n, "id")?.[0] ?? "")
    && call(n, "id")[0] !== "ag-list" && !/^ag-(?:load|sort)$/.test(call(n, "id")[0])).map((n) => [call(n, "id")[0], n]));
  const turn = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
  return { app, live, asked, rows, turn, scan: async () => { app.scan(cx); await turn(); } };
}

test("control: local rows are the same with and without a remote worker", async () => {
  const mixed = fixture(), alone = fixture();
  alone.live.terminals = [T1, LOCAL];
  await mixed.turn(); await alone.turn();
  const a = mixed.rows(), b = alone.rows();
  assert.deepEqual([...b.keys()], ["ag-t1", "bg-t1-b1l", "sub-t2"]);
  assert.deepEqual(a.get("bg-t1-b1l"), b.get("bg-t1-b1l"));
  assert.deepEqual(a.get("sub-t2"), b.get("sub-t2"));
  assert.deepEqual(call(a.get("sub-t2"), "pl"), [39]);
  assert.equal(call(a.get("sub-t2"), "tooltip"), undefined);
  assert.match(text(a.get("bg-t1-b1l")), /Local tests/);
  assert.equal(spins(a.get("bg-t1-b1l")), true);
});

test("a remote worker's background work shows right under its row", async () => {
  const f = fixture();
  await f.turn();
  const rows = f.rows();
  assert.deepEqual([...rows.keys()], ["ag-t1", "bg-t1-b1l", "sub-box/t3", "bg-box/t3-b1x", "sub-t2"]);
  assert.match(text(rows.get("bg-box/t3-b1x")), /Remote site build/);
  assert.equal(spins(rows.get("bg-box/t3-b1x")), true);
  assert.deepEqual(call(rows.get("sub-box/t3"), "tooltip"), ["Working on box"]);
});

test("a remote worker under no listed agent gets a row in its own section; a local one still doesn't", async () => {
  const f = fixture();
  f.live.terminals = [T1, term("t7", { parent: "t99" }), term("box/t3", { parent: "box/t99", status: "done" })];
  await f.scan();
  const rows = f.rows();
  assert.deepEqual([...rows.keys()].slice(-3), ["elsewhere", "sub-box/t3", "bg-box/t3-b1x"]);
  assert.match(text(rows.get("elsewhere")), /Other machines/);
  assert.deepEqual(call(rows.get("sub-box/t3"), "tooltip"), ["Finished on box"]);
  assert.equal(rows.has("sub-t7"), false);
});

test("a machine that never answers: asked once, and the local rows don't wait for it", async () => {
  const f = fixture({ far: () => new Promise(() => {}) });
  await f.scan(); await f.scan(); await f.scan();
  assert.deepEqual(f.asked, [["box", "t3"]]);
  assert.match(text(f.rows().get("bg-t1-b1l")), /Local tests/);
});

test("one call per machine per scan, however many workers it has", async () => {
  const f = fixture();
  await f.turn();
  f.asked.length = 0;
  f.live.terminals = [T1, FAR, term("box/t4"), term("two/t3"), LOCAL];
  await f.scan();
  assert.deepEqual(f.asked, [["box", "t3", "t4"], ["two", "t3"]]);
});

test("an unreachable machine keeps its last rows, marked old and still, and is not asked", async () => {
  const f = fixture();
  await f.turn();
  f.asked.length = 0;
  f.live.terminals = [T1, LOCAL];
  f.live.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "unavailable" }];
  await f.scan();
  const rows = f.rows();
  assert.deepEqual(f.asked, []);
  assert.match(text(rows.get("sub-box/t3")), /box \u00b7 old <1m/);
  assert.match(call(rows.get("sub-box/t3"), "tooltip")[0], /can't be reached\. Last known state/);
  assert.equal(spins(rows.get("sub-box/t3")), false);
  assert.equal(spins(rows.get("bg-box/t3-b1x")), false);
  assert.equal(spins(rows.get("bg-t1-b1l")), true, "local work goes on");
  f.live.machines = [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }];
  await f.scan();
  assert.equal(f.rows().has("sub-box/t3"), false, "back without that worker: it ended");
});
