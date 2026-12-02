#!/usr/bin/env bash
# What the preview terminal shows: the 16 colours, then a short session that uses them.
# It draws nothing until a key arrives (screenshot.sh sends one once the pane's size has settled), then
# draws again on every resize.
e=$'\e'; r="$e[0m"
draw() {
printf '%s[H%s[2J%s[3J' "$e" "$e" "$e"
printf '\n  '; for i in 0 1 2 3 4 5 6 7; do printf '%s[4%dm      %s' "$e" "$i" "$r"; done
printf '\n  '; for i in 0 1 2 3 4 5 6 7; do printf '%s[10%dm      %s' "$e" "$i" "$r"; done
printf '\n\n'
printf '%s[32m~/dev/night-owl%s on %s[35m main%s %s[33m+2 ~1%s\n' "$e" "$r" "$e" "$r" "$e" "$r"
printf '%s[34m❯%s git log --oneline -3\n' "$e" "$r"
printf '%s[33ma1c9e02%s %s[36m(HEAD -> main)%s feat: add star chart\n' "$e" "$r" "$e" "$r"
printf '%s[33m7f3b21d%s fix: moonrise time zones\n' "$e" "$r"
printf '%s[33m42de8aa%s docs: night sky glossary\n\n' "$e" "$r"
printf '%s[34m❯%s git diff --stat\n' "$e" "$r"
printf ' src/sky.ts | 12 %s[32m++++++++%s%s[31m----%s\n\n' "$e" "$r" "$e" "$r"
printf '%s[34m❯%s cat src/sky.ts\n' "$e" "$r"
printf '%s[35mexport function%s %s[34mvisibleStars%s(sky: %s[36mSky%s, hour: %s[36mnumber%s) {\n' "$e" "$r" "$e" "$r" "$e" "$r" "$e" "$r"
printf '  %s[90m// Darker skies show more stars.%s\n' "$e" "$r"
printf '  %s[35mconst%s limit = hour >= %s[33m22%s ? %s[33m6.5%s : %s[33m4%s;\n' "$e" "$r" "$e" "$r" "$e" "$r" "$e" "$r"
printf '  %s[35mreturn%s sky.stars.filter(s => s.magnitude < limit).map(s => s.name ?? %s[32m"unnamed"%s);\n}\n\n' "$e" "$r" "$e" "$r"
printf '%s[34m❯%s npm test\n' "$e" "$r"
printf ' %s[32m✓%s 24 passed  %s[31m✗%s 0 failed  %s[33m!%s 1 skipped\n\n' "$e" "$r" "$e" "$r" "$e" "$r"
printf '%s[34m❯%s ' "$e" "$r"
}
stty -echo
read -r _
trap draw WINCH
draw
while :; do sleep 600 & wait $!; done
