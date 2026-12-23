#!/usr/bin/env bash
# workspace.sh --all: retake the three workspace previews from one throwaway Herdr window, then print
# scripts/preview-diff.py's table against the committed ones (`same`, `new`, `removed`, or
# `changed <x,y,w,h> <percent>` with a crop of each changed box in the folder it names).
#   preview.png              Team and Spaces in three profiles, PR links on agent rows, a remote space, and a
#                            folded profile counting the agent that waits on you (the layout's screenshot,
#                            shown on herdr.dev/layouts)
#   preview-tasks.png        the Orchestrator's background subagents, shells and busy process beside the Load
#                            badge, a worker on the stand-in machine with its own background row, and the
#                            message field's skill menu for two words in any order
#   preview-attachments.png  two pasted images as thumbnails and two pasted files as chips
# One window, seeded once; each shot only changes what it shows (the stand-in background work starts after
# the first shot with the leads' hc-run children and the worker on the stand-in machine, the message is pasted in
# two steps). The window has its own folder and hc session (none of your spaces exist in it) and gets the look
# from this repo through scripts/install.sh, so each run is also a fresh-install test. Stubs stand in for everything, never your data: a stand-in home with neutral repos and
# worktrees, stand-in agents (scripts/demo-agent.sh, run as `claude` so they get the Claude icon), a stand-in
# `gh` (scripts/demo-gh.sh, open and merged PRs), a stand-in remote machine reached with `sh -c`, and the
# profile commands (scripts/demo-profile.sh, scripts/demo-profile-edit.sh, which renames Acme to Acme Labs).
# The layout is Herdr's: a space is a place and its agents are tabs. The owner's Orchestrator is a tab in his
# profile space (at the home folder), each Reviewer a tab in the space of the repo it reviews, a client's
# Orchestrator a tab in that client's profile space: one Orchestrator per profile. Acme is mid-handover: its
# Orchestrator is a Codex agent carrying the labels, and the old Claude one still runs, unlabelled, in a tab named
# Orchestrator, so Team shows one Acme Orchestrator (Codex) and the old one as an ordinary row. Role agents carry
# role= and profile= labels; Client starts folded with its Reviewer waiting.
# The stand-in home (repos, worktrees, skills, the compiled helpers) is kept in /tmp/dns/<key>,
# the key a hash of the seed scripts, and reused while they are unchanged; what a run writes there is removed
# at its end.
# Each image is Herdr's own frame (herdr-app shot) inside the window's macOS chrome from screencapture
# (scripts/window.swift frame), taken only once the Orchestrator's terminal has its pane's size and has drawn
# at it, the machine is connected and nothing floats over it.
# The window opens behind yours and never comes to the front (`open -g`): the message field is filled by a
# command, not a keypress, the sidebar scans while covered (a `scan.covered` key in its store), App Nap is off
# for that process alone (NSAppSleepDisabled in its own preferences) and each image is drawn by Herdr itself. The run counts how often Herdr was the app in front (it must stay 0).
# Needs Herdr (herdr-app) on macOS, swiftc (Xcode command line tools), Pillow, and screen recording allowed
# for the terminal running it.
# Usage: scripts/workspace.sh --all
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
[ "${1:-}" = --all ] || { echo "usage: scripts/workspace.sh --all" >&2; exit 2; }
# A locked screen hides every window: the sidebar stops scanning (no PR links, background work or Load) and
# screencapture cannot read the window, so the run would only time out.
if ioreg -n Root -d1 -a 2>/dev/null | grep -A1 CGSSessionScreenIsLocked | grep -q '<true/>'; then
  echo "workspace: this Mac's screen is locked; unlock it and run again" >&2; exit 1
fi
started=$SECONDS
keep="$(mktemp -d "${TMPDIR:-/tmp}/dark-night-previews.XXXXXX")"
python3 -I "$root/scripts/preview-diff.py" save "$keep"

