#!/usr/bin/env bash
# workspace.sh: retake assets/workspace.png, the whole Dark Night look on a staged workspace with neutral
# names. A throwaway Herdr window with its own folder and its own hc session (none of your spaces exist in
# it) gets the look from this repo through scripts/install.sh, so each run is also a fresh-install test.
# Six stand-in agents (scripts/demo-agent.sh) and a stand-in remote machine reached with `sh -c`. Shoots
# only while the Orchestrator space shows, the machine is connected and nothing floats over it.
# Needs Herdr (herdr-app) on macOS. Usage: scripts/workspace.sh
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="$root/assets/workspace.png"
agent="$root/scripts/demo-agent.sh"
home="$(mktemp -d /tmp/dnw.XXXX)"   # short: the window's socket path must fit SUN_LEN
export HERDR_APP_HOME="$home" HC_SESSION="dnw$$"
remote="dnwr$$" app_pid=""
cleanup() {
  hc machine rm cloud-box >/dev/null 2>&1 || true
  HC_SESSION="$remote" hc server stop >/dev/null 2>&1 || true
  [ -n "$app_pid" ] && kill "$app_pid" 2>/dev/null || true
  hc server stop >/dev/null 2>&1 || true
  rm -rf "$home"
}
trap cleanup EXIT

printf '{}\n' > "$home/settings.json"
[ -d "$HOME/.config/herdr-app/icons" ] && cp -R "$HOME/.config/herdr-app/icons" "$home/"   # agent icons Herdr caches
printf '{"frame.welcomed":"finished","layout":"simon"}\n' > "$home/shared.json"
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

space() {  # space <name> <status> [transcript] [machine]
  herdr-app do space.new "{\"name\":\"$1\",\"argv\":[\"bash\",\"$agent\",\"$2\",\"${3:-}\"],\"focus\":false${4:+,\"machine\":\"$4\"}}" >/dev/null
}
space "Orchestrator" working transcript
space "Reviewer" idle
space "Star chart" working
space "Moonrise times" done
space "Sky glossary" idle
space "Telescope sync" working "" cloud-box
orch="$(herdr-app ls | python3 -c 'import json,sys; print(next(s["id"] for s in json.load(sys.stdin)["spaces"] if s["name"] == "Orchestrator"))')"
herdr-app do space.select "{\"id\":\"$orch\"}" >/dev/null
sleep 10   # agents print after 1.5 s; icons, role marks and the machine state need a few refreshes
# A new window draws terminal output only on its next frame: a zoom step forces one.
herdr-app do app.zoom_in >/dev/null && herdr-app do app.zoom_reset >/dev/null && sleep 1.5

clean() { connected && herdr-app status | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if d.get("space") == sys.argv[1] and not d.get("overlays") else 1)' "$orch"; }
for _ in $(seq 1 30); do
  if clean && herdr-app shot "$home/shot.png" >/dev/null && clean; then mv "$home/shot.png" "$out"; echo "wrote $out"; exit 0; fi
  sleep 1
done
echo "workspace-shot: no clean frame in 30 s (another space or a toast was showing); no image written" >&2
exit 1
