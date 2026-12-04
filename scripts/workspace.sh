#!/usr/bin/env bash
# workspace.sh: retake preview.png (the layout's screenshot, shown on herdr.dev/layouts), the whole Dark Night
# look on a staged workspace with neutral names. A throwaway Herdr window with its own folder and its own hc session (none of your spaces exist in
# it) gets the look from this repo through scripts/install.sh, so each run is also a fresh-install test.
# A stand-in home holds a neutral repo with worktrees, so spaces sit under their checkout with branch names
# and pane headers read ~/dev/night-owl. Stand-in agents (scripts/demo-agent.sh, run as `claude` so they get
# the Claude icon), two hc-run children under each lead, and a stand-in remote machine reached with
# `sh -c`. Shoots the window itself, title bar included, only once the Orchestrator's terminal has its
# pane's size and has drawn at it, the machine is connected and nothing floats over it.
# The image is Herdr's own frame (herdr-app shot, current even with the window behind others) inside the
# window's macOS chrome from screencapture (scripts/window.swift frame).
# Needs Herdr (herdr-app) on macOS, swiftc (Xcode command line tools), and screen recording allowed for
# the terminal running it.
# Usage: scripts/workspace.sh
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="$root/preview.png"
agent="$root/scripts/demo-agent.sh"
home="$(mktemp -d /tmp/dnw.XXXX)"   # short: the window's socket path must fit SUN_LEN
real_home="$HOME"
fake="$(cd -P "$home" && pwd)/h"   # resolved, so Herdr shortens paths under it to ~
export HERDR_APP_HOME="$home" HC_SESSION="dnw$$" HOME="$fake" PATH="$fake/bin:$PATH"
remote="dnwr$$" app_pid=""
cleanup() {
  hc machine rm cloud-box >/dev/null 2>&1 || true
  HC_SESSION="$remote" hc server stop >/dev/null 2>&1 || true
  [ -n "$app_pid" ] && kill "$app_pid" 2>/dev/null || true
  hc server stop >/dev/null 2>&1 || true
  rm -rf "$home"
}
trap cleanup EXIT

tool="$home/window"   # scripts/window.swift, compiled once: window id, icon count, chrome
swiftc -O -o "$tool" "$root/scripts/window.swift" 2>"$home/swiftc.log" || { echo "workspace-shot: scripts/window.swift did not compile:" >&2; cat "$home/swiftc.log" >&2; exit 1; }
printf '{}\n' > "$home/settings.json"
[ -d "$real_home/.config/herdr-app/icons" ] && cp -R "$real_home/.config/herdr-app/icons" "$home/"   # agent icons Herdr caches
mkdir -p "$fake/bin" && ln -s /bin/bash "$fake/bin/claude"   # stand-ins run as `claude`: Herdr's Claude icon

# Neutral repos: night-owl with worktrees (one detached), observatory for the Reviewer and weather-station
# on the stand-in machine. Everything starts from the stand-in home: a program without a folder of its own
# would otherwise show where this script was run from.
git_() { git -c user.name=demo -c user.email=demo@example.com "$@"; }
repo="$fake/dev/night-owl" trees="$fake/.herdr/worktrees/night-owl"
for r in "$repo" "$fake/dev/observatory" "$fake/dev/weather-station"; do mkdir -p "$r" && git_ -C "$r" init -q -b main && git_ -C "$r" commit -q --allow-empty -m init; done
for b in star-chart sky-glossary telescope-sync; do git_ -C "$repo" worktree add -q "$trees/$b" -b "night-owl/$b"; done
git_ -C "$repo" worktree add -q --detach "$trees/moonrise-times"
cd "$fake"
printf '{"frame.welcomed":"finished","layout":"dark-night","workspace.panels":[]}\n' > "$home/shared.json"   # no Files/Changes buttons, as the author runs it
printf '{"last_run":"%s","presented":[]}\n' "$(herdr-app --version | awk '{print $NF}')" > "$home/update-notes.json"
printf '{"state":"windowed","bounds":[60.0,60.0,1440.0,880.0]}\n' > "$home/window.json"

# The stand-in machine first, so the window starts with it connected.
hc machine add --via 'sh -c' --name cloud-box --session "$remote" >/dev/null
connected() { hc machine ls --json | python3 -c 'import json,sys; sys.exit(0 if all(m.get("state") == "connected" for m in json.load(sys.stdin)["machines"]) else 1)'; }
for _ in $(seq 1 60); do connected && break; sleep 0.5; done
connected || { echo "workspace-shot: the stand-in machine did not connect" >&2; exit 1; }
herdr-app >"$home/app.log" 2>&1 &
app_pid=$!
for _ in $(seq 1 60); do herdr-app status >/dev/null 2>&1 && break; sleep 0.5; done
herdr-app status >/dev/null 2>&1 || { echo "workspace-shot: the window did not start (see $home/app.log)" >&2; exit 1; }
bash "$root/scripts/install.sh" >"$home/install.log" 2>&1 || true   # the look, from this repo only
bash "$root/scripts/install.sh" --check >"$home/check.log" 2>&1 || { echo "workspace: install.sh left the look incomplete:" >&2; cat "$home/install.log" "$home/check.log" >&2; exit 1; }

