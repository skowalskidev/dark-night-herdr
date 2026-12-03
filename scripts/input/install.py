#!/usr/bin/env python3
"""Install the personal Pi input layout, or run one target-bound companion."""
from __future__ import annotations

import argparse
import copy
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

from backend import input_state

ROOT = Path(__file__).resolve().parents[2]
VERSION = "1.8.0"
LAYOUT = "dark-night-input"
NATIVE_LAYOUT = "dark-night-native-input"

MOD_HELPERS = {
    "pi-input": ("sidebar.js", "input-target.js"),
    "native-input": ("sidebar.js", "input-target.js", "input-delivery.js", "skill-index.js",
                     "pi-fuzzy.js", "pi-fuzzy.LICENSE", "styles.js"),
}


def private_dir(path):
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    if path.is_symlink():
        raise ValueError("Input state directory cannot be a symlink")
    path.chmod(0o700)
    return path


def input_layout(original, root, kind="pi"):
    if kind not in {"pi", "native"}:
        raise ValueError("Unknown input trial")
    native_footer = {"id": "native-input", "type": "block", "size": {"px": 44}, "min": 40, "max": 190,
                     "content": {"mod": "native-input", "props": {"root": str(root), "node": shutil.which("node"),
                                                                  "layoutNodeId": "native-input"}}}
    tree = copy.deepcopy(original)
    def original_terminal(node):
        if node.get("id") in {"pi-input-work", "native-input-work"}:
            children = [child for child in node.get("children", []) if child.get("id") not in {"pi-input", "native-input"}]
            if len(children) != 1:
                raise ValueError("Input layout has no single original terminal")
            return original_terminal(children[0])
        if "children" in node:
            node["children"] = [original_terminal(child) for child in node["children"]]
        return node
    tree = original_terminal(tree)
    def inject(node):
        for index, child in enumerate(node.get("children", [])):
            content = child.get("content", {})
            if content.get("tab") == "active" or content.get("agent") == "focused":
                if kind == "native":
                    native_footer["content"]["props"]["paneFrame"] = {key: copy.deepcopy(value) for key, value in content.get("pane", {}).items() if key in {"radius", "border", "focus"}}
                    node["children"][index] = {"id": "native-input-work", "type": "column", "children": [child, native_footer]}
                    return True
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


def write_trial_layout(home, name, tree, source_layout):
    def load_nodes(layout):
        saved = home / "layouts/.state" / f"{layout}.json"
        return json.loads(saved.read_text()).get("nodes", {}) if saved.exists() else {}
    nodes = {**load_nodes(source_layout), **load_nodes(name)}
    def ids(node):
        return {node.get("id"), *(item for child in node.get("children", []) for item in ids(child))}
    present = ids(tree)
    (home / "layouts" / f"{name}.json").write_text(json.dumps(tree, indent=2) + "\n")
    state = home / "layouts/.state"
    state.mkdir(exist_ok=True)
    (state / f"{name}.json").write_text(json.dumps({"nodes": {key: value for key, value in nodes.items() if key in present},
                                                 "file": tree}, indent=2) + "\n")


def install(home, source_layout=None, *, select=True):
    app = ROOT / "scripts/input"
    package = app / "node_modules/@earendil-works/pi-tui/package.json"
    if not package.exists() or json.loads(package.read_text()).get("version") != VERSION:
        subprocess.run(["npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"], cwd=app, check=True)
    state = input_state()
    cache = private_dir(state / "bin")
    for name, filename in [("clipboard", "Clipboard.swift"), ("font-metrics", "FontMetrics.swift")]:
        helper = cache / name
        source = ROOT / "scripts/input" / filename
        if not helper.exists() or helper.stat().st_mtime_ns < source.stat().st_mtime_ns:
            temporary = cache / (name + ".build")
            subprocess.run(["xcrun", "swiftc", "-parse-as-library", str(source), "-o", str(temporary)], check=True)
            temporary.chmod(0o700)
            temporary.replace(helper)
    # Both interfaces live inside Herdr. Shared modules are materialized because
    # the native host rejects module imports resolving outside the mod folder.
    for mod, helpers in MOD_HELPERS.items():
        target = home / "mods" / mod
        target.mkdir(parents=True, exist_ok=True)
        for name in ("main.js", "mod.json"):
            shutil.copyfile(ROOT / "mods" / mod / name, target / name)
        for name in helpers:
            shutil.copyfile(ROOT / "mods" / name, target / name)
    if source_layout is None:
        candidates = sorted((ROOT / "layouts").glob("*.json"))
        if not candidates:
            raise ValueError("No source layout found; pass --layout NAME")
        source_layout = candidates[0].stem
    path = home / "layouts" / f"{source_layout}.json"
    original = json.loads(path.read_text())
    for name, kind in [(LAYOUT, "pi"), (NATIVE_LAYOUT, "native")]:
        tree = input_layout(original, ROOT, kind)
        write_trial_layout(home, name, tree, source_layout)
    keys_path = home / "keys.json"
    keys = json.loads(keys_path.read_text())
    terminal = keys.setdefault("terminal", {})
    if terminal.get("cmd-v") == "terminal.paste":
        del terminal["cmd-v"]
        keys.setdefault("global", {}).setdefault("cmd-v", "terminal.paste")
    keys.setdefault(f"layout:{LAYOUT}", {}).update({"cmd-v": "pi-input.paste", "cmd-shift-i": "pi-input.focus", "cmd-shift-j": "pi-input.native"})
    keys.setdefault(f"layout:{NATIVE_LAYOUT}", {}).update({"cmd-v": "native-input.paste", "cmd-shift-i": "native-input.pi", "cmd-shift-j": "native-input.focus"})
    keys_path.write_text(json.dumps(keys, indent=2) + "\n")
    for mod in ["pi-input", "native-input"]:
        subprocess.run(["herdr-app", "check", str(home / "mods" / mod)], check=True,
                       env=dict(os.environ, HERDR_APP_HOME=str(home)))
    old_window = cache / "Herdr Native Input.app"
    if old_window.exists():
        shutil.rmtree(old_window)
    if select:
        subprocess.run(["herdr-app", "do", "layout.switch", json.dumps({"name": LAYOUT})], check=True,
                       env=dict(os.environ, HERDR_APP_HOME=str(home)))
    print("Herdr inputs installed. Cmd+Shift+I selects Pi; Cmd+Shift+J selects the inline native input.")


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
    if target:
        subprocess.run(["herdr-app", "do", "agent.focus", json.dumps({"terminal": target})], check=True)
    subprocess.run(["herdr-app", "do", "layout.switch", json.dumps({"name": NATIVE_LAYOUT})], check=True)
    print("Selected the inline native input below the terminal.")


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
            for name in [LAYOUT, NATIVE_LAYOUT]:
                if not (args.app_home / "layouts" / f"{name}.json").is_file():
                    raise ValueError("Input layout missing; rerun install")
            for mod, helpers in MOD_HELPERS.items():
                for name in ["main.js", "mod.json", *helpers]:
                    source = ROOT / "mods" / (mod + "/" + name if name in {"main.js", "mod.json"} else name)
                    installed = args.app_home / "mods" / mod / name
                    if not installed.is_file() or installed.read_bytes() != source.read_bytes():
                        raise ValueError("Input module changed; rerun install")
            if not (ROOT / "scripts/input/node_modules/@earendil-works/pi-tui/package.json").is_file():
                raise ValueError("Pi editor missing; rerun install")
            print("Herdr inputs installed")
        return 0
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"Herdr input: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
