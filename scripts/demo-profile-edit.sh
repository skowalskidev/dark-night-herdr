#!/usr/bin/env bash
# Stand-in profile_edit_command for the workspace previews (a profile header's Rename): saves the profile's new
# label where scripts/demo-profile.sh reads it. Herdr passes the profile's name and the new label as arguments
# ($1 $2), never in the command text.
# Usage: demo-profile-edit.sh <name> <label>
set -euo pipefail
[ $# -eq 2 ] && [ -n "$1" ] && [ -n "$2" ] || { echo "usage: demo-profile-edit.sh <name> <label>" >&2; exit 2; }
case "$1$2" in *$'\t'*|*$'\n'*) echo "demo-profile-edit: no tabs or newlines" >&2; exit 2 ;; esac
printf '%s\t%s\n' "$1" "$2" >> "$HOME/.demo-profile-renames"
