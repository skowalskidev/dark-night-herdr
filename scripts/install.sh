#!/usr/bin/env bash
# install.sh [--check]: put the whole Dark Night look into Herdr: theme, layout, the three mods (cloned from
# Herdr's shipped mods, then patched), icons, sounds, settings keys and an example roles file.
# Safe to run again: a file already right is left alone; one that differs is saved as <file>.bak.<time>
# first. --check changes nothing and exits 1 listing what differs.
# Needs Herdr installed and opened once; cloning the mods needs it running (herdr-app on PATH).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
. "$root/scripts/look.sh"
H="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mode="${1:-install}"
input_trial=0
case "$mode" in
  --input-trial) mode=install; input_trial=1 ;;
  --check-input-trial) mode=--check; input_trial=1 ;;
esac
stamp="$(date +%Y%m%d%H%M%S)"
drift=0 changed=0
say() { printf 'dark-night: %s\n' "$*"; }
[ -f "$H/settings.json" ] || { say "no Herdr folder at $H: install Herdr from https://herdr.dev and open it once"; exit 1; }

place() {  # place <repo file> <Herdr file>
  [ -e "$2" ] && cmp -s "$1" "$2" && return 0
  drift=1
  if [ "$mode" = --check ]; then say "differs: $2"; return 0; fi
  [ -e "$2" ] && cp "$2" "$2.bak.$stamp"
  mkdir -p "$(dirname "$2")"; cp "$1" "$2"; chmod 644 "$2"; changed=1; say "installed $2"
}

for pair in $LOOK_MODS; do
  from="${pair%%:*}" to="${pair#*:}" mod="$H/mods/${pair#*:}"
  if [ ! -f "$mod/main.js" ]; then
    drift=1
    if [ "$mode" = --check ]; then say "missing: $mod"; continue; fi
    command -v herdr-app >/dev/null && herdr-app do mod.clone "{\"name\":\"$from\",\"as\":\"$to\"}" >/dev/null 2>&1 \
      || { say "could not clone Herdr's $from mod: open Herdr and run this again"; continue; }
    patch -s -p1 -d "$mod" < "$root/mods/$to.patch"; changed=1; say "cloned $from as $to and applied its patch"
  elif ! patch --dry-run -R -s -f -p1 -d "$mod" < "$root/mods/$to.patch" >/dev/null 2>&1; then
    drift=1
    if [ "$mode" = --check ]; then say "differs: $mod"; continue; fi
    # A clone that differs (an old version, or edits): set it aside and clone afresh.
    mv "$mod" "$mod.bak.$stamp"
    herdr-app do mod.clone "{\"name\":\"$from\",\"as\":\"$to\"}" >/dev/null 2>&1 \
      && patch -s -p1 -d "$mod" < "$root/mods/$to.patch" && changed=1 && say "replaced $mod (old one in $mod.bak.$stamp)" \
      || say "could not re-clone $from: open Herdr and run this again"
  fi
  [ -d "$mod" ] && place "$root/mods/roles.js" "$mod/roles.js"
done

# The other files after the mods: mod.clone refuses a folder that already exists (an icon copied in first).
for f in $LOOK_FILES; do place "$root/$f" "$H/$f"; done

# settings.json: add or update only this look's keys, keeping every other key.
want="$(python3 - "$H/settings.json" "$root/$LOOK_SETTINGS" <<'PY'
import json, sys
s, want = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))
print("same" if all(s.get(k) == v for k, v in want.items()) else "differs")
PY
)"
if [ "$want" = differs ]; then
  drift=1
  if [ "$mode" = --check ]; then say "differs: $H/settings.json (look keys)"; else
    cp "$H/settings.json" "$H/settings.json.bak.$stamp"
    python3 - "$H/settings.json" "$root/$LOOK_SETTINGS" <<'PY'
import json, sys
s = json.load(open(sys.argv[1])); s.update(json.load(open(sys.argv[2])))
open(sys.argv[1], "w").write(json.dumps(s, indent=2) + "\n")
PY
    changed=1; say "set the look's keys in $H/settings.json"
  fi
fi

# Roles: which spaces are the Orchestrator and the Reviewer. Kept when one exists or settings name another file.
roles_set="$(python3 -c 'import json,sys; print(bool(json.load(open(sys.argv[1])).get("agent_roles")))' "$H/settings.json")"
if [ "$roles_set" = False ] && [ ! -e "$H/agent-roles.json" ]; then
  drift=1
  [ "$mode" = --check ] && say "missing: $H/agent-roles.json" || { cp "$root/agent-roles.example.json" "$H/agent-roles.json"; changed=1; say "installed $H/agent-roles.json (edit the space names to yours)"; }
fi

if [ "$mode" = --check ]; then
  if [ "$input_trial" = 1 ] && ! python3 "$root/scripts/input/install.py" check --app-home "$H"; then drift=1; fi
  exit "$drift"
fi
if [ "$changed" = 1 ] && command -v herdr-app >/dev/null && herdr-app status >/dev/null 2>&1; then
  herdr-app do layout.switch '{"name":"simon"}' >/dev/null && herdr-app do app.theme '{"name":"dark-night"}' >/dev/null \
    && say "showing the simon layout with dark-night"
fi
if [ "$input_trial" = 1 ]; then
  python3 "$root/scripts/input/install.py" install --app-home "$H"
fi
say "done"
