import { View, div, image, svg } from "gpui-kit";
import { Textarea, TextareaState, Popup, HoverCard, Button, VirtualListScrollHandle, v_virtual_list, h_flex, v_flex } from "gpui-base";
import { appHome, readTextFile, agents, checking, exec, focused, nextCommand, panes, pickFiles, props, run, settings, terminals, theme, watchFolder, writeTextFile } from "herdr";
import { recipients, sourceAgent } from "./input-target.js";
import { createDelivery, recoveryDraft } from "./input-delivery.js";
import { createSkillIndex, skillToken } from "./skill-index.js";
import { frameStyle, inputOutline, sendButtonStyle } from "./styles.js";

const fieldContext = "HerdrInlineMessage";
const action = key => "herdr_inline_" + key;

// The keys the field claims depend on its state (keyMode): the suggestion
// menu's while it is open, history recall while the draft is empty or
// recalled, only Ctrl+P/Ctrl+N otherwise. Each state names its own key context
// on the element that directly wraps the textarea, and every binding requires
// that context as the parent of the textarea's own "Input" context. So a key
// is bound only while a handler for it is rendered: an action nobody handles
// does not fall through to the textarea, Herdr runs it as a command and shows
// an "unknown command" toast. The field's direct wrapper matters: an ancestor
// further out (the Popup that anchors the menu) never matched. Enter arrives
// as the textarea's submit event and Cmd+V through keys.json.
const keyContexts = { menu: "HerdrInlineMenu", history: "HerdrInlineHistory", idle: "HerdrInlineField" };
const claimedKeys = {
  menu: [["up", "up"], ["down", "down"], ["tab", "accept"], ["escape", "dismiss"]],
  history: [["up", "up"], ["down", "down"]],
  idle: []
};
export function keyBindings() {
  const binding = (keystroke, key, mode) => ({ keystroke, action: action(key), context: keyContexts[mode] + " > Input" });
  return Object.keys(keyContexts).flatMap(mode => [
    binding("ctrl-p", "previous", mode), binding("ctrl-n", "next", mode),
    ...claimedKeys[mode].map(([keystroke, key]) => binding(keystroke, key, mode))
  ]);
}
const empty = () => ({ text: "", attachments: [] });

// Unsent text outlives a reload of this mod (an update of the look reloads it): one draft per terminal in the
// mod's own store, which Herdr keeps private to this computer's user.
export function keptDrafts(raw) {
  let stored;
  try { stored = JSON.parse(raw || "{}"); } catch { return {}; }
  const good = draft => draft && typeof draft.text === "string" && Array.isArray(draft.attachments);
  return Object.fromEntries(Object.entries(stored || {}).filter(([, kept]) => good(kept))
    .map(([target, kept]) => [target, { text: kept.text, attachments: kept.attachments, sending: (kept.sending || []).filter(good) }]));
}

function decode(result) {
  let value;
  try { value = JSON.parse(result.stdout); } catch { throw Error("The input service did not respond."); }
  if (result.code !== 0 || value.error) throw Error(value.error || "The input service failed.");
  return value;
}

export function makeRequest() {
  let runtime, folder, next = 0;
  return async (operation, session, payload) => {
    runtime ??= readTextFile(appHome() + "/mods/dark-night-input/runtime.json").then(JSON.parse)
      .catch(error => { runtime = null; throw error; });
    const {root, node} = await runtime;
    if (typeof root !== "string" || !root.startsWith("/")) throw Error("The input installation is missing.");
    const backend = root + "/scripts/input/backend.py";
    folder ??= exec("python3", [backend, "request-folder"]).then(decode).catch(error => { folder = null; throw error; });
    const directory = (await folder).destination;
    if (!directory?.startsWith("/")) throw Error("Cannot prepare private input storage.");
    const file = directory + "/" + (++next) + ".json";
    await writeTextFile(file, JSON.stringify({ action: operation, session, payload }), null);
    return decode(await exec(node, [root + "/scripts/input/core.mjs", "request", "--backend", backend, "--request-file", file], { timeout: operation === "send" ? 600000 : 30000 }));
  };
}

// Attachment kinds come from the backend's first-bytes sniff. History saved before
// kinds existed holds only images.
export function attachmentKind(item) { return item?.kind || "image"; }
const fileIcons = { text: "file-text", archive: "file-archive", pdf: "file-pdf", file: "file" };
export function fileIcon(kind) { return "mods/dark-night-input/icons/" + (fileIcons[kind] || "file") + ".svg"; }

export function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return bytes + " B";
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return (value >= 10 ? Math.round(value) : Math.round(value * 10) / 10) + " " + units[unit];
}

