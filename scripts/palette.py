#!/usr/bin/env python3
"""Write palette.md from themes/dark-night.json (the theme file is the one source)."""
import json
from pathlib import Path

root = Path(__file__).resolve().parent.parent
t = json.loads((root / "themes/dark-night.json").read_text())
names = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"]
rows = ["| Role | Hex |", "|---|---|"]
rows += [f"| {k} | `{t[k]}` |" for k in ("background", "foreground", "selection", "cursor") if k in t]
rows += [f"| ansi {i} ({'bright ' if i > 7 else ''}{names[i % 8]}) | `{h}` |" for i, h in enumerate(t["ansi"])]
rows += [f"| colors.{k} | `{v}` |" for k, v in t.get("colors", {}).items()]
(root / "palette.md").write_text(
    "# Dark Night palette\n\nGenerated from `themes/dark-night.json` by `scripts/palette.py`; "
    "edit the theme, not this file.\n\n" + "\n".join(rows) + "\n")
