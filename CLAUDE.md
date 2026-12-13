# Working on this repo (maintainer instructions)

`AGENTS.md` is the install guide for people installing Dark Night. This file is for agents changing the repo.

## Ship finished changes without asking

DO merge a finished, tested change to `main` and deploy it to the live Herdr install without asking Simon.

1. Run the tests; all must pass:

   ```sh
   bash scripts/test-input.sh --native
   node --test mods/*.test.mjs
   python3 scripts/settings.test.py
   python3 scripts/readme-check.test.py
   python3 scripts/readme-check.py
   python3 scripts/features.test.py
   python3 -I scripts/preview-diff.test.py
   python3 scripts/features.py --check
   ```

2. Push the branch and open a PR to `main` (agents never push `main` directly, never force-push). Scan the head, then squash-merge it pinned to that head:

   ```sh
   python3 ~/.agents/bin/public_repo_scan.py --repo skowalskidev/dark-night-herdr --pr <n>
   gh pr merge <n> -R github.com/skowalskidev/dark-night-herdr --match-head-commit <head sha> --squash
   ```
3. `git switch main && git pull --ff-only`, then install from `main`'s head and confirm no errors:

   ```sh
   bash scripts/install.sh && bash scripts/install.sh --check
   herdr-app status | grep '"errors"'
   ```

   Expect `dark-night: done`, exit 0 and `"errors": []`.
4. Delete the merged local branch.

## Keep the README and previews current

DO update `README.md` and retake the affected previews in the same PR whenever a change alters what a user
sees in Herdr, or how the repo is installed or used. Retake with the repo's scripts, which use a throwaway
window and never the live Herdr: `scripts/workspace.sh` (`preview.png`), `--images`, `--files`, `--tasks`
(`preview-images.png`, `preview-files.png`, `preview-tasks.png`) and `scripts/screenshot.sh`
(`assets/preview.png`). Add a `--<mode>` to `workspace.sh` for a new visible feature no preview shows. Run
`scripts/features.py` after editing the feature block (herdr.dev shows 500 characters).

`scripts/readme-check.py` fails a branch that changes `mods/`, `layouts/`, `themes/`, `extras/`,
`scripts/install.sh` or `scripts/input/` without touching `README.md` or a preview. When the README and
previews truly stay right, add a commit message line `README: unchanged, <why>`.

## Refresh previews from seed

DO retake every workspace preview with one command; it seeds every scenario into a throwaway window (stand-in
home, agents, repos, `gh`, profile and profile-edit commands, `profile=` labels, skills, background-task files)
and never touches the live Herdr:

```sh
bash scripts/workspace.sh --all
```

Expect `wrote <path>` for `preview.png`, `preview-images.png`, `preview-files.png`, `preview-tasks.png` and
`preview-skills.png`, then a table from `scripts/preview-diff.py` against the committed previews, exit 0. It
needs the Mac unlocked (a locked screen stops it at once) and brings its window to the front while it waits.
Read the table: a `same` preview needs no look, so never open it. Open only the crops it names for `changed`
lines (`<folder>/<preview>-changed.png`) and any `new` image, and check what README.md's "What each preview
shows" table maps there is visible and not clipped. `same` means under 0.1% of pixels moved (a clock, the live
Load badge).

DO make a change that adds a visible feature add its seed stub (in `scripts/workspace.sh` or a
`scripts/demo-*.sh` it calls), a row in that table and a preview showing it, in the same PR.
`scripts/features.py --check` fails when a part of the README feature list has no row there.

DO update this file in the same change whenever Simon asks for a change to how Herdr behaves or how this repo ships.

## Agents sidebar guards

- Role agents are tabs in their profile's space, found by a `role=` label (an exact space or tab name only as the fallback); a space is a place, never a role. Quiet tabs go away only through Herdr's `tab.settle`, never closed or ended (`mods/settle.js`).
- Profiles never depend on a space's name: a `profile=` label, else `profile_command` on this computer, else none. A missing or broken label, command or setting must leave today's sidebar (`mods/profiles.js` and its tests). Rename passes the name and label to `profile_edit_command` as `$1 $2` only. No profile colours, by Simon's call.

- Stop signals only a stale shell task's own process group, led by a direct child of the agent's `claude`, and re-checks it right before the signal (`stopGroup`, `groupStillOwned` in `mods/background.js`). Keep both and their tests.
- PR links ask `gh` at most once per branch per 5 min, a few per scan, one call at a time (`prLookupsDue`). Never poll per render.
