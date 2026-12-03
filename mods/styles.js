// Theme token resolution for shared interaction styles. Geometry comes from the pane layout.
export function frameStyle(colors, pane = {}, focused = false) {
  const token = focused ? pane.focus?.color || "accent" : pane.border?.color || "border";
  return { border: colors[token] || colors.border, background: colors.input || colors.surface || colors.background,
    radius: Number.isFinite(pane.radius) ? Math.max(0, pane.radius) : 0 };
}
