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

2. Push the branch, then land it on `main`: fast-forward when `main` is an ancestor, else `git merge` (merge, never rebase or force-push). Open a PR only if `main` gains CI or branch protection.
3. Push `main`, then install from `main`'s head and confirm no errors:

   ```sh
   bash scripts/install.sh && bash scripts/install.sh --check
   herdr-app status | grep '"errors"'
   ```

   Expect `dark-night: done`, exit 0 and `"errors": []`.
4. Delete the merged local and remote branch.

DO update this file in the same change whenever Simon asks for a change to how Herdr behaves or how this repo ships.
