# Install Dark Night for Herdr (instructions for coding agents)

You are installing the Dark Night look into the person's [Herdr](https://herdr.dev) app: the theme, the
`simon` layout and its font, sidebar mods (role marks, a Team section and remote tags). Notifications and sounds remain Herdr defaults. Every step is safe to run twice: `scripts/install.sh` leaves a file that
is already right alone and saves one that differs as `<file>.bak.<time>` before replacing it. Tell the
person what changed.

## 1. Check Herdr

```sh
HERDR_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
ls "$HERDR_HOME/settings.json" && herdr-app status >/dev/null && echo running
```

Expect the path, then `running`. No folder: tell the person to install Herdr from https://herdr.dev and
open it once, then stop. Not running: ask them to open Herdr (the mods are cloned through it).

## 2. Get the repo

```sh
git clone https://github.com/skowalskidev/dark-night-herdr.git ~/dev/dark-night-herdr 2>/dev/null \
  || git -C ~/dev/dark-night-herdr pull --ff-only
```

Ask first if the person keeps repos somewhere other than `~/dev`.

## 3. Install

```sh
bash ~/dev/dark-night-herdr/scripts/install.sh
```

Expect a line per file it installed and `dark-night: done`. It also switches Herdr to the `simon`
layout with the `dark-night` theme.

## 4. Name the role spaces

The sidebar marks two spaces and keeps them in a **Team** section at the top: the one named
`Orchestrator` (crown) and the one named `Reviewer` (eye). Notifications use Herdr’s shipped renderer and bundled sounds for all agents. Ask the person which of their spaces play those roles, then edit
`$HERDR_HOME/agent-roles.json` so each `space` matches the space name exactly. Herdr picks the change up
live.

Keep sidebar worker summaries visible on expanded and folded groups, with local monitor, cloud, and blocked-worker attention counts.
Use shared selection styles for all full and compact agent/space rows, with a contrasting accent indicator and weaker hover.

## 5. Verify

```sh
bash ~/dev/dark-night-herdr/scripts/install.sh --check; echo "exit $?"
herdr-app status | grep '"errors"'
```

Expect `exit 0` and `"errors": []`. Report the files installed, any `.bak` files made and the role spaces.

## Uninstall

1. In Herdr's Settings, pick another layout and theme.
2. Remove `mods/simon-spaces`, `mods/simon-agents`, `layouts/simon.json`,
   `themes/dark-night.json` and `agent-roles.json` from `$HERDR_HOME`.
3. Copy the newest `settings.json.bak.*` back over `settings.json`.

## Optional input trial

For the explicitly requested two-input trial, run `bash scripts/install.sh --input-trial` after
Herdr is open. It adds a Pi editor pane and a docked GPUI textarea with one shared discovery,
matching, attachment and send core. Check it with `bash scripts/install.sh --check-input-trial`.
Read `scripts/input/README.md` for the tests, controls, private state and manual paste check.
Keep trial changes on a local branch until the user selects a frontend; do not push by default.
