import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import { recipients, silentAgent, sourceAgent } from "../input-target.js";
import { createDelivery, recoveryDraft } from "../input-delivery.js";
import { createSkillIndex, skillToken } from "../skill-index.js";
import { frameStyle, inputOutline, contrastRatio, sendButtonStyle, mix } from "../styles.js";

const code = fs.readFileSync(new URL("main.js", import.meta.url), "utf8")
  .replace(/^import .*;$/gm, "").replaceAll("export function ", "function ")
  .replace("export default class ", "class ");
const wait = () => new Promise(resolve => setImmediate(resolve));

function store(initial = {}) {
  const data = { ...initial };
  return { data, getItem: key => data[key] ?? null, setItem: (key, value) => { data[key] = String(value); } };
}

function fixture(command = null, extra = {}) {
  let expected = "t1", text = "", range = { start: 0, end: 0 };
  const tasks = [], sends = [], callbacks = {}, commands = [], bindings = [], grow = [];
  const context = vm.createContext({ View: class {}, inputOutline, sendButtonStyle, settings: () => ({ font_size: 13, zoom: 1, terminal_line_height: 1.2 }), VirtualListScrollHandle: { new: () => ({ scroll_to_item() {} }) }, recipients, sourceAgent, createDelivery, recoveryDraft, createSkillIndex, skillToken,
    checking: () => command === null, localStorage: store(),
    nextCommand: () => { if (command) { const value = command; command = ""; return Promise.resolve(value); } return new Promise(() => {}); },
    run: (...args) => commands.push(args), props: () => ({ root: "/fixture" }),
    agents: () => [{ space: expected, tab: expected, address: expected }],
    panes: () => [], terminals: () => [],
    focused: () => ({ space: expected, tab: expected, terminal: expected }),
    TextareaState: { new: () => ({ value: () => text, selected_range: () => range,
      set_value(v) { text = v; callbacks.change?.(); }, set_selected_range(v) { range = v; },
      set_auto_grow(...rows) { grow.push(rows); }, set_soft_wrap() {}, focus() {}, on(key, fn) { callbacks[key] = fn; } }) }, ...extra });
  vm.runInContext(code + "\nglobalThis.Inline = InlineInput;", context);
  const cx = { notify() {}, focus_handle() {}, bind_keys(list) { bindings.push(...list); }, timer: { after() {}, every() {} },
    sleep: () => new Promise(() => {}), spawn(fn) { const promise = Promise.resolve().then(() => fn(cx)); tasks.push(promise); } };
  const app = new context.Inline();
  app.init({}, cx);
  app.request = async (action, target, payload) => {
    if (action === "history") return { history: [] };
    if (action === "skills") return { skills: [{name: "tools:verify", description: "Verify the result"}, {name: "tools:work-full", description: "Detailed workflow"}] };
    if (action === "preview") return { attachments: [] };
    if (action === "send") return new Promise((res, rej) => sends.push({ target, ...payload, res, rej }));
    throw Error(action);
  };
  app.poll();
  return { app, context, cx, sends, commands, bindings, grow, changeTarget(value) { expected = value; app.poll(); },
    type(v) { app.field.set_selected_range({ start: v.length, end: v.length }); app.field.set_value(v); }, value: () => text };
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

// After a restart of the computer Herdr resumes a chat by its command, and its program can run on without ever
// reporting a state: Herdr then lists no agent, and the field had nobody to send to.
const python = "/opt/python/Python", launched = { name: "Python", argv: [python, "/home/me/claude-launch.py", "--resume", "fixture"] };
const silent = (foreground, status = null) => ({
  agents: () => [],
  panes: () => [{ pane: "p1", terminal: "t1", tab: "t1", status }],
  terminals: () => [{ address: "t1", state: "live", status, foreground }]
});

test("a chat that never reported a state takes a drop, picked files, a paste, a draft and a send", async () => {
  const localStorage = store(), f = fixture("", { localStorage, ...silent(launched), pickFiles: async () => ["/picked.zip"] });
  const { request } = f.app, asked = [];
  f.app.request = async (action, target, payload) => {
    if (action !== "attach" && action !== "paste") return request(action, target, payload);
    asked.push([action, target]);
    return { attachments: (payload?.attachments ?? ["/pasted.png"]).map(path => ({ path, name: path.slice(1), kind: "file" })) };
  };
  assert.equal(f.app.target, "t1");
  f.app.import("attach", ["/dropped.zip"]);
  f.app.pickAttachments();
  f.app.import("paste");
  await wait(); await wait();
  assert.deepEqual(asked.map(call => call.join(" ")).sort(), ["attach t1", "attach t1", "paste t1"]);
  f.type("look at these");
  f.app.poll();
  assert.equal(JSON.parse(localStorage.data.drafts).t1.text, "look at these");
  f.app.submit();
  await wait();
  assert.equal(f.sends.length, 1);
  assert.equal(f.sends[0].target, "t1");
  assert.deepEqual(Array.from(f.sends[0].attachments, item => item.path).sort(), ["/dropped.zip", "/pasted.png", "/picked.zip"]);
});

test("a first state report later keeps the text already typed", () => {
  let reported = false;
  const f = fixture("", { ...silent(launched), agents: () => reported ? [{ space: "t1", tab: "t1", address: "t1" }] : [] });
  f.type("half a sentence");
  reported = true;
  f.app.poll();
  assert.equal(f.value(), "half a sentence");
  assert.equal(f.app.target, "t1");
});

test("only a program that is Claude or Codex counts as a chat without a report", () => {
  for (const [name, argv, agent] of [
    ["Python", launched.argv, true],
    ["claude", ["claude", "--resume", "fixture"], true],
    ["codex", ["codex"], true],
    ["node", ["node", "/lib/codex/bin/codex.js", "resume"], true],
    ["2.1.335", ["/home/me/.local/share/claude/versions/2.1.335", "--resume", "fixture"], true],
    ["Python", [python, "/home/me/report.py", "claude"], false],
    ["Python", [python, "-m", "claude"], false],
    ["vim", ["vim", "claude.md"], false],
    ["tail", ["tail", "claude.log"], false],
    ["zsh", ["zsh", "/home/me/claude-launch.sh"], false],
    ["zsh", ["-zsh"], false]
  ]) {
    assert.equal(silentAgent({ name, argv }), agent, argv.join(" "));
    assert.equal(fixture("", silent({ name, argv })).app.target, agent ? "t1" : null, argv.join(" "));
  }
  assert.equal(silentAgent(null), false);
  // A program that has reported is Herdr's to list; another tab's chat is nobody's recipient here.
  assert.equal(fixture("", silent(launched, "idle")).app.target, null);
  assert.equal(fixture("", { ...silent(launched), panes: () => [{ pane: "p1", terminal: "t1", tab: "t9", status: null }] }).app.target, null);
});

test("unsent text, attachments and other terminals' drafts are there again after a reload", async () => {
  const localStorage = store(), file = { path: "/a.png", name: "a.png" };
  const before = fixture("", { localStorage });
  before.type("half a sentence");
  before.app.session("t1").draft.attachments.push(file);
  before.changeTarget("t2");
  before.type("for the second terminal");
  before.app.poll();
  const after = fixture("", { localStorage });
  assert.equal(after.value(), "half a sentence");
  assert.deepEqual(JSON.parse(JSON.stringify(after.app.session("t1").draft.attachments)), [file]);
  after.changeTarget("t2");
  assert.equal(after.value(), "for the second terminal");
  assert.equal(after.sends.length, 0);
  after.type("");
  after.app.poll();
  assert.deepEqual(Object.keys(JSON.parse(localStorage.data.drafts)), ["t1"]);
});

test("a reload during a send: what the history holds is gone, the rest returns as text and is never sent again", async () => {
  const localStorage = store();
  const before = fixture("", { localStorage });
  before.type("arrived"); before.app.submit();
  before.type("still waiting"); before.app.submit();
  before.type("typed after");
  before.app.poll();
  const arrived = JSON.parse(localStorage.data.drafts).t1.sending[0].delivery;
  const after = fixture("", { localStorage });
  after.app.request = async action => action === "history" ? { history: [{ target: "t1", text: "arrived", attachments: [], delivery: arrived }] } : {};
  await wait();
  assert.equal(after.value(), "still waiting\ntyped after");
  assert.match(after.app.session("t1").message, /Check the terminal/);
  assert.equal(after.sends.length, 0);
  after.app.poll();
  assert.deepEqual(JSON.parse(localStorage.data.drafts).t1.sending, []);
});

test("a send that outlived the reload is ended first, and one that arrived meanwhile does not come back", async () => {
  const localStorage = store(), before = fixture("", { localStorage }), asked = [];
  before.type("late"); before.app.submit();
  before.app.poll();
  const { delivery } = JSON.parse(localStorage.data.drafts).t1.sending[0];
  const after = fixture("", { localStorage });
  after.app.request = async (action, target, payload) => {
    asked.push(action);
    if (action === "recall") assert.equal(payload.delivery, delivery);
    return action === "history" ? { history: asked.includes("recall") ? [{ target: "t1", text: "late", attachments: [], delivery }] : [] } : { ended: true };
  };
  await wait();
  assert.deepEqual(asked.filter(a => a !== "skills"), ["history", "recall", "history"]);
  assert.equal(after.value(), "");
  assert.equal(after.app.session("t1").history.length, 1);
});

test("a damaged store starts empty, and recalled history never replaces the kept draft", async () => {
  assert.equal(fixture("", { localStorage: store({ drafts: "{broken" }) }).value(), "");
  assert.equal(fixture("", { localStorage: store({ drafts: '{"t1":{"text":5}}' }) }).value(), "");
  const localStorage = store(), f = fixture("", { localStorage });
  await wait();
  f.app.session("t1").history.push({ target: "t1", text: "old", attachments: [] });
  f.type("mine");
  f.app.browse(-1);
  f.app.poll();
  assert.equal(f.value(), "old");
  assert.equal(JSON.parse(localStorage.data.drafts).t1.text, "mine");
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

test("cached native completion and acceptance preserve preceding text and chain without a subprocess", async () => {
  const f = fixture();
  await f.app.index.start();
  f.app.request = () => { throw Error("Typing must not invoke a subprocess"); };
  f.type("please /verify");
  assert.equal(f.app.items[0].value, "tools:verify");
  assert.equal(f.app.items[0].description, "Verify the result");
  f.app.accept();
  assert.equal(f.value(), "please /tools:verify ");
  f.type(f.value() + "/full");
  f.app.accept();
  assert.equal(f.value(), "please /tools:verify /tools:work-full ");
  assert.equal(f.sends.length, 0);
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
  f.app.request = (action, _, payload) => { if (action === "history") return Promise.resolve({ history: [] }); if (action === "preview") return Promise.resolve({ attachments: [] }); calls.push(action); return new Promise(resolve => releases.push(resolve)); };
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


test("thumbnail metadata is fetched once per path and never changes the submitted original", async () => {
  const f = fixture(), state = f.app.session("t1");
  const original = {path: "/fixture/owned/original.png", name: "original.png"};
  state.draft.attachments = [original];
  let reads = 0;
  const send = f.app.request;
  f.app.request = async (action, target, payload) => {
    if (action !== "preview") return send(action,target,payload);
    reads++;
    assert.equal(payload.attachments[0],original.path);
    return {attachments:[{...original,thumbnail:"/fixture/owned/previews/small.png",thumbnail_asset:"data/dark-night-previews/t1/small.png",preview_asset:"data/dark-night-previews/t1/large.png",width:256,height:128}]};
  };
  f.app.loadPreviews(); f.app.loadPreviews(); await wait();
  f.app.loadPreviews(); await wait();
  assert.equal(reads,1);
  assert.equal(state.draft.attachments[0].path,original.path);
  assert.equal(f.app.previews.get(original.path).thumbnail,"/fixture/owned/previews/small.png");
  f.app.submit(); await wait();
  assert.equal(f.sends[0].attachments[0].path,original.path);
});

test("removing a thumbnail changes only its recipient draft and leaves later sends explicit", () => {
  const f=fixture();
  f.app.session("t1").draft.attachments=[{path:"/fixture/a"},{path:"/fixture/b"}];
  f.changeTarget("t2");
  f.app.session("t2").draft.attachments=[{path:"/fixture/a"}];
  f.app.removeAttachment("t1","/fixture/a");
  assert.deepEqual(Array.from(f.app.session("t1").draft.attachments,x=>x.path),["/fixture/b"]);
  assert.equal(f.app.session("t2").draft.attachments.length,1);
  assert.equal(f.sends.length,0);
});

test("thumbnail and preview bounds preserve portrait and landscape aspect ratios", () => {
  const context=vm.createContext({View:class{}});
  vm.runInContext(code+"\nglobalThis.fit=imageSize;",context);
  assert.deepEqual({...context.fit({width:400,height:200},64,64)},{width:64,height:32});
  assert.deepEqual({...context.fit({width:200,height:400},64,64)},{width:32,height:64});
  assert.deepEqual({...context.fit({width:400,height:200},640,480)},{width:640,height:320});
});


test("background catalog refresh cannot reopen suggestions after the field blurs", async () => {
  const f=fixture();
  await f.app.index.start();
  f.app.fieldFocused=true;
  f.type("please /verify");
  assert.equal(f.app.items.length,1);
  f.app.fieldFocused=false;
  f.app.dismiss();
  await f.app.index.refresh();
  assert.equal(f.app.items.length,0);
  assert.equal(f.value(),"please /verify");
});


test("image preview and remove controls use the native element API and private normalized derivatives", () => {
  const nodes=[];
  function element(kind,path) {
    const node={kind,path,children:[]}; nodes.push(node);
    for (const method of ["id","w","h","flex_none","flex","items_center","justify_center","rounded","overflow_hidden","bg","cursor_pointer","tooltip","accessibility_label","text_size","text_color","truncate","gap","p","items_start"]) {
      node[method]=function(value) {this[method+"Value"]=value;return this;};
    }
    node.child=function(value){this.children.push(value);return this;};
    node.trigger=function(value){this.triggerNode=value;return this;};
    node.content=function(value){this.contentNode=value;return this;};
    node.on_click=function(fn){this.click=fn;return this;};
    return node;
  }
  const context=vm.createContext({View:class{},div:()=>element("div"),image:path=>element("image",path),
    h_flex:()=>element("row"),v_flex:()=>element("column"),Button:{new:key=>{const node=element("button");node.key=key;return node;}},
    HoverCard:{new:()=>element("hover")},window:{bounds:()=>({width:1200,height:800})}});
  vm.runInContext(code+"\nglobalThis.Inline=InlineInput;",context);
  const app=new context.Inline(), original="/fixture/owned/original.jpg";
  Object.assign(app,{target:"t1",previews:new Map([[original,{thumbnail:"/fixture/owned/previews/small.png",preview:"/fixture/owned/previews/large.png",thumbnail_asset:"data/dark-night-previews/t1/small.png",preview_asset:"data/dark-night-previews/t1/large.png",width:256,height:128}]])});
  let removed, opened;
  app.openAttachment=(target,item)=>{opened={target,path:item.path};};
  app.removeAttachment=(target,path)=>{removed={target,path};};
  app.attachment({path:original,name:"original.jpg"},{raised:"#222",popover:"#111"},1);
  assert.deepEqual(nodes.filter(n=>n.kind==="image").map(n=>n.path),["data/dark-night-previews/t1/small.png","data/dark-night-previews/t1/large.png"]);
  const small=nodes.find(n=>n.kind==="image");
  assert.equal(small.wValue,64); assert.equal(small.hValue,32); assert.equal(small.roundedValue,4);
  const button=nodes.find(n=>n.kind==="button"&&n.key.startsWith("remove-"));
  assert.deepEqual(button.children,["×"]);
  let stopped=false;
  button.click(null,{stop_propagation(){stopped=true;}});
  assert.equal(stopped,true);
  assert.deepEqual(removed,{target:"t1",path:original});
  assert.ok(nodes.some(n=>n.kind==="hover"));
  nodes.find(n=>n.kind==="button"&&n.key.startsWith("thumbnail-")).click(null,{stop_propagation(){}});
  assert.deepEqual(opened,{target:"t1",path:original});
});


test("field outline resolves pane radius and live focused tokens in light and dark themes", () => {
  const pane={radius:10,border:{width:1,color:"border"},focus:{width:1,color:"accent"}};
  for(const colors of [{border:"#444444",accent:"#b0c8ff",input:"#111111",background:"#000000",foreground:"#c4c6cc",muted:"#999999"},{border:"#777777",accent:"#274c99",input:"#ffffff",background:"#fafafa",foreground:"#000000",muted:"#444444"}]) {
    assert.deepEqual(frameStyle(colors,pane,false),{border:colors.border,background:colors.background,foreground:colors.foreground,muted:colors.muted,radius:10});
    assert.deepEqual(frameStyle(colors,pane,true),{border:colors.accent,background:colors.background,foreground:colors.foreground,muted:colors.muted,radius:10});
  }
  assert.equal(frameStyle({border:"#444444"},{radius:14},false).radius,14);
});

test("full-image click opens only its original file through macOS without submitting", async () => {
  const calls=[],tasks=[];
  const context=vm.createContext({View:class{},exec:async(...args)=>{calls.push(args);return{code:0};}});
  vm.runInContext(code+"\nglobalThis.Inline=InlineInput;",context);
  const app=new context.Inline();app.cx={spawn(fn){tasks.push(fn());}};
  app.openAttachment("t1",{path:"/fixture/original image.png",name:"original image.png"});
  app.openAttachment("t1",{path:"/fixture/bundle.zip",name:"bundle.zip",kind:"archive"});
  app.openAttachment("t1",{path:"/fixture/notes.md",name:"notes.md",kind:"text"});
  await Promise.all(tasks);
  assert.equal(calls.length,3);
  assert.ok(calls.every(call=>call[0]==="/usr/bin/open"));
  assert.deepEqual(Array.from(calls[0][1]),["/fixture/original image.png"]);
  assert.deepEqual(Array.from(calls[1][1]),["-R","/fixture/bundle.zip"],"an archive is revealed, never expanded");
  assert.deepEqual(Array.from(calls[2][1]),["-R","/fixture/notes.md"]);
});


test("terminal background remains the source while field text stays readable in mixed palettes",()=>{
 const colors={background:"#000000",foreground:"#000000",accent_foreground:"#ffffff",muted:"#444444",border:"#808080",accent:"#000080"};
 const frame=frameStyle(colors,{radius:10},true);
 assert.equal(frame.background,colors.background);
 assert.equal(frame.foreground,colors.accent_foreground);
 assert.equal(frame.muted,colors.accent_foreground);
});

test("every bound key has a rendered handler: keys are bound only under the context of the state that claims them", async () => {
  const f = fixture();
  f.app.renderContext = f.context;
  const byContext = {};
  for (const b of f.bindings) {
    assert.match(b.context, /^HerdrInline(Menu|History|Field) > Input$/, b.keystroke + " is scoped to the field, never every Input");
    (byContext[b.context] ??= {})[b.keystroke] = b.action;
  }
  assert.deepEqual(byContext["HerdrInlineMenu > Input"], { "ctrl-p": "herdr_inline_previous", "ctrl-n": "herdr_inline_next",
    up: "herdr_inline_up", down: "herdr_inline_down", tab: "herdr_inline_accept", escape: "herdr_inline_dismiss" });
  assert.deepEqual(byContext["HerdrInlineHistory > Input"], { "ctrl-p": "herdr_inline_previous", "ctrl-n": "herdr_inline_next",
    up: "herdr_inline_up", down: "herdr_inline_down" });
  assert.deepEqual(byContext["HerdrInlineField > Input"], { "ctrl-p": "herdr_inline_previous", "ctrl-n": "herdr_inline_next" },
    "a typed draft leaves arrows, Tab and Escape to the textarea");
  assert.equal(f.bindings.find(b => b.keystroke === "enter"), undefined, "Enter arrives as the textarea's submit event");
  // In each state, the rendered wrapper names the context, and each key that context binds has a handler.
  await f.app.index.start();
  const check = mode => {
    const nodes = renderTree(f.app, { background: "#000000", foreground: "#ffffff", border: "#333333", remote: "#7ab8f5" });
    const wrapper = nodes.find(n => n.calls.id?.[0] === "inline-field-size");
    const context = wrapper.calls.key_context[0];
    assert.equal(f.app.keyMode(), mode);
    const handled = new Set(nodes.flatMap(n => n.actions ?? []));
    for (const name of Object.values(byContext[context + " > Input"]))
      assert.ok(handled.has(name), mode + ": " + name + " is bound but has no handler");
  };
  check("history");
  f.type("/tools");
  check("menu");
  f.app.keyActions().dismiss();
  check("idle");
});

test("Tab accepts the highlighted suggestion, arrows move it, and the keys fall through when no menu is open", async () => {
  const f = fixture();
  await f.app.index.start();
  f.type("/tools");
  assert.equal(f.app.items.length, 2);
  const menu = f.app.keyActions();
  assert.deepEqual(Object.keys(menu).sort(), ["accept", "dismiss", "down", "up"]);
  menu.down();
  assert.equal(f.app.at, 1);
  menu.up(); menu.up();
  assert.equal(f.app.at, 0);
  f.app.keyActions().down();
  f.app.keyActions().accept();
  assert.equal(f.value(), "/" + "tools:work-full ");
  assert.equal(f.app.items.length, 0);
  assert.deepEqual(Object.keys(f.app.keyActions()), [], "a typed draft leaves Tab and arrows to the textarea");
  assert.equal(f.sends.length, 0);
  f.type("/tools");
  f.app.keyActions().dismiss();
  assert.deepEqual(Object.keys(f.app.keyActions()), []);
  f.type("");
  assert.deepEqual(Object.keys(f.app.keyActions()).sort(), ["down", "up"], "an empty draft recalls history");
});

test("message outline is the sidebar's exact remote blue, 1px, identical focused and at rest", () => {
  const dark = { remote: "#7ab8f5", accent: "#ffffff", border: "#333333", background: "#000000" };
  const light = { accent: "#274c99", border: "#cccccc", background: "#fafafa" };
  for (const [colors, blue] of [[dark, dark.remote], [light, light.accent]]) {
    assert.deepEqual(inputOutline(colors), { color: blue, width: 1, padding: 4 });
  }
  assert.doesNotMatch(code, /inputOutline\([^)]*,/, "the field passes no focus state to its outline");
  assert.doesNotMatch(code, /border_2/, "the field never draws a thicker focus outline");
});

// A stand-in for any gpui element: every builder returns the element, and
// clicks, children and slots are recorded so a test can press them.
function renderTree(app, colors) {
  const nodes = [];
  const make = (kind, extra) => {
    const node = { kind, extra, calls: {}, kids: [] };
    nodes.push(node);
    const proxy = new Proxy(node, { get(target, key) {
      if (key in target) return target[key];
      return (...args) => {
        target.calls[key] = args;
        if (key === "on_action") (target.actions ??= []).push(args[0]);
        if (key === "child" || key === "content") target.kids.push(args[0]);
        if (key === "children") target.kids.push(...args[0]);
        if (key === "when" && args[0]) return args[1](proxy);
        return proxy;
      };
    } });
    return proxy;
  };
  Object.assign(app.renderContext, { frameStyle, theme: () => colors, settings: () => ({ font_size: 13, zoom: 1, terminal_line_height: 1.2 }),
    props: () => ({ paneFrame: { radius: 10 } }), div: () => make("div"), image: p => make("image", p),
    v_flex: () => make("column"), h_flex: () => make("row"), Textarea: { new: () => make("textarea") },
    Popup: { new: (id, trigger) => { const n = make("popup"); n.kids.push(trigger); return n; } },
    v_virtual_list: () => make("list"), Button: { new: key => make("button", key) }, HoverCard: { new: () => make("hover") }, svg: p => make("svg", p),
    window: { bounds: () => ({ width: 1200, height: 800 }) } });
  app.render();
  return nodes;
}

test("a press anywhere on the frame focuses the field at the end; text, thumbnails and remove keep their own", async () => {
  const f = fixture();
  f.app.renderContext = f.context;
  f.type("hello world");
  f.app.field.set_selected_range({ start: 2, end: 2 });
  let focused = 0;
  const focus = f.app.field.focus;
  f.app.field.focus = () => { focused++; };
  const path = "/fixture/a.png";
  f.app.session("t1").draft.attachments.push({ path, name: "a.png" });
  const colors = { remote: "#7ab8f5", accent: "#ffffff", border: "#333333", background: "#000000", foreground: "#c4c6cc", muted: "#888888", popover: "#111111", raised: "#222222" };
  const nodes = renderTree(f.app, colors);
  const root = nodes.find(n => n.calls.id?.[0] === "inline-message");
  assert.equal(root.calls.border_color[0], colors.remote);
  root.calls.on_click[0](null, { stop_propagation() {} });
  assert.equal(focused, 1);
  assert.deepEqual({ ...f.app.field.selected_range() }, { start: 11, end: 11 });
  f.app.field.set_selected_range({ start: 2, end: 2 });
  let stopped = 0;
  const cx = { stop_propagation() { stopped++; } };
  nodes.find(n => n.calls.id?.[0] === "inline-field-size").calls.on_click[0](null, cx);
  for (const key of ["thumbnail-" + path, "remove-" + path]) {
    f.app.openAttachment = () => {}; f.app.removeAttachment = () => {};
    nodes.find(n => n.kind === "button" && n.extra === key).calls.on_click[0](null, cx);
  }
  assert.equal(stopped, 3, "presses on the text, a thumbnail or its remove button never reach the frame");
  assert.deepEqual({ ...f.app.field.selected_range() }, { start: 2, end: 2 });
  f.app.fieldFocused = true;
  const focusedRoot = renderTree(f.app, colors).find(n => n.calls.id?.[0] === "inline-message");
  assert.equal(focusedRoot.calls.border_color[0], colors.remote, "same blue when focused");
  for (const call of ["border_1", "border_2", "border_color", "p", "rounded"])
    assert.deepEqual(focusedRoot.calls[call], root.calls[call], call + " is identical focused and at rest");
  f.app.field.focus = focus;
});

test("Send button submits idle draft and releases pending entry without sending newer typing", async () => {
  const f = fixture();
  const request = f.app.request, releases = [];
  f.app.request = (action, target, payload) => action === "release" ? (releases.push(target), Promise.resolve({released:true})) : request(action,target,payload);
  f.type("first"); f.app.sendButton(); await wait();
  f.type("newer draft"); f.app.sendButton(); await wait(); await wait();
  assert.deepEqual(releases, ["t1"]);
  assert.equal(f.sends.length, 1);
  assert.equal(f.value(), "newer draft");
  assert.equal(f.app.session("t1").delivery.pending, 1);
  f.sends[0].res({sent:true}); await wait();
  assert.equal(f.app.session("t1").delivery.pending, 0);
  assert.equal(f.value(), "newer draft");
});

test("the single themed right-edge button switches from Send to Send now", async () => {
  const f = fixture(); f.app.renderContext=f.context;
  const colors={remote:"#7ab8f5",raised:"#1a1b1e",hover:"#222",border:"#333",background:"#000",foreground:"#c4c6cc",muted:"#888",popover:"#141518"};
  f.type("draft");
  let buttons=renderTree(f.app,colors).filter(n=>n.extra==="inline-send");
  assert.equal(buttons.length,1); assert.deepEqual(buttons[0].kids,["Send"]);
  assert.equal(buttons[0].calls.bg[0],colors.remote,"filled with the accent at rest");
  assert.ok(contrastRatio(buttons[0].calls.text_color[0],colors.remote)>=4.5,"label readable on the fill");
  assert.ok(buttons[0].calls.cursor_pointer,"pointer cursor while it can send");
  buttons[0].calls.on_click[0](null,{stop_propagation(){}}); await wait();
  const nodes=renderTree(f.app,colors);
  buttons=nodes.filter(n=>n.extra==="inline-send");
  assert.equal(buttons.length,1); assert.deepEqual(buttons[0].kids,["Send now"]);
  assert.match(buttons[0].calls.tooltip[0],/^1 pending · waiting on terminal/,"the count lives on the button");
  assert.ok(!nodes.some(n=>n.kids.includes("1 pending · waiting on terminal")),"no extra row under the field");
});

test("an early Send now click reports preparation instead of silently doing nothing", async () => {
  const f=fixture(), request=f.app.request;
  f.app.request=(action,target,payload)=>action==="release"?Promise.resolve({released:false}):request(action,target,payload);
  f.type("first"); f.app.sendButton(); await wait();
  f.app.sendButton(); await wait(); await wait();
  assert.match(f.app.session("t1").message,/preparing/);
  assert.equal(f.app.session("t1").delivery.pending,1);
  assert.equal(f.sends.length,1);
});

test("Send button sends the literal draft while Enter still accepts suggestions", async () => {
  const f=fixture(); await f.app.index.start();
  f.type("please /verify"); assert.ok(f.app.items.length);
  f.app.sendButton(); await wait();
  assert.equal(f.sends.length,1);
  assert.equal(f.sends[0].text,"please /verify");
  const enter=fixture(); await enter.app.index.start();
  enter.type("please /verify"); enter.app.submit(); await wait();
  assert.equal(enter.sends.length,0);
  assert.equal(enter.value(),"please /tools:verify ");
});

test("repeated Send now clicks show phase feedback and delivery clears its own notice", async () => {
  const f=fixture(), request=f.app.request;let attempts=0;
  f.app.request=(action,target,payload)=>action==="release"?Promise.resolve({released:true,message:++attempts===1?"Send now requested.":"Waiting for terminal confirmation (up to 8 seconds)."}):request(action,target,payload);
  f.type("first");f.app.sendButton();await wait();
  f.type("new draft");
  f.app.sendButton();await wait();await wait();
  assert.equal(f.app.session("t1").message,"Send now requested.");
  f.app.sendButton();await wait();await wait();
  assert.match(f.app.session("t1").message,/8 seconds/);
  assert.equal(f.sends.length,1);assert.equal(f.value(),"new draft");
  f.sends[0].res({sent:true});await wait();
  assert.equal(f.app.session("t1").message,"");assert.equal(f.value(),"new draft");
});

test("Send button states: strong at rest, hover lifts toward the foreground, press sinks, focus ring, distinct disabled", () => {
  const colors={remote:"#7ab8f5",accent_foreground:"#000000",background:"#000000",foreground:"#c4c6cc",muted:"#888888",border:"#333333"};
  const look=sendButtonStyle(colors,colors.remote);
  assert.ok(contrastRatio(look.fill,colors.background)>=3,"WCAG 1.4.11: the control stands out from the page");
  assert.ok(contrastRatio(look.text,look.fill)>=4.5);
  assert.ok(contrastRatio(look.hover,"#000000")>contrastRatio(look.fill,"#000000"),"hover is brighter on a dark page, not darker");
  assert.ok(contrastRatio(look.pressed,"#000000")<contrastRatio(look.fill,"#000000"),"press sinks below rest");
  assert.ok(contrastRatio(look.text,look.hover)>=4.5 && contrastRatio(look.text,look.pressed)>=4.5);
  assert.ok(contrastRatio(look.ring,look.fill)>=3,"WCAG 2.4.13: the focus ring stands 3:1 off the fill");
  const dark=sendButtonStyle({...colors,accent_foreground:undefined},"#1f3b70");
  assert.ok(contrastRatio(dark.text,"#1f3b70")>=4.5);
  assert.ok(contrastRatio(dark.hover,"#ffffff")<contrastRatio("#1f3b70","#ffffff"),"a dark fill lightens on hover");
});

test("disabled Send drops the fill, the pointer and the press states", async () => {
  const f = fixture(); f.app.renderContext=f.context;
  const colors={remote:"#7ab8f5",accent_foreground:"#000000",raised:"#1a1b1e",border:"#333333",background:"#000000",foreground:"#c4c6cc",muted:"#888888",popover:"#141518"};
  const button=renderTree(f.app,colors).find(n=>n.extra==="inline-send");
  assert.equal(button.calls.disabled[0],true);
  assert.notEqual(button.calls.bg[0],colors.remote);
  assert.ok(!button.calls.cursor_pointer && !button.calls.hover && !button.calls.active);
  f.type("draft");
  const live=renderTree(f.app,colors).find(n=>n.extra==="inline-send");
  assert.equal(live.calls.disabled[0],false);
  assert.ok(live.calls.hover && live.calls.active && live.calls.focus);
});

test("any file type attaches as a chip with an icon, name and size; text alone gets a capped preview", async () => {
  const f = fixture(); f.app.renderContext=f.context;
  const requested=[];
  const request=f.app.request;
  f.app.request=async (action,target,payload)=>{
    if (action!=="preview") return request(action,target,payload);
    requested.push(...payload.attachments);
    return {attachments:[{path:payload.attachments[0],kind:"text",text:"# Notes\nline",truncated:true}]};
  };
  const draft=f.app.session("t1").draft;
  draft.attachments.push({path:"/p/bundle.zip",name:"bundle.zip",kind:"archive",size:734003200},
    {path:"/p/notes.md",name:"notes.md",kind:"text",size:5120},{path:"/p/blob.bin",name:"blob.bin",kind:"file",size:12});
  f.app.loadPreviews(); await wait(); await wait();
  assert.deepEqual(requested,["/p/notes.md"],"archives and binaries never request a preview");
  const colors={remote:"#7ab8f5",accent_foreground:"#000000",raised:"#1a1b1e",border:"#333333",background:"#000000",foreground:"#c4c6cc",muted:"#888888",popover:"#141518"};
  const nodes=renderTree(f.app,colors);
  const icons=nodes.filter(n=>n.kind==="svg").map(n=>n.extra);
  assert.deepEqual(icons,["mods/dark-night-input/icons/paperclip.svg","mods/dark-night-input/icons/file-archive.svg","mods/dark-night-input/icons/file-text.svg","mods/dark-night-input/icons/file.svg"]);
  for (const text of ["bundle.zip","ARCHIVE · 700 MB","notes.md","TEXT · 5 KB","blob.bin","12 B"])
    assert.ok(nodes.some(n=>n.kids.includes(text)),text);
  assert.ok(nodes.some(n=>n.kids.includes("# Notes\nline")),"text head shown in the hover card");
  assert.ok(nodes.some(n=>n.kids.includes("First lines only")));
  assert.equal(nodes.filter(n=>n.kind==="hover").length,1,"only the text file has a hover card");
  assert.equal(nodes.filter(n=>n.kind==="image").length,0,"nothing is drawn as an image");
});

test("file sizes read like Finder and previews are validated per kind", () => {
  const {formatSize, validPreview} = loadHelpers();
  assert.deepEqual([0,1023,1024,1536,10*1024,500*1024*1024,3*1024**4].map(formatSize),["0 B","1023 B","1 KB","1.5 KB","10 KB","500 MB","3 TB"]);
  assert.equal(formatSize(undefined),"");
  assert.equal(validPreview({path:"/a",kind:"text"},{path:"/a",text:"x".repeat(9000)}),false,"an oversized text preview is refused");
  assert.equal(validPreview({path:"/a",kind:"text"},{path:"/b",text:"x"}),false);
  assert.ok(validPreview({path:"/a",kind:"text"},{path:"/a",text:"ok"}));
  assert.equal(validPreview({path:"/a"},{path:"/a",text:"ok"}),false,"an image needs its thumbnail");
});

function loadHelpers() {
  const context=vm.createContext({View:class{}});
  vm.runInContext(code+"\nglobalThis.helpers={formatSize,validPreview};",context);
  return context.helpers;
}

test("soft-wrapped drafts raise the textarea's minimum rows so the footer never clips them", () => {
  const { wrappedRows } = (() => { const c=vm.createContext({View:class{}}); vm.runInContext(code+"\nglobalThis.h={wrappedRows};",c); return c.h; })();
  assert.equal(wrappedRows("", 40), 1);
  assert.equal(wrappedRows("short", 40), 1);
  assert.equal(wrappedRows("word ".repeat(20).trim(), 40), 3, "100 chars of words at 40 columns");
  assert.equal(wrappedRows("x".repeat(85), 40), 3, "an unbroken run hard-wraps");
  assert.equal(wrappedRows("a\nb", 40), 2);
  assert.equal(wrappedRows("word ".repeat(2000), 40), 4, "capped at the textarea's 4-row maximum");
  assert.equal(wrappedRows("anything", 0), 1, "unknown width keeps one row");
  const f = fixture(); f.app.renderContext = f.context;
  f.app.fieldWidth = 412; f.app.cellWidth = 8; f.app.rowHeight = 20.5;
  const colors = { remote: "#7ab8f5", background: "#000000", foreground: "#c4c6cc", muted: "#888888", border: "#333333", popover: "#111111", raised: "#222222" };
  const minHeight = () => renderTree(f.app, colors).find(n => n.calls.id?.[0] === "inline-field-size").calls.min_h[0];
  f.type("word ".repeat(30).trim());
  assert.equal(f.app.minRows, 3);
  assert.equal(minHeight(), 63, "three 21px rows, applied at layout time");
  f.type("short");
  assert.equal(minHeight(), 21);
});

test("Escape keeps the menu closed through a background catalog refresh", async () => {
  const f=fixture();
  await f.app.index.start();
  f.app.fieldFocused=true;
  f.type("please /verify");
  assert.equal(f.app.items.length,1);
  f.app.keyActions().dismiss();
  assert.equal(f.app.items.length,0);
  await f.app.index.refresh();
  assert.equal(f.app.items.length,0,"a skills-folder change does not undo Escape");
  f.type("please /verif");
  assert.equal(f.app.items.length,1,"typing again reopens it");
  await f.app.index.refresh();
  assert.equal(f.app.items.length,1,"an open menu stays open and re-ranks");
});

test("a silent watcher cannot hide added, renamed or removed skills at the next opening", async () => {
  const f = fixture();
  let skills = [{ name: "old" }], reads = 0;
  f.app.request = async action => {
    if (action === "skills") { reads++; return { skills, watchPaths: ["/fixture/skills"] }; }
    return { history: [] };
  };
  f.context.watchFolder = () => Object.assign(new Promise(() => {}), { cancel() {} });
  await f.app.index.start();
  f.app.fieldFocused = true;
  for (const next of [[{ name: "old" }, { name: "added" }], [{ name: "renamed" }], []]) {
    f.type("draft");
    skills = next;
    const before = f.app.index.complete("/", 1).items.map(item => item.value);
    const count = reads;
    f.type("/");
    assert.deepEqual(Array.from(f.app.items, item => item.value), before, "opening paints the cached list synchronously");
    await wait(); await wait();
    assert.deepEqual(Array.from(f.app.items, item => item.value), next.map(item => item.name));
    assert.equal(reads, count + 1, "one discovery per opening even with no matches left");
  }
  assert.equal(f.value(), "/", "catalog updates never replace the draft");
  f.app.index.close();
});

test("five keys in an open menu start no second skill read", async () => {
  const f = fixture();
  await f.app.index.start();
  let reads = 0, finish;
  f.app.request = async () => { reads++; return new Promise(resolve => { finish = resolve; }); };
  f.app.fieldFocused = true;
  for (const text of ["/", "/v", "/ve", "/ver", "/veri", "/verif"]) f.type(text);
  assert.equal(reads, 1);
  assert.equal(f.app.items[0].value, "tools:verify", "typing uses the existing snapshot while discovery waits");
  finish({ skills: [{ name: "verify-new" }] });
  await wait(); await wait();
  assert.equal(reads, 1, "onChange re-ranking does not reopen discovery");
  assert.equal(f.app.items[0].value, "verify-new");
  f.app.index.close();
});

test("a list that arrives while the menu is open keeps the highlighted skill", async () => {
  const f = fixture();
  await f.app.index.start();
  let finish;
  f.app.request = async () => new Promise(resolve => { finish = resolve; });
  f.app.fieldFocused = true;
  f.type("/tools");
  f.app.keyActions().down();
  const chosen = f.app.items[1].value;
  assert.equal(chosen, "tools:work-full");
  finish({ skills: [{ name: "tools:added" }, { name: "tools:verify" }, { name: chosen }] });
  await wait(); await wait();
  assert.equal(f.app.items.length, 3, "the new list is shown");
  assert.equal(f.app.items[f.app.at].value, chosen);
  f.app.request = async () => ({ skills: [{ name: "tools:added" }, { name: "tools:verify" }] });
  await f.app.index.refresh();
  assert.equal(f.app.at, 0, "a skill that is gone leaves the best match highlighted");
  f.app.index.close();
});

test("an opening joins a skill read already in flight", async () => {
  const f = fixture();
  await f.app.index.start();
  let reads = 0, finish;
  f.app.request = async () => { reads++; return new Promise(resolve => { finish = resolve; }); };
  const running = f.app.index.refresh();
  f.app.fieldFocused = true;
  f.type("/");
  finish({ skills: [{ name: "joined" }] });
  await running; await wait();
  assert.equal(reads, 1, "joining does not invalidate the existing load and schedule another");
  assert.equal(f.app.items[0].value, "joined");
  f.app.index.close();
});

test("a failed opening read retains the last skill list and draft", async () => {
  const f = fixture();
  await f.app.index.start();
  let reads = 0;
  f.app.request = async () => { reads++; throw Error("fixture skill read failed"); };
  f.app.fieldFocused = true;
  f.type("please /");
  const before = Array.from(f.app.items, item => item.value);
  await wait(); await wait();
  assert.equal(reads, 1);
  assert.deepEqual(Array.from(f.app.items, item => item.value), before);
  assert.equal(f.value(), "please /");
  assert.match(f.app.session("t1").message, /fixture skill read failed/);
  f.app.index.close();
});

test("a change in the 250 ms gap is read when the watch restarts without a refresh loop", async () => {
  const watches = [], sleeps = [];
  const f = fixture(null, { watchFolder: () => {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    pending.cancel = () => {};
    watches.push(finish);
    return pending;
  } });
  f.cx.sleep = ms => new Promise(resolve => { if (ms === 250) sleeps.push(resolve); });
  let skills = [{ name: "before" }], reads = 0;
  const actions = [];
  f.app.request = async action => {
    actions.push(action);
    if (action === "history") return { history: [] };
    assert.equal(action, "skills");
    reads++;
    return { skills, watchPaths: ["/fixture/skills"] };
  };
  await f.app.index.start(); await wait();
  assert.equal(watches.length, 1);
  watches.shift()();
  await wait();
  assert.equal(sleeps.length, 1);
  skills = [{ name: "inside-gap" }];
  sleeps.shift()();
  await wait(); await wait();
  assert.deepEqual(f.app.index.complete("/", 1).items.map(item => item.value), ["inside-gap"]);
  assert.equal(reads, 3, "initial read, event read and one read after watch registration: " + actions.join(", "));
  assert.equal(actions.filter(action => action === "history").length, 1, "the fixture's startup history request is separate from discovery");
  await wait();
  assert.equal(reads, 3, "the re-arm refresh does not wake its own watcher");
  f.app.index.close();
});

test("a 'preparing' Send now notice clears once that delivery is confirmed", async () => {
  const f=fixture(), request=f.app.request;
  f.app.request=(action,target,payload)=>action==="release"?Promise.resolve({released:false}):request(action,target,payload);
  f.type("first"); f.app.sendButton(); await wait();
  f.app.sendButton(); await wait(); await wait();
  assert.match(f.app.session("t1").message,/preparing/);
  f.sends[0].res({sent:true}); await wait();
  assert.equal(f.app.session("t1").message,"");
});

// A footer the person dragged taller: the field fills it and keeps that size.
// Herdr reports each resize back through the footer's size change: at once when idle,
// late on a loaded Mac (hold() queues the reports, land() delivers them).
function footer() {
  const resized = [], late = [];
  let app, holding = false;
  const f = fixture(null, { props: () => ({ root: "/fixture", layoutNodeId: "message" }),
    window: { bounds: () => ({ x: 0, y: 0, width: 1200, height: 1000 }) },
    run: (name, args) => {
      if (name !== "layout.resize") return;
      resized.push(args.px);
      if (holding) late.push(args.px); else app?.footerResized(args.px);
    } });
  app = f.app;
  Object.assign(f.app, { rowHeight: 20.5, cellWidth: 8, fieldWidth: 412, measureAfter: Infinity });
  const request = f.app.request;
  f.app.request = (action, ...rest) => action === "appearance" ? Promise.resolve({ row_height: 20.5, cell_width: 8 }) : request(action, ...rest);
  const sizes = () => [...resized];
  // Herdr re-lays the field out after each change: its height is the rows it shows.
  const settle = () => {
    const [min, max] = f.grow.at(-1);
    f.app.intrinsicHeight = Math.min(max, Math.max(min, f.app.minRows || 1)) * 20.5;
    f.app.fitFooter();
  };
  return { ...f, sizes, settle, hold() { holding = true; }, land(count = Infinity) { holding = false; while (late.length && count-- > 0) app.footerResized(late.shift()); } };
}
const tenLines = Array.from({ length: 10 }, (_, i) => "line " + (i + 1)).join("\n");

test("default footer: the field auto-grows 1 to 4 rows and the footer stops at 190px", () => {
  const f = footer();
  assert.deepEqual([...f.grow.at(-1)], [1, 4]);
  f.settle();
  assert.equal(f.sizes().at(-1), 40);
  f.type(tenLines); f.settle();
  assert.equal(f.app.minRows, 4);
  assert.deepEqual([...f.grow.at(-1)], [1, 4]);
  assert.equal(f.sizes().at(-1), 94, "four 20.5px rows plus padding");
  f.type("x\n".repeat(40)); f.app.intrinsicHeight = 400; f.app.fitFooter();
  assert.equal(f.sizes().at(-1), 190, "the auto size never passes 190px");
});

test("a footer dragged taller fills with rows: a 10-line draft shows all 10", () => {
  const f = footer();
  f.settle();
  f.app.footerResized(400);
  const [min, max] = f.grow.at(-1);
  assert.ok(max > 4, "more than four rows once the footer is taller");
  assert.equal(min, 18, "the field fills the 400px footer: (400 - 12) / 20.5 rows");
  f.type(tenLines); f.settle();
  assert.equal(f.app.minRows, 10);
  assert.ok(f.grow.at(-1)[1] >= 10);
  assert.ok(f.sizes().every(px => px === 40 || px >= 400), "never shrunk below the dragged 400px: " + f.sizes());
});

test("fitFooter keeps a dragged height, grows past it for a long draft, and a drag back to small returns to auto", () => {
  const f = footer();
  f.settle();
  f.app.footerResized(120);
  f.type("short"); f.settle();
  assert.ok(f.sizes().every(px => px === 40 || px >= 120), "never below 120px: " + f.sizes());
  f.type(tenLines); f.settle();
  assert.equal(f.sizes().at(-1), Math.ceil(10 * 20.5 + 12), "a long draft grows the footer past the dragged height");
  f.type("short"); f.settle();
  assert.equal(f.sizes().at(-1), 120, "back to the dragged height, not the auto size");
  f.changeTarget("t2"); f.settle();
  assert.equal(f.sizes().at(-1), 40, "another terminal keeps the auto size");
  f.changeTarget("t1"); f.settle();
  assert.equal(f.sizes().at(-1), 120, "the dragged height belongs to its terminal");
  f.app.footerResized(40);
  f.settle();
  assert.deepEqual([...f.grow.at(-1)], [1, 4], "a drag back to small returns to auto");
  f.type(tenLines); f.settle();
  assert.equal(f.sizes().at(-1), 94);
});

// 16 Dec, load 460 on 8 cores: Herdr reported each resize late. A stale size from our own
// earlier resize read as a drag, saved as the terminal's height, and the footer bounced.
test("late echoes of the footer's own resizes are never taken for a drag", () => {
  const f = footer();
  f.settle();
  f.hold();
  f.type(tenLines); f.settle();
  f.type(""); f.settle();
  assert.deepEqual(f.sizes(), [40, 94, 40]);
  // Herdr lays out 94 after we already asked for 40.
  f.land(1);
  assert.ok(f.app.session("t1").footerHeight == null, "the stale 94 is not a drag");
  assert.deepEqual([...f.grow.at(-1)], [1, 4], "the field does not fill a stale height");
  f.land(); f.settle();
  assert.deepEqual(f.sizes(), [40, 94, 40], "no extra resize: " + f.sizes());
  f.app.footerResized(300); f.settle();
  assert.equal(f.app.session("t1").footerHeight, 300, "a real drag still sticks");
});

test("sending holds the footer still: the pending state adds no row", async () => {
  const f = footer();
  f.type("hello"); f.settle();
  const before = f.sizes().length;
  f.app.sendButton(); await wait(); f.app.poll(); f.settle();
  assert.equal(f.app.session("t1").delivery.pending, 1);
  f.sends[0].res({ sent: true }); await wait(); f.app.poll(); f.settle();
  assert.deepEqual(f.sizes().slice(before), [], "no resize from send to confirmation: " + f.sizes());
});

test("the paperclip and Cmd+Shift+A attach picked files through the drop's own request", async () => {
  const picks = [], requests = [];
  const f = fixture(null, { pickFiles: options => new Promise(resolve => picks.push({ options, resolve })) });
  f.app.request = (action, target, payload) => {
    if (action === "history") return Promise.resolve({ history: [] });
    if (action === "preview") return Promise.resolve({ attachments: [] });
    requests.push({ action, target, payload });
    return Promise.resolve({ attachments: payload.attachments.map(path => ({ path, name: path.split("/").pop() })) });
  };
  f.app.pickAttachments();
  f.app.pickAttachments();
  await wait();
  assert.equal(picks.length, 1, "one picker at a time");
  assert.deepEqual({ ...picks[0].options }, { multiple: true, prompt: "Attach" });
  picks[0].resolve(["/Users/me/Desktop/Screenshot.png", "/Users/me/notes.pdf"]); await wait(); await wait();
  f.app.import("attach", ["/Users/me/drop.png"]); await wait(); await wait();
  assert.deepEqual(JSON.parse(JSON.stringify(requests)), [
    { action: "attach", target: "t1", payload: { session: "t1", attachments: ["/Users/me/Desktop/Screenshot.png", "/Users/me/notes.pdf"] } },
    { action: "attach", target: "t1", payload: { session: "t1", attachments: ["/Users/me/drop.png"] } }]);
  assert.deepEqual([...f.app.session("t1").draft.attachments.map(item => item.name)], ["Screenshot.png", "notes.pdf", "drop.png"]);
  f.app.pickAttachments(); await wait();
  picks[1].resolve(null); await wait(); await wait();
  assert.equal(requests.length, 2, "a cancel attaches nothing");
  assert.equal(f.app.picking, false);
});

test("a failed picker shows its error and files picked after a tab switch are never misfiled", async () => {
  const picks = [];
  const f = fixture(null, { pickFiles: () => new Promise((resolve, reject) => picks.push({ resolve, reject })) });
  const actions = [];
  f.app.request = action => { actions.push(action); return Promise.resolve(action === "history" ? { history: [] } : { attachments: [] }); };
  f.app.pickAttachments(); await wait();
  picks[0].reject(Error("The picker failed.")); await wait(); await wait();
  assert.equal(f.app.session("t1").message, "The picker failed.");
  f.app.pickAttachments(); await wait();
  f.changeTarget("t2");
  picks[1].resolve(["/Users/me/a.png"]); await wait(); await wait();
  assert.ok(!actions.includes("attach"));
  assert.equal(f.app.session("t2").draft.attachments.length, 0);
  assert.match(f.app.session("t1").message, /Pick the files again/);
});

test("the attach command from keys.json opens the picker", async () => {
  let opened = 0;
  fixture("attach", { pickFiles: () => { opened++; return Promise.resolve(null); } });
  await wait(); await wait();
  assert.equal(opened, 1);
});
