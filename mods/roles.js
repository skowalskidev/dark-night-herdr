// Agent roles (Orchestrator, Reviewer): which agents are the designated role agents (a role= label), and
// which spaces carry a role's mark.
// Pure, so it runs under node for the test; the mods pass Herdr's functions in.
// Where the roles live: settings.json "agent_roles" (a path; "~/" is the home folder, a relative path is
// inside Herdr's folder), else agent-roles.json in Herdr's folder. One file, read live.
export async function rolesFile({ home, appHome, readTextFile }) {
  let path = null;
  try { path = JSON.parse((await readTextFile(appHome() + "/settings.json")) ?? "{}").agent_roles ?? null; } catch {}
  if (typeof path !== "string" || !path) return appHome() + "/agent-roles.json";
  if (path.startsWith("~/")) return home() + path.slice(1);
  return path.startsWith("/") ? path : appHome() + "/" + path;
}

// A missing, empty or broken file means no roles, never the last ones seen.
export function parseRoles(text) {
  try {
    const list = JSON.parse(text ?? "{}").roles;
    return Array.isArray(list) ? list.filter(r => typeof r?.role === "string" && typeof r?.space === "string") : [];
  } catch { return []; }
}

// Only a space named exactly as a role's space has that role; everything else is a worker (null).
export function roleIndex(roles, spaceName) {
  return roles.findIndex(role => role.space === spaceName);
}

export function roleFor(roles, spaceName) {
  return roles[roleIndex(roles, spaceName)]?.role ?? null;
}

// A terminal label's value: Herdr gives labels as { key: value } (or "key=value" strings).
function labelOf(labels, key) {
  if (Array.isArray(labels)) {
    const hit = labels.find((l) => typeof l === "string" && l.startsWith(key + "="));
    return hit ? hit.slice(key.length + 1).trim() || null : null;
  }
  const v = labels && typeof labels === "object" ? labels[key] : null;
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

// Who a worker stands under: the lead that took it over (its `lead=` label, an address as this window lists it),
// while that one lives, else the terminal that started it. Herdr sets a parent once, at the start, so without the
// label a worker whose lead was started again would stay under the ended one. byAddress: address → terminal.
export function leadOf(terminal, byAddress) {
  const lead = labelOf(terminal.labels, "lead");
  return lead && lead !== terminal.address && byAddress.get(lead)?.state === "live" ? lead : terminal.parent ?? null;
}

// Herdr lists an agent once its program has reported a state. A role agent whose program never did (a chat resumed
// after a restart of the computer can run on without) is listed too, with no state, in its pane's place. One that
// has reported and is silent now has ended: Herdr is right to leave it out.
export function withUnreported(agents, { panes, spaces, terminals }) {
  const known = new Set(agents.map((a) => a.address)), running = new Map(terminals.map((k) => [k.address, k]));
  const silent = panes.filter((p) => {
    const k = running.get(p.terminal);
    return k?.state === "live" && !known.has(p.terminal) && !p.status && !k.reported && labelOf(k.labels, "role");
  });
  if (!silent.length) return agents;
  const place = new Map(panes.map((p, i) => [p.pane, i]));
  const tabs = new Map(spaces.flatMap((space) => space.tabs.map((tab) => [tab.id, { space, tab }])));
  const added = silent.filter((p) => tabs.has(p.tab)).map((p) => {
    const { space, tab } = tabs.get(p.tab);
    return { address: p.terminal, pane: p.pane, space: space.id, space_name: space.name, tab: tab.id, tab_index: tab.index, tab_name: tab.name,
      status: null, since: null, app: null, program: p.program, title: p.title, pane_name: p.name, seq: 0, pinned: false, focused: p.focused };
  });
  const at = (a) => place.get(a.pane) ?? Infinity;
  return [...agents, ...added].sort((x, y) => at(x) - at(y) || 0);
}

// An agent's role: its terminal's `role=` label (the role's id or its name, any case), else, unlabelled, a
// space or tab named exactly as the role's space (the owner's existing role spaces). -1: a worker.
// agent: { labels, space: its space's name, tab: its tab's name }.
export function agentRoleIndex(roles, agent) {
  const given = labelOf(agent?.labels, "role");
  if (given) {
    const want = given.toLowerCase();
    return roles.findIndex((r) => r.role.toLowerCase() === want || r.space.toLowerCase() === want);
  }
  const bySpace = roleIndex(roles, agent?.space);
  return bySpace >= 0 ? bySpace : roleIndex(roles, agent?.tab);
}

// Every agent's role at once, one per profile: a labelled agent always has its label's role; an unlabelled one
// has the role its space or tab names only when its profile has no labelled agent of that role. After a
// handover the labels move to the successor, so the old agent, still in its tab named "Orchestrator", is an
// ordinary worker. agents: [{ address, labels, space, tab, profile }] (profile: its profile's name, or null).
// → Map address → role index (-1: a worker).
export function agentRoles(roles, agents) {
  const out = new Map(), held = new Set();
  const key = (i, a) => i + "\u0000" + (a.profile ?? "");
  for (const a of agents ?? []) {
    if (!labelOf(a?.labels, "role")) continue;
    const i = agentRoleIndex(roles, a);
    out.set(a.address, i);
    if (i >= 0) held.add(key(i, a));
  }
  for (const a of agents ?? []) {
    if (out.has(a.address)) continue;
    const i = agentRoleIndex(roles, a);
    out.set(a.address, i >= 0 && held.has(key(i, a)) ? -1 : i);
  }
  return out;
}

// Reads the roles now. Mods call it from init inside cx.spawn (Herdr: host calls belong in init).
export async function readRoles(api) {
  try { return parseRoles(await api.readTextFile(await rolesFile(api))); } catch { return []; }
}

// Reads the roles now and again on every change in their folder, calling set() each time, so an edit or
// a removal shows at once. Run it in init: cx.spawn(async (cx) => followRoles(api, r => {...; cx.notify(); })).
export async function followRoles(api, set) {
  for (;;) {
    set(await readRoles(api));
    const file = await rolesFile(api);
    try { await api.watchFolder(file.slice(0, file.lastIndexOf("/"))); } catch { set([]); return; }
  }
}
