// Agent roles (Orchestrator, Reviewer): which spaces hold the designated role agents.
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
