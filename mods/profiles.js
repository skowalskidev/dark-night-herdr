// Profiles (one per company or client, plus your own): which one each space and role agent belongs to, so the
// Spaces list and the Agents sidebar's Team can show a labelled section per profile. Pure, so it
// runs under node for the test; the mods pass Herdr's functions in.
// Where a profile comes from, first that answers:
//   1. a `profile=<name>` Herdr label on a terminal (for a space: any terminal in it), on any machine;
//   2. for this computer only, settings.json "profile_command", a shell command whose {folder} is the folder.
//      It prints one line `name<TAB>label<TAB>class` and exits 0 (more fields are ignored);
//   3. else none: the unlabelled group.
// A missing or broken label, command or setting means no sections: the sidebar stays exactly as without this.

import { leadOf } from "./roles.js";

// A settings.json key's command template, or null when absent, empty or not a string.
function settingsKey(settingsText, key) {
  try {
    const command = JSON.parse(settingsText ?? "{}")?.[key];
    return typeof command === "string" && command.trim() ? command : null;
  } catch { return null; }
}
export const parseCommand = (settingsText) => settingsKey(settingsText, "profile_command");
export const parseEditCommand = (settingsText) => settingsKey(settingsText, "profile_edit_command");

// Both templates, read now. A missing or broken settings.json means neither.
export async function readCommands({ appHome, readTextFile }) {
  let text = null;
  try { text = await readTextFile(appHome() + "/settings.json"); } catch { text = null; }
  return { command: parseCommand(text), edit: parseEditCommand(text) };
}
export async function readCommand(api) {
  return (await readCommands(api)).command;
}

// sh arguments for the template run on one folder. The folder goes in as $1, never into the script text, so
// a folder name with quotes, spaces or `$` cannot change the command.
export function commandArgs(template, folder) {
  return ["-c", template.replaceAll("{folder}", '"$1"'), "profile", folder];
}

// sh arguments for settings.json "profile_edit_command" (a header's Rename): $1 the profile's name, $2 its new
// label, both as arguments, never in the script text. For example `python3 ~/bin/profile.py edit "$1" --label "$2"`.
export function editArgs(template, name, label) {
  return ["-c", template, "profile-edit", name, label];
}

// One rename through the command: true when it exited 0. exec as Herdr's (cmd, args, opts) → { code }.
export async function runEdit(exec, template, name, label) {
  if (!template || !name || typeof label !== "string" || !label.trim()) return false;
  try { return (await exec("/bin/sh", editArgs(template, name, label.trim()), { timeout: 10000 }))?.code === 0; }
  catch { return false; }
}

// The profile from the command's result: { name, label, kind }, or null when it failed or printed nothing usable.
export function parseProfile(result) {
  if (!result || result.code !== 0 || typeof result.stdout !== "string") return null;
  const [name, label, kind] = (result.stdout.split("\n")[0] ?? "").split("\t").map((s) => s.trim());
  if (!name) return null;
  return { name, label: label || name, kind: kind || null };
}

// A Herdr label's value (`hc label <t> key=value`), from labels as an object ({ profile: "acme" }) or as
// "key=value" strings; null without one.
export function labelValue(labels, key) {
  let value = null;
  if (Array.isArray(labels)) {
    for (const l of labels) if (typeof l === "string" && l.startsWith(key + "=")) value = l.slice(key.length + 1);
  } else if (labels && typeof labels === "object") value = labels[key];
  value = typeof value === "string" ? value.trim() : "";
  return value || null;
}

// A terminal's profile from its `profile` label; null without one.
export function labelProfile(labels) {
  const name = labelValue(labels, "profile");
  return name ? { name, label: name, kind: null } : null;
}

// The label wins over the folder's answer; when both name the same profile, the command's display label is
// kept ("acme" shows as "Acme").
export function pickProfile(fromLabel, fromFolder) {
  if (!fromLabel) return fromFolder ?? null;
  return fromFolder?.name === fromLabel.name ? fromFolder : fromLabel;
}

// Each space's profile from its terminals' labels: space id → profile. A terminal belongs to the space of
// its pane's tab, and a background terminal (no pane) to its lead's space (mods/roles.js leadOf). Pane terminals decide before
// background ones; the first label found wins.
export function spaceLabelProfiles({ spaces = [], panes = [], terminals = [] }) {
  const tabSpace = new Map();
  for (const s of spaces ?? []) for (const tab of s?.tabs ?? []) tabSpace.set(tab.id, s.id);
  const termSpace = new Map();
  for (const p of panes ?? []) if (p?.terminal && tabSpace.has(p.tab)) termSpace.set(p.terminal, tabSpace.get(p.tab));
  const byAddress = new Map((terminals ?? []).filter((k) => k?.address).map((k) => [k.address, k]));
  const spaceOf = (k) => {
    for (let n = 0; k && n < 16; n++, k = byAddress.get(leadOf(k, byAddress))) {
      if (termSpace.has(k.address)) return termSpace.get(k.address);
    }
    return null;
  };
  const out = new Map();
  const ordered = [...byAddress.values()].sort((a, b) => Number(!termSpace.has(a.address)) - Number(!termSpace.has(b.address)));
  for (const k of ordered) {
    const profile = labelProfile(k.labels);
    const space = profile && spaceOf(k);
    if (space != null && !out.has(space)) out.set(space, profile);
  }
  return out;
}

// Rows in sections, one per profile in the order each first appears, then one unlabelled section for rows
// with no profile. A worktree row (tree set) stays with the checkout row above it. Headers show only when
// more than one profile is present; otherwise one section holds every row in its order. A section takes the
// fullest label any of its rows gives (a command's "Acme" over a bare label's "acme").
// profileOf(row): its profile, or null/undefined. Each section: { name, label, rows }.
export function groupByProfile(rows, profileOf) {
  const sections = new Map();
  let above = null;
  for (const row of rows) {
    const profile = row.tree ? above : (profileOf(row) ?? null);
    if (!row.tree) above = profile;
    const key = profile?.name ?? null;
    if (!sections.has(key)) sections.set(key, { name: key, label: profile?.label ?? null, rows: [] });
    const section = sections.get(key);
    if (profile && (section.label === section.name || !section.label) && profile.label && profile.label !== profile.name) section.label = profile.label;
    section.rows.push(row);
  }
  const named = [...sections.values()].filter((s) => s.name !== null);
  if (named.length < 2) return { headers: false, sections: [{ name: null, label: null, rows: [...rows] }] };
  const rest = sections.get(null);
  return { headers: true, sections: rest ? [...named, rest] : named };
}

// Sections in the order their first row comes in another list (Team follows the Spaces list's profile
// order); the unlabelled section stays last. rank(row): its place there, lower first; unknown goes last.
export function orderSections(grouping, rank) {
  if (!grouping.headers) return grouping;
  const first = (s) => Math.min(...s.rows.map((r) => { const n = rank(r); return Number.isFinite(n) && n >= 0 ? n : Infinity; }));
  const named = grouping.sections.filter((s) => s.name !== null).map((s, i) => ({ s, i, at: first(s) }))
    .sort((a, b) => a.at - b.at || a.i - b.i).map((x) => x.s);
  const rest = grouping.sections.filter((s) => s.name === null);
  return { headers: true, sections: [...named, ...rest] };
}

