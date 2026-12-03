#!/usr/bin/env python3
"""Install the personal Pi input layout, or run one target-bound companion."""
from __future__ import annotations

import argparse
import copy
import json
import os
import plistlib
from pathlib import Path
import shutil
import subprocess
import sys

from backend import input_state

ROOT = Path(__file__).resolve().parents[2]
VERSION = "1.8.0"
LAYOUT = "dark-night-input"


def private_dir(path):
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    if path.is_symlink():
        raise ValueError("Input state directory cannot be a symlink")
    path.chmod(0o700)
    return path


def input_layout(original, root):
    tree = copy.deepcopy(original)
    def has_input(node):
        return node.get("id") == "pi-input" or any(has_input(c) for c in node.get("children", []))
    if has_input(tree):
        return tree
    def inject(node):
        for index, child in enumerate(node.get("children", [])):
            content = child.get("content", {})
            if content.get("tab") == "active" or content.get("agent") == "focused":
                # Add below the terminal block, preserving its original header/controls.
                node["children"][index] = {"id": "pi-input-work", "type": "column", "children": [child, {
                    "id": "pi-input", "type": "column", "size": {"px": 200}, "min": 110, "max": 480,
                    "children": [
                        {"id": "pi-input-manager", "type": "block", "size": {"px": 25},
                         "content": {"mod": "pi-input", "props": {"root": str(root)}}},
                        {"id": "pi-input-terminal", "type": "block",
                         "content": {"mod": "pi-input", "props": {"placeholder": True}}},
                    ]} ]}
                return True
            if inject(child):
                return True
        return False
    if not inject(tree):
        raise ValueError("The selected layout has no active terminal block")
    return tree


