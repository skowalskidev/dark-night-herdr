// Quiet agent tabs: which tabs to put away with Herdr's own tab.settle, the Agents sidebar running it.
// A tab is settled once when it holds agents and none of them has done anything for IDLE_MS (3 days), going by
// the newest of its agents' state changes and the tab's own last change. A tab you bring back (tab.unsettle,
// or by showing it) is not settled again until something in it happens. Nothing is closed or ended; a settled
// tab comes back by itself when an agent in it needs you (Herdr).
// Pure, so it runs under node for the test; the mod passes Herdr's lists in.
const DAY_MS = 24 * 60 * 60 * 1000;
export const IDLE_MS = 3 * DAY_MS;

// How long a tab stays quiet before it is put away: settings.json "quiet_tab_days", a number of days; 0 or false
// turns the rule off. No key, a broken file or any other value means the 3 days.
export function idleFrom(settingsText) {
  let days;
  try { days = JSON.parse(settingsText ?? "{}")?.quiet_tab_days; } catch { return IDLE_MS; }
  if (days === 0 || days === false) return Infinity;
  return Number.isFinite(days) && days > 0 ? days * DAY_MS : IDLE_MS;
}

// The newest activity in a tab: its agents' `since` and its own `changed_at`; null when none is known
// (nothing reported since Herdr started), and then it is never settled.
export function lastActivity(tab, tabAgents) {
  const times = [tab?.changed_at, ...tabAgents.map((a) => a.since)].filter((t) => Number.isFinite(t));
  return times.length ? Math.max(...times) : null;
}

// tabs: every TabInfo (spaces()[].tabs); agents: agents(); done: { [tabId]: activity it was settled at }.
// Returns { settle: [tabId], done: the record to keep } (gone tabs dropped from it).
export function tabsToSettle(tabs, agents, done, now, idle = IDLE_MS) {
  const byTab = new Map();
  for (const a of agents) byTab.set(a.tab, [...(byTab.get(a.tab) ?? []), a]);
  const keep = {};
  const settle = [];
  for (const tab of tabs) {
    if (done?.[tab.id] !== undefined) keep[tab.id] = done[tab.id];
    const mine = byTab.get(tab.id) ?? [];
    if (!mine.length || tab.settled) continue;
    if (mine.some((a) => a.status === "working" || a.status === "blocked")) continue;
    const last = lastActivity(tab, mine);
    if (last === null || now - last < idle) continue;
    if (keep[tab.id] !== undefined && last <= keep[tab.id]) continue;   // brought back: wait for news
    settle.push(tab.id);
    keep[tab.id] = last;
  }
  return { settle, done: keep };
}
