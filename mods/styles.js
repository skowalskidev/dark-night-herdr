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
// machine labels use (accent where a theme has none). Focus never changes it;
// the caret alone shows where typing goes.
export function inputOutline(colors) {
  return { color: colors.remote ?? colors.accent ?? colors.border, width: 1, padding: 4 };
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

// The Send button: a prominent accent-filled button (Apple HIG Buttons: "use a
// prominent button style so the system can apply an accent color to the
// button's background"; "Always include a press state for a custom button").
// Hover moves the fill away from the page, press sinks it toward the page, keyboard focus adds a foreground ring, and disabled drops the
// fill (WCAG 1.4.11 exempts inactive controls from 3:1).
export function sendButtonStyle(colors, fill) {
  const background = colors.background ?? colors.surface ?? "#000000";
  const text = [colors.accent_foreground, colors.solid_foreground, background, "#000000", "#ffffff"]
    .find(color => contrastRatio(color, fill) >= 4.5) || "#000000";
  // Hover moves away from the page (brighter on a dark page, darker on a light
  // one) so it gains emphasis; press moves toward the page.
  const darkPage = contrastRatio(background, "#000000") < contrastRatio(background, "#ffffff");
  const toward = (color, fraction) => {
    for (let f = fraction; f > 0.02; f -= 0.04) {
      const next = mix(color, fill, f);
      if (contrastRatio(text, next) >= 4.5) return next;
    }
    return fill;
  };
  return {
    fill, text,
    hover: toward(darkPage ? "#ffffff" : "#000000", 0.22),
    pressed: toward(background, 0.22),
    // WCAG 2.4.13: the focus indicator differs from the unfocused fill by 3:1.
    ring: [colors.foreground, text, background, "#ffffff", "#000000"].find(color => contrastRatio(color, fill) >= 3) || text,
    disabledText: [colors.muted, colors.dim, colors.foreground].find(color => contrastRatio(color, background) >= 3) || colors.foreground,
    disabledBorder: colors.border ?? mix(colors.foreground ?? "#ffffff", background, 0.25)
  };
}
