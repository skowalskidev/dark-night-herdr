#!/usr/bin/env python3
"""readme-check.py: a branch that changes what a user sees or installs also updates README.md or a preview.

Compares the branch with its base (default origin/main). A change to mods/, layouts/, themes/, extras/,
scripts/install.sh or scripts/input/ (tests excluded) needs README.md or a preview image (preview*.png,
assets/preview.png) in the same branch. When the change truly leaves the README and previews right, say so
in a commit message on the branch, one line of its own:

    README: unchanged, <why>

Usage: scripts/readme-check.py [--base <ref>]   exit 1 when the README or previews were missed
"""
import re
import subprocess
import sys

USER_FACING = ("mods/", "layouts/", "themes/", "extras/", "scripts/install.sh", "scripts/input/")
DOCS = re.compile(r"^(README\.md|preview[\w-]*\.png|assets/preview\.png)$")
TEST = re.compile(r"\.test\.[a-z]+$|(^|/)__pycache__/")
OPT_OUT = re.compile(r"^README: unchanged, \S.*$", re.M)


def verdict(changed: list[str], messages: str) -> tuple[bool, str]:
    """(ok, reason) for a branch's changed paths and its commit messages."""
    facing = [p for p in changed if p.startswith(USER_FACING) and not TEST.search(p)]
    if not facing:
        return True, "no user-facing change"
    if any(DOCS.match(p) for p in changed):
        return True, "README or previews updated"
    if OPT_OUT.search(messages):
        return True, "opted out: " + OPT_OUT.search(messages).group(0)
    return False, ("changes " + ", ".join(facing[:5]) + (" and more" if len(facing) > 5 else "")
                   + " without README.md or a preview; update them, or add a commit line 'README: unchanged, <why>'")


def git(*args: str) -> str:
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def main() -> int:
    args = sys.argv[1:]
    base = args[args.index("--base") + 1] if "--base" in args else "origin/main"
    changed = [p for p in git("diff", "--name-only", f"{base}...HEAD").splitlines() if p]
    messages = git("log", "--format=%B", f"{base}..HEAD")
    ok, reason = verdict(changed, messages)
    print(f"readme-check: {reason}", file=sys.stdout if ok else sys.stderr)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
