// Theme token resolution for shared interaction styles. Geometry comes from the pane layout.
export function frameStyle(colors, pane = {}, focused = false) {
  const token = focused ? pane.focus?.color || "accent" : pane.border?.color || "border";
  const background = colors.background;
  const foreground = [colors.foreground, colors.accent_foreground, colors.solid_foreground, colors.solid]
    .find(color => contrastRatio(color, background) >= 4.5) || colors.foreground;
  const muted = [colors.muted, colors.dim, foreground]
    .find(color => contrastRatio(color, background) >= 3) || foreground;
  return { border: colors[token] || colors.border, background, foreground, muted,
    radius: Number.isFinite(pane.radius) ? Math.max(0, pane.radius) : 0 };
}

// The message field's outline: the exact remote-machine blue the sidebar's
// machine labels use (accent where a theme has none), in both states so the
// field always reads as your own input. Focus shows as a thicker line, never
// another hue; the padding shrinks by the same amount so nothing moves.
export function inputOutline(colors, focused = false) {
  return { color: colors.remote ?? colors.accent ?? colors.border, width: focused ? 2 : 1, padding: focused ? 3 : 4 };
}

function rgb(color) {
  const value = typeof color === "string" ? color.replace(/^#/, "") : "";
  if (!/^(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return null;
  const hex = value.length === 3 ? [...value].map(c => c + c).join("") : value.slice(0, 6);
  return [0, 2, 4].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
}
export function mix(front, back, fraction) {
  const a = rgb(front), b = rgb(back);
  return a && b ? "#" + a.map((n, i) => Math.round(n * fraction + b[i] * (1 - fraction))
    .toString(16).padStart(2, "0")).join("") : front;
}
export function contrastRatio(a, b) {
  const luminance = color => {
    const channels = rgb(color);
    if (!channels) return null;
    return channels.map(n => n / 255).map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
      .reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
  };
  const x = luminance(a), y = luminance(b);
  return x === null || y === null ? 0 : (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
