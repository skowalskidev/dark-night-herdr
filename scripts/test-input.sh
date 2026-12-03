#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
python3 "$root/scripts/input/backend.test.py"
python3 "$root/scripts/input/install.test.py"
npm test --prefix "$root/scripts/input"
node --test "$root/mods/pi-input/main.test.mjs" "$root/mods/native-input/main.test.mjs"
if [ "${1:-}" = --native ]; then
  scratch="$(mktemp -d)"
  trap 'rm -rf "$scratch"' EXIT
  xcrun swiftc -parse-as-library "$root/scripts/input/Clipboard.swift" -o "$scratch/clipboard"
  xcrun swiftc -parse-as-library -D CLIPBOARD_TEST "$root/scripts/input/Clipboard.swift" "$root/scripts/input/Clipboard.test.swift" -o "$scratch/clipboard-test"
  "$scratch/clipboard-test" "$scratch/clipboard"
  xcrun swiftc -parse-as-library -D FONT_METRICS_TEST "$root/scripts/input/FontMetrics.swift" "$root/scripts/input/FontMetrics.test.swift" -o "$scratch/metrics-test"
  "$scratch/metrics-test" "$root/assets/input-fonts"
fi
