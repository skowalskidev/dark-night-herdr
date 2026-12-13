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
# With --images it writes preview-images.png instead: the same workspace with a message and three sample
# night-sky images (scripts/demo-images/) pasted into the message field from a private named pasteboard.
# With --files it writes preview-files.png: the same, with one image and two other files (scripts/demo-files/)
# pasted, so the field shows a thumbnail and two file chips.
# With --tasks it writes preview-tasks.png: the Orchestrator's stand-in also runs scripts/demo-tasks.sh, so its
# background subagents and shells and a busy process show under it, beside the Load badge (the machine's real
# load). Its seeded files make one shell stale (with Stop), one queued (a wait beacon) and two finished.
# With --skills it writes preview-skills.png: a message with a slash and two words in the field, so the skill
# menu shows the stand-in skills seeded under the stand-in home that match them in any order.
# With --all it runs every mode above, one after another, and so retakes every workspace preview, then prints
# scripts/preview-diff.py's table against the committed previews: `same`, `new`, or `changed <x,y,w,h> <percent>`
# with a crop of each changed box in the folder it names.
# Every mode seeds the rest with stubs, never your data: a stand-in `gh` (scripts/demo-gh.sh) answers the PR
# lookups (open and merged). The default mode seeds three profiles the way Herdr has it, a space per place and
# agents as tabs: Personal, Acme Labs (Acme renamed through the stand-in edit command) and Client (folded, its
# Reviewer waiting on you), each with Orchestrator and Reviewer tabs, plus Acme's project space (Star atlas, its
# own Orchestrator tab) and Acme's space on the stand-in machine. Role agents carry role=, profile= (and
# project=) labels; settings.json's profile_command runs scripts/demo-profile.sh and profile_edit_command
# scripts/demo-profile-edit.sh, so Team and Spaces each show three sections.
# Every mode brings the window to the front (again while a wait needs the sidebar's scan, if another app took
# it meanwhile), which needs the Automation permission for System Events.
# Usage: scripts/workspace.sh [--images | --files | --tasks | --skills | --all]
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
# A locked screen hides every window: the sidebar stops scanning (no PR links, background work or Load) and
# screencapture cannot read the window, so the run would only time out.
if ioreg -n Root -d1 -a 2>/dev/null | grep -A1 CGSSessionScreenIsLocked | grep -q '<true/>'; then
  echo "workspace: this Mac's screen is locked; unlock it and run again" >&2; exit 1
fi
images="" tasks="" skills="" mode=""
case "${1:-}" in
  "") ;;
  --images|--files) images=1 mode="-${1#--}" ;;
  --tasks) tasks=1 mode="-tasks" ;;
  --skills) skills=1 mode="-skills" ;;
  --all)
    keep="$(mktemp -d "${TMPDIR:-/tmp}/dark-night-previews.XXXXXX")"
    python3 -I "$root/scripts/preview-diff.py" save "$keep"
    for m in "" --images --files --tasks --skills; do bash "$0" $m || { echo "workspace: ${m:-the default mode} failed" >&2; exit 1; }; done
    echo "previews against the committed ones (crops of changed boxes in $keep):"
    python3 -I "$root/scripts/preview-diff.py" compare "$keep"
    exit 0 ;;
  *) echo "usage: scripts/workspace.sh [--images | --files | --tasks | --skills | --all]" >&2; exit 2 ;;