// A preview is only ever an image thumbnail or the backend's capped text head
// (4 KB, 12 lines); archives and binaries get none.
export function validPreview(item, preview) {
  if (preview?.path !== item.path) return false;
  if (attachmentKind(item) === "text") return typeof preview.text === "string" && preview.text.length <= 8192;
  return Boolean(preview.thumbnail?.startsWith("/")) && typeof preview.thumbnail_asset === "string" &&
    typeof preview.preview_asset === "string" && preview.width > 0 && preview.height > 0;
}

// Rows a draft occupies once soft-wrapped at `columns` cells, the way the
// textarea word-wraps: Herdr's auto-grow counts only hard line breaks, so a long
// single line otherwise draws past the footer. Stops counting at `limit`.
export function wrappedRows(text, columns, limit = 4) {
  if (!(columns >= 1)) return 1;
  let rows = 0;
  for (const line of String(text).split("\n")) {
    let used = 0;
    rows++;
    for (const word of line.split(/(?<= )/u)) {
      let length = word.length;
      if (used && used + length - (word.endsWith(" ") ? 1 : 0) > columns) { rows++; used = 0; }
      while (length > columns) { length -= columns; rows++; }
      used += length;
      if (rows >= limit) return limit;
    }
  }
  return Math.max(1, Math.min(limit, rows));
}

// Footer sizes in layout px. Left alone the footer fits its draft between 40px
// and 190px with a 1-4 row field. A footer the person drags taller than that fit
// keeps their height per terminal: the field fills it, and a longer draft grows
// it up to most of the window (the layout's own max is 900px).
const footerMin = 40, footerAuto = 190, footerMax = 900, autoRows = 4;
// How long a resize we asked for can take to come back from Herdr on a busy Mac.
const echoWindow = 15000;

export function footerLimit(windowHeight, zoom) {
  if (!(windowHeight > 0)) return footerAuto;
  return Math.max(footerAuto, Math.min(footerMax, Math.floor(windowHeight * 0.6 / zoom)));
}

export function imageSize(item, maxWidth, maxHeight) {
  if (!(item?.width > 0 && item?.height > 0)) return { width: maxWidth, height: maxHeight };
  const scale = Math.min(maxWidth / item.width, maxHeight / item.height);
  return { width: Math.max(1, item.width * scale), height: Math.max(1, item.height * scale) };
}

