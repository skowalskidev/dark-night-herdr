#!/usr/bin/env bash
# Stand-in profile command for the workspace previews (settings.json profile_command, set by
# scripts/workspace.sh): night-owl and its worktrees are Acme's, observatory is Client's. Any other folder
# has no profile (exit 1), like a real profile command with no match.
# Usage: demo-profile.sh <folder>   prints name<TAB>label<TAB>class
case "${1:-}" in
  */night-owl|*/night-owl/*) printf 'acme\tAcme\twork\n' ;;
  */observatory|*/observatory/*) printf 'client\tClient\twork\n' ;;
  *) exit 1 ;;
esac
