#!/usr/bin/env bash
# Retake assets/preview.png: a throwaway Herdr window (its own home, the theme and settings from this
# repo, a one-pane layout) shows scripts/demo.sh in a temporary space, then everything is removed.
# Needs Herdr (herdr-app) installed. Usage: scripts/screenshot.sh
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
home="$(mktemp -d /tmp/dnh.XXXX)"   # short: the window's socket path must fit SUN_LEN
export HERDR_APP_HOME="$home" HC_SESSION="dnh$$"   # its own hc session: none of your terminals
app_pid="" space="" name="Dark Night preview"
cleanup() {
  [ -n "$space" ] && herdr-app do space.close "{\"id\":\"$space\",\"confirmed\":true}" >/dev/null 2>&1 || true
  [ -n "$app_pid" ] && kill "$app_pid" 2>/dev/null || true
  hc server stop >/dev/null 2>&1 || true
  rm -rf "$home"
}
trap cleanup EXIT

mkdir -p "$home/themes" "$home/layouts"
cp "$root/themes/dark-night.json" "$home/themes/"
cp "$root/extras/settings.json" "$home/settings.json"
# A window just big enough for the demo, so the image has no empty half.
printf '{"state":"windowed","bounds":[80.0,80.0,1200.0,560.0]}\n' > "$home/window.json"
printf '{"frame.welcomed":"finished","layout":"preview"}\n' > "$home/shared.json"
# No first-run or what's-new cards in the shot: mark this app version as already run.
version="$(herdr-app --version | awk '{print $NF}')"
printf '{"last_run":"%s","presented":[]}\n' "$version" > "$home/update-notes.json"
cat > "$home/layouts/preview.json" <<'JSON'
{ "id": "root", "type": "column", "titlebar": "none", "theme": "dark-night", "terminal_padding": [16, 12],
  "children": [ { "id": "main", "type": "block", "content": { "tab": "active" } } ] }
JSON

herdr-app >"$home/app.log" 2>&1 &
app_pid=$!
for _ in $(seq 1 60); do herdr-app status >/dev/null 2>&1 && break; sleep 0.5; done
herdr-app status >/dev/null 2>&1 || { echo "screenshot: the preview window did not start (see $home/app.log)" >&2; exit 1; }
herdr-app do layout.switch '{"name":"preview"}' >/dev/null
herdr-app do space.new "{\"name\":\"$name\",\"folder\":\"$root\",\"argv\":[\"bash\",\"$root/scripts/demo.sh\"],\"focus\":true}" >/dev/null
space="$(herdr-app ls | python3 -c 'import json,sys; print(next(s["id"] for s in json.load(sys.stdin)["spaces"] if s["name"] == sys.argv[1]))' "$name")"
herdr-app do space.select "{\"id\":\"$space\"}" >/dev/null
term="$(herdr-app ls | python3 -c 'import json,sys; print(next(s["tabs"][0]["terminals"][0]["terminal"] for s in json.load(sys.stdin)["spaces"] if s["id"] == sys.argv[1]))' "$space")"
# A new window draws a terminal only on its next frame: a zoom step forces one. Then wait until the
# terminal has the pane's size, tell demo.sh to draw, and wait until it has drawn at that size.
herdr-app do app.zoom_in >/dev/null && herdr-app do app.zoom_reset >/dev/null
size="$(python3 "$root/scripts/settle.py" size "$term")"
hc keys "$term" enter >/dev/null
python3 "$root/scripts/settle.py" screen "$term" "$size" --text "1 skipped"
# The image is public: shoot only while the preview space is shown and nothing floats over it (a toast
# from another terminal names that terminal's space), and check again after the shot.
clean() {  # also unresized since the demo drew: a shot mid-resize shows the old layout
  [ "$(python3 "$root/scripts/settle.py" size "$term")" = "$size" ] &&
  herdr-app status | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if d.get("space") == sys.argv[1] and not d.get("overlays") else 1)' "$space"
}
ok=0
for _ in $(seq 1 30); do
  if clean && herdr-app shot "$home/shot.png" >/dev/null && clean; then ok=1; break; fi
  sleep 1
done
[ "$ok" = 1 ] || { echo "screenshot: no clean frame in 30 s (another space or a toast was showing); no image written" >&2; exit 1; }
mv "$home/shot.png" "$root/assets/preview.png"
echo "wrote $root/assets/preview.png"
