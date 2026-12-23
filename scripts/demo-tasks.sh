#!/usr/bin/env bash
# Stand-in background work for preview-tasks.png (scripts/workspace.sh --all). demo-agent.sh, the stand-in
# `claude`, starts it as its child in a process group of its own and writes the session file. It reports two
# subagents and five shells (OSC 7501 records) and seeds the files the sidebar reads for each phase, under the
# stand-in home or this run's own folder in /private/tmp/claude-<uid> (workspace.sh removes both):
#   transcripts and output files, timed    working ones fresh and held open, finished ones 20 and 25 min old
#   a held output file 45 min old          a stale shell; its holder is in this group, so Stop shows
#   ~/.local/state/herdr/waits/<pid>.json  a wait beacon, so one shell shows as queued with its reason
# It also spins one core as `tile-render` so the busy-process row shows. macOS bash 3.2.
# With `remote` (the worker on the stand-in machine) it reports one subagent with its transcript and stops there.
# Usage: demo-tasks.sh <bash linked as tile-render> [remote]
set -euo pipefail
e=$'\e'
record() { printf '%s]7501;id=%s:state=%s:title=%s\a' "$e" "$1" "$2" "$(printf %s "$3" | base64)"; }
session="demo-session" cwd="$PWD"
project="$(printf %s "$cwd" | sed 's/[^A-Za-z0-9]/-/g')"   # Claude Code's folder name for a project
transcripts="$HOME/.claude/projects/$project/$session/subagents"
outputs="/private/tmp/claude-$(id -u)/$project/$session/tasks"
waits="$HOME/.local/state/herdr/waits"
if [ "${2:-}" = remote ]; then
  mkdir -p "$transcripts" && : > "$transcripts/agent-a3atlas.jsonl"
  record a3atlas working "Stitch sky tiles"
  rm -f "$HOME/.demo-pids/$$"   # nothing left to stop
  exit 0
fi
mkdir -p "$transcripts" "$outputs" "$waits"
ago() { touch -t "$(date -v-"$2"M +%Y%m%d%H%M.%S)" "$1"; }   # last changed (and born) minutes ago
pids="" held=""
hold() {  # hold <output file>: a process keeps it open, as a running shell task does
  ( exec 3>>"$1"; exec sleep 300 ) </dev/null >/dev/null 2>&1 &
  held=$! pids="$pids $!"
}
"$1" -c 'end=$((SECONDS + 300)); while [ "$SECONDS" -lt "$end" ]; do :; done' </dev/null &
render=$! pids="$!"
trap 'kill $pids 2>/dev/null; rm -f "$HOME/.demo-pids/$$"' EXIT HUP TERM

for a in a1sky a2plan; do : > "$transcripts/agent-$a.jsonl"; done
for b in b1tiles b2merge b3mount b4tests b5moon; do : > "$outputs/$b.output"; done
hold "$outputs/b1tiles.output"
hold "$outputs/b2merge.output"; ago "$outputs/b2merge.output" 45
hold "$outputs/b3mount.output"
now="$(date +%s)"
printf '{"pid":%s,"beat":%s,"every":3600,"what":"mount sync","reason":"waits for the mount lease","since":%s}\n' \
  "$held" "$now" "$((now - 240))" > "$waits/$held.json"
ago "$outputs/b4tests.output" 20; ago "$outputs/b5moon.output" 25

record a1sky working "Check the eastern tiles"
record a2plan working "Draft tonight's plan"
record b1tiles working "Render star tiles"
record b2merge working "Merge the chart branch"
record b3mount working "Sync the telescope mount"
record b4tests idle "Chart tests"
record b5moon idle "Moon table export"
wait "$render"
