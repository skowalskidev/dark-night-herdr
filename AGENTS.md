# Install Dark Night for Herdr (instructions for coding agents)

You are installing the Dark Night theme into the person's [Herdr](https://herdr.dev) app. Every step is
safe to run twice. Back up before you overwrite, never delete a file you did not create, and tell the
person what you changed.

## 1. Find Herdr's folder

```sh
HERDR_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
ls "$HERDR_HOME/settings.json"
```

Expect the file to exist. If the folder is missing, Herdr is not installed or has never been opened:
tell the person to install it from https://herdr.dev, open it once, then run these steps again. Stop here.

## 2. Copy the theme in

```sh
mkdir -p "$HERDR_HOME/themes"
tmp="$(mktemp)"
curl -fsSL https://raw.githubusercontent.com/skowalskidev/dark-night-herdr/main/themes/dark-night.json -o "$tmp"
python3 -c 'import json,sys; t=json.load(open(sys.argv[1])); assert len(t["ansi"]) == 16' "$tmp"
dst="$HERDR_HOME/themes/dark-night.json"
if [ -f "$dst" ] && ! cmp -s "$tmp" "$dst"; then cp "$dst" "$dst.bak.$(date +%Y%m%d%H%M%S)"; fi
cp "$tmp" "$dst" && chmod 644 "$dst" && rm "$tmp"
```

Expect no output. Herdr picks up new files in `themes/` by itself; no restart.

## 3. Set the font (ask first)

Dark Night was made with JetBrains Mono 13, weight 500, line height 1.2 (the font ships with Herdr).
Ask the person whether to use it. If yes, merge these keys into `settings.json`, keeping every other key:

```sh
cp "$HERDR_HOME/settings.json" "$HERDR_HOME/settings.json.bak.$(date +%Y%m%d%H%M%S)"
python3 - "$HERDR_HOME/settings.json" <<'PY'
import json, sys
path = sys.argv[1]
s = json.load(open(path))
s.update({"font": "JetBrains Mono", "font_size": 13, "font_weight": 500,
          "font_ligatures": False, "terminal_line_height": 1.2})
open(path, "w").write(json.dumps(s, indent=2) + "\n")
PY
```

## 4. Turn it on

If Herdr is open and `herdr-app` is on PATH:

```sh
herdr-app do app.theme '{"name":"dark-night"}'
```

Expect `"ok": true`. This sets the dark-mode theme of the layout on screen. Otherwise tell the person:
Herdr, Settings, theme, **dark-night**.

## 5. Verify

```sh
python3 -c 'import json,sys; t=json.load(open(sys.argv[1])); print(t["background"], len(t["ansi"]))' "$HERDR_HOME/themes/dark-night.json"
herdr-app status
```

Expect `#000000 16`, then a status with `"errors": []` (skip `herdr-app status` when Herdr is not
running). Report to the person: the theme file path, any `.bak` files you made, and whether the theme is
on or waits for them to pick it.

## Uninstall

1. Pick another theme in Herdr's Settings (or `herdr-app do app.theme '{"name":"graphite"}'`).
2. `rm "$HERDR_HOME/themes/dark-night.json"`
3. To undo the font, copy the newest `settings.json.bak.*` back over `settings.json`.