agent="$root/scripts/demo-agent.sh"
home="$(mktemp -d /tmp/dnw.XXXX)"   # short: the window's socket path must fit SUN_LEN
real_home="$HOME"
# The cached stand-in home, resolved so Herdr shortens paths under it to ~.
key="$(cat "$root/scripts/workspace.sh" "$root/scripts/window.swift" "$root"/scripts/demo-*.sh | shasum | cut -c1-8)"
seeds="$(cd -P /tmp && pwd)/dns"   # short: hc keeps its socket under the stand-in home
seed="$seeds/$key"
fake="$seed/h"
export HERDR_APP_HOME="$home" HC_SESSION="dnw$$" HOME="$fake" PATH="$fake/bin:$PATH"
unset HC_TERMINAL_ID HC_TERMINAL_SOCKET HC_SCOPE HC_SOCKET   # run from a Herdr pane, hc still talks only to this run
remote="dnwr$$" app_pid="" board="dnw-paste-$$"
repo="$fake/dev/night-owl" trees="$fake/.herdr/worktrees/night-owl"
acme_hq="$fake/work/acme" acme="$fake/work/acme/star-atlas" client_hq="$fake/work/client" client="$fake/work/client/sky-almanac"
tool="$seed/window"   # scripts/window.swift: window id, icon count, colours, paste, chrome
# What a run writes in the stand-in home: removed before and after, so the cache stays as seeded.
scrub() { rm -rf "$fake/.claude/projects" "$fake/.claude/sessions" "$fake/.local/state/herdr" "$fake/.demo-profile-renames" "$fake/.start-tasks" "$fake/.demo-pids"; }
outputs="/private/tmp/claude-$(id -u)/$(printf %s "$fake" | sed 's/[^A-Za-z0-9]/-/g')"   # the stand-in shells' output files
export DEMO_GH_LOG="$home/gh.log"
# The stand-in background work runs in process groups of its own (as Claude Code's shells do), so ending the
# window's session leaves it running. Each one is named by its id in .demo-pids: stop its group.
stop_stand_ins() {
  local f
  for f in "$fake"/.demo-pids/*; do
    [ -e "$f" ] || continue
    kill -- "-${f##*/}" 2>/dev/null || kill "${f##*/}" 2>/dev/null || true   # not yet its own group: the process
  done
}
cleanup() {
  stop_stand_ins
  [ -x "$tool" ] && "$tool" paste "$board" --text "" 2>/dev/null || true
  hc machine rm cloud-box >/dev/null 2>&1 || true
  HC_SESSION="$remote" hc server stop >/dev/null 2>&1 || true
  [ -n "$app_pid" ] && kill "$app_pid" 2>/dev/null || true
  hc server stop >/dev/null 2>&1 || true
  [ -d "$fake" ] && scrub
  rm -rf "$home" "$outputs"
}
trap cleanup EXIT
trap 'exit 143' TERM INT HUP   # a stopped run still cleans up

# The seed, built once per key: older keys are dropped.
git_() { git -c user.name=demo -c user.email=demo@example.com "$@"; }
if [ ! -f "$seed/ready" ]; then
  rm -rf "$seeds" && mkdir -p "$fake/bin"
  swiftc -O -o "$tool" "$root/scripts/window.swift" 2>"$seed/swiftc.log" || { echo "workspace: scripts/window.swift did not compile:" >&2; cat "$seed/swiftc.log" >&2; exit 1; }
  ln -s /bin/bash "$fake/bin/claude"        # stand-ins run as `claude`: Herdr's Claude icon
  ln -s /bin/bash "$fake/bin/codex"         # and Acme's successor Orchestrator as `codex`
  ln -s /bin/bash "$fake/bin/tile-render"   # the busy process's name
  ln -s "$root/scripts/demo-gh.sh" "$fake/bin/gh"   # PR links from canned answers, never GitHub
  skill() { mkdir -p "$fake/.claude/skills/$1" && printf -- '---\nname: %s\ndescription: %s\n---\n' "$1" "$2" > "$fake/.claude/skills/$1/SKILL.md"; }
  skill plan-observing-night "Plan a night's targets around moonrise and the weather"
  skill night-sky-plan-review "Review an observing plan before the session"
  skill star-chart-export "Export the star chart tiles"
  # Neutral repos: night-owl with two worktrees, weather-station on the stand-in machine, one each for Acme's
  # project and the client.
  for r in "$repo" "$fake/dev/weather-station" "$acme" "$client"; do mkdir -p "$r" && git_ -C "$r" init -q -b main && git_ -C "$r" commit -q --allow-empty -m init; done
  for b in star-chart sky-glossary; do git_ -C "$repo" worktree add -q "$trees/$b" -b "night-owl/$b"; done
  touch "$seed/ready"