esac
out="$root/preview$mode.png"
agent="$root/scripts/demo-agent.sh"
home="$(mktemp -d /tmp/dnw.XXXX)"   # short: the window's socket path must fit SUN_LEN
real_home="$HOME"
fake="$(cd -P "$home" && pwd)/h"   # resolved, so Herdr shortens paths under it to ~
export HERDR_APP_HOME="$home" HC_SESSION="dnw$$" HOME="$fake" PATH="$fake/bin:$PATH"
remote="dnwr$$" app_pid="" board="dnw-paste-$$"
repo="$fake/dev/night-owl" trees="$fake/.herdr/worktrees/night-owl"
# The --tasks shells' output files sit where Claude Code keeps them: this run's own folder there.
outputs="/private/tmp/claude-$(id -u)/$(printf %s "$repo" | sed 's/[^A-Za-z0-9]/-/g')"
export DEMO_GH_LOG="$home/gh.log"
cleanup() {
  [ -x "${tool:-}" ] && "$tool" paste "$board" --text "" 2>/dev/null || true
  hc machine rm cloud-box >/dev/null 2>&1 || true
  HC_SESSION="$remote" hc server stop >/dev/null 2>&1 || true
  [ -n "$app_pid" ] && kill "$app_pid" 2>/dev/null || true
  hc server stop >/dev/null 2>&1 || true
  rm -rf "$home" "$outputs"
}
trap cleanup EXIT
trap 'exit 143' TERM INT HUP   # a stopped run still cleans up

tool="$home/window"   # scripts/window.swift, compiled once: window id, icon count, chrome
swiftc -O -o "$tool" "$root/scripts/window.swift" 2>"$home/swiftc.log" || { echo "workspace-shot: scripts/window.swift did not compile:" >&2; cat "$home/swiftc.log" >&2; exit 1; }
# The default mode is the three-profile setup: settings.json's profile_command runs the stand-in, given each
# folder as $1, and profile_edit_command the stand-in edit (a header's Rename and Colour), which renames Acme
# before the window opens. The other modes keep one profile (no command), so their sidebars have room for
# worktrees, PR links and background work.
profiles=""; [ -z "$mode" ] && profiles=1
if [ -n "$profiles" ]; then
  python3 -c 'import json,sys; print(json.dumps({"profile_command": "/bin/sh " + sys.argv[1] + " {folder}", "profile_edit_command": "/bin/sh " + sys.argv[2] + " " + sys.argv[3]}))' \
    "'$root/scripts/demo-profile.sh'" "'$root/scripts/demo-profile-edit.sh'" '"$1" "$2"' > "$home/settings.json"
  mkdir -p "$fake" && HOME="$fake" bash "$root/scripts/demo-profile-edit.sh" acme "Acme Labs"
  # Client starts folded in Spaces and Team, so its header counts the agent waiting on you.
  for m in dark-night-spaces:profiles.folded dark-night-agents:team.profiles.folded; do
    mkdir -p "$home/data/${m%%:*}" && python3 -c 'import json,sys; print(json.dumps({sys.argv[1]: json.dumps(["client"])}))' "${m#*:}" > "$home/data/${m%%:*}/store.json"
  done
else printf '{}\n' > "$home/settings.json"; fi
[ -d "$real_home/.config/herdr-app/icons" ] && cp -R "$real_home/.config/herdr-app/icons" "$home/"   # agent icons Herdr caches
mkdir -p "$fake/bin" && ln -s /bin/bash "$fake/bin/claude"   # stand-ins run as `claude`: Herdr's Claude icon
ln -s "$root/scripts/demo-gh.sh" "$fake/bin/gh"   # PR links from canned answers, never GitHub
# Stand-in skills for the message field's skill menu (--skills).
skill() { mkdir -p "$fake/.claude/skills/$1" && printf -- '---\nname: %s\ndescription: %s\n---\n' "$1" "$2" > "$fake/.claude/skills/$1/SKILL.md"; }
skill plan-observing-night "Plan a night's targets around moonrise and the weather"
skill night-sky-plan-review "Review an observing plan before the session"
skill star-chart-export "Export the star chart tiles"
[ -z "$tasks" ] || ln -s /bin/bash "$fake/bin/tile-render"   # --tasks: the busy process's name
# The message field's pastes read this run's own named pasteboard, never the general clipboard: the
# installed helper with --pasteboard added (previews, made with --thumbnail, pass through unchanged).
cat > "$fake/bin/clipboard-shot" <<SH
#!/bin/bash
real="\${XDG_STATE_HOME:-\$HOME/.local/state}/dark-night-herdr/input/bin/clipboard"
case " \$* " in *" --thumbnail "*) exec "\$real" "\$@" ;; esac
exec "\$real" --pasteboard "$board" "\$@"
SH
chmod +x "$fake/bin/clipboard-shot"
export HERDR_CLIPBOARD="$fake/bin/clipboard-shot"

