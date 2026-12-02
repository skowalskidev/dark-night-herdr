#!/usr/bin/env bash
# A stand-in coding agent for the workspace preview: reports its status to Herdr (OSC 7501) and shows a
# short, neutral session. Usage: scripts/demo-agent.sh <working|idle|done> [transcript]
# With transcript it draws nothing until a key arrives (workspace.sh sends one once the pane's size has
# settled), then draws at the terminal's current width and again on every resize, like a real agent.
cd "$HOME"   # the pane header shows "~", nothing private
state="${1:-idle}"; e=$'\e'; r="$e[0m"; d="$e[90m"
printf '%s]7501;state=%s:app=claude-code\a' "$e" "$state"
[ "${2:-}" = transcript ] || exec sleep 3600

draw() {
  local cols rule
  cols="$(tput cols)"; rule="$(printf "%${cols}s" '' | sed 's/ /─/g')"
  printf '%s[H%s[2J%s[3J' "$e" "$e" "$e"
  printf '\n%s>%s Plan tonight'"'"'s observing session and check the star chart build\n\n' "$e[38;5;245m" "$r"
  printf '%s●%s I'"'"'ll check the chart build first, then draft the plan.\n\n' "$e[37m" "$r"
  printf '%s●%s %sBash%s(npm test -- star-chart)\n' "$e[32m" "$r" "$e[1m" "$r"
  printf '  %s⎿%s  %s✓%s 24 passed  %s!%s 1 skipped %s(2.1s)%s\n\n' "$d" "$r" "$e[32m" "$r" "$e[33m" "$r" "$d" "$r"
  printf '%s●%s %sRead%s(src/sky.ts)\n' "$e[32m" "$r" "$e[1m" "$r"
  printf '  %s⎿%s  Read 48 lines\n\n' "$d" "$r"
  printf '%s●%s Tonight'"'"'s plan:\n' "$e[37m" "$r"
  printf '  1. %sMoonrise%s at 23:40, so start with deep-sky targets before it.\n' "$e[36m" "$r"
  printf '  2. Orion Nebula and the Pleiades while the sky is darkest.\n'
  printf '  3. Jupiter after midnight, %smagnitude -2.4%s.\n\n' "$e[33m" "$r"
  printf '  Handed the chart export to %sStar chart%s; it reports back when done.\n\n' "$e[35m" "$r"
  printf '%s✻ Waiting for Star chart…%s %s(esc to interrupt)%s\n\n' "$e[38;5;216m" "$r" "$d" "$r"
  printf '%s%s%s\n%s>%s \n%s%s%s' "$d" "$rule" "$r" "$e[38;5;245m" "$r" "$d" "$rule" "$r"
  printf '%s[A\r%s[2C' "$e" "$e"   # the cursor in the input box, after "> "
}
stty -echo
read -r _
trap draw WINCH
draw
while :; do sleep 3600 & wait $!; done
