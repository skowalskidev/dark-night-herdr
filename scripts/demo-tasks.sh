#!/usr/bin/env bash
# Stand-in background work for preview-tasks.png (scripts/workspace.sh --tasks). demo-agent.sh starts it as
# `claude`, so the Agents sidebar reads it as that agent's Claude Code. It reports two subagents and three
# shells as working and two shells as finished (OSC 7501 records), and spins one core as `tile-render`
# so the busy-process row shows. It writes no files: queued, stale and Stop come from Claude Code's own
# session and task files under the real home, which a preview never touches.
# Usage: demo-tasks.sh <bash linked as tile-render>
set -euo pipefail
e=$'\e'
record() { printf '%s]7501;id=%s:state=%s:title=%s\a' "$e" "$1" "$2" "$(printf %s "$3" | base64)"; }
"$1" -c 'end=$((SECONDS + 300)); while [ "$SECONDS" -lt "$end" ]; do :; done' </dev/null &
render=$!
trap 'kill "$render" 2>/dev/null' EXIT HUP TERM
record a1sky working "Check the eastern tiles"
record a2plan working "Draft tonight's plan"
record b1tiles working "Render star tiles"
record b2merge working "Merge the chart branch"
record b3mount working "Sync the telescope mount"
record b4tests idle "Chart tests"
record b5moon idle "Moon table export"
wait "$render"