fi
scrub
mkdir -p "$fake/.claude/sessions"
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

# settings.json: the stand-in profile commands, given each folder as $1 and a header's Rename as $1 $2.
python3 -c 'import json,sys; print(json.dumps({"profile_command": "/bin/sh " + sys.argv[1] + " {folder}", "profile_edit_command": "/bin/sh " + sys.argv[2] + " " + sys.argv[3]}))' \
  "'$root/scripts/demo-profile.sh'" "'$root/scripts/demo-profile-edit.sh'" '"$1" "$2"' > "$home/settings.json"
bash "$root/scripts/demo-profile-edit.sh" acme "Acme Labs"
# Client starts folded in Spaces and Team, so its header counts the agent waiting on you; the Agents sidebar
# scans though the window is covered.
for m in dark-night-spaces:profiles.folded dark-night-agents:team.profiles.folded; do
  mkdir -p "$home/data/${m%%:*}" && python3 -c 'import json,sys; d = {sys.argv[1]: json.dumps(["client"])}
if sys.argv[2] == "dark-night-agents": d["scan.covered"] = "true"
print(json.dumps(d))' "${m#*:}" "${m%%:*}" > "$home/data/${m%%:*}/store.json"
done
[ -d "$real_home/.config/herdr-app/icons" ] && cp -R "$real_home/.config/herdr-app/icons" "$home/"   # agent icons Herdr caches
cd "$fake"   # everything starts from the stand-in home, never where this script was run from
printf '{"frame.welcomed":"finished","layout":"dark-night","workspace.panels":[]}\n' > "$home/shared.json"   # no Files/Changes buttons, as the author runs it
printf '{"last_run":"%s","presented":[]}\n' "$(herdr-app --version | awk '{print $NF}')" > "$home/update-notes.json"
printf '{"state":"windowed","bounds":[60.0,60.0,1440.0,880.0]}\n' > "$home/window.json"

# The stand-in machine first, so the window starts with it connected.
hc machine add --via 'sh -c' --name cloud-box --session "$remote" >/dev/null
connected() { hc machine ls --json | python3 -c 'import json,sys; sys.exit(0 if all(m.get("state") == "connected" for m in json.load(sys.stdin)["machines"]) else 1)'; }
for _ in $(seq 1 60); do connected && break; sleep 0.5; done
connected || { echo "workspace: the stand-in machine did not connect" >&2; exit 1; }
# The window opens in the background (open -g) and stays there: never in front of what you are looking at.
bundle="$(python3 -c 'import os,sys; print(os.path.realpath(sys.argv[1]).rsplit("/Contents/", 1)[0])' "$(command -v herdr-app)")"
herdrs() { lsappinfo list | awk '/"Herdr" ASN/ { h = 1 } h && match($0, /pid = [0-9]+/) { print substr($0, RSTART + 6, RLENGTH - 6); h = 0 }' | sort; }
# A covered app in the background is napped (App Nap) and its sidebar's timers stall: switch that off for this
# process alone, in preferences of its own (CFFIXED_USER_HOME), never in your Herdr's.
defaults write "$fake/Library/Preferences/$(defaults read "$bundle/Contents/Info" CFBundleIdentifier)" NSAppSleepDisabled -bool YES
before="$(herdrs)"
open -g -n -a "$bundle" --stdout "$home/app.log" --stderr "$home/app.log" --env CFFIXED_USER_HOME="$fake" \
  --env HERDR_APP_HOME="$home" --env HC_SESSION="$HC_SESSION" --env HOME="$fake" --env PATH="$PATH" \
  --env HERDR_CLIPBOARD="$HERDR_CLIPBOARD" --env DEMO_GH_LOG="$DEMO_GH_LOG"
