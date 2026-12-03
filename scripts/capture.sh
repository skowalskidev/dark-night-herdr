#!/usr/bin/env bash
# capture.sh: copy the live look from Herdr's folder back into this repo (files, mod patches, roles.js, and
# each mod's whole folder for herdr.dev/layouts, which copies mods/<name>/ as is), so the repo always holds
# everything the look needs. Prints each path that changed.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
. "$root/scripts/look.sh"
H="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
[ -d "$H" ] || { echo "capture: no Herdr folder at $H" >&2; exit 1; }
for f in $LOOK_FILES; do
  [ -e "$H/$f" ] || continue
  mkdir -p "$root/$(dirname "$f")"
  cmp -s "$H/$f" "$root/$f" || { cp "$H/$f" "$root/$f"; echo "$f"; }
done
for pair in $LOOK_MODS; do
  from="${pair%%:*}" to="${pair#*:}"
  [ -f "$H/mods/$to/main.js" ] && [ -f "$H/mods/$from/main.js" ] || continue
  # The patch is taken against the shipped mod with its own names rewritten, as a fresh mod.clone writes it.
  new="$(sed -e "s#mods/$from/#mods/$to/#g" -e "s#mod: \"$from\"#mod: \"$to\"#g" "$H/mods/$from/main.js" \
    | diff -u - "$H/mods/$to/main.js" | sed -e '1s|^--- .*|--- a/main.js|' -e '2s|^+++ .*|+++ b/main.js|' || true)"
  [ "$new" = "$(cat "$root/mods/$to.patch" 2>/dev/null)" ] || { printf '%s\n' "$new" > "$root/mods/$to.patch"; echo "mods/$to.patch"; }
done