# Neutral repos: night-owl with worktrees (one detached), observatory for the Reviewer, weather-station on the
# stand-in machine, and one repo each for the Acme and Client profiles. Everything starts from the stand-in home: a program without a folder of its own
# would otherwise show where this script was run from.
git_() { git -c user.name=demo -c user.email=demo@example.com "$@"; }
acme="$fake/work/acme/star-atlas" acme_hq="$fake/work/acme/handbook" client="$fake/work/client/sky-almanac"
for r in "$repo" "$fake/dev/observatory" "$fake/dev/weather-station" "$acme" "$acme_hq" "$client"; do mkdir -p "$r" && git_ -C "$r" init -q -b main && git_ -C "$r" commit -q --allow-empty -m init; done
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
space() {  # space <name> <folder|""> <status> [transcript] [title] [machine] [tasks home]
  herdr-app do space.new "{\"name\":\"$1\"${2:+,\"folder\":\"$2\"},\"argv\":[\"$claude\",\"$agent\",\"$3\",\"${4:-}\",\"${5:-}\"${7:+,\"$7\"}],\"focus\":false${6:+,\"machine\":\"$6\"}}" >/dev/null
}
spaces_json() { herdr-app ls; }
space_id() { spaces_json | python3 -c 'import json,sys; print(next(s["id"] for s in json.load(sys.stdin)["spaces"] if s["name"] == sys.argv[1]))' "$1"; }
# A terminal by space and tab name (no tab name: the space's first tab).
term_of() {
  spaces_json | python3 -c 'import json,sys
want, tab = sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None
s = next(s for s in json.load(sys.stdin)["spaces"] if s["name"] == want)
t = next(t for t in s["tabs"] if t.get("name") == tab) if tab else s["tabs"][0]
print(t["terminals"][0]["terminal"])' "$@"
}
lead() { term_of "$1"; }
child() {  # child <lead terminal> <name> <status>
  hc run --bg --parent "$1" --name "$2" --cwd "$repo" "$claude" "$agent" "$3" >/dev/null
}
if [ -n "$profiles" ]; then
  # Herdr's way: a space is a place, its agents are tabs. Three profile spaces, each with an Orchestrator and a
  # Reviewer tab (Personal, Acme Labs, Client), a project space with its own Orchestrator tab (Star atlas, Acme)
  # and Acme's space on the stand-in machine. Every role agent carries role= and profile= labels (the project's
  # also project=), as a profile setup starts them; the remote space is found by its label alone.
  shown="Personal"
  tab_agent() {  # tab_agent <space> <tab> <folder> <status> <transcript|""> <title>: a new space, or a tab in it
    local argv="[\"$claude\",\"$agent\",\"$4\",\"$5\",\"$6\"]"
    if id="$(space_id "$1" 2>/dev/null)"; then
      herdr-app do tab.new "{\"space\":\"$id\",\"name\":\"$2\",\"folder\":\"$3\",\"argv\":$argv,\"focus\":false}" >/dev/null
    else
      herdr-app do space.new "{\"name\":\"$1\",\"tab\":\"$2\",\"folder\":\"$3\",\"argv\":$argv,\"focus\":false}" >/dev/null
    fi
  }
  tab_agent Personal Orchestrator "$repo" working transcript "Observing plan"
  tab_agent Personal Reviewer "$fake/dev/observatory" idle "" "Review queue"
  tab_agent "Acme Labs" Orchestrator "$acme_hq" working "" "Atlas release"
  tab_agent "Acme Labs" Reviewer "$acme_hq" idle "" "Atlas review"
  tab_agent "Star atlas" Orchestrator "$acme" idle "" "Chart tiles"
  tab_agent Client Orchestrator "$client" working "" "Almanac update"
  tab_agent Client Reviewer "$client" blocked "" "Almanac review"
  space "Weather feed" "$fake/dev/weather-station" working "" "Cloud cover" cloud-box
  want_agents=8 want_terminals=9 want_prs=0
  for p in "Personal personal" "Acme\ Labs acme" "Client client"; do
    eval "set -- $p"
    hc label "$(term_of "$1" Orchestrator)" role=orchestrator profile="$2" >/dev/null
    hc label "$(term_of "$1" Reviewer)" role=reviewer profile="$2" >/dev/null
  done
  hc label "$(term_of "Star atlas" Orchestrator)" role=orchestrator profile=acme project=star-atlas >/dev/null
  hc label "$(lead "Weather feed")" profile=acme >/dev/null
  child "$(term_of Personal Orchestrator)" chart-export working
  child "$(term_of Client Orchestrator)" almanac-tables working