for _ in $(seq 1 20); do app_pid="$(comm -13 <(echo "$before") <(herdrs) | head -1)"; [ -n "$app_pid" ] && break; sleep 0.5; done
[ -n "$app_pid" ] || { echo "workspace: the window did not start (see $home/app.log)" >&2; exit 1; }
# Every 2 s, which app is in front (read only): the run reports how often that was this window.
( while kill -0 "$app_pid" 2>/dev/null; do
    lsappinfo info "$(lsappinfo front)" | grep -o 'pid = [0-9]*' | head -1 | awk '{print $3}' >> "$home/front.log"; sleep 2
  done ) &
for _ in $(seq 1 60); do herdr-app status >/dev/null 2>&1 && break; sleep 0.5; done
herdr-app status >/dev/null 2>&1 || { echo "workspace: the window did not start (see $home/app.log)" >&2; exit 1; }
bash "$root/scripts/install.sh" >"$home/install.log" 2>&1 || true   # the look, from this repo only
bash "$root/scripts/install.sh" --check >"$home/check.log" 2>&1 || { echo "workspace: install.sh left the look incomplete:" >&2; cat "$home/install.log" "$home/check.log" >&2; exit 1; }

claude="$fake/bin/claude"
space_id() { herdr-app ls | python3 -c 'import json,sys; print(next(s["id"] for s in json.load(sys.stdin)["spaces"] if s["name"] == sys.argv[1]))' "$1"; }
term_of() {  # term_of <space> [tab]: a terminal by space and tab name (no tab: the space's first)
  herdr-app ls | python3 -c 'import json,sys
want, tab = sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None
s = next(s for s in json.load(sys.stdin)["spaces"] if s["name"] == want)
t = next(t for t in s["tabs"] if t.get("name") == tab) if tab else s["tabs"][0]
print(t["terminals"][0]["terminal"])' "$@"
}
# stand_in <space> <tab|""> <folder> <status> <transcript|""> <title> [tasks home] [machine] [program]: a
# stand-in agent (run as `claude`, or the program named), in a new space or as a tab of an existing one.
stand_in() {
  local argv="[\"${9:-$claude}\",\"$agent\",\"$4\",\"$5\",\"$6\"${7:+,\"$7\"}]" id
  if id="$(space_id "$1" 2>/dev/null)"; then
    herdr-app do tab.new "{\"space\":\"$id\"${2:+,\"name\":\"$2\"},\"folder\":\"$3\",\"argv\":$argv,\"focus\":false}" >/dev/null
  else
    herdr-app do space.new "{\"name\":\"$1\"${2:+,\"tab\":\"$2\"},\"folder\":\"$3\",\"argv\":$argv,\"focus\":false${8:+,\"machine\":\"$8\"}}" >/dev/null
  fi
}
role() { hc label "$(term_of "$1" "$2")" role="$3" profile="$4" >/dev/null; }   # role <space> <tab> <role> <profile>
child() { hc run --bg --parent "$1" --name "$2" --cwd "$repo" "$claude" "$agent" "$3" >/dev/null; }   # child <lead terminal> <name> <status>
stand_in Personal Orchestrator "$fake" working transcript "Observing plan" "$fake"
stand_in "Night owl" Reviewer "$repo" idle "" "Review queue"
stand_in "Star chart" "" "$trees/star-chart" working "" "Chart export"
stand_in "Sky glossary" "" "$trees/sky-glossary" working "" "Glossary terms"
stand_in "Acme Labs" Codex "$acme_hq" working "" "Atlas release" "" "" "$fake/bin/codex"   # the successor
stand_in "Acme Labs" Orchestrator "$acme_hq" working "" "Chart tiles"   # the old one, unlabelled
herdr-app do space.new "{\"name\":\"Star atlas\",\"folder\":\"$acme\",\"focus\":false}" >/dev/null   # a place: a shell
herdr-app do space.new "{\"name\":\"Weather feed\",\"folder\":\"$fake/dev/weather-station\",\"machine\":\"cloud-box\",\"focus\":false}" >/dev/null   # a shell on the stand-in machine
stand_in Client Orchestrator "$client_hq" working "" "Almanac update"
stand_in "Sky almanac" Reviewer "$client" blocked "" "Almanac review"
want_agents=8 want_terminals=8 want_prs=2   # 8 agents in tabs; the 2 PR lookups are the worktree agents' rows
role Personal Orchestrator orchestrator personal
role "Night owl" Reviewer reviewer personal
role "Acme Labs" Codex orchestrator acme
role Client Orchestrator orchestrator client
role "Sky almanac" Reviewer reviewer client
hc label "$(term_of "Weather feed")" profile=acme >/dev/null   # the remote space: found by its label alone

