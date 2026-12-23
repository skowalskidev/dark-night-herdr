# Install Dark Night for Herdr (instructions for coding agents)

You are installing the Dark Night look into the person's [Herdr](https://herdr.dev) app: the theme, the
`dark-night` layout and its font, sidebar mods (role marks, a Team section and remote tags), and an inline message field. Notifications and sounds remain Herdr defaults. Every step is safe to run twice: `scripts/install.sh` leaves matching files alone and backs up changed theme, layout and sidebar files. Tell the
person what changed.

## 1. Check Herdr

```sh
HERDR_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
ls "$HERDR_HOME/settings.json" && herdr-app status >/dev/null && echo running
```

Expect the path, then `running`. If the folder is missing, tell the person to install Herdr from https://herdr.dev and
open it once, then stop. Not running: ask them to open Herdr (the mods are cloned through it).

## 2. Open the checkout

```sh
git rev-parse --show-toplevel
node --version
xcrun --find swiftc
```

Run the remaining commands from the Dark Night repository root on macOS. The native input uses
Node.js 22.19 or newer, Python 3 and Xcode Command Line Tools.

## 3. Install

```sh
bash scripts/install.sh
```

Expect a line per file it installed and `dark-night: done`. It also switches Herdr to the `dark-night`
layout with the `dark-night` theme.

## 4. Name the role spaces

The sidebar marks two spaces and keeps them in a **Team** section at the top: the one named
`Orchestrator` (crown) and the one named `Reviewer` (eye). Notifications use Herdr’s shipped renderer and bundled sounds for all agents. Ask the person which of their spaces play those roles, then edit
`$HERDR_HOME/agent-roles.json` so each `space` matches the space name exactly. Herdr picks the change up
live. An agent labelled `role=<role>` (`hc label <terminal> role=orchestrator`) has the role wherever it runs,
for example as an Orchestrator tab in a profile's space. Moving the label to a successor (a handover) moves the
role: the old agent, unlabelled, no longer counts by its name.

If they work for several companies or clients, the Spaces list and Team can group by profile: see
[Profile sections](README.md#profile-sections). Add `profile_command` only when they ask for it.

The sidebar also shows each local agent's background subagents, shells and busiest processes (names only)
under it, and a machine load badge beside Agents ([README](README.md#the-agents-sidebar)). Workers on other machines get
the same rows ([README](README.md#workers-on-other-machines)); that needs `hc` on the machine, nothing else.

## 5. Verify

```sh
bash scripts/install.sh --check; echo "exit $?"
herdr-app status | grep '"errors"'
```

Expect `exit 0` and `"errors": []`. Report the files installed, any `.bak` files made and the role spaces.

## Uninstall

1. In Herdr's Settings, pick another layout and theme.
2. Remove `mods/dark-night-spaces`, `mods/dark-night-agents`, `layouts/dark-night.json`,
   `mods/dark-night-input` and `themes/dark-night.json` from `$HERDR_HOME`. Preserve any personal roles and attachment history.
3. Copy the newest `settings.json.bak.*` back over `settings.json`.

## Inline input

The installer includes the `dark-night-input` mod, private request bridge and local clipboard/font helpers.
Press Cmd+Shift+J to focus the field and Cmd+Shift+A (or the paperclip) to attach files from the macOS file picker. See [input checks](scripts/input/README.md).
