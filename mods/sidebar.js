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
