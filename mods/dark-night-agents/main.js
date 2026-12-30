// Agents in grouped or priority views; parents take their most urgent sub-agent's place.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, watchFolder, readTextFile, home, appHome, exec, hc, checking, notify, machines } from "herdr";
import { roleFor, followRoles, agentRoleIndex, agentRoles, leadOf, withUnreported } from "./roles.js";
import { readCommands, commandArgs, parseProfile, groupByProfile, orderSections, labelProfile, pickProfile } from "./profiles.js";
import { idleFrom, tabsToSettle } from "./settle.js";
import { profileHeader, profileDivider, openProfileMenu, saveProfileLabel } from "./profile-ui.js";
import { attentionGlyph, machineOf, needsAttention, statusColor, summarize, workerStatus, styleRow, selectedAgent } from "./sidebar.js";
import { backgroundItems, busyProcesses, claudeProcesses, dueStaleAlerts, finishedAt, groupStillOwned, loadLevel, mergeHistory, parseHolders, parseLoad, parsePs, parseStat, parseWaits, pickPr, prLookupsDue, prQuery, recordFile, splitFinished, stopGroup, UNDO_MS, HISTORY_KEEP_MS } from "./background.js";
import { followMachines, oldSince, parseRemote, remoteArgs, REMOTE_TIMEOUT_MS, unplacedWorkers, withLastKnown } from "./remote.js";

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

// joined: a crowded row's one total for both, red while any needs attention.
function workerCounts(t, records, joined = false) {
  const { local, cloud, needsAttention: waiting, total } = summarize(records);
  const counts = h_flex().flex_none().gap(4).items_center()
    .tooltip(`${total} total: ${local} local, ${cloud} cloud. ${waiting} need attention, including descendants.`);
  if (joined) return counts.child(h_flex().gap(1).items_center().text_color(waiting > 0 ? statusColor(t, "blocked") : t.dim)
    .child(svg("mods/workspace-chrome/monitor.svg").size(11).flex_none())
    .child(svg("mods/dark-night-spaces/cloud.svg").size(11).flex_none())
    .child(div().ml(1).child(String(total))));
  return counts
    .when(local > 0, el => el.child(h_flex().gap(2).items_center()
      .child(svg("mods/workspace-chrome/monitor.svg").size(11).flex_none()).child(String(local))))
    .when(cloud > 0, el => el.child(h_flex().gap(2).items_center().text_color(t.remote ?? t.accent)
      .child(svg("mods/dark-night-spaces/cloud.svg").size(11).flex_none()).child(String(cloud))))
    .when(waiting > 0, el => el.child(h_flex().gap(2).items_center().text_color(statusColor(t, "blocked"))
      .child(attentionBadge(t)).child(String(waiting))));
}
// A row with work on another machine can hold too much for its name. The host can't measure text, so widths are
// estimates in px at the sidebar's sizes. The name keeps room for 12 characters ("Orchestrator"); for that the row
// gives up, in order, the CPU figure, then the separate local and other-machine counts (one total), then the age.
const CHAR_PX = 7, DIGIT_PX = 6.5, TAG_CHAR_PX = 5.8;
const ROW_PX = 83;   // the row's padding, icon, status mark and their gaps
const NAME_CHARS = 12;
const CROWDED = [{}, { noCpu: true }, { noCpu: true, joined: true }, { noCpu: true, joined: true, noAge: true }];
// row: { width (sidebar), name, badge (px beside the name), extras (px of each other item), age, hovered,
// fold: { records, items, cpu } or null } → what to give up, and the name's minimum width.
function fitRow({ width, name, badge, extras, age, hovered, fold }) {
  const count = (n, icon = 11) => (n > 0 ? icon + 2 + String(n).length * DIGIT_PX : 0);
  const sum = (parts, gap) => parts.filter(Boolean).reduce((all, p) => all + p + gap, 0);
  const c = fold ? summarize(fold.records) : null;
  const foldPx = (step) => (fold ? 6 + 11 + 3   // padding, chevron, gap
    + (step.joined ? count(c.total, 23) : sum([count(c.local), count(c.cloud), count(c.needsAttention, 14)], 4))
    + 3 + sum([count(fold.items), !step.noCpu && fold.cpu >= 100 ? (String(fold.cpu).length + 1) * DIGIT_PX : 0], 4) : 0);
  const room = (step, last) => width - ROW_PX - sum([foldPx(step), ...extras, last], 9);
  const agePx = age.length * DIGIT_PX;
  const need = Math.min(name.length, NAME_CHARS) * CHAR_PX;
  const steps = CROWDED.map((s) => ({ ...s, gave: s !== CROWDED[0] }));
  const step = steps.find((s) => room(s, s.noAge ? 0 : agePx) >= need + badge) ?? steps.at(-1);
  // The pin takes the age's place under the pointer: the name gives way to it for that moment.
  return { ...step, nameMin: Math.max(0, Math.min(need, room(step, hovered ? 17 : step.noAge ? 0 : agePx) - badge)) };
}
// old: since when the row is only the machine's last known state (ms), else null.
const machineTag = (t, machine, old = null) => h_flex().flex_none().gap(3).items_center().text_size(10).text_color(old === null ? t.remote ?? t.accent : t.dim)
  .child(svg("mods/dark-night-spaces/cloud.svg").size(11)).child(old === null ? machine : `${machine} \u00b7 old ${duration(Date.now() - old)}`);
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const ELSEWHERE_LABEL = "Other machines";   // remote workers under no agent listed here
const WORD = { blocked: "Needs you", error: "Needs you", working: "Working", done: "Finished", idle: "Idle" };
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