def install(home, source_layout=None, *, select=True):
    app = ROOT / "scripts/input"
    package = app / "node_modules/@earendil-works/pi-tui/package.json"
    if not package.exists() or json.loads(package.read_text()).get("version") != VERSION:
        subprocess.run(["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd=app, check=True)
    state = input_state()
    cache = private_dir(state / "bin")
    helper = cache / "clipboard"
    source = ROOT / "scripts/input/Clipboard.swift"
    if not helper.exists() or helper.stat().st_mtime_ns < source.stat().st_mtime_ns:
        temporary = cache / "clipboard.build"
        subprocess.run(["xcrun", "swiftc", "-parse-as-library", str(source), "-o", str(temporary)], check=True)
        temporary.chmod(0o700)
        temporary.replace(helper)
    # The native companion reuses the very same Swift reader and Node/Python core.
    bundle = private_dir(cache / "Herdr Native Input.app")
    contents = private_dir(bundle / "Contents")
    executable_dir = private_dir(contents / "MacOS")
    fonts = private_dir(contents / "Resources" / "Fonts")
    for font in (ROOT / "assets/input-fonts").iterdir():
        if font.is_file():
            shutil.copyfile(font, fonts / font.name)
            (fonts / font.name).chmod(0o600)
    native = executable_dir / "HerdrInput"
    native_source = ROOT / "scripts/input/NativeInput.swift"
    if not native.exists() or max(source.stat().st_mtime_ns, native_source.stat().st_mtime_ns) > native.stat().st_mtime_ns:
        native_build = executable_dir / "HerdrInput.build"
        subprocess.run(["xcrun", "swiftc", "-parse-as-library", "-D", "CLIPBOARD_TEST",
                        str(source), str(native_source), "-o", str(native_build)], check=True)
        native_build.chmod(0o700)
        native_build.replace(native)
    (contents / "Info.plist").write_bytes(plistlib.dumps({
        "CFBundleExecutable": "HerdrInput", "CFBundleIdentifier": "local.dark-night-herdr.input",
        "CFBundleName": "Herdr Native Input", "CFBundlePackageType": "APPL",
        "NSHighResolutionCapable": True,
    }))
    target = home / "mods/pi-input"
    target.mkdir(parents=True, exist_ok=True)
    for name in ("main.js", "mod.json"):
        shutil.copyfile(ROOT / "mods/pi-input" / name, target / name)
    shutil.copyfile(ROOT / "mods/sidebar.js", target / "sidebar.js")
    if source_layout is None:
        candidates = sorted((ROOT / "layouts").glob("*.json"))
        if not candidates:
            raise ValueError("No source layout found; pass --layout NAME")
        source_layout = candidates[0].stem
    path = home / "layouts" / f"{source_layout}.json"
    tree = input_layout(json.loads(path.read_text()), ROOT)
    out = home / "layouts" / f"{LAYOUT}.json"
    out.write_text(json.dumps(tree, indent=2) + "\n")
    keys_path = home / "keys.json"
    keys = json.loads(keys_path.read_text())
    terminal = keys.setdefault("terminal", {})
    if terminal.get("cmd-v") == "terminal.paste":
        del terminal["cmd-v"]
        keys.setdefault("global", {}).setdefault("cmd-v", "terminal.paste")
    keys.setdefault(f"layout:{LAYOUT}", {}).update({"cmd-v": "pi-input.paste", "cmd-shift-i": "pi-input.focus", "cmd-shift-j": "pi-input.native"})
    keys_path.write_text(json.dumps(keys, indent=2) + "\n")
    subprocess.run(["herdr-app", "check", str(target)], check=True, env=dict(os.environ, HERDR_APP_HOME=str(home)))
    if select:
        subprocess.run(["herdr-app", "do", "layout.switch", json.dumps({"name": LAYOUT})], check=True,
                       env=dict(os.environ, HERDR_APP_HOME=str(home)))
    print("Herdr inputs installed. Cmd+Shift+I focuses Pi; Cmd+Shift+J opens the native window.")


def run_companion(target):
    app = ROOT / "scripts/input/composer.mjs"
    if not app.is_file():
        raise ValueError("Pi input is not installed")
    env = dict(os.environ, HERDR_CLIPBOARD=os.environ.get("HERDR_CLIPBOARD", str(input_state() / "bin/clipboard")))
    node = shutil.which("node")
    if not node:
        raise ValueError("Node is not available in Herdr's environment")
    os.execvpe(node, [node, str(app), "--target", target, "--session", target,
                       "--backend", str(ROOT / "scripts/input/backend.py")], env)



def open_native(target=None):
    executable = input_state(create=False) / "bin/Herdr Native Input.app/Contents/MacOS/HerdrInput"
    if not executable.is_file():
        raise ValueError("Run scripts/input/install.py install first")
    node = shutil.which("node")
    if not node:
        raise ValueError("Node is not available in Herdr's environment")
    argv = [str(executable), "--root", str(ROOT), "--node", node]
    if target:
        argv.extend(["--target", target])
    subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                     stderr=subprocess.DEVNULL, start_new_session=True)
    print("Opened Herdr Native Input. The recipient appears above the draft.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["install", "check", "run", "native"])
    parser.add_argument("--app-home", type=Path, default=Path(os.environ.get("HERDR_APP_HOME", str(Path.home() / ".config/herdr-app"))))
    parser.add_argument("--layout")
    parser.add_argument("--no-select", action="store_true")
    parser.add_argument("--target")
    args = parser.parse_args()
    try:
        if args.command == "native":
            open_native(args.target)
        elif args.command == "run":
            if not args.target:
                parser.error("run requires --target")
            run_companion(args.target)
        elif args.command == "install":
            install(args.app_home, args.layout, select=not args.no_select)
        else:
            for path in [args.app_home / "mods/pi-input/main.js", args.app_home / "layouts/dark-night-input.json",
                         ROOT / "scripts/input/node_modules/@earendil-works/pi-tui/package.json",
                         input_state(create=False) / "bin/Herdr Native Input.app/Contents/MacOS/HerdrInput"]:
                if not path.is_file():
                    raise ValueError(f"Pi input missing: {path}")
            if (args.app_home / "mods/pi-input/main.js").read_bytes() != (ROOT / "mods/pi-input/main.js").read_bytes():
                raise ValueError("Pi input bridge changed; rerun install")
            print("Herdr inputs installed")
        return 0
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"Herdr input: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
