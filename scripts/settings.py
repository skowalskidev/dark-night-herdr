#!/usr/bin/env python3
"""Apply only look-owned settings and retire legacy silent sound overrides."""
import argparse
import json
from pathlib import Path


def desired_settings(current, overlay):
    result = dict(current)
    sounds = result.get("sounds")
    if isinstance(sounds, dict):
        sounds = dict(sounds)
        for kind in ("done", "blocked"):
            if sounds.get(kind) == "sounds/silent.mp3":
                del sounds[kind]
        if sounds:
            result["sounds"] = sounds
        else:
            result.pop("sounds", None)
    result.update(overlay)
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument("settings", type=Path)
    parser.add_argument("overlay", type=Path)
    args = parser.parse_args()
    current = json.loads(args.settings.read_text())
    result = desired_settings(current, json.loads(args.overlay.read_text()))
    if args.check:
        print("same" if result == current else "differs")
    elif result != current:
        args.settings.write_text(json.dumps(result, indent=2) + "\n")


if __name__ == "__main__":
    main()
