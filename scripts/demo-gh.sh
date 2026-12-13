#!/usr/bin/env bash
# Stand-in `gh` for the workspace previews (scripts/workspace.sh links it as gh on the stand-in PATH): answers
# the Agents sidebar's PR lookups with canned PRs, so PR links show in GitHub's colours with no network and
# no GitHub account. Logs each lookup to $DEMO_GH_LOG so workspace.sh can wait for them.
# Branches: night-owl/star-chart open, night-owl/sky-glossary draft, night-owl/telescope-sync merged.
set -euo pipefail
[ -n "${DEMO_GH_LOG:-}" ] && printf '%s\n' "$*" >> "$DEMO_GH_LOG"
pr() { printf '[{"number":%s,"state":"%s","isDraft":%s,"url":"https://github.com/example/night-owl/pull/%s"}]\n' "$1" "$2" "$3" "$1"; }
if [ "${1:-} ${2:-} ${3:-}" = "pr list --head" ]; then
  case "${4:-}" in
    night-owl/star-chart) pr 128 OPEN false ;;
    night-owl/sky-glossary) pr 131 OPEN true ;;
    night-owl/telescope-sync) pr 121 MERGED false ;;
    *) echo '[]' ;;
  esac
  exit 0
fi
echo "demo gh: only 'pr list --head' is stubbed" >&2
exit 1
