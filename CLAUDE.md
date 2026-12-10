# Working on this repo (maintainer instructions)

`AGENTS.md` is the install guide for people installing Dark Night. This file is for agents changing the repo.

## Ship finished changes without asking

DO merge a finished, tested change to `main` and deploy it to the live Herdr install without asking Simon.

1. Run the tests; all must pass:

   ```sh
   bash scripts/test-input.sh --native
   node --test mods/*.test.mjs
   python3 scripts/settings.test.py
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

DO update this file in the same change whenever Simon asks for a change to how Herdr behaves or how this repo ships.

## Agents sidebar guards

- Stop signals only a stale shell task's own process group, led by a direct child of the agent's `claude`, and re-checks it right before the signal (`stopGroup`, `groupStillOwned` in `mods/background.js`). Keep both and their tests.
- PR links ask `gh` at most once per branch per 5 min, a few per scan, one call at a time (`prLookupsDue`). Never poll per render.
