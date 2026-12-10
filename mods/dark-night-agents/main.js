// Agents in grouped or priority views; parents take their most urgent sub-agent's place.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, watchFolder, readTextFile, home, appHome, exec, hc, checking } from "herdr";
import { roleFor, followRoles, roleIndex } from "./roles.js";
import { attentionGlyph, machineOf, needsAttention, statusColor, summarize, workerStatus, styleRow, selectedAgent } from "./sidebar.js";
import { backgroundItems, busyProcesses, claudeProcesses, loadLevel, parseHolders, parseLoad, parsePs, parseStat, parseWaits, recordFile } from "./background.js";

// Agent roles get the remote cloud's treatment (see dark-night-spaces): role colour + icon, from the config's one source.
let roles = [];   // set by followRoles from init
function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it,
// and at an emoji ("🔴 login", "❤️ deploy"), except for known status marks.
const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
function attentionBadge(t) {
  const color = statusColor(t, "blocked");
  return div().size(14).flex_none().rounded(4).bg(color + "26").text_size(10.5)
    .font_bold().text_color(color).flex().items_center().justify_center().child(attentionGlyph);
}

function workerCounts(t, records) {
  const { local, cloud, needsAttention: waiting, total } = summarize(records);
  return h_flex().flex_none().gap(4).items_center()
    .tooltip(`${total} total: ${local} local, ${cloud} cloud. ${waiting} need attention, including descendants.`)
    .when(local > 0, el => el.child(h_flex().gap(2).items_center()
      .child(svg("mods/workspace-chrome/monitor.svg").size(11).flex_none()).child(String(local))))
    .when(cloud > 0, el => el.child(h_flex().gap(2).items_center().text_color(t.remote ?? t.accent)
      .child(svg("mods/dark-night-spaces/cloud.svg").size(11).flex_none()).child(String(cloud))))
    .when(waiting > 0, el => el.child(h_flex().gap(2).items_center().text_color(statusColor(t, "blocked"))
      .child(attentionBadge(t)).child(String(waiting))));
}
const machineTag = (t, machine) => h_flex().flex_none().gap(3).items_center().text_size(10).text_color(t.remote ?? t.accent)
  .child(svg("mods/dark-night-spaces/cloud.svg").size(11)).child(machine);
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const TEAM_LABEL = "Team";   // the role agents' section (name from research: Claude Code agent teams, AutoGen teams)
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// Machine load beside the Agents title: the 1-minute load average against the core count.
function loadBadge(t, { load, cpus }) {
  const level = loadLevel({ load, cpus });
  const color = level === "ok" ? t.dim : statusColor(t, "blocked");
  return div().id("ag-load").flex_none().px(5).h(16).rounded(4).text_size(10.5).font_medium()
    .when(level !== "ok", (el) => el.bg(color + "26"))
    .text_color(color).flex().items_center()
    .tooltip(`Load ${load.toFixed(1)} on ${cpus} cores (1-minute average)${level === "ok" ? "" : level === "busy" ? ": every core busy" : ": more work than the cores can run"}`)
    .child(`Load ${Math.round(load)}/${cpus}`);
}

export default class Agents extends View {
  init(_props, cx) {
    if (props()?.sortMenu) return;
    cx.spawn(async (cx) => followRoles({ home, appHome, readTextFile, watchFolder }, (r) => { roles = r; cx.notify(); }));
    this.folded = new Set();
    // Each agent's last state and when it changed (ms), kept across restarts.
    try { this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}"); } catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};
    try { this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]"); } catch { this.pendingPins = []; }
    if (!Array.isArray(this.pendingPins)) this.pendingPins = [];
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    cx.timer.every(30000, (cx) => cx.notify());
    // Background work and machine load: ps, sysctl and `hc get`, gently, only while the window shows.
    this.work = new Map();
    this.sessions = new Map();
    this.openFinished = new Set();   // agents whose finished background tasks are unfolded
    cx.timer.every(10000, (cx) => this.scan(cx));
    this.scan(cx);
  }

