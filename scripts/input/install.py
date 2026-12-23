#!/usr/bin/env python3
"""Install or check the Dark Night inline input and its local helpers."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import stat
import sys
from datetime import datetime, timezone
import tempfile

from backend import input_state

ROOT = Path(__file__).resolve().parents[2]
MOD = "dark-night-input"
HELPERS = ("input-target.js", "input-delivery.js", "skill-index.js", "styles.js")
ICONS = tuple(f"icons/{name}.svg" for name in ("file", "file-text", "file-archive", "file-pdf", "paperclip"))
BINARIES = {"clipboard": "Clipboard.swift", "font-metrics": "FontMetrics.swift"}


def bindings(current):
    keys = dict(current)
    terminal = dict(keys.get("terminal", {}))
    if terminal.get("cmd-v") == "terminal.paste":
        terminal.pop("cmd-v")
        keys["terminal"] = terminal
        general = dict(keys.get("global", {}))
        general.setdefault("cmd-v", "terminal.paste")
        keys["global"] = general
    local = dict(keys.get("layout:dark-night", {}))
    local.update({"cmd-v": MOD + ".paste", "cmd-shift-j": MOD + ".focus", "cmd-shift-a": MOD + ".attach"})
    keys["layout:dark-night"] = local
    return keys


def replace_with_backup(new, target):
    if target.exists():
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S.%fZ")
        with target.open("rb") as source, tempfile.NamedTemporaryFile(
            dir=target.parent, prefix=f"{target.name}.bak.{stamp}.", delete=False
        ) as backup:
            shutil.copyfileobj(source, backup)
    new.replace(target)


def owned_entry(path, kind):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if not kind(info.st_mode) or info.st_uid != os.getuid():
        raise ValueError("Unsafe helper cache entry.")
    return info


def install(home, *, check=False):
    """A check performs no writes. Compile helpers atomically in the private XDG cache."""
    node = shutil.which("node")
    if not node:
        raise ValueError("Install Node.js to run the input service.")
    destination = home / "mods" / MOD
    expected = {destination / name: (ROOT / "mods" / MOD / name).read_bytes()
                for name in ("main.js", "mod.json", *HELPERS, *ICONS)}
    runtime = json.dumps({"root": str(ROOT), "node": node}, indent=2) + "\n"
    expected[destination / "runtime.json"] = runtime.encode()
    keyfile = home / "keys.json"
    previous = json.loads(keyfile.read_text()) if keyfile.exists() else {}
    desired = bindings(previous)
    if desired != previous:
        expected[keyfile] = (json.dumps(desired, indent=2) + "\n").encode()
    drift = [path for path, data in expected.items() if not path.is_file() or path.read_bytes() != data]
    cache = input_state(create=False) / "bin"
    for directory in (cache.parent.parent, cache.parent, cache):
        owned_entry(directory, stat.S_ISDIR)
    builds = []
    for name, filename in BINARIES.items():
        helper, source = cache / name, ROOT / "scripts/input" / filename
        info = owned_entry(helper, stat.S_ISREG)
        if not info or stat.S_IMODE(info.st_mode) != 0o700 or info.st_mtime_ns < source.stat().st_mtime_ns:
            builds.append((helper, source))
    if check:
        if drift or builds:
            raise ValueError("Input files, keybindings, or compiled helpers differ. Run scripts/install.sh.")
        return False
    if builds:
        cache = input_state() / "bin"
        cache.mkdir(mode=0o700, exist_ok=True)
        if cache.is_symlink() or cache.stat().st_uid != os.getuid():
            raise ValueError("Unsafe helper directory.")
        cache.chmod(0o700)
        for helper, source in builds:
            with tempfile.TemporaryDirectory(dir=cache) as tmp:
                compiled = Path(tmp) / helper.name
                subprocess.run(["xcrun", "swiftc", "-parse-as-library", str(source), "-o", str(compiled)], check=True)
                compiled.chmod(0o700)
                if helper.exists() and helper.read_bytes() == compiled.read_bytes():
                    helper.chmod(0o700)
                    os.utime(helper, None)
                else:
                    replace_with_backup(compiled, helper)
    for path in drift:
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
            tmp.write(expected[path])
        replace_with_backup(Path(tmp.name), path)
    if drift or builds:
        subprocess.run(["herdr-app", "check", str(destination)], check=True,
                       env=dict(os.environ, HERDR_APP_HOME=str(home)), stdout=sys.stderr)
    return bool(drift or builds)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["install", "check"])
    parser.add_argument("--app-home", type=Path, default=Path(os.environ.get("HERDR_APP_HOME", Path.home() / ".config/herdr-app")))
    args = parser.parse_args()
    try:
        print("updated" if install(args.app_home, check=args.command == "check") else "current")
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Dark Night input: {error}")
