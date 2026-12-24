#!/usr/bin/env python3
"""Bring the running Herdr up to this checkout's main: `update-live.py`. For a pass that already runs (a session-start hook
that pulls repos, for example); it starts nothing that stays.

Installs only when origin/main moved past what was installed last, from a clean main checkout, while nobody has touched
the keyboard or mouse for a few seconds. Backs up first, installs without switching the layout, then runs install.sh --check and reads
`herdr-app status`. If either fails, the backup goes back and that commit is not tried again. Unsent text stays in
the message field across the reload. Exit 0: this main is live; 75: not now, ask again
later; 1: failed and restored."""
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent.parent
HOME = Path(os.environ.get("HERDR_APP_HOME", Path.home() / ".config/herdr-app"))
STATE = Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local/state")) / "dark-night-herdr/live"
MODS = ("dark-night-agents", "dark-night-input", "dark-night-spaces")
KEEP = [f"mods/{m}" for m in MODS] + ["settings.json", "keys.json", "layouts/dark-night.json", "themes/dark-night.json"]
QUIET, PATIENCE = 5, float(os.environ.get("DARK_NIGHT_PATIENCE", "200"))


def run(*command, timeout=180):
    try:
        return subprocess.run(command, capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as error:
        return subprocess.CompletedProcess(command, 124, "", str(error))


def git(*args):
    return run("git", "-C", str(ROOT), *args).stdout.strip()


def errors():
    """The window's errors, or None when no window answers."""
    result = run("herdr-app", "status", timeout=20)
    try:
        return json.loads(result.stdout)["errors"] if result.returncode == 0 else None
    except (ValueError, KeyError):
        return None


def idle():
    found = re.search(r'"HIDIdleTime" = (\d+)', run("ioreg", "-c", "IOHIDSystem", timeout=20).stdout)
    return int(found[1]) / 1e9 if found else 0.0


def installer(*args):
    return run("bash", str(ROOT / "scripts/install.sh"), *args)


def copy(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    if source.is_dir():
        shutil.copytree(source, target, symlinks=True)
    else:
        shutil.copy2(source, target)


def back_up(sha):
    folder = STATE / f"before-{time.strftime('%Y%m%d%H%M%S')}-{sha[:8]}"
    folder.mkdir(mode=0o700)
    for name in KEEP:
        if (HOME / name).exists():
            copy(HOME / name, folder / name)
    for old in sorted(STATE.glob("before-*"))[:-3]:
        shutil.rmtree(old)
    return folder


def restore(folder):
    """Put every saved part back. What the failed install left goes beside the backup, never away."""
    for name in KEEP:
        live, saved = HOME / name, folder / name
        if live.exists():
            aside = folder / "failed" / name
            aside.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(live), str(aside))
        if saved.exists():
            copy(saved, live)


def update():
    head, main = git("rev-parse", "HEAD"), git("rev-parse", "--verify", "origin/main")
    if git("branch", "--show-current") != "main" or not head or head != main or git("status", "--porcelain", "-uno"):
        return "waiting: this checkout is not a clean, current main", 75
    marks = {name: (STATE / name).read_text().strip() if (STATE / name).exists() else "" for name in ("installed", "failed")}
    if head in marks.values():
        return ("current", 0) if head == marks["installed"] else ("waiting: this commit failed before, a newer one is tried", 75)
    before = errors()
    if before is None:
        return "waiting: no Herdr window answers", 75
    if installer("--check").returncode == 0:
        (STATE / "installed").write_text(head)
        return "current", 0
    end = time.monotonic() + PATIENCE
    while idle() < QUIET:
        if time.monotonic() > end:
            return "waiting: the computer is in use, next pass tries again", 75
        time.sleep(2)
    folder = back_up(head)
    done = installer("--no-select")
    time.sleep(3)  # Herdr reloads a saved mod by itself
    check, after = installer("--check"), errors()
    fresh = None if after is None else [e for e in after if e not in before]
    if done.returncode == 0 and check.returncode == 0 and fresh == []:
        (STATE / "installed").write_text(head)
        return f"installed {head[:8]}", 0
    restore(folder)
    (STATE / "failed").write_text(head)
    why = f"install exit {done.returncode}, check exit {check.returncode}, errors {fresh}: {(done.stderr or done.stdout or check.stdout).strip()[-300:]}"
    return f"Dark Night {head[:8]} was not installed and the look from before is back. {why}. Backup: {folder}", 1


def main():
    STATE.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (STATE / "lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            print("waiting: another update runs")
            return 75
        said, code = update()
        with (STATE / "log.jsonl").open("a") as log:
            log.write(json.dumps({"at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "said": said, "code": code}) + "\n")
        print(said)
        return code


if __name__ == "__main__":
    sys.exit(main())
