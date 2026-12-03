# Dark Night

A pure black look for [Herdr](https://herdr.dev) with soft pastel colours: the theme, plus the layout,
sidebar mods and alert settings that go with it.

![Dark Night in Herdr: spaces, agents and a coding agent's pane](preview.png)

## Install with an AI agent

Paste this into Claude Code, Codex or any coding agent:

```text
Install the Dark Night theme for Herdr from https://github.com/skowalskidev/dark-night-herdr. Follow its AGENTS.md.
```

The agent runs `scripts/install.sh`, asks which of your spaces are the Orchestrator and the Reviewer, and
checks the result. [AGENTS.md](AGENTS.md) has every step.

## What you get

| Part | Files | What it does |
|---|---|---|
| Theme | `themes/dark-night.json` | Black background, pastel ANSI colours, accents for remote spaces and agent roles |
| Layout | `layouts/simon.json`, `extras/settings.json` | Herdr's main layout with JetBrains Mono 13, weight 500, line height 1.2 |
| Role marks | `mods/simon-spaces.patch`, `mods/simon-agents.patch`, `mods/roles.js`, `agent-roles.example.json` | The Orchestrator space gets a gold crown, the Reviewer a violet eye, and both sit in a **Team** section at the top of Agents whatever their status |
| Remote tags | `mods/simon-spaces.patch`, `mods/simon-agents.patch` | Spaces and agents on another machine get a blue cloud and the machine name |
| Quiet workers | `mods/simon-toast.patch`, `sounds/`, `extras/settings.json` | Only the Orchestrator and the Reviewer toast and sound when they finish or need you, with Herdr's own sounds; other agents stay listed but silent |

The mods are patches over Herdr's shipped `spaces`, `agents` and `toast` mods (Herdr's [mod API](https://herdr.dev)),
so Herdr updates keep arriving. Which spaces count as Orchestrator and Reviewer comes from
`agent-roles.json` in Herdr's folder, or the file the `agent_roles` key in `settings.json` names.

The repo is also a Herdr layout share (topic `herdr-layout`, listed at herdr.dev/layouts):
`layouts/simon.json`, the whole mod folders in `mods/simon-*/`, [RECIPE.md](RECIPE.md) (the brief an agent
builds the layout from with an empty folder) and `preview.png`. `scripts/capture.sh` keeps the mod folders
in step with the patches.

## Install by hand

1. Open Herdr, then run:

   ```sh
   git clone https://github.com/skowalskidev/dark-night-herdr.git ~/dev/dark-night-herdr
   bash ~/dev/dark-night-herdr/scripts/install.sh
   ```

   Expect `dark-night: done`. Anything it replaced is kept as `<file>.bak.<time>`.

2. Edit `~/.config/herdr-app/agent-roles.json` so the two `space` names match your Orchestrator and Reviewer
   spaces. `bash scripts/install.sh --check` exits 0 when everything is in place.

Only the colours? Copy `themes/dark-night.json` into `~/.config/herdr-app/themes/` and pick **dark-night**
in Settings.

![Dark Night terminal colours](assets/preview.png)

## Palette

Black background (`#000000`), soft foreground (`#d2d4d9`) and muted pastels: rose `#dc8c95`, sage `#a6bd91`,
sand `#d8be87`, steel `#96b2d7`, lilac `#b5a2ce`, teal `#8cbdc3`. Every value: [palette.md](palette.md).

The `colors` block also sets accents some Herdr mods read: `remote` (`#7ab8f5`) for spaces on another machine,
`orchestrator` (`#f2c46d`) and `reviewer` (`#c9a3f5`) for agent roles. Herdr ignores names it doesn't use.

## Keeping this repo current

```sh
scripts/capture.sh      # copy the live look from Herdr's folder back into this repo
scripts/palette.py      # rewrite palette.md from the theme
scripts/screenshot.sh   # retake assets/preview.png (terminal colours)
scripts/workspace.sh    # retake preview.png: installs from this repo into a throwaway window
```

The author's config runs these whenever the live look changes and pushes the result. Both screenshot
scripts use their own Herdr folder and hc session with stand-in programs, so an image never shows real
work. `workspace.sh` also uses a stand-in home with neutral repos and worktrees, runs its stand-in agents as
`claude` with hc-run children, and frames Herdr's own render in the window's macOS chrome
(`scripts/window.swift`). Before shooting, `scripts/settle.py` waits until the terminal keeps its pane's
size for 1 s, the stand-in has drawn at that width and the agent icons have loaded (30 s, then it fails).
Both need Herdr on macOS; `workspace.sh` also needs swiftc and screen recording allowed for your terminal. `node mods/roles.test.mjs` tests the role rules.

The sounds in `sounds/herdr-*.mp3` are Herdr's own (herdr-app `assets/sounds`, Apache-2.0).

## License

[MIT](LICENSE)

## Input trial

The local trial offers two inputs below the terminal: the unmodified Pi TUI Editor and Herdr’s
built-in GPUI textarea. Both use one runtime skill matcher, clipboard reader and delivery backend.
The GPUI trial is a compact field in the same window. No separate composer window is opened.

Install from this repository after the theme is installed and Herdr is open:

```sh
bash scripts/install.sh --input-trial
```

Expect `Herdr inputs installed`. The input-only installer preserves the current theme and alerts.
It installs the locked MIT Pi-TUI 1.8.0 dependency locally and compiles clipboard/font helpers with
Xcode Command Line Tools. Node 22.19 or newer is required. No global package or login item is added.

- **Pi:** Cmd+Shift+I selects the Pi layout and focuses its input.
- **Inline GPUI:** Cmd+Shift+J selects the compact inline field. The **Native input** control also selects it.
- **Check:** `bash scripts/install.sh --check-input-trial`. Expect exit 0.

Enter accepts an open completion, then the next Enter sends. Shift+Enter adds a newline. Pi recalls history at the draft boundary.
The GPUI field uses Ctrl+P/Ctrl+N, or Up/Down with an empty draft or while browsing history. Each draft and submitted snapshot stays with its recipient.
Typing stays available while delivery is pending. An unconfirmed send restores the affected drafts
for review and is never retried automatically. Herdr’s own draft/dialog guards still apply.

Try both inputs:

1. Type `please /verify`, then accept a skill. Expect earlier text to remain.
2. Type ` /full` and accept another skill. Expect both completed references in the draft.
3. Copy an iPhone screenshot and paste into the field. Expect an image chip before sending.

Images persist under `${XDG_STATE_HOME:-~/.local/state}/dark-night-herdr/input/` with 0700 directories
and 0600 files. Both inputs try image bytes, file URLs and paste-compatible promises, in that order.
Normal image files can be dropped. An inaccessible file-only clipboard item still needs a readable
representation from its source. Only the user answers a macOS privacy prompt; no Full Disk Access
is requested. Physical Universal Clipboard and external promised-file drags remain manual checks.

GPUI suggestions use a bounded scrolling popup anchored to the field. Herdr’s public API exposes no
textarea caret rectangle, AppKit embedding or per-field ligature feature control. The GPUI trial
uses the terminal family, weight and size, with a shared metric helper for row/cell dimensions.
Its renderer may round fractional row heights to logical pixels. Pi inherits the terminal renderer.
The current terminal API has no atomic identity-check-and-send operation.

After choosing a frontend, remove the other frontend and its code.
[Implementation and checks](scripts/input/README.md).
