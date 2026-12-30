// The active recipient for the inline message field.
// Herdr lists a chat as an agent once its program has reported a state. One that Herdr resumed after a restart of
// the computer can run on without that report, so its program names it: started directly, as a native version
// install, or by a launcher script (`python claude-launch.py`). Same rule as silent_agent in scripts/input/backend.py.
const base = path => String(path ?? "").split("/").pop();
export function silentAgent(foreground) {
  const { name = "", argv = [] } = foreground ?? {};
  const folders = String(argv[0] ?? "").split("/");
  const words = [name, base(argv[0])];
  if (folders.at(-2) === "versions") words.push(folders.at(-3));
  if (/^(?:python|node|bun|deno)[\d.]*$/i.test(name)) words.push(base(argv[1]).split(/[-_.]/)[0]);
  return words.some(word => /^(?:claude|codex)$/i.test(word ?? ""));
}
// Who a message in this tab can go to: Herdr's agents, then the tab's chats without a report. The field asks several
// times a second, so the other lists are read only while the focused terminal is none of Herdr's agents.
export function recipients(agents, focus, panes, terminals) {
  if (!focus || agents.some(a => a.address === focus.terminal || a.address === focus.shown)) return agents;
  const running = new Map(terminals().map(t => [t.address, t.foreground]));
  return [...agents, ...panes().filter(p => p.tab === focus.tab && p.terminal && !p.status && silentAgent(running.get(p.terminal)))
    .map(p => ({ address: p.terminal, space: focus.space, tab: p.tab }))];
}
export function sourceAgent(all, focus, previous) {
  if (!focus) return null;
  const candidates = all.filter((a) => a.space === focus.space && a.tab === focus.tab);
  return candidates.find((a) => a.address === focus.terminal || a.address === focus.shown)
    ?? candidates.find((a) => a.address === previous)
    ?? candidates[0] ?? null;
}
