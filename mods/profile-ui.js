// The profile sections' look, the same in the Spaces list and the Agents sidebar's Team (mods/profiles.js
// decides who belongs where). Each group: a hairline divider above it (none above the first) and a header in
// small muted text, a step quieter than the section headers, with its fold chevron. No colours.
// Folded, a header shows how many of the profile's agents wait on you, in the rows' own "needs you" style.
// Right-click a header for Rename (only with settings.json "profile_edit_command").
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input } from "gpui-base";
import { openOverlay, closeOverlay, setShared, readTextFile, appHome, exec } from "herdr";
import { statusColor } from "./sidebar.js";
import { readCommands, runEdit } from "./profiles.js";

// The line above every group but the first.
export const profileDivider = (t, id, collapsed) => h_flex().id(id).h(9).flex_none().items_center().px(collapsed ? 6 : 2)
  .child(div().flex_1().h(1).bg(t.border ?? t.hover));

// How many wait on you, as the rows' attention badge shows it.
export function waitingBadge(t, n) {
  const color = statusColor(t, "blocked");
  return div().min_w(14).h(14).px(3).flex_none().rounded(4).bg(color + "26").text_size(10.5).font_bold()
    .text_color(color).flex().items_center().justify_center().child(String(n));
}

// A group's header. opts: { id, collapsed, folded, waiting, onToggle(cx), onMenu() | null,
// rename: InputState | null, onRenameKey(e, cx), indent }.
export function profileHeader(t, section, opts) {
  const head = h_flex().id(opts.id).h(24).flex_none().pl(opts.collapsed ? 0 : opts.indent ?? 8).pr(opts.collapsed ? 0 : 8).gap(6)
    .items_center().text_size(10.5).text_color(t.dim).cursor_pointer().rounded(6).hover((s) => s.text_color(t.muted))
    .on_click((_e, cx) => opts.onToggle(cx))
    .when(Boolean(opts.onMenu), (el) => el.on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); opts.onMenu(); }));
  const waiting = opts.folded && opts.waiting > 0 ? opts.waiting : 0;
  if (opts.collapsed) {
    return head.justify_center().tooltip(opts.folded ? `${section.label} (folded)` : section.label)
      .child(([...section.label][0] ?? "?").toUpperCase());
  }
  if (opts.rename) {
    return h_flex().id(`${opts.id}-rename`).h(26).flex_none().pl(opts.indent ?? 8).pr(4).items_center()
      .on_key_down((e, cx) => opts.onRenameKey(e, cx))
      .child(Input.new(opts.rename).flex_1().h(22).px(6).rounded(5).border_1().border_color(t.input ?? t.border).bg(t.background)
        .text_size(11).text_color(t.foreground));
  }
  return head.child(div().flex_1().min_w(0).truncate().child(section.label))
    .when(waiting > 0, (el) => el.child(waitingBadge(t, waiting)))
    .child(svg(`mods/workspace-chrome/chevron-${opts.folded ? "right" : "down"}.svg`).size(10).flex_none());
}

// Opens the header menu: a popup drawn by the Spaces mod's profileMenu (one menu for both sidebars).
// where: "spaces" or "team", the sidebar whose header renames inline.
export function openProfileMenu(section, where) {
  openOverlay({ mod: "dark-night-spaces", kind: "popup", width: 180, height: 50,
    props: { profileMenu: { name: section.name, label: section.label, where } } });
}

// Save a new label through profile_edit_command; true when it worked (then both sidebars ask again).
export async function saveProfileLabel(name, label) {
  const { edit } = await readCommands({ appHome, readTextFile });
  const ok = await runEdit(exec, edit, name, label);
  if (ok) setShared("profiles.rev", Date.now());
  return ok;
}

// The menu: Rename, which turns the header it came from into a text field.
export function profileMenu(t, p) {
  return v_flex().w_full().p(5).bg(t.popover).text_size(12.8)
    .child(h_flex().id("profile-rename").h(30).px(8).rounded(7).items_center().text_color(t.foreground)
      .cursor_pointer().hover((el) => el.bg(t.hover))
      .on_click(() => {
        setShared("profiles.renaming", { name: p.name, label: p.label, where: p.where, at: Date.now() });
        closeOverlay(p.overlay);
      })
      .child("Rename…"));
}
