# Working on this repo (maintainer instructions)

`AGENTS.md` is the install guide for people installing Dark Night. This file is for agents changing the repo.

## Before a change goes to `main`

1. Run the tests; all must pass:

   ```sh
   bash scripts/test-input.sh --native
   node --test mods/*.test.mjs
   python3 scripts/settings.test.py
   python3 scripts/update-live.test.py
   python3 scripts/readme-check.test.py
   python3 scripts/readme-check.py
   python3 scripts/features.test.py
   python3 -I scripts/preview-diff.test.py
   python3 scripts/features.py --check
   ```

2. Push the branch and open a PR to `main` (agents never push `main` directly, never force-push).

## Keep the README and previews current

DO update `README.md` and retake the affected previews in the same PR whenever a change alters what a user
sees in Herdr, or how the repo is installed or used. Retake with the repo's scripts, which use a throwaway
window and never the live Herdr: `scripts/workspace.sh --all` (`preview.png`, `preview-tasks.png`,
`preview-attachments.png`) and `scripts/screenshot.sh` (`assets/preview.png`). Show a new visible feature in
one of the three workspace shots rather than adding a fourth. Run
`scripts/features.py` after editing the feature block (herdr.dev shows 500 characters).

`scripts/readme-check.py` fails a branch that changes `mods/`, `layouts/`, `themes/`, `extras/`,
`scripts/install.sh` or `scripts/input/` without touching `README.md` or a preview. When the README and
previews truly stay right, add a commit message line `README: unchanged, <why>`.

## Refresh previews from seed

The capture command is `bash scripts/workspace.sh --all`.

DO make a change that adds a visible feature add its seed stub (in `scripts/workspace.sh` or a
`scripts/demo-*.sh` it calls), a row in README.md's "What each preview shows" table and a shot showing it, in the same PR.
`scripts/features.py --check` fails when a part of the README feature list has no row there.

DO update this file in the same change whenever Simon asks for a change to how Herdr behaves or how this repo ships.

## Agents sidebar guards

- Role agents are tabs in their profile's space, found by a `role=` label (an exact space or tab name only as the fallback, and only while that profile has no labelled agent of the role: after a handover the old agent is an ordinary row); one Orchestrator per profile, no per-project ones; a space is a place, never a role. Quiet tabs go away only through Herdr's `tab.settle`, never closed or ended (`mods/settle.js`).
- Who a worker stands under comes from `leadOf` (`mods/roles.js`) and nowhere else: a live `lead=` label, else Herdr's parent. The labels come with Herdr's own `terminals()`, never from a call per row.
- The sidebar asks `agentsNow`, not Herdr's `agents()`: it adds the role agents that never reported a state, with no state shown. One that reported and is silent now has ended and stays out (`withUnreported` and its tests in `mods/remote-rows.test.mjs`). `settleQuiet` keeps Herdr's list, so such a tab is never put away.
- Profiles never depend on a space's name: a `profile=` label, else `profile_command` on this computer, else none. A missing or broken label, command or setting must leave today's sidebar (`mods/profiles.js` and its tests). Rename passes the name and label to `profile_edit_command` as `$1 $2` only. No profile colours, by Simon's call.

- Stop signals only a stale shell task's own process group, led by a direct child of the agent's `claude`, and re-checks it right before the signal (`stopGroup`, `groupStillOwned` in `mods/background.js`). Keep both and their tests.
- Workers on other machines: one call per machine per scan, never awaited by the local scan (`scanRemote`,
  `mods/remote.js` and its tests). A remote pid must never reach `stopGroup`: `parseRemote` drops the holders and the
  claude pid, so nothing remote offers Stop. A machine that can't be reached keeps its last rows, marked old.
- A row that involves another machine keeps its name (`fitRow` in `mods/dark-night-agents/main.js` and its tests in
  `mods/remote-rows.test.mjs`): CPU gives way first, then the split counts, then the age. Local-only rows never refit.
- PR links ask `gh` at most once per branch per 5 min, a few per scan, one call at a time (`prLookupsDue`). Never poll per render.
- The Spaces list looks at a place's git at most once in 10 s when its repo changes, and always once more after the last change (`looksDue` in `mods/sidebar.js` and its test). A new space or a `cd` is looked at right away.

## The running look follows main

`scripts/update-live.py` installs a newer `main` into the running Herdr by itself, called from a pass that already runs on the
computer. Keep its order: clean current main, nobody at the keyboard, backup, install without switching the layout, check, backup back on a failure.

## Message field guards

- Skill discovery refreshes once per slash-menu opening, joining an in-flight read, and after each watch re-arm; cached matches stay immediate and failed reads retain them (`mods/skill-index.js`, `mods/dark-night-input/main.js` and its headless tests).

- Unsent text outlives a reload of the mod: `keep` stores one draft per terminal on every poll, `returnUnconfirmed` brings back a send that a reload cut off as text and never sends it again (`mods/dark-night-input/main.js` and its tests).

- A chat is a recipient by the program it runs when it has reported no state: after a restart of the computer a resumed chat can stay without one.
  The rule stands twice and must stay the same, with the same cases in both tests: `silentAgent` in `mods/input-target.js`, `silent_agent` in `scripts/input/backend.py`.
- The footer fits its draft (1 to 4 rows, 40 to 190px) until the person drags it taller. A dragged height is kept per terminal (`footerHeight`): the field fills it, a longer draft grows it up to 60% of the window (layout `max` 900), and a drag back to the auto size returns to auto (`footerResized`, `fitFooter` in `mods/dark-night-input/main.js` and their tests).
- A send never changes the footer's height: pending status sits on the Send now button, not in a row. A size the footer asked for (`requested`) is an echo, never a drag, however late Herdr reports it (`footerResized` and its tests).
- Attaching from the paperclip or Cmd+Shift+A goes through Herdr's `pickFiles`, then the same `import("attach", paths)` a Finder drop calls. Never a second attach path or a hand-made file browser (`pickAttachments` in `mods/dark-night-input/main.js` and its tests).
- After a paste, the Enter retry for Claude compares the input box with the typed text plus each attachment path, as text or as an image chip (`held_draft` in `scripts/input/backend.py`). It runs from the send on, not from `hc`'s answer, which comes 5 s late when the Enter was dropped (`send_and_submit` and its tests).