  // Reads each local agent's Claude Code records (background subagents and shells) with their file
  // times, the busy processes in its tree, and the load. Process names only (ps comm), never arguments.
  scan(cx) {
    if (this.scanning || checking() || window()?.visible === false) return;
    this.scanning = true;
    cx.spawn(async (cx) => {
      try {
        const [ps, sys] = await Promise.all([
          exec("ps", ["-A", "-o", "pid=,ppid=,%cpu=,comm="]),
          exec("sysctl", ["-n", "vm.loadavg", "hw.logicalcpu"]),
        ]);
        const procs = parsePs(ps.stdout);
        this.load = parseLoad(sys.stdout);
        this.uid ??= (await exec("id", ["-u"])).stdout.trim();
        const found = [];
        for (const a of agents()) {
          if (machineOf(a)) continue;
          const got = await hc(["get", a.address, "--json"]);
          let info = null;
          try { info = got.code === 0 ? JSON.parse(got.stdout) : null; } catch { info = null; }
          if (!info?.pid) continue;
          found.push({ address: a.address, records: info.records ?? {}, where: await this.session(procs, info.pid), busy: busyProcesses(procs, info.pid) });
        }
        const files = found.flatMap((f) => (f.where ? Object.keys(f.records).filter((id) => /^[ab]/.test(id)).map((id) => recordFile(id, f.where)) : []));
        const times = files.length ? parseStat((await exec("stat", ["-f", "%B %m %N", ...files])).stdout) : new Map();
        // Which shell output files a process still holds (pids only), and the wait beacons processes publish
        // (bin/wait_beacon.py in the agent config): finished, queued and stale come from these.
        const shells = files.filter((f) => f.endsWith(".output") && times.has(f));
        let holders = null;
        if (shells.length) {
          const got = await exec("lsof", ["-w", "-F", "pn", ...shells]);
          // lsof exits 1 when some files are open by nobody; only an empty answer with an error is unreadable.
          holders = got.stdout || got.code === 1 ? parseHolders(got.stdout) : null;
        }
        const now = Date.now();
        const beacons = await exec("find", [`${home()}/.local/state/herdr/waits`, "-maxdepth", "1", "-name", "*.json", "-exec", "cat", "{}", "+"]);
        const seen = { holders, procs, waits: parseWaits(beacons.stdout, now, procs) };
        this.work = new Map(found.map((f) => [f.address, { items: backgroundItems(f.records, times, now, f.where, seen), busy: f.busy }]));
        cx.notify();
      } catch {
        // A failed read keeps the last picture; the next tick tries again.
      } finally {
        this.scanning = false;
      }
    });
  }

  // The Claude Code session a terminal runs, from ~/.claude/sessions/<pid>.json (id and folder only).
  async session(procs, pid) {
    const claude = claudeProcesses(procs, pid)[0];
    if (!claude) return null;
    if (!this.sessions.has(claude.pid)) {
      let s = null;
      try { s = JSON.parse(await readTextFile(`${home()}/.claude/sessions/${claude.pid}.json`) ?? "null"); } catch { s = null; }
      this.sessions.set(claude.pid, s?.sessionId && s?.cwd ? { home: home(), uid: this.uid, cwd: s.cwd, session: s.sessionId } : null);
    }
    return this.sessions.get(claude.pid);
  }

