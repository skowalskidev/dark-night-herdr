// Workspace spaces: stable colored avatars, worktrees under their checkout, grouped by profile when more than
// one profile shows (a `profile` label on a space's terminals, on any machine, else settings.json's
// profile_command for this computer's: mods/profiles.js), and the spaces with no profile by machine when more
// than one is known. After a space's name, the repo
// its first terminal is in now, only where unusual: branch, ahead/behind. Agent state lives in the agents list, not here. Click to
// switch, right-click for its menu, drag to reorder.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, InputState } from "gpui-base";
import { spaces, machines, panes, terminals, agents, run, openOverlay, exec, hc, theme, shared, setShared, props, watchFolder, window, layout, readTextFile, home, appHome } from "herdr";
import { roleFor, followRoles } from "./roles.js";
import { readCommands, commandArgs, parseProfile, groupByProfile, pickProfile, spaceLabelProfiles } from "./profiles.js";
import { profileHeader, profileDivider, openProfileMenu, profileMenu, saveProfileLabel } from "./profile-ui.js";
import { machineOf, needsAttention, statusColor, attentionGlyph, styleRow, looksDue } from "./sidebar.js";

// Agent roles (Orchestrator, Reviewer) come from the config's one source; each gets the remote cloud's
// treatment: its theme colour (themes/*.json colors.<role>) on the name plus its icon.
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

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const rowHeight = ({ tree }) => (tree ? 28 : 30);
const RAIL_CELL = 32;
// A space's name and its git tail never shrink below this, so a short one ("api")
// stays readable instead of turning into an ellipsis next to a long branch.
const SIDE_MIN = 48;
const railCell = (el) => h_flex().flex_none().justify_center().child(el);
const where = (s, ps) => JSON.stringify([machineOf(s), place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
// A repo's name from its git folder: the folder holding .git, a bare repo's own
// name, or the folder holding a hidden bare repo (<project>/.bare).
const repoName = (common) => {
  if (common.endsWith("/.git")) return base(common.slice(0, -5));
  const own = base(common);
  return own === ".bare" ? base(common.slice(0, -own.length - 1)) : own.replace(/\.git$/, "");
};
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;
// Two looks at one place are at least this far apart. Every commit, fetch and status of any agent, in any worktree of
// the repo, writes to its git folder: with ten agents that was a look, four git runs, every other second.
const LOOK_GAP = 10000;
// Places looked at together (two git runs each). All at once, a few hundred spaces
// run out of the app's open files (256 when started from the Dock on macOS) or
// past a machine core's 16 running execs, and those spaces wait for FALLBACK.
const AT_ONCE = 6;
// The profile command gets this long per folder; a hung one then counts as no profile.
const PROFILE_TIMEOUT = 5000;

// Both runs, finished: a place isn't done while one of its runs still holds a slot.
async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };

// Keep the whole leading emoji in the avatar (same rule in spaces and picker).
// Newer pictographs such as 🖥 may be drawn as emoji without VS16. A trailing
// selector, modifier or joiner can signal that we matched only part of a glyph.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;
function spaceAvatar(name) {
  return EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?");
}

// A space speaks up only when something in it needs you.
export function glyph(status) {
  return needsAttention(status) ? attentionGlyph : status === "done" ? "●" : "·";
}


export default class Spaces extends View {
  init(_props, cx) {
    if (props()?.profileMenu) return;   // the profile header menu (mods/profile-ui.js)
    cx.spawn(async (cx) => followRoles({ home, appHome, readTextFile, watchFolder }, (r) => { roles = r; cx.notify(); }));
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.changed = new Set(); // where()s whose repo changed since their last look
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Map(); // local repos' pending folder watches
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.scroll = ScrollHandle.new(); // the list's position: the active space is brought into view through it
    this.activeAt = -1; // the active space's place among the list's children (headers and rows), -1 when not drawn
    this.machines = [];
    try {
      this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
      if (!this.reconnecting || typeof this.reconnecting !== "object" || Array.isArray(this.reconnecting)) this.reconnecting = {};
      for (const state of Object.values(this.reconnecting)) state.busy = false;
    } catch { this.reconnecting = {}; }
    try { this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]")); } catch { this.folded = new Set(); }
    // Profiles: settings.json's profile_command (null: none), what it said for each local folder (null: no
    // profile), folders to ask again without a git look, and the folded profile sections.
    this.profileCommand = null;
    this.profileEdit = null;   // settings.json's profile_edit_command: the header menu shows only with it
    this.profiles = {};
    this.profilePending = new Set();
    this.profileRev = shared("profiles.rev");   // changes after an edit: ask every place again
    this.renameAt = shared("profiles.renaming")?.at ?? null;
    this.renaming = null;   // the profile whose header is a text field
    this.renameInput = InputState.new({});
    this.renameInput.on("submit", (_e, cx) => this.saveRename(cx));
    this.renameInput.on("blur", (_e, cx) => { if (this.renaming && !this.renaming.saving) { this.renaming = null; cx.notify(); } });
    try { this.profileFolded = new Set(JSON.parse(localStorage.getItem("profiles.folded") ?? "[]")); } catch { this.profileFolded = new Set(); }
    this.refreshMachines(cx);
    this.readProfileCommand(cx);
    cx.timer.every(15000, cx => { this.refreshMachines(cx); this.readProfileCommand(cx); });
    // Refresh only when the refs could have changed (see `due`).
    cx.timer.every(250, (cx) => this.checkNew(cx));
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    this.checkProfileEvents(sp, cx);
    if (sp.some((s) => !this.shown.has(s.id)) || this.orderingDue(now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    for (const k of Object.keys(this.git)) if (!keys.has(k)) {
      delete this.git[k];
      delete this.checked[k];
      this.unsure.delete(k);
    }
    const folders = new Set([...keys].filter((k) => !JSON.parse(k)[0]).map((k) => JSON.parse(k)[1]));
    for (const f of Object.keys(this.profiles)) if (!folders.has(f)) delete this.profiles[f];
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) if (!repos.has(JSON.stringify([null, repo]))) {
      this.watching.delete(repo);
      pending.cancel();
    }
    const due = new Set([...keys].filter((k) => !(k in this.git)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => this.changed.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    for (const k of looksDue(this.changed, this.checked, keys, now, LOOK_GAP)) {
      due.add(k);
      this.checked[k] = now;
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // An edit saved (ask every local place again, keeping what shows until the answers come) or a Rename
  // asked for this list's header (its text field takes the keyboard).
  checkProfileEvents(sp, cx) {
    const rev = shared("profiles.rev");
    if (rev !== this.profileRev) {
      this.profileRev = rev;
      const ps = panes();
      const local = sp.filter((s) => !machineOf(s) && place(s, ps)).map((s) => where(s, ps));
      if (this.profileCommand && local.length) this.refreshGit(new Set(), cx, new Set(local));
    }
    const ask = shared("profiles.renaming");
    if (ask?.at && ask.at !== this.renameAt) {
      this.renameAt = ask.at;
      if (ask.where !== "spaces") return;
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

  renameKey(e, cx) {
    if (e.key !== "escape" || !this.renaming) return;
    cx.stop_propagation();
    this.renaming = null;
    this.renameInput.blur();
    cx.notify();
  }

  // settings.json's profile_command, read again with the machines. A new or removed command forgets every
  // profile and asks again for each local place (no git look).
  readProfileCommand(cx) {
    cx.spawn(async (cx) => {
      const { command, edit } = await readCommands({ appHome, readTextFile });
      if (edit !== this.profileEdit) { this.profileEdit = edit; cx.notify(); }
      if (command === this.profileCommand) return;
      this.profileCommand = command;
      this.profiles = {};
      const ps = panes();
      const local = spaces().filter((s) => !machineOf(s) && place(s, ps)).map((s) => where(s, ps));
      if (command && local.length) this.refreshGit(new Set(), cx, new Set(local));
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile. A place's git look is
  // followed by its profile; `profileOnly` places get the profile alone. Both share the AT_ONCE slots.
  refreshGit(keys, cx, profileOnly = []) {
    for (const k of keys) this.pending.add(k);
    for (const k of profileOnly) this.profilePending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size || this.profilePending.size) {
        const keys = [...this.pending].map((k) => [k, true]);
        for (const k of this.profilePending) if (!this.pending.has(k)) keys.push([k, false]);
        this.pending.clear();
        this.profilePending.clear();
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(AT_ONCE, keys.length) }, async () => {
          while (next < keys.length) {
            const [k, git] = keys[next++];
            if (git) await this.check(k, cx);
            await this.resolveProfile(k);
          }
        }));
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // Ref-only reads avoid scanning the worktree or waking its index watch.
      // Two reads: a folder name may itself contain a newline.
      const [r, common] = await both(
        exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], { cwd, on }),
        exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on }),
      );
      if (r.code !== 0 || common.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.code !== 0 ? r.stderr : common.stderr)) {
          this.unsure.add(key);
          this.git[key] ??= null;
        } else this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = r.stdout.replace(/\n$/, ""), repo = common.stdout.replace(/\n$/, "");
      const [branch, counts] = await both(
        exec("git", ["symbolic-ref", "-q", "HEAD"], { cwd, on }),
        exec("git", ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"], { cwd, on }),
      );
      const name = repoName(repo);
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const info = { name, branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)", ahead, behind, repo: JSON.stringify([on, repo]), linked: repo !== `${top}/.git` };
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  // A local place's profile from settings.json's profile_command; remote places are never asked.
  async resolveProfile(key) {
    const [on, folder] = JSON.parse(key);
    const command = this.profileCommand;
    if (on || !folder || !command) return;
    let profile = null;
    try { profile = parseProfile(await exec("/bin/sh", commandArgs(command, folder), { timeout: PROFILE_TIMEOUT })); } catch {}
    if (this.profileCommand === command) this.profiles[folder] = profile;
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          for (const k of keys) this.changed.add(k); // looked at by the next checkNew
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  orderingDue(now) {
    return this.ordering && now - this.ordering.at >= 1000
      && this.ordering.machines.every(name => machines().some(m => m.name === name && m.layout === "ready"));
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null }));
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    // Simulate the batch so later indexes include earlier moves. An attempted
    // write can lose a sync conflict: allow the echo to settle before retrying.
    const order = sp.map(w => w.id);
    const target = out.map(r => r.w.id);
    const key = JSON.stringify([order, target, machines()]);
    if (order.every((id, i) => id === target[i])) {
      this.ordering = null;
    } else if (this.ordering?.key !== key || this.orderingDue(Date.now())) {
      const moved = new Set();
      this.ordering = { key, at: Date.now(), machines: [] };
      for (let i = 0; i < out.length; i++) {
        const from = order.indexOf(out[i].w.id);
        if (from === i) continue;
        run("space.move", { id: out[i].w.id, index: i + 1 });
        moved.add(machineOf(out[i].w));
        order.splice(i, 0, order.splice(from, 1)[0]);
      }
      this.ordering.machines = [...moved];
    }
    return out.filter(r => this.shown.has(r.w.id));
  }

  // The rows: a section per profile when more than one shows (each keeps its spaces together whatever
  // machine they run on, a remote row naming its machine), then the spaces with no profile under a header per
  // machine once one isn't this computer. With one profile or none, exactly the machine grouping.
  grouped(t, collapsed) {
    const rows = this.ordered();
    const ps = panes();
    const draw = (r) => (collapsed ? this.compact(r, t) : this.row(r, t));
    this.activeAt = -1;
    let labelled = new Map();
    try { labelled = spaceLabelProfiles({ spaces: spaces(), panes: ps, terminals: terminals() }); } catch { labelled = new Map(); }
    const profileOf = (r) => pickProfile(labelled.get(r.w.id), machineOf(r.w) ? null : this.profiles[place(r.w, ps)]);
    const { headers, sections } = groupByProfile(rows, profileOf);
    if (!headers) return this.machineGroups(rows, t, collapsed, draw, { offset: 0, onlyUsed: false });
    const items = [];
    const live = agents();
    sections.filter((section) => section.name !== null).forEach((section, n) => {
      if (n > 0) items.push(profileDivider(t, `profile-divider-${section.name}`, collapsed));
      const mine = section.rows;
      const ids = new Set(mine.map((r) => r.w.id));
      const waiting = live.filter((a) => ids.has(a.space) && needsAttention(a.status)).length;
      items.push(this.profileHead(section, collapsed, t, waiting));
      if (this.profileFolded.has(section.name)) return;
      const at = mine.findIndex((r) => r.w.active);
      if (at >= 0) this.activeAt = items.length + at;
      items.push(...mine.map((r) => (collapsed ? this.compact(r, t) : this.row(r, t, { machineName: true }))));
    });
    const rest = sections.find((section) => section.name === null)?.rows ?? [];
    return [...items, ...this.machineGroups(rest, t, collapsed, draw, { offset: items.length, onlyUsed: true })];
  }

  // Rows under a header per machine once one isn't this computer. offset: children drawn above these (where
  // the active row lands counts them). onlyUsed: below profile sections, so only what has rows or needs you.
  machineGroups(rows, t, collapsed, draw, { offset, onlyUsed }) {
    // Where the active space's row lands among the children this returns: the list scrolls by its direct
    // children, and machine headers, login notes and loading rows count too.
    let before = offset;
    const remote = [...new Set([...rows.map(r => machineOf(r.w)).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => machineOf(s) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => h_flex().id(`machine-loading-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).items_center().when(collapsed, el => el.justify_center()).text_size(12).text_color(t.dim).child(collapsed ? "…" : "Loading…");
    const plain = (list) => ({ items: list.map(draw), active: list.findIndex((r) => r.w.active) });
    if (!remote.length) {
      if (!onlyUsed && loading(null) && !rows.length) return [loadingRow(null)];
      if (onlyUsed && !rows.length) return [];
      const { items, active } = plain(rows);
      const lead = onlyUsed ? [this.profileGap(collapsed, t)] : [];
      if (active >= 0) this.activeAt = before + lead.length + active;
      return [...lead, ...items];
    }
    // Under profile sections, only machines with a space of no profile keep a header, and those that need
    // something (asleep, rebuilt, a login), so their state stays in view.
    const needs = (m) => {
      const machine = this.machines.find(k => k.name === m);
      return Boolean(this.reconnecting[m]) || (machine && machine.state !== "connected");
    };
    const machineNames = [null, ...remote].filter((m) => !onlyUsed || rows.some((r) => machineOf(r.w) === m) || (m && needs(m)));
    if (onlyUsed && machineNames.length) before += 1;   // the divider above them
    const groups = machineNames.flatMap((m) => {
      const mine = rows.filter((r) => machineOf(r.w) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null;
      const folded = this.folded.has(m);
      const icon = (m ? svg("mods/dark-night-spaces/cloud.svg").text_color(t.remote ?? t.accent) : svg("mods/workspace-chrome/monitor.svg")).size(13).flex_none();
      const badge = div().absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(t.chrome).bg(connected ? t.ansi2 : t.dim);
      const head = h_flex().id(`machine-${m ?? "local"}`).h(26).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .when(collapsed, el => el.mt(4).w(RAIL_CELL).justify_center().rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : (machine?.state ?? "asleep").replace(/_/g, " ")}` : "This computer"))
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (collapsed && login) { run("app.settings", { section: "machines" }); return; }
          folded ? this.folded.delete(m) : this.folded.add(m);
          localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
          cx.notify();
        })
        .when(machine?.keeps_running_after_logout === false, el => el.child(div().id(`machine-logout-${m}`)
          .flex_none().text_color(t.blocked).tooltip("Agents stop when you disconnect. Click for the fix.")
          .on_click((_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "machine-add", kind: "dialog", width: 560 }); }).child("⚠")))
        .when(!collapsed, el => el.child(icon))
        .when(collapsed, el => el.child(div().relative().flex_none().child(icon).when(Boolean(m), el => el.child(badge))))
        .when(!collapsed, el => el.child(div().flex_1().truncate().when(Boolean(m), el => el.text_color(t.remote ?? t.accent)).child(m ?? "This computer"))
          .when(!connected && !rebuilt && !login, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt ·"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting…" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none()));
      const empty = h_flex().id(`machine-new-${m ?? "local"}`).h(28).flex_none().px(collapsed ? 0 : 8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .when(collapsed, el => el.w(RAIL_CELL).rounded(6).justify_center().tooltip(`New space on ${m ?? "this computer"}`)
          .child(h_flex().size(18).rounded(5).border_1().border_color(t.dim).items_center().justify_center()
            .child(svg("mods/workspace-chrome/plus.svg").size(10))))
        .when(!collapsed, el => el.child(svg("mods/workspace-chrome/plus.svg").size(12)).child("New space there"));
      if (!collapsed && rebuilt) { before += 1; return [head]; }
      const cell = collapsed ? railCell : (el) => el;
      const guidance = !collapsed && login ? [v_flex().px(8).pb(6).gap(3).flex_none()
        .child(div().text_size(11).text_color(t.blocked).child("needs a login: run"))
        .child(h_flex().gap(5).items_center()
          .child(div().flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(t.muted).child(login))
          .child(div().id(`machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4)
            .text_size(11).text_color(t.foreground).bg(t.raised).cursor_pointer().hover(s => s.bg(t.hover))
            .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(login); this.copiedLogin = login; cx.notify(); })
            .child(this.copiedLogin === login ? "Copied" : "Copy")))] : [];
      const body = plain(mine);
      const items = [cell(head), ...guidance, ...(folded ? [] : mine.length ? body.items : [loading(m) ? loadingRow(m) : cell(empty)])];
      const first = folded ? -1 : body.active;
      if (first >= 0) this.activeAt = before + 1 + guidance.length + first;
      before += items.length;
      return items;
    });
    return onlyUsed && groups.length ? [profileDivider(t, "profile-machines", collapsed), ...groups] : groups;
  }

  // A profile's section header (mods/profile-ui.js): folded and unfolded like a machine's (kept in
  // profiles.folded); right-click for Rename and Colour when settings.json has profile_edit_command.
  profileHead(section, collapsed, t, waiting = 0) {
    const folded = this.profileFolded.has(section.name);
    const head = profileHeader(t, section, {
      id: `profile-${section.name}`, collapsed, folded, waiting,
      onToggle: (cx) => {
        folded ? this.profileFolded.delete(section.name) : this.profileFolded.add(section.name);
        localStorage.setItem("profiles.folded", JSON.stringify([...this.profileFolded]));
        cx.notify();
      },
      onMenu: this.profileEdit ? () => openProfileMenu(section, "spaces") : null,
      rename: !collapsed && this.renaming?.name === section.name ? this.renameInput : null,
      onRenameKey: (e, cx) => this.renameKey(e, cx),
    });
    return collapsed ? railCell(head.mt(4).w(RAIL_CELL)) : head;
  }

  // Before the spaces with no profile: a rule instead of a header.
  profileGap(collapsed, t) {
    const rule = div().h(1).bg(t.border ?? t.hover);
    return h_flex().id("profile-none").h(14).flex_none().items_center().justify_center().px(collapsed ? 0 : 8)
      .child(collapsed ? rule.w(RAIL_CELL - 12) : rule.flex_1());
  }

  // Only what's unusual, after the name: "herdr \u00b7 spike \u21912 \u21931". The repo or
  // branch goes when the name already says it (a worktree is named after its branch),
  // and master/main go: nearly every space is on one. When the row is full, it
  // and the name both start from their text's width and give way in proportion.
  gitTail(g, tree, name, t) {
    const raw = g.branch ?? "detached";
    const fullName = name.toLowerCase();
    const emoji = EMOJI.exec(name)?.[0];
    const label = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
    const same = (a) => {
      const text = a.toLowerCase();
      return text === fullName || text === label;
    };
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    const repo = tree || same(g.name) ? "" : g.name;
    const where = [repo, branch].filter(Boolean).join(" \u00b7 ");
    return h_flex()
      .flex_auto()
      .min_w(where ? SIDE_MIN : 0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(Boolean(where), (el) => el.child(div().min_w(0).truncate().child(where)))
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`\u2193${g.behind}`)));
  }

  // opts.machineName: in a profile section, a remote row names its machine after the cloud.
  row({ w, i, g, tree }, t, opts = {}) {
    const name = w.name;
    const on = w.active;
    const fromIndex = this.pressed === null ? -1 : spaces().findIndex(s => s.id === this.pressed);
    const colors = shared("space.colors") ?? {};
    const color = colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (MARK[color] ?? t[color]);
    const role = tree ? null : roleFor(roles, w.name);
    return v_flex()
      .relative()
      .id(`space-${w.id}`)
      .px(8)
      .h(rowHeight({ tree }))
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(true, el => styleRow(el, t, on))
      .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(fromIndex < i, line => line.bottom(0))
          .when(fromIndex > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = w.id;
        this.over = w.id;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces().find(s => s.id === this.pressed);
        const over = source && machineOf(source) === machineOf(w) ? w.id : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === w.id && from !== w.id) {
          const index = spaces().findIndex(s => s.id === w.id);
          if (index !== -1) run("space.move", { id: from, index: index + 1 });
        } else if (from === w.id) run("space.select", { id: w.id });
        cx.notify();
      })
      .on_mouse_down("right", () => this.menu(w))
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .when(Boolean(tree), el => el.pl(22).child(svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(t.dim)))
          .when(!tree, el => el.child(h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center().text_size(10.5).font_bold().text_color("#ffffff").child(spaceAvatar(name))))
          .child(div().flex_initial().min_w(SIDE_MIN).truncate().text_color(w.active ? t.foreground : tree ? t.muted : role ? t[role] ?? t.accent : t.foreground).child(name))
          .when(Boolean(role), el => el.child(svg(`mods/dark-night-spaces/${role}.svg`).size(13).flex_none().text_color(t[role] ?? t.accent)))
          .when(Boolean(machineOf(w)), el => el.child(svg("mods/dark-night-spaces/cloud.svg").size(13).flex_none().text_color(t.remote ?? t.accent)))
          .when(Boolean(machineOf(w)) && Boolean(opts.machineName), el => el.child(div().flex_none().text_size(11).text_color(t.remote ?? t.accent).child(machineOf(w))))
          .child(g ? this.gitTail(g, tree, w.name, t) : div().flex_1()),
      );
  }

  compact({ w, i }, t) {
    return railCell(h_flex()
      .id(`space-${w.id}`)
      .relative()
      .w(RAIL_CELL)
      .h(26)
      .rounded(6)
      .justify_center()
      .items_center()
      .when(true, el => styleRow(el, t, w.active))
      .on_click(() => run("space.select", { id: w.id }))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(div().absolute().right(5).text_color(statusColor(t, w.status, t.unknown)).child(glyph(w.status))));
  }

  render() {
    const t = theme();
    if (props()?.profileMenu) return profileMenu(t, { ...props().profileMenu, overlay: props().overlay });
    const collapsed = narrow();
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
    const list = this.grouped(t, collapsed);
    // Bring the active space into view when it, or its place in the list, changes; a row already in view stays put.
    const active = sp.find(p => p.active)?.id;
    if (active !== this.revealed || this.activeAt !== this.revealedAt) {
      this.revealed = active;
      this.revealedAt = this.activeAt;
      if (this.activeAt >= 0) this.scroll.scroll_to_item(this.activeAt);
    }
    return v_flex().size_full().min_h(0).bg(t.chrome).text_size(13)
      .child(h_flex().h(31).pl(16).pr(10).items_center().justify_between().text_size(11.5).text_color(t.dim)
        .when(collapsed, el => el.pl(0).pr(0).justify_center())
        .when(!collapsed, el => el.child("Spaces"))
        .child(div().id("space-new").size(26).flex_none().flex().items_center().justify_center().rounded(6).hover(s => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new")).child(svg("mods/workspace-chrome/plus.svg").size(14))))
      .child(v_flex().flex_1().min_h(0).px(collapsed ? 0 : 8).pb(14).overflow_y_scrollbar().mode("always").track_scroll(this.scroll)
        // A block above (another mod's) growing, or the window resizing, shrinks this list and can push the active space out.
        .on_size_change((_size, cx) => { if (this.activeAt >= 0) { this.scroll.scroll_to_item(this.activeAt); cx.notify(); } })
        .on_mouse_up("left", (_e, cx) => { this.pressed = null; cx.notify(); })
        .children(list));
  }
}