claude="$fake/bin/claude"
space() {  # space <name> <folder|""> <status> [transcript] [title] [machine]
  herdr-app do space.new "{\"name\":\"$1\"${2:+,\"folder\":\"$2\"},\"argv\":[\"$claude\",\"$agent\",\"$3\",\"${4:-}\",\"${5:-}\"],\"focus\":false${6:+,\"machine\":\"$6\"}}" >/dev/null
}
space "Orchestrator" "$repo" working transcript "Observing plan"
space "Star chart" "$trees/star-chart" working "" "Chart export"
space "Moonrise times" "$trees/moonrise-times" done "" "Moonrise table"
space "Sky glossary" "$trees/sky-glossary" idle "" "Glossary terms"
space "Telescope sync" "$trees/telescope-sync" idle "" "Mount sync"
space "Reviewer" "$fake/dev/observatory" idle "" "Review queue"
space "Weather feed" "$fake/dev/weather-station" working "" "Cloud cover" cloud-box
orch="$(herdr-app ls | python3 -c 'import json,sys; print(next(s["id"] for s in json.load(sys.stdin)["spaces"] if s["name"] == "Orchestrator"))')"
lead() { herdr-app ls | python3 -c 'import json,sys; print(next(s["tabs"][0]["terminals"][0]["terminal"] for s in json.load(sys.stdin)["spaces"] if s["name"] == sys.argv[1]))' "$1"; }
child() {  # child <lead space> <name> <status>
  hc run --bg --parent "$(lead "$1")" --name "$2" --cwd "$repo" "$claude" "$agent" "$3" >/dev/null
}
child Orchestrator chart-export working
child Orchestrator moon-table idle
child Reviewer review-star-chart idle
child Reviewer review-glossary working
herdr-app do space.select "{\"id\":\"$orch\"}" >/dev/null
term="$(herdr-app ls | python3 -c 'import json,sys; print(next(s["tabs"][0]["terminals"][0]["terminal"] for s in json.load(sys.stdin)["spaces"] if s["id"] == sys.argv[1]))' "$orch")"
# A new window draws a terminal only on its next frame: a zoom step forces one. Then wait until the
# Orchestrator's terminal has the pane's size, tell its stand-in agent to draw, and wait until its input
# box spans that width.
herdr-app do app.zoom_in >/dev/null && herdr-app do app.zoom_reset >/dev/null
size="$(python3 "$root/scripts/settle.py" size "$term")"
hc keys "$term" enter >/dev/null
python3 "$root/scripts/settle.py" screen "$term" "$size"
# Icons, role marks and the machine state show on the sidebar's own refreshes: wait for every agent.
agents() {
  herdr-app ls | python3 -c 'import json,sys; sys.exit(0 if sum(1 for s in json.load(sys.stdin)["spaces"] for t in s["tabs"] for x in t["terminals"] if x.get("status")) >= 7 else 1)' &&
  hc ls --json | python3 -c 'import json,sys; sys.exit(0 if sum(1 for x in json.load(sys.stdin)["terminals"] if x.get("status")) >= 10 else 1)'
}
for _ in $(seq 1 60); do agents && break; sleep 0.5; done
agents || { echo "workspace-shot: not every stand-in agent reported its status in 30 s" >&2; exit 1; }
# The window itself, so the image has its title bar: herdr-app shot draws only the app's own frame.
wid="$("$tool" id "$app_pid")" || { echo "workspace-shot: no window for pid $app_pid" >&2; exit 1; }

why=""
clean() {
  connected || { why="the stand-in machine is not connected"; return 1; }
  now="$(python3 "$root/scripts/settle.py" size "$term")"
  # The message field mounts late and takes the pane's bottom rows: redraw at the new size, then retry.
  [ "$now" = "$size" ] || { why="the Orchestrator's terminal changed from $size to $now"; size="$now"
    hc keys "$term" enter >/dev/null; python3 "$root/scripts/settle.py" screen "$term" "$size" || true; return 1; }
  herdr-app status | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if d.get("space") == sys.argv[1] and not d.get("overlays") else 1)' "$orch" \
    || { why="another space or an overlay was showing: $(herdr-app status | tr -d '\n')"; return 1; }
}
for _ in $(seq 1 30); do
  # Herdr's frame once every agent row has its Claude icon (217,119,87), then the window's chrome.
  if clean && python3 "$root/scripts/settle.py" frame "$tool" "$home/frame.png" 217,119,87 2000 \
    && screencapture -x -o -l"$wid" "$home/window.png" && clean; then
    "$tool" frame "$home/frame.png" "$home/window.png" "$out"; echo "wrote $out"; exit 0
  fi
  sleep 1
done
echo "workspace-shot: no clean frame in 30 s ($why); no image written" >&2
exit 1