else
  shown="Orchestrator"
  space "Orchestrator" "$repo" working transcript "Observing plan" "" "${tasks:+$fake}"
  space "Star chart" "$trees/star-chart" working "" "Chart export"
  space "Moonrise times" "$trees/moonrise-times" done "" "Moonrise table #119"
  space "Sky glossary" "$trees/sky-glossary" idle "" "Glossary terms"
  space "Telescope sync" "$trees/telescope-sync" idle "" "Mount sync"
  space "Reviewer" "$fake/dev/observatory" idle "" "Review queue"
  space "Weather feed" "$fake/dev/weather-station" working "" "Cloud cover" cloud-box
  want_agents=7 want_terminals=10 want_prs=3
  child "$(lead Orchestrator)" chart-export working
  child "$(lead Orchestrator)" moon-table idle
  child "$(lead Reviewer)" review-star-chart idle
  child "$(lead Reviewer)" review-glossary working
fi
orch="$(space_id "$shown")"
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
  herdr-app ls | python3 -c 'import json,sys; sys.exit(0 if sum(1 for s in json.load(sys.stdin)["spaces"] for t in s["tabs"] for x in t["terminals"] if x.get("status")) >= int(sys.argv[1]) else 1)' "$want_agents" &&
  hc ls --json | python3 -c 'import json,sys; sys.exit(0 if sum(1 for x in json.load(sys.stdin)["terminals"] if x.get("status")) >= int(sys.argv[1]) else 1)' "$want_terminals"
}
for _ in $(seq 1 60); do agents && break; sleep 0.5; done
agents || { echo "workspace-shot: not every stand-in agent reported its status in 30 s" >&2; exit 1; }
# Every mode brings the window to the front (System Events, so the terminal needs the Automation
# permission): the Agents sidebar scans (background work, PR links, the Load badge) only while the window
# shows, and the message field takes focus, and so a paste, only in the window in front. Herdr can reload the
# mod, which drops a draft: the shot loop pastes again into the same window. The field grows to hold the
# thumbnails, so clean() redraws the terminal at its new size. Thumbnails sit at fixed points of this
# 1440x880 window.
# Clicking another app while a run waits hides the window again (another window covers it), so the waits
# below that need the sidebar's scan bring it back each 10 s.
front() {
  osascript -e "tell application \"System Events\" to set frontmost of (first process whose unix id is $app_pid) to true" >/dev/null ||
    { echo "workspace-shot: could not bring the window to the front (allow Automation for System Events)" >&2; exit 1; }
}
front
sleep 2
if [ -n "$tasks" ]; then
  # Every stand-in record reported, then one more sidebar scan (every 10 s, while the window shows) so their rows show.
  records() { hc get "$term" --json | python3 -c 'import json,sys; sys.exit(0 if len(json.load(sys.stdin).get("records") or {}) >= 7 else 1)'; }
  for _ in $(seq 1 60); do records && break; sleep 0.5; done
  records || { echo "workspace-shot: the stand-in background work did not report in 30 s" >&2; exit 1; }
  front; sleep 12