  // Rows under an agent for its background subagents and shells, then its busiest processes.
  workRows(t, a, now) {
    const w = this.work.get(a.address);
    if (!w) return [];
    const line = (id, glyph, text, right, tip) => h_flex()
      .id(id).pl(39).pr(8).h(24).flex_none().gap(7).items_center().text_size(12).rounded(8)
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .child(div().w(9).h(17).mr(4).flex_none().self_start().mt(-4).border_l(1.5).border_b(1.5).rounded_bl(6).border_color(t.input))
      .child(glyph)
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(text))
      .children(right);
    const age = (ms) => div().flex_none().text_size(11).text_color(t.dim).child(duration(ms));
    const badge = (color, text) => div().flex_none().px(5).h(16).rounded(4).bg(color + "26").text_size(10.5)
      .text_color(color).flex().items_center().child(text);
    const kindOf = (i) => (i.kind === "agent" ? "Background subagent" : "Background shell");
    const itemRow = (i) => {
      const icon = svg(`mods/workspace-chrome/${i.kind === "agent" ? "layers" : "terminal"}.svg`).size(12).flex_none().text_color(t.dim);
      const right = [];
      if (i.phase === "stale") right.push(badge(statusColor(t, "blocked"), `stale ${duration(now - i.changed)}`));
      if (i.phase === "queued") right.push(badge(t.dim, "queued"));
      if (i.born) right.push(age(now - i.born));
      right.push(i.phase === "working"
        ? svg("mods/workspace-chrome/spinner.svg").size(11).mx(1).flex_none().text_color(statusColor(t, "working")).spin(900)
        : i.phase === "finished"
          ? div().size(7).mx(3).flex_none().rounded(4).bg(t.dim)
          : div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.dim));
      const kind = kindOf(i);
      const tip = i.phase === "queued" ? `${kind}: queued, ${i.wait.reason || "waiting on purpose"}${i.wait.since ? ` (waiting ${duration(now - i.wait.since)})` : ""}`
        : i.phase === "stale" ? `${kind}: no heartbeat and no progress for ${duration(now - i.changed)}`
        : i.phase === "finished" ? `${kind}: finished${i.changed ? ` ${duration(now - i.changed)} ago` : ""}`
        : i.changed ? `${kind}: last progress ${duration(now - i.changed)} ago` : kind;
      const text = i.phase === "queued" && i.wait.reason ? `${i.title} \u00b7 ${i.wait.reason}` : i.title;
      return line(`bg-${a.address}-${i.id}`, icon, text, right, tip);
    };
    // Live tasks stay listed; finished ones fold into one "N finished" row, like a CI run list's completed jobs.
    const live = w.items.filter((i) => i.phase !== "finished");
    const done = w.items.filter((i) => i.phase === "finished");
    const items = live.map(itemRow);
    if (done.length) {
      const open = this.openFinished.has(a.address);
      items.push(line(`bg-${a.address}-finished`,
        svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim),
        `${done.length} finished`, [], open ? "Hide finished background tasks" : "Show finished background tasks")
        .cursor_pointer()
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.openFinished.delete(a.address) : this.openFinished.add(a.address);
          cx.notify();
        }));
      if (open) items.push(...done.map(itemRow));
    }
    const busy = w.busy.top.map((p) => line(`cpu-${a.address}-${p.pid}`,
      svg("mods/workspace-chrome/server.svg").size(12).flex_none().text_color(t.dim), p.name,
      [div().flex_none().text_size(11).font_medium().text_color(p.cpu >= 100 ? statusColor(t, "blocked") : t.dim).child(`${p.cpu}%`)],
      `Process in this agent's tree: ${p.cpu}% of one core`));
    return [...items, ...busy];
  }

  workCount(a) {
    const w = this.work.get(a.address);
    if (!w) return { items: 0, stale: 0, queued: 0, cpu: 0 };
    const live = w.items.filter((i) => i.phase !== "finished");
    return { items: live.length, stale: live.filter((i) => i.phase === "stale").length, queued: live.filter((i) => i.phase === "queued").length, cpu: w.busy.total };
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  rank(a) {
    return RANK[a.status] ?? 0;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(byParent, addr, lead = [], seen = new Set([addr])) {
    const kids = [];
    for (const k of byParent.get(addr) ?? []) {
      if (seen.has(k.address)) continue;
      seen.add(k.address);
      kids.push(k);
    }
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(byParent, k.address, [...lead, last ? "" : "│"], seen),
      ];
    });
  }

  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = workerStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = selectedAgent(k, shown);
    const machine = machineOf(k);
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(true, el => styleRow(el, t, on))
      .on_click(() => (this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : this.peek(k.address)))
      .children(s.lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .when(Boolean(machine), el => el.child(div().flex_none().ml(6).mr(6).child(machineTag(t, machine))))
      .child(this.status(t, { status: st }, compact));
  }

  // compact: a ! for blocked where a header already says "Needs you".
  status(t, a, compact = false) {
    const color = statusColor(t, a.status);
    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(color).spin(900);
    if (needsAttention(a.status) && compact) return attentionBadge(t);
    if (needsAttention(a.status)) return div().flex_none().px(6).h(18).rounded(5).bg(color + "26").text_size(10.5).font_semibold().text_color(color).flex().items_center().child("Needs you");
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(color);
    return div().size(7).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : t.dim + "00");
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    const collapsed = narrow();
    const sort = sortOf();
    let list = agents();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const all = terminals();
    this.migratePins(all);
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(list, now);
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const byParent = new Map();
    for (const terminal of all) {
      if (!terminal.parent || terminal.state !== "live") continue;
      if (!byParent.has(terminal.parent)) byParent.set(terminal.parent, []);
      byParent.get(terminal.parent).push(terminal);
    }
    const trees = new Map(list.map(a => [a.address, this.tree(byParent, a.address)]));
    const childrenOf = a => trees.get(a.address) ?? [];
    const workersOf = a => childrenOf(a).map(({ t }) => ({ ...t, status: workerStatus(t, this.listed) }));
    const nested = new Set(collapsed ? [] : list.flatMap(a => childrenOf(a).map(s => s.t.address)));
    list = list.filter((a) => a.pinned || !nested.has(a.address));
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const byPriority = sort.id === "priority";
    // A helper's done is its own row's news: it doesn't pull a working parent out of Working.
    const kidRank = (k) => { const s = workerStatus(k, this.listed); return RANK[s === "done" ? "idle" : s] ?? 0; };
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...childrenOf(a).map((s) => kidRank(s.t)))]));
    const rankOf = (a) => urgency.get(a.address);
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    // Team: the role agents (contracts/agent_roles.json, in its order) sit in their own section at the top,
    // whatever their status, so they never jump between Working and Done.
    const roleRank = (a) => roleIndex(roles, a.space_name);
    const team = list.filter((a) => roleRank(a) >= 0).sort((x, y) => roleRank(x) - roleRank(y));
    const pinned = list.filter((a) => a.pinned && roleRank(a) < 0);
    const rest = list.filter((a) => !a.pinned && roleRank(a) < 0);
    list = [...team, ...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));

    const withKids = (a, i) => {
      const subs = collapsed ? [] : childrenOf(a);
      const work = collapsed ? [] : this.workRows(t, a, now);
      const r = row(a, i, subs, work.length > 0);
      if (this.folded.has(a.address)) return [r];
      // Its own background work first: it runs inside this agent, while sub-agents are terminals of their own.
      return [r, ...work, ...subs.map((s) => this.subRow(t, s, shown, byPriority))];
    };

    // Keep the summary visible while expanding or folding the descendant rows.
    const fold = (a, subs) => {
      const sts = subs.map((s) => workerStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : statusColor(t, top))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.folded.add(a.address) : this.folded.delete(a.address);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(subs.length > 0, (el) => el.child(workerCounts(t, workersOf(a))))
        .child(workCounts(a));
    };
    // Background subagents and shells (amber-red when any is stale), then the tree's CPU when busy.
    const workCounts = (a) => {
      const c = this.workCount(a);
      return h_flex().flex_none().gap(4).items_center()
        .tooltip(`${c.items} background task${c.items === 1 ? "" : "s"} running${c.queued ? `, ${c.queued} queued` : ""}${c.stale ? `, ${c.stale} with no heartbeat or progress for 30 min` : ""}. This agent's processes use ${c.cpu}% CPU.`)
        .when(c.items > 0, (el) => el.child(h_flex().gap(2).items_center().text_color(c.stale ? statusColor(t, "blocked") : t.dim)
          .child(svg("mods/workspace-chrome/layers.svg").size(11).flex_none()).child(String(c.items))))
        .when(c.cpu >= 100, (el) => el.child(div().text_color(statusColor(t, "blocked")).child(`${c.cpu}%`)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const leads = leadPanes(panes());
    const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    const row = (a, i, subs = [], hasWork = false) => {
      const on = selectedAgent(a, shown);
      const pic = icon(a.program, 16, t.foreground);
      const more = detail.get(a.address);
      const machine = machineOf(a);
      const role = roleFor(roles, a.space_name);
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(26)
          .mx(6)
          .px(2)
          .rounded(6)
          .flex_none()
          .items_center()
          .gap(4)
          .when(true, el => styleRow(el, t, on))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(on ? t.foreground : t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true)));
      }
      const when = this.since(a);
      const idle = a.status === "idle" && !on;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      const full = byPriority || isPinned || Boolean(role);
      const name = full ? a.space_name || label(a) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      return h_flex()
        .id(`ag-${a.address}`)
        .px(8)
        .h(30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .when(true, el => styleRow(el, t, on))
        .cursor_pointer()
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`)
          .when(subs.length > 0 || hasWork, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
            cx.notify();
          })).child(pic)))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().min_w(0).max_w(full && more ? 120 : 200).truncate().text_color(on ? t.foreground : full && role ? t[role] ?? t.accent : idle ? t.muted : t.foreground).child(name))
          .when(full && Boolean(role), el => el.child(svg(`mods/dark-night-spaces/${role}.svg`).size(11).flex_none().text_color(t[role] ?? t.accent)))
          .when(full && Boolean(more), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`\u00b7 ${more}`))))
        .when(Boolean(machine), el => el.child(machineTag(t, machine)))
        .when(subs.length > 0 || hasWork, el => el.child(fold(a, subs)))
        .when(this.hovered === a.address, el => el.child(pin))
        .when(this.hovered !== a.address && Boolean(when), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when))))
        .child(this.status(t, a, byPriority && !isPinned));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = [
      ...(team.length ? [{ id: "team", label: TEAM_LABEL, status: null, members: team }] : []),
      ...(pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : []),
    ];
    for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byPriority ? SECTION[r] : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
      const role = g.id.startsWith("sp-") ? roleFor(roles, g.label) : null;
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(30)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(11)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .child(div().truncate().text_color(statusColor(t, g.status, role ? t[role] ?? t.accent : t.dim)).child(g.label))
        .when(Boolean(role), (el) => el.child(svg(`mods/dark-night-spaces/${role}.svg`).size(11).flex_none().text_color(t[role] ?? t.accent)))
        .child(div().text_color(t.dim).child(workerCounts(t, g.members.map(a => ({ ...a, children: workersOf(a) })))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };
    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(41)
            .pt(14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            .child(h_flex().gap(8).items_center()
              .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Agents"))
              .when(Boolean(this.load), (el) => el.child(loadBadge(t, this.load))))
            .child(
              div()
                .id("ag-sort")
                .text_size(11)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "dark-night-agents", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }))
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            ),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(div().px(12).text_size(12).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always").children(rows))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(13)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}