// A working task's spinner; still and grey when it is only the last known state.
function spinner(t, size, old = null) {
  const glyph = svg("mods/workspace-chrome/spinner.svg").size(size).mx(1).flex_none();
  return old === null ? glyph.text_color(statusColor(t, "working")).spin(900) : glyph.text_color(t.dim);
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

// The role an agent's labels or names give it on their own (its index in the roles file, -1 for a worker): its
// terminal's role= label, else a space or tab named exactly as the role (mods/roles.js), before rolesOf keeps one
// per profile. Enough to choose which folders to ask profile_command about. labels: address → labels.
const labelsNow = () => new Map(terminals().map((k) => [k.address, k.labels]));
// Herdr's agents and the role agents that never reported a state (mods/roles.js).
const agentsNow = () => withUnreported(agents(), { panes: panes(), spaces: spaces(), terminals: terminals() });
function agentRole(a, labels = labelsNow()) {
  return agentRoleIndex(roles, { labels: labels.get(a.address), space: a.space_name, tab: a.tab_name });
}

// Stored JSON from localStorage, or the fallback when absent, unreadable or the wrong kind.
function stored(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null");
    return v !== null && typeof v === "object" && Array.isArray(v) === Array.isArray(fallback) ? v : fallback;
  } catch { return fallback; }
}

// GitHub's PR colours: open green, draft grey, merged purple (the theme's sage and lilac).
const prColor = (t, state) => (state === "merged" ? t.ansi5 : state === "open" ? t.ansi2 : null) ?? t.dim;
// "#N" in the PR's state colour, as GitHub writes a PR reference; a click opens it in the browser.
const prLink = (t, address, pr) => div()
  .id(`pr-${address}`)
  .flex_none()
  .text_size(11)
  .font_medium()
  .text_color(prColor(t, pr.state))
  .cursor_pointer()
  .hover((s) => s.underline())
  .tooltip(`Pull request #${pr.number} (${pr.state}): open on GitHub`)
  .on_click((_e, cx) => { cx.stop_propagation(); exec("open", [pr.url]).catch(() => {}); })
  .child(`#${pr.number}`);

export default class Agents extends View {
  init(_props, cx) {
    if (props()?.sortMenu || props()?.history) return;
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
    this.remote = new Map();   // machine → its workers and what they run (mods/remote.js)
    this.openFinished = new Set();   // agents whose finished background tasks are unfolded
    this.stopping = new Map();   // agent:task → { target, at, task }: a Stop that Undo can still cancel
    this.prs = new Map();   // folder\0branch → { at, pr, pending }: gh answers, kept PR_TTL_MS
    this.alerted = stored("alerted", {});   // agent:task → ms: stale alerts already shown
    // Set only by scripts/workspace.sh, whose throwaway window stays behind yours: scan it while covered too.
    this.scanCovered = localStorage.getItem("scan.covered") === "true";
    // Team by profile (mods/profiles.js): a role agent's `profile` label, else what settings.json's
    // profile_command said for its folder (this computer only); the folded profile sections inside Team; the
    // header menu's edit command; a header being renamed.
    this.profileCommand = undefined;   // undefined: settings.json not read yet
    this.profileEdit = null;
    this.teamProfiles = new Map();
    this.teamFolded = new Set(stored("team.profiles.folded", []));
    this.profileRev = shared("profiles.rev");
    this.renameAt = shared("profiles.renaming")?.at ?? null;
    this.renaming = null;
    this.renameInput = InputState.new({});
    this.renameInput.on("submit", (_e, cx) => this.saveRename(cx));
    this.renameInput.on("blur", (_e, cx) => { if (this.renaming && !this.renaming.saving) { this.renaming = null; cx.notify(); } });
    cx.timer.every(300, (cx) => this.checkProfileEvents(cx));
    cx.timer.every(10000, (cx) => this.scan(cx));
    this.scan(cx);
    // Quiet agent tabs: settled with Herdr's tab.settle, checked every 10 minutes (mods/settle.js).
    if (!checking()) { cx.timer.every(600000, () => this.settleQuiet()); this.settleQuiet(); }
  }

