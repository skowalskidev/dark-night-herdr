#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
python3 "$root/scripts/input/backend.test.py"
python3 "$root/scripts/input/install.test.py"
npm test --prefix "$root/scripts/input"
node --test "$root/mods/pi-input/main.test.mjs"
if [ "${1:-}" = --native ]; then
  scratch="$(mktemp -d)"
  trap 'rm -rf "$scratch"' EXIT
  xcrun swiftc -parse-as-library "$root/scripts/input/Clipboard.swift" -o "$scratch/clipboard"
  xcrun swiftc -parse-as-library -D CLIPBOARD_TEST "$root/scripts/input/Clipboard.swift" "$root/scripts/input/Clipboard.test.swift" -o "$scratch/clipboard-test"
  "$scratch/clipboard-test" "$scratch/clipboard"
  xcrun swiftc -parse-as-library -D CLIPBOARD_TEST -D NATIVE_TEST "$root/scripts/input/Clipboard.swift" "$root/scripts/input/NativeInput.swift" "$root/scripts/input/NativeInput.test.swift" -o "$scratch/native-test"
  cd "$root"
  "$scratch/native-test"
fi
