import { mix, contrastRatio } from "./styles.js";
export { contrastRatio } from "./styles.js";
// Shared sidebar semantics. The installer places a copy inside each Herdr mod.
export function machineOf(record) {
  if (record.machine !== undefined) return record.machine || null;
  const address = record.address ?? "";
  const separator = address.indexOf("/");
  return separator > 0 ? address.slice(0, separator) : null;
}

export function statusColor(theme, status, fallback = theme.dim) {
  return theme[status] ?? fallback;
}

export function needsAttention(status) {
  return status === "blocked" || status === "error";
}

export const attentionGlyph = "!";

export function workerStatus(record, listed) {
  if (listed.has(record.address)) return listed.get(record.address);
  if (needsAttention(record.status)) return "blocked";
  return record.status === "done" ? "idle" : record.status;
}

// Each root keeps its existing row membership. Attention also includes its
// descendants, so folding a tree cannot hide the number of workers waiting.
export function summarize(agents) {
  const members = new Set();
  const waiting = new Set();
  const visited = new Set();
  let cloud = 0;
  for (const agent of agents) {
    if (members.has(agent.address)) continue;
    members.add(agent.address);
    if (machineOf(agent)) cloud++;
  }
  const remaining = [...agents];
  while (remaining.length) {
    const worker = remaining.pop();
    if (visited.has(worker)) continue;
    visited.add(worker);
    if (needsAttention(worker.status)) waiting.add(worker.address);
    for (const child of worker.children ?? []) remaining.push(child);
  }
  return { local: members.size - cloud, cloud, needsAttention: waiting.size, total: members.size };
}


// Selection is shared by full/compact agent and space rows. A solid bar carries
// the non-text state contrast; the tint stays subtle enough for readable text.
const selectionPalettes = new Map();
export function rowSelection(t, selected = false, hovered = false) {
  const surface = t.chrome ?? t.surface ?? t.background;
  const key = JSON.stringify([surface, t.accent, t.foreground, t.hover]);
  if (!selectionPalettes.has(key)) {
    const fill = mix(t.accent, surface, 0.22);
    let indicator = t.accent;
    for (let step = 0; step <= 20; step++) {
      indicator = mix(t.foreground, t.accent, step / 20);
      if (contrastRatio(indicator, fill) >= 3.05 && contrastRatio(indicator, surface) >= 3.05) break;
    }
    if (selectionPalettes.size >= 32) selectionPalettes.clear();
    let hover = mix(t.hover, surface, 0.65);
    for (let step = 0; step < 8 && contrastRatio(hover, surface) >= contrastRatio(fill, surface); step++) {
      hover = mix(hover, surface, 0.5);
    }
    selectionPalettes.set(key, { fill, indicator, hover });
  }
  const palette = selectionPalettes.get(key);
  const fill = selected ? palette.fill : hovered ? palette.hover : surface;
  return { fill, indicator: selected ? palette.indicator : fill, text: t.foreground, barWidth: 3 };
}
export function styleRow(element, t, selected) {
  const state = rowSelection(t, selected);
  return element.border_l_3().border_color(state.indicator).bg(state.fill)
    .hover(el => {
      const hover = rowSelection(t, selected, true);
      return el.border_color(hover.indicator).bg(hover.fill);
    });
}

export function selectedAgent(record, shown) {
  return shown ? record.address === shown : Boolean(record.focused);
}

// Of the places whose repo changed, the ones to look at now: at most one look at a place in `gap` ms. The rest stay in
// `changed`, so the last change of a burst is shown too. `keys`: the places still in the list; a gone one is dropped.
export function looksDue(changed, checked, keys, now, gap) {
  const due = [];
  for (const key of changed) {
    if (keys.has(key) && now - (checked[key] ?? 0) < gap) continue;
    changed.delete(key);
    if (keys.has(key)) due.push(key);
  }
  return due;
}
