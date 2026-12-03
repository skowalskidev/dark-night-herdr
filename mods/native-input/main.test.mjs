import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import { sourceAgent } from "../input-target.js";
import { createDelivery, recoveryDraft } from "../input-delivery.js";

const code = fs.readFileSync(new URL("main.js", import.meta.url), "utf8")
  .replace(/^import .*;$/gm, "").replaceAll("export function ", "function ")
  .replace("export default class ", "class ");
const wait = () => new Promise(resolve => setImmediate(resolve));

function fixture(command = null) {
  let expected = "t1", text = "", range = { start: 0, end: 0 };
  const tasks = [], sends = [], callbacks = {}, commands = [];
  const context = vm.createContext({ View: class {}, VirtualListScrollHandle: { new: () => ({ scroll_to_item() {} }) }, sourceAgent, createDelivery, recoveryDraft,
    checking: () => command === null,
    nextCommand: () => { if (command) { const value = command; command = ""; return Promise.resolve(value); } return new Promise(() => {}); },
    run: (...args) => commands.push(args), props: () => ({ root: "/fixture" }),
    agents: () => [{ space: expected, tab: expected, address: expected }],
    focused: () => ({ space: expected, tab: expected, terminal: expected }),
    TextareaState: { new: () => ({ value: () => text, selected_range: () => range,
      set_value(v) { text = v; callbacks.change?.(); }, set_selected_range(v) { range = v; },
      set_auto_grow() {}, set_soft_wrap() {}, focus() {}, on(key, fn) { callbacks[key] = fn; } }) } });
  vm.runInContext(code + "\nglobalThis.Inline = InlineInput;", context);
  const cx = { notify() {}, focus_handle() {}, bind_keys() {}, timer: { after() {}, every() {} },
    spawn(fn) { const promise = Promise.resolve().then(() => fn(cx)); tasks.push(promise); } };
  const app = new context.Inline();
  app.init({}, cx);
  app.request = async (action, target, payload) => {
    if (action === "history") return { history: [] };
    if (action === "send") return new Promise((res, rej) => sends.push({ target, ...payload, res, rej }));
    throw Error(action);
  };
  app.poll();
  return { app, sends, commands, changeTarget(value) { expected = value; app.poll(); },
    type(v) { app.field.set_value(v); app.field.set_selected_range({ start: v.length, end: v.length }); }, value: () => text };
}

test("only explicit submissions send; an ack preserves later typing and queued entries keep their target", async () => {
  const f = fixture();
  f.type("one");
  assert.equal(f.sends.length, 0);
  f.app.submit();
  f.type("two");
  f.app.submit();
  f.type("three");
  await wait();
  assert.equal(f.sends.length, 1);
  f.changeTarget("t2");
  f.type("other terminal");
  f.sends[0].res({ sent: true }); await wait();
  assert.equal(f.sends[1].target, "t1");
  assert.equal(f.sends[1].text, "two");
  f.sends[1].res({ sent: true }); await wait();
  assert.equal(f.value(), "other terminal");
  f.changeTarget("t1");
  assert.equal(f.value(), "three");
});

test("a failed delivery restores failed, queued and edited drafts without retries", async () => {
  const f = fixture();
  f.type("first"); f.app.submit();
  f.type("second"); f.app.submit();
  f.type("editing");
  await wait();
  f.sends[0].rej(Error("unconfirmed")); await wait();
  assert.equal(f.value(), "first\nsecond\nediting");
  assert.equal(f.sends.length, 1);
  assert.equal(f.app.session("t1").message, "unconfirmed");
});

test("stale async selection cannot replace newly edited text", async () => {
  const f = fixture();
  let resolve;
  f.app.request = () => new Promise(r => { resolve = r; });
  f.type("/s");
  f.app.items = [{ value: "skill" }];
  f.app.accept();
  await wait();
  f.type("different");
  resolve({ text: "/skill ", cursor: 7 });
  await wait();
  assert.equal(f.value(), "different");
});

test("an in-flight paste stays on its source tab and never submits", async () => {
  const f = fixture();
  let resolve;
  f.app.request = async action => action === "history" ? { history: [] } : new Promise(r => { resolve = r; });
  f.type("original");
  f.app.import("paste");
  f.app.submit();
  f.changeTarget("t2"); f.type("another draft");
  await wait();
  resolve({ attachments: [{ path: "/fixture/image", name: "image.png" }] }); await wait();
  assert.equal(f.value(), "another draft");
  assert.equal(f.sends.length, 0);
  f.changeTarget("t1");
  assert.equal(f.app.session("t1").draft.attachments.length, 1);
});

