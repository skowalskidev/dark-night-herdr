#!/usr/bin/env bash
# Stand-in profile command for the workspace previews (settings.json profile_command, set by
# scripts/workspace.sh): folders under ~/dev and night-owl's worktrees are the owner's (Personal), ~/work/acme
# is Acme's and ~/work/client is Client's. Any other folder has no profile (exit 1), like a real profile
# command with no match. Renames saved by scripts/demo-profile-edit.sh (the stand-in profile_edit_command)
# apply on top.
# Usage: demo-profile.sh <folder>   prints name<TAB>label<TAB>class
case "${1:-}" in
  */work/acme|*/work/acme/*) name=acme label=Acme class=work ;;
  */work/client|*/work/client/*) name=client label=Client class=work ;;
  */dev/*|*/worktrees/night-owl/*) name=personal label=Personal class=personal ;;
  *) exit 1 ;;
esac
renames="$HOME/.demo-profile-renames"
if [ -f "$renames" ]; then
  while IFS=$'\t' read -r who new; do [ "$who" = "$name" ] && label="$new"; done < "$renames"
fi
printf '%s\t%s\t%s\n' "$name" "$label" "$class"
