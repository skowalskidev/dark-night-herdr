// The active recipient for both inline frontend trials.
export function sourceAgent(all, focus, previous) {
  if (!focus) return null;
  const candidates = all.filter((a) => a.space === focus.space && a.tab === focus.tab);
  return candidates.find((a) => a.address === focus.terminal || a.address === focus.shown)
    ?? candidates.find((a) => a.address === previous)
    ?? candidates[0] ?? null;
}