fi
# PR links show once the sidebar has asked the stand-in gh about each worktree branch.
asked() { [ "$(sort -u "$DEMO_GH_LOG" 2>/dev/null | grep -c 'pr list --head night-owl/')" -ge "$want_prs" ]; }
for n in $(seq 1 60); do asked && break; [ $((n % 4)) -eq 0 ] && front; sleep 0.5; done
asked || { echo "workspace-shot: the sidebar did not look up the stand-in PRs in 30 s; asked: $(cat "$DEMO_GH_LOG" 2>/dev/null | tr '\n' ';')" >&2; exit 1; }
sleep 2
files_shown() {  # both file chips show their icon and name (an empty field there has a few colours)
  for x in 790 1215; do [ "$("$tool" colours "$1" "$x" 1580 260 60)" -gt 15 ] || return 1; done
}
thumbs() {  # every thumbnail in that frame shows its image (an empty placeholder has a handful of colours)
  [ "$mode" = -files ] && { [ "$("$tool" colours "$1" 576 1560 128 80)" -gt 40 ] && files_shown "$1"; return; }
  for x in 576 760 944; do [ "$("$tool" colours "$1" "$x" 1560 128 80)" -gt 40 ] || return 1; done
}
menu_shown() {  # the skill menu's rows (the popover's grey) sit above the message field in that frame
  python3 -I -c 'import sys; from PIL import Image; i = Image.open(sys.argv[1]).convert("RGB")
sys.exit(0 if all(all(25 < c < 70 for c in i.getpixel((x, 1490))) for x in range(1000, 1400, 20)) else 1)' "$1"
}
paste_all() {
  front   # a paste lands only in the window in front
  herdr-app do dark-night-input.focus >/dev/null 2>&1 || return 0   # mid-reload: the next round pastes
  sleep 0.5
  if [ "$mode" = -files ]; then "$tool" paste "$board" --text "Check tonight's plan against these targets and the nebula shot."
  else "$tool" paste "$board" --text "Which of these shows the Orion Nebula best? Add it to tonight's plan."; fi
  herdr-app do dark-night-input.paste >/dev/null; sleep 1
  if [ "$mode" = -files ]; then
    "$tool" paste "$board" "$root/scripts/demo-images/nebula.png" "$root/scripts/demo-files/observing-plan.md" "$root/scripts/demo-files/targets.csv"
  else
    "$tool" paste "$board" "$root/scripts/demo-images/nebula.png" "$root/scripts/demo-images/moonrise.png" "$root/scripts/demo-images/star-chart.png"
  fi
  herdr-app do dark-night-input.paste >/dev/null; sleep 3
}
[ -n "$images" ] && paste_all
paste_skill() {  # a message ending in a slash and two words, the cursor after them: the skill menu opens
  front   # a paste lands only in the window in front
  herdr-app do dark-night-input.focus >/dev/null 2>&1 || return 0
  sleep 0.5
  "$tool" paste "$board" --text "Before tonight, run /night plan"
  herdr-app do dark-night-input.paste >/dev/null; sleep 2
}
[ -n "$skills" ] && paste_skill
# The window itself, so the image has its title bar: herdr-app shot draws only the app's own frame.
wid="$("$tool" id "$app_pid")" || { echo "workspace-shot: no window for pid $app_pid" >&2; exit 1; }

icons=2000; [ -z "$tasks" ] || icons=1200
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
  # Herdr's frame once every agent row has its Claude icon (217,119,87), then the window's chrome. With
  # --tasks the background rows push the idle agents below the fold: fewer icons show.
  if clean && python3 "$root/scripts/settle.py" frame "$tool" "$home/frame.png" 217,119,87 "$icons" \
    && { [ -z "$images" ] || thumbs "$home/frame.png" || { why="the message field lost its images"; paste_all; false; }; } \
    && { [ -z "$skills" ] || menu_shown "$home/frame.png" || { why="the skill menu closed (the field lost focus)"
      front; herdr-app do dark-night-input.focus >/dev/null 2>&1; false; }; } \
    && screencapture -x -o -l"$wid" "$home/window.png" && clean; then
    # A busy machine can catch the window's chrome mid-redraw: try another frame.
    "$tool" frame "$home/frame.png" "$home/window.png" "$out" 2>"$home/frame.log" && { echo "wrote $out"; exit 0; }
    why="$(cat "$home/frame.log")"
  fi
  sleep 1
done
echo "workspace-shot: no clean frame in 30 s ($why); no image written" >&2
exit 1