test("native submit restores a replaced selection and preserves all surrounding newlines", async () => {
  const f = fixture();
  f.type("one\ntwo\n\n");
  f.type("one\n\n\n\n");
  f.app.field.set_selected_range({ start: 5, end: 5 });
  f.app.nativeSubmit({ shift: false });
  await wait();
  assert.equal(f.sends[0].text, "one\ntwo\n\n");
  assert.equal(f.value(), "");
});

test("Shift+Enter and multiline paste preserve text until submission", async () => {
  const f = fixture();
  f.type("first\nsecond\n");
  f.app.nativeSubmit({ shift: true });
  await wait();
  assert.equal(f.sends.length, 0);
  assert.equal(f.value(), "first\nsecond\n");
});

test("footer uses the textarea's measured height for empty and wrapped drafts", () => {
  const sizes = [];
  const context = vm.createContext({ View: class {}, props: () => ({ layoutNodeId: "message" }),
    settings: () => ({ zoom: 1, font_size: 13, terminal_line_height: 1.2 }),
    run: (_, { px }) => sizes.push(px) });
  vm.runInContext(code + "\nglobalThis.Inline = InlineInput;", context);
  const app = new context.Inline();
  Object.assign(app, { sessions: new Map(), cx: { notify() {} }, rowHeight: 20.5 });
  for (const height of [21, 84, 84, 21]) {
    app.intrinsicHeight = height;
    app.fitFooter();
  }
  assert.deepEqual(sizes, [40, 96, 40]);
});

test("reported font changes refresh metrics and a recovered helper clears its own error", async () => {
  let size = 13, failure = true, count = 0;
  const context = vm.createContext({ View: class {}, props: () => ({ layoutNodeId: "message" }),
    settings: () => ({ font_family: "Fixture", font_size: size, zoom: 1 }),
    window: { bounds: () => ({ x: 0, y: 0, width: 720, height: 480 }) } });
  vm.runInContext(code + "\nglobalThis.Inline = InlineInput;", context);
  const app = new context.Inline();
  const state = { message: "" };
  Object.assign(app, { target: "t1", sessions: new Map([["t1", state]]),
    cx: { notify() {}, spawn(fn) { void fn(); } },
    async request() { count++; if (failure) throw Error("unavailable"); return { row_height: size + 7.5 }; }
  });
  app.refreshMetrics(); await wait();
  assert.equal(state.message, "unavailable");
  failure = false; app.measureAfter = 0; app.refreshMetrics(); await wait();
  assert.equal(state.message, "");
  assert.equal(app.rowHeight, 20.5);
  app.measureAfter = 0; app.refreshMetrics(); await wait();
  assert.equal(count, 2);
  size = 15; app.measureAfter = 0; app.refreshMetrics(); await wait();
  assert.equal(app.rowHeight, 22.5);
});

test("layout paste command preserves the sibling terminal and imports only in the focused field", async () => {
  const terminal = fixture("paste");
  let captures = 0;
  terminal.app.import = () => { captures++; };
  await wait();
  assert.deepEqual(terminal.commands, [["terminal.paste"]]);
  assert.equal(captures, 0);
  const field = fixture("paste");
  field.app.fieldFocused = true;
  field.app.import = () => { captures++; };
  await wait();
  assert.deepEqual(field.commands, []);
  assert.equal(captures, 1);
});

test("overlapping paste hooks consume the clipboard once while file drops remain independent", async () => {
  const f = fixture();
  const calls = [], releases = [];
  f.app.request = (action, _, payload) => { if (action === "history") return Promise.resolve({ history: [] }); calls.push(action); return new Promise(resolve => releases.push(resolve)); };
  f.app.import("paste");
  f.app.import("paste");
  await wait();
  assert.deepEqual(calls, ["paste"]);
  releases.shift()({ attachments: [{ path: "/fixture/a", name: "a.png" }] });
  await wait();
  f.app.import("paste");
  await wait();
  assert.deepEqual(calls, ["paste", "paste"]);
  f.app.import("attach", ["/fixture/drop.png"]);
  await wait();
  assert.deepEqual(calls, ["paste", "paste", "attach"]);
  releases.shift()({ attachments: [] });
  releases.shift()({ attachments: [{ path: "/fixture/drop.png", name: "drop.png" }] });
  await wait();
  assert.equal(f.app.session("t1").imports, 0);
  assert.equal(f.app.session("t1").draft.attachments.length, 2);
});
