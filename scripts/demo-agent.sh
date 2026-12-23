#!/usr/bin/env bash
# A stand-in coding agent for the workspace preview: reports its status to Herdr (OSC 7501) and shows a
# short, neutral session. Usage: scripts/demo-agent.sh <working|idle|done|blocked> [transcript] [title] [tasks home] [work]
# Run it as `claude` (workspace.sh links that name to bash) so Herdr shows the Claude icon, or as `codex` for
# the Codex icon; the title is what an agent names its tab. With a tasks home it writes its Claude Code session file
# (~/.claude/sessions/<its pid>.json: this process is the `claude` the Agents sidebar finds under the pane's
# shell) and starts scripts/demo-tasks.sh as its child, in a process group of its own as Claude Code starts
# its shells, so the sidebar can offer Stop for that child's stale shell. [work] goes to demo-tasks.sh.
# That child outlives the pane, so it names itself in <tasks home>/.demo-pids for workspace.sh to stop.
# With transcript it draws nothing until a key arrives (workspace.sh sends one once the pane's size has
# settled), then draws at the terminal's current width and again on every resize, like a real agent.
state="${1:-idle}"; e=$'\e'; r="$e[0m"; d="$e[90m"
# The agent it reports is the name it runs as: `codex` reports Codex, anything else Claude Code.
case "$(basename "$(ps -o comm= -p $$)")" in codex) app=codex ;; *) app=claude-code ;; esac
printf '%s]7501;state=%s:app=%s\a' "$e" "$state" "$app"
[ -n "${3:-}" ] && printf '%s]0;%s\a' "$e" "$3"
if [ -n "${4:-}" ]; then
  # The session file at once, as Claude Code writes it at start (the sidebar reads it once per process); the
  # work waits for <tasks home>/.start-tasks (workspace.sh makes it after its first shot).
  mkdir -p "$HOME/.claude/sessions" "$4/.demo-pids"
  printf '{"sessionId":"demo-session","cwd":"%s"}\n' "$PWD" > "$HOME/.claude/sessions/$$.json"
  # The waiting process is plain bash, so the sidebar still finds this one as the only `claude`.
  /bin/bash -c ': > "$1/.demo-pids/$$" || exit
while [ ! -e "$1/.start-tasks" ]; do [ -d "$1/.demo-pids" ] || exit 0; sleep 0.5; done
exec perl -e "setpgrp(0, 0); exec @ARGV" /bin/bash "$2" "$1/bin/tile-render" "$3"' start-tasks "$4" "$(dirname "$0")/demo-tasks.sh" "${5:-}" &
fi
[ "${2:-}" = transcript ] || exec sleep 3600

draw() {  # the session's last screenful, its input box on the bottom rows, as an agent with history shows it
  local cols rows rule g="$e[38;5;245m"
  cols="$(tput cols)"; rows="$(tput lines)"; rule="$(printf "%${cols}s" '' | sed 's/ /─/g')"
  local lines=(
    "${g}❯${r} Is the chart build still failing on the eastern horizon tiles?"
    ""
    "${e}[32m•${r} ${e}[1mBash${r}(npm run build:tiles)"
    "  ${d}⎿${r}  Built 64 tiles in 3.8s"
    ""
    "${e}[37m•${r} Fixed. The eastern tiles wrapped past 360°; they now wrap at the seam, and the build is clean."
    ""
    "${g}❯${r} Good. Add Saturn's rings to the planet notes too"
    ""
    "${e}[32m•${r} ${e}[1mUpdate${r}(notes/planets.md)"
    "  ${d}⎿${r}  Updated notes/planets.md with 6 additions"
    ""
    "${g}❯${r} Which targets are up tonight from the backyard?"
    ""
    "${e}[37m•${r} ${e}[1mRead${r}(data/targets.csv)"
    "  ${d}⎿${r}  Read 112 lines"
    ""
    "${e}[37m•${r} Five targets clear the roofline after 21:00: the Orion Nebula, the Pleiades, Jupiter,"
    "  the Andromeda Galaxy and the Double Cluster. Andromeda sets first, so it goes early."
    ""
    "${g}❯${r} Plan tonight's observing session and check the star chart build"
    ""
    "${e}[37m•${r} I'll check the chart build first, then draft the plan."
    ""
    "${e}[32m•${r} ${e}[1mBash${r}(npm test -- star-chart)"
    "  ${d}⎿${r}  ${e}[32m✓${r} 24 passed  ${e}[33m!${r} 1 skipped ${d}(2.1s)${r}"
    ""
    "${e}[32m•${r} ${e}[1mRead${r}(src/sky.ts)"
    "  ${d}⎿${r}  Read 48 lines"
    ""
    "${e}[37m•${r} Tonight's plan:"
    "  1. ${e}[36mMoonrise${r} at 23:40, so start with deep-sky targets before it."
    "  2. Orion Nebula and the Pleiades while the sky is darkest."
    "  3. Jupiter after midnight, ${e}[33mmagnitude -2.4${r}."
    ""
    "  Handed the chart export to ${e}[35mStar chart${r}; it reports back when done."
    ""
    "${e}[38;5;216m✻ Waiting for Star chart…${r} ${d}(esc to interrupt)${r}"
    ""
    "${d}$rule${r}"
    "❯ "
    "${d}$rule${r}"
    "  ${e}[33m⏵⏵ auto mode on${r} ${e}[36m· 1 shell${r}"
  )
  local n=${#lines[@]} first=0 i
  (( n > rows )) && first=$(( n - rows ))
  printf '%s[H%s[2J%s[3J' "$e" "$e" "$e"
  printf '%s[%d;1H' "$e" $(( rows - (n - first) + 1 ))
  for (( i = first; i < n; i++ )); do printf '%s' "${lines[i]}"; (( i < n - 1 )) && printf '\n'; done
  printf '%s[2A\r%s[2C' "$e" "$e"   # the cursor in the input box, after "❯ "
}
stty -echo
read -r _
trap draw WINCH
draw
while :; do sleep 3600 & wait $!; done