  // Puts away each agent tab quiet for 3 days (settings.json quiet_tab_days; 0 is off), once per quiet spell (a tab brought back waits for news), with
  // Herdr's own tab.settle: nothing is closed or ended, and Herdr brings it back when an agent needs you.
  async settleQuiet() {
    let text = null;
    try { text = await readTextFile(appHome() + "/settings.json"); } catch {}
    const tabs = spaces().flatMap((sp) => sp.tabs ?? []);
    const { settle, done } = tabsToSettle(tabs, agents(), stored("settled", {}), Date.now(), idleFrom(text));
    for (const id of settle) run("tab.settle", { id });
    localStorage.setItem("settled", JSON.stringify(done));
  }

  // Reads each local agent's Claude Code records (background subagents and shells) with their file
  // times, the busy processes in its tree, and the load. Process names only (ps comm), never arguments.
  scan(cx) {
    if (this.scanning || checking() || (window()?.visible === false && !this.scanCovered)) return;
    this.scanRemote(cx);
    this.scanning = true;
    cx.spawn(async (cx) => {
      try {
        const [ps, sys] = await Promise.all([
          exec("ps", ["-A", "-o", "pid=,ppid=,pgid=,%cpu=,comm="]),
          exec("sysctl", ["-n", "vm.loadavg", "hw.logicalcpu"]),
        ]);
        const procs = parsePs(ps.stdout);
        this.load = parseLoad(sys.stdout);
        this.uid ??= (await exec("id", ["-u"])).stdout.trim();
        const found = [];
        for (const a of agentsNow()) {
          if (machineOf(a)) continue;
          const got = await hc(["get", a.address, "--json"]);
          let info = null;
          try { info = got.code === 0 ? JSON.parse(got.stdout) : null; } catch { info = null; }
          if (!info?.pid) continue;
          found.push({ address: a.address, name: a.space_name, records: info.records ?? {}, where: await this.session(procs, info.pid), busy: busyProcesses(procs, info.pid), claude: claudeProcesses(procs, info.pid)[0]?.pid ?? null });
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
        this.work = new Map(found.map((f) => [f.address, { items: backgroundItems(f.records, times, now, f.where, seen), busy: f.busy, claude: f.claude }]));
        this.procs = procs;
        this.keepHistory(this.work, new Map(found.map((f) => [f.address, f.name])), now);
        this.alertStale(now);
        cx.notify();
        if (!this.prBusy) {
          this.prBusy = true;
          cx.spawn(async (cx) => { try { await this.lookupPrs(cx); } finally { this.prBusy = false; } });
        }
        if (!this.profileBusy) {
          this.profileBusy = true;
          cx.spawn(async (cx) => { try { await this.lookupTeamProfiles(cx); } finally { this.profileBusy = false; } });
        }
      } catch {
        // A failed read keeps the last picture; the next tick tries again.
      } finally {
        this.scanning = false;
      }
    });
  }

  // The same for workers on other machines: one call per machine per scan, never two at once, and never waited
  // for by the local scan. A machine that doesn't answer keeps its last picture, marked old (mods/remote.js).
  scanRemote(cx) {
    for (const [machine, workers] of followMachines(this.remote, terminals(), machines(), Date.now())) {
      const known = this.remote.get(machine);
      if (known.asking) continue;
      known.asking = true;
      cx.spawn(async (cx) => {
        let work = null;
        try {
          work = parseRemote((await exec("sh", remoteArgs(workers), { on: machine, timeout: REMOTE_TIMEOUT_MS })).stdout, workers, Date.now());
        } catch {}
        const now = Date.now();
        known.asking = false;
        if (work) {
          Object.assign(known, { work, at: now, failed: null });
          this.keepHistory(work, new Map(workers.map((k) => [k.address, k.name])), now);
        } else known.failed ??= now;
        cx.notify();
      });
    }
  }

  // An agent's background work, here or on its machine.
  workOf(address) {
    const machine = machineOf({ address });
    return machine ? this.remote.get(machine)?.work.get(address) : this.work.get(address);
  }

  // Finished tasks older than a day leave the live list; History keeps them, even after their agent ends.
  // work: address → its tasks; names: address → what History calls the agent.
  keepHistory(work, names, now) {
    const fresh = [];
    for (const [address, w] of work) {
      for (const i of splitFinished(w.items, now).archived) {
        fresh.push({ key: `${address}:${i.id}`, agent: names.get(address) || address, title: i.title, kind: i.kind, finished: finishedAt(i) });
      }
    }
    const kept = stored("history", []);
    const next = mergeHistory(kept, fresh, now);
    if (JSON.stringify(next) !== JSON.stringify(kept)) localStorage.setItem("history", JSON.stringify(next));
  }

  // Herdr's own toast, once per task, when a background task has been stale for over an hour.
  alertStale(now) {
    const due = dueStaleAlerts(this.work, this.alerted, now);
    let dirty = false;
    for (const [k, at] of Object.entries(this.alerted)) if (now - at > HISTORY_KEEP_MS) { delete this.alerted[k]; dirty = true; }
    for (const { key, address, item } of due) {
      const agent = agentsNow().find((a) => a.address === address);
      notify({
        title: `Stale for over an hour: ${item.title}`,
        body: `${agent?.space_name || address}: no heartbeat and no new output for ${duration(now - item.changed)}.`,
        level: "warning",
        ...(agent ? { action: { name: "pane.focus", args: { pane: agent.pane } } } : {}),
      });
      this.alerted[key] = now;
      dirty = true;
    }
    if (dirty) localStorage.setItem("alerted", JSON.stringify(this.alerted));
  }

  // Each local worker's PR from gh: its branch's (a pane's), else the one its name gives. A few per scan,
  // each at most once per PR_TTL_MS, one gh at a time: no polling storm.
  async lookupPrs(cx) {
    const wanted = this.workers().map((w) => prQuery(w)).filter(Boolean);
    for (const q of prLookupsDue(wanted, this.prs, Date.now())) {
      this.prs.set(q.key, { ...this.prs.get(q.key), pending: true });
      let pr = null;
      try {
        const got = await exec("gh", q.args, { cwd: q.cwd, timeout: 15000 });
        pr = got.code === 0 ? pickPr(got.stdout) : null;
      } catch { pr = null; }
      this.prs.set(q.key, { at: Date.now(), pr });
      cx.notify();
    }
  }

  // Every agent's role (mods/roles.js agentRoles), each with its profile: its `profile` label, else its
  // folder's answer from profile_command.
  rolesOf(labels = labelsNow()) {
    const cwd = new Map(panes().map((p) => [p.pane, p.cwd]));
    return agentRoles(roles, agentsNow().map((a) => ({
      address: a.address, labels: labels.get(a.address), space: a.space_name, tab: a.tab_name,
      profile: pickProfile(labelProfile(labels.get(a.address)), machineOf(a) ? null : this.teamProfiles.get(cwd.get(a.pane)))?.name ?? null,
    })));
  }

  // Each local role agent's folder's profile, from settings.json's profile_command: on the scan, one folder at
  // a time, each once (a new or removed command asks again). Without the command Team has no profile sections.
  async lookupTeamProfiles(cx, again = false) {
    const { command, edit } = await readCommands({ appHome, readTextFile });
    if (edit !== this.profileEdit) { this.profileEdit = edit; cx.notify(); }
    if (command !== this.profileCommand) {
      this.profileCommand = command;
      this.teamProfiles = new Map();
      cx.notify();
    }
    if (!command) return;
    const where = new Map(panes().map((p) => [p.pane, p.cwd]));
    const labels = labelsNow();
    const folders = new Set(agentsNow().filter((a) => !machineOf(a) && agentRole(a, labels) >= 0).map((a) => where.get(a.pane)).filter(Boolean));
    for (const folder of folders) {
      if (!again && this.teamProfiles.has(folder)) continue;
      let profile = null;
      try { profile = parseProfile(await exec("/bin/sh", commandArgs(command, folder), { timeout: 5000 })); } catch {}
      if (this.profileCommand !== command) return;
      this.teamProfiles.set(folder, profile);
      cx.notify();
    }
  }

  // An edit saved (ask each role agent's folder again; what shows stays until the answers come), or a Rename
  // asked for a Team header (its text field takes the keyboard).
  checkProfileEvents(cx) {
    // A role agent in a folder not asked yet (a new one, or the first look): ask now, not at the next scan.
    if (!this.profileBusy && this.profileCommand !== null) {
      const where = new Map(panes().map((p) => [p.pane, p.cwd]));
      const labels = labelsNow();
      const unasked = this.profileCommand === undefined || agentsNow().some((a) => {
        const cwd = !machineOf(a) && agentRole(a, labels) >= 0 ? where.get(a.pane) : null;
        return cwd && !this.teamProfiles.has(cwd);
      });
      if (unasked) {
        this.profileBusy = true;
        cx.spawn(async (cx) => { try { await this.lookupTeamProfiles(cx); } finally { this.profileBusy = false; } });
      }
    }
    const rev = shared("profiles.rev");
    if (rev !== this.profileRev) {
      this.profileRev = rev;
      cx.spawn(async (cx) => this.lookupTeamProfiles(cx, true));
    }
    const ask = shared("profiles.renaming");
    if (ask?.at && ask.at !== this.renameAt) {
      this.renameAt = ask.at;
      if (ask.where !== "team") return;
      this.renaming = { name: ask.name, saving: false };
      this.renameInput.set_value(ask.label ?? ask.name);
      this.renameInput.set_selected_range({ start: 0, end: (ask.label ?? ask.name).length });
      this.renameInput.focus();
      cx.notify();
    }
  }

  saveRename(cx) {
    const r = this.renaming;
    if (!r || r.saving) return;
    r.saving = true;
    const value = this.renameInput.value();
    cx.spawn(async (cx) => {
      await saveProfileLabel(r.name, value);   // a failed edit leaves the old label showing
      if (this.renaming === r) this.renaming = null;
      cx.notify();
    });
  }

  // Local workers: agents outside the Team (folder and branch from their pane), and live sub-agents
  // (their start folder; their branch is not reported, so their name stands in).
  workers() {
    const where = new Map(panes().map((p) => [p.pane, p]));
    const out = [];
    const labels = labelsNow();
    const roleAt = this.rolesOf(labels);
    for (const a of agentsNow()) {
      if (machineOf(a) || (roleAt.get(a.address) ?? -1) >= 0) continue;
      const p = where.get(a.pane);
      out.push({ address: a.address, cwd: p?.cwd, branch: p?.branch, name: a.tab_name });
    }
    for (const k of terminals()) {
      if (!k.parent || k.state !== "live" || machineOf(k)) continue;
      out.push({ address: k.address, cwd: k.cwd, branch: null, name: k.name });
    }
    return out;
  }

  prFor(worker) {
    const q = prQuery(worker);
    return q ? this.prs.get(q.key)?.pr ?? null : null;
  }

  // Stop: SIGTERM to the task's own process group after UNDO_MS, unless Undo comes first. Like Activity
  // Monitor's Quit (not Force Quit) and VS Code's SIGTERM: the program may still clean up.
  stop(key, target, cx) {
    const task = cx.timer.after(UNDO_MS, async (cx) => {
      if (this.stopping.get(key)?.task !== task) return;
      this.stopping.delete(key);
      try {
        const procs = parsePs((await exec("ps", ["-A", "-o", "pid=,ppid=,pgid=,%cpu=,comm="])).stdout);
        if (!groupStillOwned(target, procs)) throw new Error("the task already ended or changed");
        const got = await exec("kill", ["-TERM", `-${target.pgid}`]);
        if (got.code !== 0) throw new Error(got.stderr.trim() || `kill exited ${got.code}`);
      } catch (e) {
        notify({ title: "Background task not stopped", body: String(e?.message ?? e), level: "error" });
      }
      cx.notify();
      this.scan(cx);
    });
    this.stopping.set(key, { target, at: Date.now(), task });
    cx.notify();
  }

  undoStop(key, cx) {
    this.stopping.get(key)?.task.cancel();
    this.stopping.delete(key);
    cx.notify();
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

  // Rows under an agent for its background subagents and shells, then its busiest processes. lines: the tree
  // lines of the row above, when it is a sub-agent's. old: the rows are the last known state, from then.
  workRows(t, a, now, lines = [], old = null) {
    const w = this.workOf(a.address);
    if (!w) return [];
    if (old !== null) now = old;
    const line = (id, glyph, text, right, tip) => h_flex()
      .id(id).pl(39).pr(8).h(24).flex_none().gap(7).items_center().text_size(12).rounded(8)
      .when(Boolean(tip), (el) => el.tooltip(old === null ? tip : `Last known state. ${tip}`))
      .when(lines.length > 0, (el) => el.child(h_flex().flex_none().self_stretch().mr(-7).children(lines.map((l) => div().self_start().mt(-4).w(9).h(28).mr(4).flex_none()
        .when(l === "├" || l === "│", (el) => el.border_l(1.5).border_color(t.input))))))
      .child(div().w(9).h(17).mr(4).flex_none().self_start().mt(-4).border_l(1.5).border_b(1.5).rounded_bl(6).border_color(t.input))
      .child(glyph)
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(text))
      .children(right);
    const age = (ms) => div().flex_none().text_size(11).text_color(t.dim).child(duration(ms));
    const badge = (color, text) => div().flex_none().px(5).h(16).rounded(4).bg(color + "26").text_size(10.5)
      .text_color(color).flex().items_center().child(text);
    const kindOf = (i) => (i.kind === "agent" ? "Background subagent" : "Background shell");
    const button = (id, text, tip, onClick) => div().id(id).flex_none().px(5).h(16).rounded(4).text_size(10.5)
      .text_color(t.muted).border(1).border_color(t.input).flex().items_center().cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }).child(text);
    const itemRow = (i) => {
      const icon = svg(`mods/workspace-chrome/${i.kind === "agent" ? "layers" : "terminal"}.svg`).size(12).flex_none().text_color(t.dim);
      const right = [];
      const key = `${a.address}:${i.id}`;
      const stopping = this.stopping.get(key);
      const target = stopping ? null : stopGroup(i, this.procs, w.claude);
      if (stopping) {
        right.push(badge(t.dim, "stopping"));
        right.push(button(`undo-${key}`, "Undo", `Stops in ${Math.max(1, Math.ceil((UNDO_MS - (Date.now() - stopping.at)) / 1000))} s unless undone`, (cx) => this.undoStop(key, cx)));
      } else if (i.phase === "stale") {
        right.push(badge(statusColor(t, "blocked"), `stale ${duration(now - i.changed)}`));
        if (target) right.push(button(`stop-${key}`, "Stop", `Ask ${target.name} (process group ${target.pgid}) to stop: SIGTERM after ${UNDO_MS / 1000} s, Undo until then`, (cx) => this.stop(key, target, cx)));
      }
      if (i.phase === "queued") right.push(badge(t.dim, "queued"));
      if (i.born) right.push(age(now - i.born));
      right.push(i.phase === "working"
        ? spinner(t, 11, old)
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
    const done = splitFinished(w.items, now).recent;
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
    const w = this.workOf(a.address);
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
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))))
      .child(div().mx(8).my(4).h(1).bg(t.border))
      .child(h_flex()
        .id("history")
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          closeOverlay(props().overlay);
          openOverlay({ mod: "dark-night-agents", kind: "dialog", width: 440, height: 0.6, props: { history: true } });
        })
        .child(svg("mods/workspace-chrome/archive.svg").size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child("Finished history"))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(String(stored("history", []).length))));
  }

  // Background tasks that finished over a day ago, newest first, kept for 30 days.
  historyView(t) {
    const list = stored("history", []);
    const now = Date.now();
    return v_flex()
      .size_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.5)
      .child(h_flex().px(8).pt(4).pb(8).items_center()
        .child(div().flex_1().text_size(11).text_color(t.dim).child("Finished history"))
        .child(div().id("history-close").text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
          .on_click(() => closeOverlay(props().overlay))
          .child(svg("mods/workspace-chrome/x.svg").size(13))))
      .when(list.length === 0, (el) => el.child(div().px(8).text_color(t.dim).child("Nothing yet")))
      .child(v_flex().id("history-list").flex_1().min_h(0).overflow_y_scrollbar().children(list.map((e) => h_flex()
        .id(`h-${e.key}`)
        .h(26)
        .px(8)
        .gap(8)
        .flex_none()
        .items_center()
        .tooltip(`${e.kind === "agent" ? "Background subagent" : "Background shell"} of ${e.agent}: finished ${duration(now - e.finished)} ago`)
        .child(svg(`mods/workspace-chrome/${e.kind === "agent" ? "layers" : "terminal"}.svg`).size(12).flex_none().text_color(t.dim))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(e.title))
        .child(div().flex_none().max_w(110).truncate().text_size(11).text_color(t.dim).child(e.agent))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - e.finished))))));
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

  subRow(t, s, shown, compact, old = null) {
    const k = s.t;
    const st = workerStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = selectedAgent(k, shown);
    const machine = machineOf(k);
    const pr = machine ? null : this.prFor({ cwd: k.cwd, branch: null, name: k.name });
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(s.lines.length ? 39 : 8)
      .when(Boolean(machine), el => el.tooltip(old === null ? `${WORD[k.status] ?? "No status"} on ${machine}`
        : `${machine} can't be reached. Last known state, ${duration(Date.now() - old)} ago: ${WORD[k.status] ?? "no status"}`))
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
      .when(Boolean(machine), el => el.child(div().flex_none().ml(6).mr(6).child(machineTag(t, machine, old))))
      .when(Boolean(pr), el => el.child(div().flex_none().ml(6).mr(6).child(prLink(t, k.address, pr))))
      .child(this.status(t, { status: st }, compact, old));
  }

  // compact: a ! for blocked where a header already says "Needs you".
  status(t, a, compact = false, old = null) {
    const color = statusColor(t, a.status);
    if (a.status === "working") return spinner(t, 12, old);
    if (needsAttention(a.status) && compact) return attentionBadge(t);
    if (needsAttention(a.status)) return div().flex_none().px(6).h(18).rounded(5).bg(color + "26").text_size(10.5).font_semibold().text_color(color).flex().items_center().child("Needs you");
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(color);
    return div().size(7).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : t.dim + "00");
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    if (props()?.history) return this.historyView(t);
    const collapsed = narrow();
    const sort = sortOf();
    let list = agentsNow();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const listedNow = terminals();
    const layouts = machines();
    const all = withLastKnown(listedNow, this.remote, layouts);
    const labelsOf = new Map(all.map((k) => [k.address, k.labels]));
    this.migratePins(listedNow);
    // Herdr's focused().agent stays on the last agent it lists while a chat without a report has the keyboard.
    const focus = focused();
    const shown = list.some((a) => a.address === focus?.terminal) ? focus.terminal : focus?.agent;
    const now = Date.now();
    this.track(list, now);
    const oldOf = (k) => { const m = machineOf(k); return m ? oldSince(this.remote, m, listedNow, layouts, now) : null; };
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const byParent = new Map(), byAddress = new Map(all.map((k) => [k.address, k]));
    for (const terminal of all) {
      const lead = leadOf(terminal, byAddress);
      if (!lead || terminal.state !== "live") continue;
      if (!byParent.has(lead)) byParent.set(lead, []);
      byParent.get(lead).push(terminal);
    }
    const trees = new Map(list.map(a => [a.address, this.tree(byParent, a.address)]));
    // Workers on other machines that no agent's tree here shows get a section of their own.
    const elsewhere = collapsed ? [] : unplacedWorkers(all, new Set(list.flatMap(a => [a.address, ...trees.get(a.address).map(s => s.t.address)])));
    for (const k of elsewhere) trees.set(k.address, this.tree(byParent, k.address));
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
    // Team: the role agents (one per role and profile, in the roles file's order) sit in their own section at the
    // top, whatever their status, so they never jump between Working and Done.
    const roleAt = this.rolesOf(labelsOf);
    const roleRank = (a) => roleAt.get(a.address) ?? -1;
    const team = list.filter((a) => roleRank(a) >= 0).sort((x, y) => roleRank(x) - roleRank(y));
    const pinned = list.filter((a) => a.pinned && roleRank(a) < 0);
    const rest = list.filter((a) => !a.pinned && roleRank(a) < 0);
    list = [...team, ...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));

    const withKids = (a, i) => {
      const subs = collapsed ? [] : childrenOf(a);
      const work = collapsed ? [] : this.workRows(t, a, now, [], oldOf(a));
      const r = row(a, i, subs, work.length > 0);
      if (this.folded.has(a.address)) return [r];
      // Its own background work first: it runs inside this agent, while sub-agents are terminals of their own.
      return [r, ...work, ...subs.flatMap(subRows)];
    };
    // A sub-agent's row; one on another machine has its background work under it (a local one's is its lead's).
    const subRows = (s) => {
      const old = oldOf(s.t);
      return [this.subRow(t, s, shown, byPriority, old), ...(machineOf(s.t) ? this.workRows(t, s.t, now, s.lines, old) : [])];
    };

    // Keep the summary visible while expanding or folding the descendant rows.
    const fold = (a, subs, fit) => {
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
        .when(subs.length > 0, (el) => el.child(workerCounts(t, workersOf(a), fit?.joined)))
        .child(workCounts(a, fit?.noCpu));
    };
    // Background subagents and shells (amber-red when any is stale), then the tree's CPU when busy.
    const workCounts = (a, noCpu = false) => {
      const c = this.workCount(a);
      return h_flex().flex_none().gap(4).items_center()
        .tooltip(`${c.items} background task${c.items === 1 ? "" : "s"} running${c.queued ? `, ${c.queued} queued` : ""}${c.stale ? `, ${c.stale} with no heartbeat or progress for 30 min` : ""}. This agent's processes use ${c.cpu}% CPU.`)
        .when(c.items > 0, (el) => el.child(h_flex().gap(2).items_center().text_color(c.stale ? statusColor(t, "blocked") : t.dim)
          .child(svg("mods/workspace-chrome/layers.svg").size(11).flex_none()).child(String(c.items))))
        .when(c.cpu >= 100 && !noCpu, (el) => el.child(div().text_color(statusColor(t, "blocked")).child(`${c.cpu}%`)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const allPanes = panes();
    const leads = leadPanes(allPanes);
    const paneOf = new Map(allPanes.map((p) => [p.pane, p]));
    const sidebarPx = find(layout(), "sidebar")?.size?.px ?? 268;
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
      const machine = machineOf(a);
      const roleSpec = roles[roleAt.get(a.address) ?? -1];
      // A role agent's row is named by its role, so its detail is the agent's own title, never the role again.
      const told = detail.get(a.address);
      const more = !roleSpec ? told : [a.title, told].find((d) => d && d !== roleSpec.space && !/^\d+$/.test(d)) ?? null;
      const role = roleSpec?.role ?? null;
      const pr = role || machine ? null : this.prFor({ cwd: paneOf.get(a.pane)?.cwd, branch: paneOf.get(a.pane)?.branch, name: a.tab_name });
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
      // A role agent shows its role ("Orchestrator").
      const name = roleSpec ? roleSpec.space : full ? a.space_name || label(a) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      // Work on another machine, its own or its workers': local-only rows are never refitted.
      const old = oldOf(a);
      const age = Boolean(when) ? duration(now - when) : "";
      const fit = machine || subs.some((s) => machineOf(s.t)) ? fitRow({
        width: sidebarPx, name, age, hovered: this.hovered === a.address,
        badge: full && role ? 16 : 0,
        extras: [
          machine ? 14 + (old === null ? machine : `${machine} \u00b7 old ${duration(now - old)}`).length * TAG_CHAR_PX : 0,
          pr ? 8 + String(pr.number).length * CHAR_PX : 0,
          needsAttention(a.status) && !(byPriority && !isPinned) ? 43 : 0,   // the "Needs you" pill, wider than a mark
        ],
        fold: subs.length > 0 || hasWork ? { records: workersOf(a), ...this.workCount(a) } : null,
      }) : null;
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
          .child(div().min_w(fit?.nameMin ?? 0).max_w(full && more ? 120 : 200).truncate().text_color(on ? t.foreground : full && role ? t[role] ?? t.accent : idle ? t.muted : t.foreground).child(name))
          .when(full && Boolean(role), el => el.child(svg(`mods/dark-night-spaces/${role}.svg`).size(11).flex_none().text_color(t[role] ?? t.accent)))
          .when(full && Boolean(more) && !fit?.gave, el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`\u00b7 ${more}`))))
        .when(Boolean(machine), el => el.child(machineTag(t, machine, old)))
        .when(Boolean(pr), el => el.child(prLink(t, a.address, pr)))
        .when(subs.length > 0 || hasWork, el => el.child(fold(a, subs, fit)))
        .when(this.hovered === a.address, el => el.child(pin))
        .when(this.hovered !== a.address && Boolean(age) && !fit?.noAge, el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(age)))
        .child(this.status(t, a, byPriority && !isPinned, old));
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
    if (elsewhere.length) groups.push({ id: "elsewhere", label: ELSEWHERE_LABEL, status: null, members: elsewhere.sort((x, y) => (RANK[y.status] ?? 0) - (RANK[x.status] ?? 0)) });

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
    // Team in a section per profile when more than one has role agents: the agent's `profile` label (any
    // machine), else its folder's profile from profile_command (this computer). Without either, one list.
    const spaceAt = new Map(spaces().map((sp, i) => [sp.id, i]));
    const teamSections = orderSections(groupByProfile(team, (a) =>
      pickProfile(labelProfile(labelsOf.get(a.address)), machineOf(a) ? null : this.teamProfiles.get(paneOf.get(a.pane)?.cwd))),
      (a) => spaceAt.get(a.space));
    const profileHead = (section) => {
      const folded = this.teamFolded.has(section.name);
      const waiting = section.rows.reduce((n, a) => n + (needsAttention(a.status) ? 1 : 0)
        + workersOf(a).filter((k) => needsAttention(k.status)).length, 0);
      return profileHeader(t, section, {
        id: `team-profile-${section.name}`, collapsed: false, folded, waiting, indent: 10,
        onToggle: (cx) => {
          folded ? this.teamFolded.delete(section.name) : this.teamFolded.add(section.name);
          localStorage.setItem("team.profiles.folded", JSON.stringify([...this.teamFolded]));
          cx.notify();
        },
        onMenu: this.profileEdit ? () => openProfileMenu(section, "team") : null,
        rename: this.renaming?.name === section.name ? this.renameInput : null,
        onRenameKey: (e, cx) => {
          if (e.key !== "escape" || !this.renaming) return;
          cx.stop_propagation();
          this.renaming = null;
          this.renameInput.blur();
          cx.notify();
        },
      });
    };
    const teamRule = () => h_flex().id("team-profile-none").h(12).flex_none().items_center().pl(10).pr(8)
      .child(div().flex_1().h(1).bg(t.border ?? t.hover));
    const members = (g) => {
      if (g.id === "elsewhere") return g.members.flatMap((k) => [{ t: k, lines: [] }, ...childrenOf(k)].flatMap(subRows));
      if (g.id !== "team" || !teamSections.headers) return g.members.flatMap(withKids);
      return teamSections.sections.flatMap((section, n) => section.name === null
        ? [teamRule(), ...section.rows.flatMap(withKids)]
        : [...(n > 0 ? [profileDivider(t, `team-divider-${section.name}`, false)] : []), profileHead(section),
          ...(this.teamFolded.has(section.name) ? [] : section.rows.flatMap(withKids))]);
    };
    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : members(g))]);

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
                .on_click(() => openOverlay({ mod: "dark-night-agents", kind: "popup", width: 220, height: 185, props: { sortMenu: true } }))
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