export default class InlineInput extends View {
  init(_props, cx) {
    this.cx = cx;
    this.field = TextareaState.new({ rows: 1, placeholder: "Message" });
    this.setRows(1, autoRows);
    this.field.set_soft_wrap(true);
    this.handle = cx.focus_handle();
    this.sessions = new Map();
    this.kept = checking() ? {} : keptDrafts(localStorage.getItem("drafts"));
    this.target = null;
    this.items = [];
    this.at = 0;
    this.version = 0;
    this.lookup = "";
    this.skillOpening = null;
    this.fieldFocused = false;
    this.request = makeRequest();
    this.previews = new Map();
    this.index = createSkillIndex({
      load: () => this.request("skills", this.target),
      watch: (directory, dirty) => {
        let active = true, pending, restarting = false;
        cx.spawn(async () => {
          while (active) {
            try {
              pending = watchFolder(directory);
              if (restarting) dirty(); // reload after registering, so the debounce gap loses no changes
              restarting = true;
              await pending;
            }
            catch { if (active) await cx.sleep(30000); }
            if (active) { dirty(); await cx.sleep(250); }
          }
        });
        return () => { active = false; pending?.cancel(); };
      },
      fallback: refresh => {
        let active = true;
        cx.spawn(async () => { while (active) { await cx.sleep(60000); if (active) refresh(); } });
        return () => { active = false; };
      },
      // A refreshed catalog re-ranks an open menu, but never reopens one the
      // person closed with Escape on this same draft and caret.
      onChange: () => { if (this.lookup !== this.escaped) this.lookup = ""; if (this.fieldFocused) this.complete(this.items[this.at]?.value); else this.dismiss(); cx.notify(); },
      onError: error => { if (this.target) this.notice(this.target, error.message); }
    });
    this.field.on("change", () => this.changed());
    this.menuScroll = VirtualListScrollHandle.new();
    this.field.on("focus", () => { this.fieldFocused = true; this.lookup = ""; this.poll(); });
    this.field.on("blur", () => { this.fieldFocused = false; this.dismiss(); });
    this.field.on("paste_other", () => this.import("paste"));
    this.field.on("submit", event => this.nativeSubmit(event));
    cx.bind_keys(keyBindings());
    if (checking()) return;
    void this.index.start();
    this.poll();
    this.field.focus();
    cx.timer.after(600, () => this.field.focus());
    cx.timer.every(160, () => this.poll());
    cx.spawn(async () => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") { this.poll(); this.field.focus(); }
        if (command === "paste") this.paste();
        if (command === "attach") this.pickAttachments();
        // A script's paste into the field, focused or not (scripts/workspace.sh, whose window stays behind):
        // the skill menu opens for what it inserted.
        if (command === "import") this.import("paste", undefined, true);
      }
    });
  }

  session(target) {
    if (this.sessions.has(target)) return this.sessions.get(target);
    const kept = this.kept[target];
    const entry = { draft: kept ? { text: kept.text, attachments: kept.attachments } : empty(), unconfirmed: kept?.sending || [], history: [], historyIndex: null, original: null, message: "", imports: 0 };
    entry.delivery = createDelivery({
      send: snapshot => this.request("send", target, snapshot),
      release: async snapshot => {
        const result = await this.request("release", target, { session: target, delivery: snapshot.delivery });
        if (result.released && result.message) {
          entry.deliveryMessage = result.message;
          this.notice(target, result.message);
        } else if (!result.released && entry.delivery.pending)
          this.notice(target, entry.deliveryMessage = "Delivery is preparing. Try Send now again if it stays pending.");
        return result;
      },
      onChange: () => this.cx.notify(),
      onDelivered: (snapshot, result) => {
        entry.history.push(snapshot);
        if (entry.message === entry.deliveryMessage) entry.message = "";
        if (result.warning) this.notice(target, result.warning);
      },
      onFailure: ({ error, entries }) => {
        entry.draft = recoveryDraft(entries, entry.draft);
        entry.message = error.message || "Delivery unconfirmed. Review before sending again.";
        if (this.target === target) this.restore(entry.draft);
      }
    });
    this.sessions.set(target, entry);
    this.cx.spawn(async () => {
      try {
        const result = await this.request("history", target);
        entry.history = [...(result.history || []).filter(x => x.target === target), ...entry.history];
      } catch (error) { this.notice(target, error.message); }
      await this.returnUnconfirmed(target, entry);
    });
    return entry;
  }

  // A send that a reload cut off: one the history holds has arrived; any other comes back as text, never by a second send.
  // Its process can outlive the reload and still be waiting for the agent, so it is ended first; then the history is final.
  async returnUnconfirmed(target, entry) {
    const missing = () => entry.unconfirmed.filter(sent => !entry.history.some(past => past.delivery === sent.delivery));
    const cut = missing();
    if (cut.length) {
      try {
        await Promise.all(cut.map(sent => this.request("recall", target, { session: target, delivery: sent.delivery })));
        const late = (await this.request("history", target)).history || [];
        entry.history.push(...late.filter(past => past.target === target && cut.some(sent => sent.delivery === past.delivery)));
      } catch (error) { this.notice(target, error.message); }
    }
    const open = missing();
    entry.unconfirmed = [];
    if (!open.length) return;
    const draft = recoveryDraft(open, entry.original ?? entry.draft);
    entry.historyIndex = entry.original = null;
    entry.draft = draft;
    if (this.target === target) this.restore(draft);
    this.notice(target, "The field was updated during a send. Check the terminal before sending this again.");
  }

  // Called with every poll, so no edit path can forget it; it writes only what changed.
  keep() {
    const all = { ...this.kept };
    for (const [target, state] of this.sessions) {
      const draft = state.original ?? state.draft, sending = [...state.unconfirmed, ...state.delivery.entries];
      delete all[target];
      if (draft.text || draft.attachments.length || sending.length)
        all[target] = { text: draft.text, attachments: draft.attachments, sending };
    }
    const kept = Object.fromEntries(Object.entries(all).slice(-50)), saved = JSON.stringify(kept);
    if (saved === this.saved) return;
    localStorage.setItem("drafts", saved);
    this.kept = kept;
    this.saved = saved;
  }

  current() {
    const focus = focused();
    return sourceAgent(recipients(agents(), focus, panes, terminals), focus, this.target)?.address ?? null;
  }

  poll() {
    const next = this.current();
    if (next !== this.target) {
      this.target = next;
      this.restore(next ? this.session(next).draft : empty());
    }
    this.keep();
    if (this.fieldFocused && this.target) this.complete();
    this.refreshMetrics();
    this.loadPreviews();
    this.fitFooter();
  }

  // The draft's wrapped rows (hard and soft, up to the field's max rows) set its minimum
  // height, so the footer grows with a long single line too: the textarea's
  // auto-grow counts hard line breaks only.
  fitRows() {
    const look = settings(), size = (look.font_size || 13) * (look.zoom || 1);
    const cell = this.cellWidth || size * 0.6;
    const columns = Math.floor(((this.fieldWidth || 0) - 12) / cell);
    const rows = wrappedRows(this.field.value(), columns, this.maxRows || autoRows);
    this.wrapped = wrappedRows(this.field.value(), columns, autoRows);
    if (rows === this.minRows) return;
    this.minRows = rows;
    this.cx.notify();
  }

  restore(draft) {
    this.lastEdit = null;
    this.restoring = true;
    try {
      this.field.set_value(draft.text);
      this.field.set_selected_range({ start: draft.text.length, end: draft.text.length });
    } finally { this.restoring = false; }
    this.fitRows();
    this.dismiss();
  }

  changed() {
    if (this.restoring || !this.target) return;
    const session = this.session(this.target);
    const after = this.field.value();
    this.lastEdit = { target: this.target, before: session.draft.text, after, items: this.items, at: this.at };
    session.draft.text = after;
    session.historyIndex = null;
    session.original = null;
    session.message = "";
    this.fitRows();
    this.complete();
    this.cx.notify();
  }

  dismiss() {
    ++this.version;
    this.items = [];
    this.at = 0;
    this.skillOpening = null;
    const selection = this.field.selected_range();
    this.lookup = JSON.stringify([this.target, this.field.value(), selection.start, selection.end]);
    this.cx.notify();
  }

  // `keep`: the skill highlighted when a fresh list re-ranks an open menu, so Enter takes what the person sees.
  complete(keep) {
    const text = this.field.value(), range = this.field.selected_range(), target = this.target;
    const token = JSON.stringify([target, text, range.start, range.end]);
    if (token === this.lookup) return;
    this.lookup = token;
    const version = ++this.version;
    this.items = [];
    this.at = 0;
    this.cx.notify();
    const slash = target && range.start === range.end && skillToken(text, range.end);
    if (!slash) { this.skillOpening = null; return; }
    const opening = JSON.stringify([target, range.end - slash.length]);
    if (this.skillOpening !== opening) {
      this.skillOpening = opening;
      void this.index.refresh({ join: true }); // cached matches render now; onChange re-ranks after discovery
    }
    const result = this.index.complete(text, range.end);
    if (version !== this.version || this.field.value() !== text) return;
    this.items = result.items || [];
    this.at = Math.max(0, this.items.findIndex(item => item.value === keep));
    if (this.items.length) this.menuScroll.scroll_to_item(this.at);
    this.cx.notify();
  }

  accept(index = this.at) {
    const item = this.items[index];
    if (!item || !this.target) return;
    try {
      const result = this.index.apply(this.field.value(), this.field.selected_range().end, item);
      this.session(this.target).draft.text = result.text;
      this.restore(this.session(this.target).draft);
      this.field.set_selected_range({ start: result.cursor, end: result.cursor });
      this.field.focus();
    } catch (error) { this.notice(this.target, error.message); }
  }

  // Which keys the field claims right now (see keyBindings): the suggestion
  // menu's while it is open, history recall while the draft is empty or
  // recalled, none otherwise.
  keyMode() {
    const state = this.sessions.get(this.target);
    if (this.items.length) return "menu";
    if (state?.historyIndex != null || !state?.draft.text) return "history";
    return "idle";
  }

  keyActions() {
    const mode = this.keyMode();
    const move = to => { this.at = to; this.menuScroll.scroll_to_item(to); this.cx.notify(); };
    if (mode === "menu") return {
      up: () => move(Math.max(0, this.at - 1)), down: () => move(Math.min(this.items.length - 1, this.at + 1)),
      accept: () => this.accept(), dismiss: () => { this.dismiss(); this.escaped = this.lookup; }
    };
    if (mode === "history") return { up: () => this.browse(-1), down: () => this.browse(1) };
    return {};
  }

  // A press anywhere on the frame but the text, a thumbnail or its remove
  // button focuses the field with the caret after the last character.
  focusEnd() {
    const end = this.field.value().length;
    this.field.focus();
    this.field.set_selected_range({ start: end, end });
  }

  notice(target, message) {
    const state = this.sessions.get(target);
    if (state) state.message = message;
    this.cx.notify();
  }

  nativeSubmit(event) {
    if (event.shift || !this.target) return;
    // The native textarea replaces the selection with one newline *before*
    // emitting submit. Recover the exact pre-edit text, even mid-line or
    // with a selection; unrelated whitespace and pasted newlines stay intact.
    const state = this.session(this.target), text = this.field.value();
    const cursor = this.field.selected_range().end, start = cursor - 1;
    const edit = this.lastEdit?.target === this.target && this.lastEdit.after === text ? this.lastEdit : null;
    const before = edit?.before ?? state.draft.text;
    const suffix = text.slice(cursor), end = before.length - suffix.length;
    if (start < 0 || end < start || text[start] !== "\n" ||
        before.slice(0, start) !== text.slice(0, start) || before.slice(end) !== suffix) {
      this.notice(this.target, "Draft preserved. Press Enter again to send.");
      return;
    }
    const items = edit?.items ?? this.items, at = edit?.at ?? this.at;
    state.draft.text = before;
    this.restore(state.draft);
    this.field.set_selected_range({ start, end });
    this.items = items;
    this.at = at;
    this.submit();
  }

  submit({ acceptSuggestion = true } = {}) {
    if (acceptSuggestion && this.items.length) { this.accept(); return; }
    const target = this.target;
    if (!target || target !== this.current()) { this.poll(); return; }
    const state = this.session(target);
    if (state.imports) { this.notice(target, "Receiving attachment…"); return; }
    const entry = { ...state.draft, text: this.field.value(), target, session: target,
      delivery: Date.now().toString(36) + "-" + Math.random().toString(36).slice(2) };
    if (!entry.text.trim() && !entry.attachments.length) return;
    state.draft = empty();
    state.historyIndex = null;
    state.original = null;
    state.message = "";
    this.restore(state.draft);
    state.delivery.submit(entry);
  }

  sendButton() {
    const target = this.target;
    if (!target || target !== this.current()) { this.poll(); return; }
    const state = this.session(target);
    if (!state.delivery.pending) { this.submit({ acceptSuggestion: false }); return; }
    this.cx.spawn(async () => {
      try { await state.delivery.force(); }
      catch (error) { this.notice(target, error.message); }
    });
  }

  paste() {
    if (this.fieldFocused) this.import("paste");
    else run("terminal.paste");
  }

  // The paperclip and Cmd+Shift+A: the system file picker (Herdr's pickFiles),
  // then the exact path a Finder drop takes. One picker at a time; a cancel
  // attaches nothing; files picked after a tab switch are never misfiled.
  pickAttachments() {
    const target = this.target;
    if (!target || target !== this.current() || this.picking) return;
    this.picking = true;
    this.cx.spawn(async () => {
      try {
        const paths = await pickFiles({ multiple: true, prompt: "Attach" });
        if (!paths?.length) return;
        if (this.target === target) this.import("attach", paths);
        else this.notice(target, "The tab changed before attaching. Pick the files again.");
      } catch (error) { this.notice(target, error.message); }
      finally { this.picking = false; this.field.focus(); this.cx.notify(); }
    });
  }

  import(operation, paths, suggest = false) {
    const target = this.target;
    if (!target || target !== this.current()) return;
    const state = this.session(target), before = this.field.value(), range = this.field.selected_range();
    if (operation === "paste" && state.pastePending) return;
    if (operation === "paste") state.pastePending = true;
    state.imports++;
    this.cx.spawn(async () => {
      try {
        const result = await this.request(operation, target, paths ? { session: target, attachments: paths } : undefined);
        state.draft.attachments.push(...(result.attachments || []));
        if (result.text) {
          const current = state.draft.text;
          const insertion = current === before ? range : { start: current.length, end: current.length };
          state.draft.text = current.slice(0, insertion.start) + result.text + current.slice(insertion.end);
          if (this.target === target) {
            this.restore(state.draft);
            const end = insertion.start + result.text.length;
            this.field.set_selected_range({ start: end, end });
            if (suggest) { this.lookup = ""; this.complete(); }
          }
        }
        state.message = "";
        this.loadPreviews();
      } catch (error) { this.notice(target, error.message); }
      finally { state.imports--; if (operation === "paste") state.pastePending = false; this.cx.notify(); }
    });
  }

  loadPreviews() {
    const target = this.target;
    for (const item of this.sessions.get(target)?.draft.attachments || []) {
      if (this.previews.has(item.path)) continue;
      if (!["image", "text"].includes(attachmentKind(item))) { this.previews.set(item.path, { none: true }); continue; }
      this.previews.set(item.path, { pending: true });
      this.cx.spawn(async () => {
        try {
          const result = await this.request("preview", target, { session: target, attachments: [item.path] });
          const preview = result.attachments?.[0];
          if (!validPreview(item, preview)) throw Error("Preview unavailable.");
          this.previews.set(item.path, preview);
        } catch (error) { this.previews.set(item.path, { error: error.message }); }
        this.cx.notify();
      });
    }
  }

  removeAttachment(target, path) {
    const state = this.sessions.get(target);
    if (!state) return;
    state.draft.attachments = state.draft.attachments.filter(item => item.path !== path);
    this.fitFooter();
    this.cx.notify();
  }

  // An image opens in its viewer; any other file is only revealed in Finder, so
  // an archive is never expanded and a huge file is never loaded by a click.
  openAttachment(target, item) {
    const image = attachmentKind(item) === "image";
    this.cx.spawn(async () => {
      try {
        const result = await exec("/usr/bin/open", image ? [item.path] : ["-R", item.path]);
        if (result.code !== 0) throw Error(image ? "Cannot open this image." : "Cannot show this file in Finder.");
      } catch (error) { this.notice(target, error.message); }
    });
  }

  removeButton(item, textColor) {
    const target = this.target;
    return Button.new("remove-" + item.path).child("×").w(20).h(20).text_color(textColor).cursor_pointer()
      .tooltip("Remove " + item.name).accessibility_label("Remove " + item.name)
      .on_click((_, cx) => { cx.stop_propagation(); this.removeAttachment(target, item.path); });
  }

  // Non-image attachments: a file chip with a type icon, the name and the size.
  // Text files add a hover card with the backend's capped first lines.
  fileChip(item, colors, zoom, textColor) {
    const preview = this.previews.get(item.path), target = this.target, kind = attachmentKind(item);
    const size = formatSize(item.size);
    const trigger = Button.new("file-" + item.path).h(64 * zoom).w(184 * zoom).flex_none().flex().items_center()
      .gap(8).px(10).rounded(6).overflow_hidden().bg(colors.raised).cursor_pointer()
      .tooltip(preview?.error ? item.name + ": " + preview.error : "Show " + item.name + " in Finder")
      .accessibility_label([item.name, size].filter(Boolean).join(", "))
      .on_click((_, cx) => { cx.stop_propagation(); this.openAttachment(target, item); })
      .child(svg(fileIcon(kind)).size(22 * zoom).flex_none().text_color(textColor))
      .child(v_flex().min_w(0).flex_1()
        .child(div().text_size(12).text_color(textColor).truncate().child(item.name))
        .child(div().text_size(11).text_color(colors.muted ?? textColor).truncate()
          .child([kind === "file" ? "" : kind.toUpperCase(), size].filter(Boolean).join(" · "))));
    const bounds = window.bounds();
    const control = typeof preview?.text === "string" && preview.text ? HoverCard.new("preview-" + item.path).trigger(trigger)
      .content(v_flex().gap(6).p(8).bg(colors.popover).text_color(colors.foreground).rounded(6)
        .w(Math.max(200, Math.min(560 * zoom, bounds.width - 32))).max_h(Math.max(120, Math.min(360 * zoom, bounds.height - 64)))
        .overflow_hidden()
        .child(div().text_size(11).font_family(settings().font_family || "Menlo").whitespace_normal().child(preview.text))
        .when(Boolean(preview.truncated), el => el.child(div().text_size(11).text_color(colors.muted ?? colors.foreground)
          .child("First lines only")))) : trigger;
    return h_flex().gap(2).flex_none().items_start().child(control).child(this.removeButton(item, textColor));
  }

  attachment(item, colors, zoom, textColor = colors.foreground) {
    if (attachmentKind(item) !== "image") return this.fileChip(item, colors, zoom, textColor);
    const preview = this.previews.get(item.path), target = this.target;
    const size = imageSize(preview, 64 * zoom, 64 * zoom);
    const trigger = Button.new("thumbnail-" + item.path).w(64 * zoom).h(64 * zoom)
      .flex_none().flex().items_center().justify_center().rounded(6).overflow_hidden().bg(colors.raised)
      .cursor_pointer().tooltip(preview?.error || item.name).accessibility_label("Open " + item.name)
      .on_click((_, cx) => { cx.stop_propagation(); this.openAttachment(target, item); })
      .child(preview?.thumbnail_asset ? image(preview.thumbnail_asset).w(size.width).h(size.height).rounded(4) : div().text_size(11).child(item.name));
    const bounds = window.bounds();
    const large = imageSize(preview, Math.max(64, Math.min(640 * zoom, bounds.width - 32)),
      Math.max(64, Math.min(480 * zoom, bounds.height - 64)));
    const control = preview?.thumbnail_asset ? HoverCard.new("preview-" + item.path).trigger(trigger)
      .content(v_flex().gap(6).p(8).bg(colors.popover).text_color(colors.foreground).rounded(6)
        .child(image(preview.preview_asset).w(large.width).h(large.height).rounded(4))
        .child(div().text_size(11).truncate().child(item.name))) : trigger;
    return h_flex().gap(2).flex_none().items_start().child(control).child(this.removeButton(item, textColor));
  }

  browse(direction) {
    if (!this.target) return;
    const state = this.session(this.target);
    if (!state.history.length) return;
    const next = Math.max(0, Math.min(state.history.length, (state.historyIndex ?? state.history.length) + direction));
    if (next === state.history.length && state.historyIndex === null) return;
    state.original ??= state.draft;
    const recalled = next === state.history.length ? state.original : state.history[next];
    state.draft = { text: recalled.text, attachments: [...(recalled.attachments || [])] };
    state.historyIndex = next === state.history.length ? null : next;
    if (state.historyIndex === null) state.original = null;
    this.restore(state.draft);
  }

  refreshMetrics() {
    if (!this.target || !props()?.layoutNodeId || this.metricsBusy || Date.now() < (this.measureAfter || 0)) return;
    this.measureAfter = Date.now() + 2000;
    const look = settings(), bounds = window.bounds();
    const key = JSON.stringify([look.font_family, look.font_size, look.font_weight, look.zoom,
      look.terminal_line_height, look.terminal_cell_width, bounds.x, bounds.y, bounds.width, bounds.height]);
    if (key === this.metricsKey) return;
    const target = this.target;
    this.metricsBusy = true;
    this.cx.spawn(async () => {
      try {
        const result = await this.request("appearance", target, {});
        if (!(result.row_height > 0)) throw Error("Terminal font measurements are unavailable.");
        this.rowHeight = result.row_height;
        if (result.cell_width > 0) { this.cellWidth = result.cell_width; this.fitRows(); }
        this.metricsKey = key;
        const session = this.sessions.get(target);
        if (session?.metricError && session.message === session.metricError) session.message = "";
        if (session) session.metricError = null;
        this.fitFooter();
        this.cx.notify();
      } catch (error) {
        const session = this.sessions.get(target);
        if (session && !session.message) {
          session.metricError = error.message;
          this.notice(target, error.message);
        }
        this.measureAfter = Date.now() + 10000;
      } finally { this.metricsBusy = false; }
    });
  }

  setRows(min, max) {
    if (this.minFill === min && this.maxRows === max) return;
    this.minFill = min;
    this.maxRows = max;
    this.field?.set_auto_grow(min, max);
    if (this.cx && this.fieldWidth) this.fitRows();
  }

  // Row height and the footer's non-text height (padding, attachments, notices),
  // both in device px.
  footerMetrics() {
    const look = settings(), zoom = look.zoom || 1;
    const row = this.rowHeight ?? look.font_size * zoom * look.terminal_line_height;
    const state = this.sessions.get(this.target);
    // A pending delivery adds no row: every send would move the terminal above twice.
    const extra = Number(Boolean(state?.message));
    const chrome = (state?.draft?.attachments.length ? 70 * zoom : 0) + row * extra + 12;
    let limit = footerAuto;
    try { limit = footerLimit(window.bounds().height, zoom); } catch { /* no window yet: the auto cap */ }
    return { zoom, row, chrome, limit, chosen: state?.footerHeight };
  }

  // The person dragged the footer's edge (or our own resize landed). Taller than
  // the draft's auto fit keeps that height for this terminal; at or below it the
  // footer goes back to fitting itself.
  footerResized(px) {
    px = Math.round(px);
    if (!this.target || !(px > 0) || this.height === undefined) return;
    // Herdr reports our own resizes late under load. A size we asked for, the
    // current one or an older one, is that echo landing, never a drag.
    const requested = this.requested ?? [];
    const echo = requested.findIndex(entry => Math.abs(entry.px - px) <= 2 && Date.now() - entry.at < echoWindow);
    if (echo >= 0) { requested.splice(0, echo + 1); return; }
    if (Math.abs(px - this.height) <= 2) return;
    const { zoom, row, chrome } = this.footerMetrics();
    if (!(row > 0)) return;
    const rows = Math.max(1, this.wrapped ?? 1);
    const fit = Math.max(footerMin, Math.min(footerAuto, Math.ceil((Math.min(rows, autoRows) * row + chrome) / zoom)));
    this.session(this.target).footerHeight = px > fit + 2 ? px : null;
    this.height = px;
    this.fitFooter();
  }

  fitFooter() {
    const node = props()?.layoutNodeId;
    if (!node) return;
    const { zoom, row, chrome, limit, chosen } = this.footerMetrics();
    if (!(row > 0)) return;
    if (chosen) this.setRows(Math.max(1, Math.floor((chosen * zoom - chrome) / row)),
      Math.max(autoRows, Math.floor((limit * zoom - chrome) / row)));
    else this.setRows(1, autoRows);
    if (!this.intrinsicHeight) return;
    const need = Math.ceil((this.intrinsicHeight + chrome) / zoom);
    const pixels = chosen ? Math.max(chosen, Math.min(limit, need)) : Math.max(footerMin, Math.min(footerAuto, need));
    if (this.height !== pixels) {
      this.height = pixels;
      this.requested = [...(this.requested ?? []), { px: pixels, at: Date.now() }].slice(-8);
      run("layout.resize", { id: node, px: pixels });
      this.cx.notify();
    }
  }

  render() {
    const colors = theme(), look = settings();
    const frame = frameStyle(colors, props()?.paneFrame, this.fieldFocused);
    const state = this.sessions.get(this.target);
    const chips = state?.draft.attachments || [];
    let field = Textarea.new(this.field).w_full().px(6).bg(frame.background).text_color(frame.foreground);
    if (look.font_family) field = field.font_family(look.font_family);
    const size = look.font_size * (look.zoom || 1);
    if (size) field = field.text_size(size);
    if (look.font_weight) field = field.font_weight(look.font_weight);
    const height = this.rowHeight ?? size * look.terminal_line_height;
    if (height > 0) field = field.line_height(height + "px").flex_none();
    const items = this.items, rowHeight = Math.ceil(height || size) + 22;
    const list = v_virtual_list("inline-options", items.length, rowHeight, index => items[index].value,
      range => items.slice(range.start, range.end).map((item, offset) => {
        const label = item.label || item.value;
        const details = [label, item.description].filter(Boolean).join("\n");
        return v_flex().id("inline-option-" + item.value).h(rowHeight).px(8).justify_center()
          .bg(range.start + offset === this.at ? colors.selected : colors.popover)
          .tooltip(details).accessibility_label(details)
          .child(div().text_size(size).truncate().child(label))
          .child(div().text_size(Math.max(11, size - 2)).text_color(colors.muted).truncate().child(item.description || ""));
      }))
      .w(Math.max(200, Math.min(720 * (look.zoom || 1), window.bounds().width - 32))).h(Math.min(240, items.length * rowHeight)).bg(colors.popover)
      .border_1().border_color(colors.border).track_scroll(this.menuScroll)
      .on_item_click((value, cx) => { cx.stop_propagation(); this.accept(this.items.findIndex(item => item.value === value)); });
    // A press on the text itself places the caret natively; only presses on the
    // rest of the frame reach the root's focusEnd().
    const intrinsic = div().id("inline-field-size").w_full().flex_none().min_h(Math.ceil(height || size) * (this.minRows || 1))
      .key_context(keyContexts[this.keyMode()])
      .on_click((_, cx) => cx.stop_propagation()).on_size_change(size => {
      this.intrinsicHeight = size.height;
      if (size.width !== this.fieldWidth) { this.fieldWidth = size.width; this.fitRows(); }
      this.fitFooter();
    }).child(field);
    const popup = Popup.new("inline-skills", intrinsic).anchor("bottom_left")
      .when(this.items.length > 0, el => el.content(list));
    const outline = inputOutline(colors);
    let root = v_flex().id("inline-message").w_full().h_full().min_h(0)
      .on_size_change(size => this.footerResized(size.height / (settings().zoom || 1))).bg(frame.background).text_color(frame.foreground)
      .border_1().border_color(outline.color).rounded(frame.radius).p(outline.padding).track_focus(this.handle)
      .on_click(() => this.focusEnd())
      .key_context(fieldContext)
      .on_drop((event, cx) => { cx.stop_propagation(); if (event.paths?.length) this.import("attach", event.paths); });
    const bind = (el, key, fn) => el.on_action(action(key), (_, cx) => { cx.stop_propagation(); fn(); });
    root = bind(root, "previous", () => this.browse(-1));
    root = bind(root, "next", () => this.browse(1));
    let body = div().w_full();
    for (const [key, fn] of Object.entries(this.keyActions())) body = bind(body, key, fn);
    const pending = state?.delivery?.pending;
    const label = pending ? "Send now" : "Send";
    const waiting = pending + " pending · waiting on terminal";
    const enabled = Boolean(this.target && (pending || (!state?.imports && (state?.draft.text.trim() || chips.length))));
    const sendLook = sendButtonStyle(colors, outline.color);
    const live = enabled && !state?.delivery?.forcing;
    let button = Button.new("inline-send").flex_none().px(10).py(4).rounded(5).text_size(12).border_1();
    button = live
      ? button.bg(sendLook.fill).text_color(sendLook.text).border_color(sendLook.fill).cursor_pointer()
        .hover(el => el.bg(sendLook.hover).border_color(sendLook.hover))
        .active(el => el.bg(sendLook.pressed).border_color(sendLook.pressed))
        .focus(el => el.bg(sendLook.hover).border_color(sendLook.ring))
      : button.bg(frame.background).text_color(sendLook.disabledText).border_color(sendLook.disabledBorder).cursor_default();
    button = button.disabled(!live)
      .accessibility_label(pending ? label + ", " + waiting : label)
      .tooltip(pending ? waiting + ". Clear the terminal draft and release the waiting message" : "Send message")
      .on_click((_, cx) => { cx.stop_propagation(); this.sendButton(); }).child(label);
    // A ghost icon button left of the field, where chat composers put attach.
    const clip = Button.new("inline-attach").flex_none().p(4).rounded(5).border_1().border_color(frame.background)
      .bg(frame.background).text_color(frame.muted).cursor_pointer()
      .hover(el => el.text_color(frame.foreground).bg(colors.selected))
      .focus(el => el.text_color(frame.foreground).border_color(sendLook.ring))
      .accessibility_label("Attach files").tooltip("Attach files (⇧⌘A)")
      .on_click((_, cx) => { cx.stop_propagation(); this.pickAttachments(); })
      .child(svg("mods/dark-night-input/icons/paperclip.svg").size(16 * (look.zoom || 1)));
    root = root.child(h_flex().w_full().gap(6).items_start().child(clip).child(body.flex_1().min_w(0).child(popup)).child(button));
    if (chips.length) root = root.child(h_flex().id("attachment-strip").gap(6).px(6).py(3)
      .h(70 * (look.zoom || 1)).flex_none().overflow_x_scrollbar()
      .children(chips.map(item => this.attachment(item, colors, look.zoom || 1, frame.foreground))));
    if (state?.message) root = root.child(div().px(6).text_size(11).text_color(frame.muted).child(state.message));
    return root;
  }
}