orch="$(space_id Personal)"
herdr-app do space.select "{\"id\":\"$orch\"}" >/dev/null
term="$(term_of Personal Orchestrator)"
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
agents || { echo "workspace: not every stand-in agent reported its status in 30 s" >&2; exit 1; }
# PR links show once the sidebar has asked the stand-in gh about each worktree branch.
asked() { [ "$(sort -u "$DEMO_GH_LOG" 2>/dev/null | grep -c 'pr list --head night-owl/')" -ge "$want_prs" ]; }
for _ in $(seq 1 60); do asked && break; sleep 0.5; done
asked || { echo "workspace: the sidebar did not look up the stand-in PRs in 30 s; asked: $(cat "$DEMO_GH_LOG" 2>/dev/null | tr '\n' ';')" >&2; exit 1; }
sleep 2

# The window itself, so the image has its title bar: herdr-app shot draws only the app's own frame.
wid="$("$tool" id "$app_pid")" || { echo "workspace: no window for pid $app_pid" >&2; exit 1; }
why=""
clean() {
  connected || { why="the stand-in machine is not connected"; return 1; }
  now="$(python3 "$root/scripts/settle.py" size "$term")"
  # The message field grows with what it holds and takes the pane's bottom rows: redraw at the new size.
  [ "$now" = "$size" ] || { why="the Orchestrator's terminal changed from $size to $now"; size="$now"
    hc keys "$term" enter >/dev/null; python3 "$root/scripts/settle.py" screen "$term" "$size" || true; return 1; }
  herdr-app status | python3 -c 'import json,sys; d=json.load(sys.stdin); sys.exit(0 if d.get("space") == sys.argv[1] and not d.get("overlays") else 1)' "$orch" \
    || { why="another space or an overlay was showing: $(herdr-app status | tr -d '\n')"; return 1; }
}
# shoot <image> <icon pixels> <check>: Herdr's frame once the agent rows' Claude icons (217,119,87) have
# settled and <check> passes on it, inside the window's chrome; 30 tries.
shoot() {
  local out="$root/$1"
  for _ in $(seq 1 30); do
    if clean && python3 "$root/scripts/settle.py" frame "$tool" "$home/frame.png" 217,119,87 "$2" \
      && "$3" "$home/frame.png" && screencapture -x -o -l"$wid" "$home/window.png" && clean; then
      # A busy machine can catch the window's chrome mid-redraw: try another frame.
      "$tool" frame "$home/frame.png" "$home/window.png" "$out" 2>"$home/frame.log" && { echo "wrote $out"; return 0; }
      why="$(cat "$home/frame.log")"
    fi
    sleep 1
  done
  echo "workspace: no clean frame for $1 in 30 s ($why); no image written" >&2
  exit 1
}
paste() {  # paste <text> [files...]: into the message field at its caret, from this run's pasteboard, by the
  # input mod's import command (no focus or keypress). It drops a paste that arrives while the last one is
  # still being read: leave it time.
  [ -z "$1" ] || { "$tool" paste "$board" --text "$1"; herdr-app do dark-night-input.import >/dev/null; sleep 2; }
  shift
  [ $# -eq 0 ] || { "$tool" paste "$board" "$@"; herdr-app do dark-night-input.import >/dev/null; sleep 3; }
}
nothing() { :; }
shoot preview.png 1500 nothing

# The leads' hc-run children and their background work start now, so the first shot's Agents panel has room
# for the worktree agents' PR links. The Orchestrator's stand-in runs scripts/demo-tasks.sh.
child "$term" chart-export working
child "$(term_of Client Orchestrator)" almanac-tables working
# And one on the stand-in machine (`sh -c` on this computer), with its own background row. hc takes a parent on
# another machine only from the calling terminal, so name the Orchestrator's as that.
far="$(HC_TERMINAL_ID="$term" hc run --bg --json --on cloud-box --name atlas-tiles --cwd "$fake/dev/weather-station" \
  "$claude" "$agent" working "" "" "$fake" remote | python3 -c 'import json,sys; print(json.load(sys.stdin)["address"])')"
# Every record reported, then one more sidebar scan (every 10 s) so their rows show.
touch "$fake/.start-tasks"
reported() { hc get "$1" --json | python3 -c 'import json,sys; sys.exit(0 if len(json.load(sys.stdin).get("records") or {}) >= int(sys.argv[1]) else 1)' "$2"; }
records() { reported "$term" 7 && reported "$far" 1; }
for _ in $(seq 1 60); do records && break; sleep 0.5; done
records || { echo "workspace: the stand-in background work did not report in 30 s" >&2; exit 1; }
sleep 12
# A message ending in a slash and two words, the caret after them: the skill menu opens.
skill_text="Before tonight, run /night plan"
paste "$skill_text"
menu() {  # the skill menu's rows (the popover's grey) sit above the message field in that frame
  python3 -I -c 'import sys; from PIL import Image; i = Image.open(sys.argv[1]).convert("RGB")
sys.exit(0 if all(all(25 < c < 70 for c in i.getpixel((x, 1490))) for x in range(1000, 1400, 20)) else 1)' "$1" && return 0
  why="the skill menu is not open"; return 1
}
shoot preview-tasks.png 1200 menu

# Attachments: the message goes on (more than five words after the slash close the menu), then two images
# and two other files, so the field shows two thumbnails and two chips.
rest=" and check it against these targets and the nebula shot."
files=("$root/scripts/demo-images/nebula.png" "$root/scripts/demo-images/moonrise.png" "$root/scripts/demo-files/observing-plan.md" "$root/scripts/demo-files/targets.csv")
paste "$rest" "${files[@]}"
held() {  # on a row under the text: both chips' grey fill and both thumbnails' pictures (the empty field is black)
  local got
  got="$(python3 -I -c 'import sys; from PIL import Image; i = Image.open(sys.argv[1]).convert("RGB")
grey = lambda xs: all(all(15 < c < 80 for c in i.getpixel((x, 1660))) for x in xs)
lit = lambda x0: sum(max(i.getpixel((x, 1660))) for x in range(x0, x0 + 108, 4)) / 27 > 12
print(("files" if grey(range(960, 1300, 20)) and grey(range(1385, 1720, 20)) else "") + " " + ("images" if lit(586) and lit(770) else ""))' "$1")"
  case "$got" in
    "files images") return 0 ;;
    " ") why="the message field holds no attachments: pasting them again"; paste "" "${files[@]}" ;;
    *) why="the message field holds only some attachments ($got)" ;;
  esac
  return 1
}
shoot preview-attachments.png 1200 held

checks="$(grep -c . "$home/front.log" 2>/dev/null || true)" infront="$(grep -cx "$app_pid" "$home/front.log" 2>/dev/null || true)"
echo "workspace: --all took $((SECONDS - started)) s; Herdr in front ${infront:-0} of ${checks:-0} checks"
[ "${infront:-0}" -eq 0 ] || { echo "workspace: the throwaway window came to the front" >&2; exit 1; }
echo "previews against the committed ones (crops of changed boxes in $keep):"
python3 -I "$root/scripts/preview-diff.py" compare "$keep"
