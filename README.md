# Dark Night

<!-- features -->
Herdr on pure black, built around one Orchestrator agent.  
• Orchestrator first: one agent manages every other agent and space.  
• Message field: image thumbnails, file chips, skills by words in any order, a Send button.  
• Background work: each agent's subagents, shells and busy processes, with Stop and Undo.  
• PR links and a Load badge.  
• Pure black theme: pastel colours, JetBrains Mono.  
• Team section: Orchestrator (crown) and Reviewer (eye) on top.  
• Agent counts, remote tags, no focus rings.
<!-- /features -->

![Dark Night in Herdr: spaces, agents and a coding agent's pane](preview.png)

![The message field holding three pasted images as thumbnails](preview-images.png)  
Images pasted into the message field show as thumbnails; hover one for a larger view.

![The message field holding an image thumbnail and two file chips](preview-files.png)  
Any other file shows as a chip with its type icon and size.

![The Orchestrator's background subagents and shells under it in the sidebar, beside the Load badge](preview-tasks.png)  
Each agent's background subagents and shells sit under it, finished ones folded into one row, then its
busiest processes. The **Load** badge beside Agents compares the load with the core count.

## Install with an AI agent

Paste this into Claude Code, Codex or any coding agent:

```text
Install Dark Night for Herdr from this checkout. Follow AGENTS.md and verify the installation.
```

The agent runs `scripts/install.sh`, asks which of your spaces are the Orchestrator and the Reviewer, and
checks the result. [AGENTS.md](AGENTS.md) has every step.

## What's in the repo

| Part | Files | What it does |
|---|---|---|
| Theme | `themes/dark-night.json` | Black background, pastel ANSI colours, accents for remote spaces and agent roles |
| Layout | `layouts/dark-night.json`, `extras/settings.json` | Herdr's main layout with agents above spaces, JetBrains Mono 13, weight 500, line height 1.2 |
| Inline input | `mods/dark-night-input/` | Press Cmd+Shift+J to focus the message field below the active terminal. Type a slash after whitespace to choose a skill. |
| Role marks | `mods/dark-night-spaces.patch`, `mods/dark-night-agents.patch`, `mods/roles.js`, `agent-roles.example.json` | The Orchestrator space gets a gold crown, the Reviewer a violet eye, and both sit in a **Team** section at the top of Agents whatever their status |
| Remote tags | `mods/dark-night-spaces.patch`, `mods/dark-night-agents.patch` | Spaces and agents on another machine get a blue cloud and the machine name |
| Background work | `mods/dark-night-agents.patch`, `mods/background.js` | Under each local agent: its Claude Code background subagents and shells, its busiest processes and a PR link; a **Load** badge beside Agents. See [The Agents sidebar](#the-agents-sidebar) |
| Notifications | Herdr’s shipped `toast` mod and bundled sounds | Native notifications for agents, without custom filtering or replacement sound playback |

The sidebar mods start from Herdr's shipped `spaces` and `agents` mods ([mod API](https://herdr.dev)).
The repo tracks their complete files and patches; the installer uses the checkout's exact versions. Which spaces count as Orchestrator and Reviewer comes from
`agent-roles.json` in Herdr's folder, or the file the `agent_roles` key in `settings.json` names.

The repo is also a Herdr layout share (topic `herdr-layout`, listed at herdr.dev/layouts):
`layouts/dark-night.json`, the whole mod folders in `mods/dark-night-*/`, [RECIPE.md](RECIPE.md) (the brief an agent
builds the layout from with an empty folder) and `preview.png`. `scripts/capture.sh` keeps the mod folders
in step with the patches.

## Install by hand

1. Open Herdr on macOS. From this checkout, with Node.js 22.19 or newer, Python 3 and Xcode Command Line Tools available, run:

   ```sh
   bash scripts/install.sh
   ```

   Expect `dark-night: done`. Changed theme, layout and sidebar files are backed up before replacement.

2. Edit `~/.config/herdr-app/agent-roles.json` so the two `space` names match your Orchestrator and Reviewer
   spaces. `bash scripts/install.sh --check` exits 0 when everything is in place.

Only the colours? Copy `themes/dark-night.json` into `~/.config/herdr-app/themes/` and pick **Dark Night**
in Settings.

![Dark Night terminal colours](assets/preview.png)

## Using the message field

Press **Cmd+Shift+J** to focus the field. Type `please /verify` and choose an installed skill. Words match in
any order, across dashes and colons: `/full ship`, `/ship full` and `/sk:ship full` all find `sk:ship-full-detailed-workflow`.
**Enter** accepts an open suggestion. A separate Enter submits the draft to its pinned terminal.
**Shift+Enter** adds a line. **Ctrl+P** and **Ctrl+N** browse the recipient’s history.

The **Send** button at the right edge submits the draft as typed. While a delivery is still waiting on the
agent, it reads **Send now**: that cancels the waiting delivery and sends it again, only when the agent
confirms nothing was typed yet.

Paste an image or drop any readable local file. An image shows as a thumbnail: hover for a larger preview,
click to open the original. Any other file shows as a chip with its type icon and size: hover a text file for its
first lines, click to show it in Finder. Use × to remove an attachment.
The next draft remains editable during delivery. If delivery is unconfirmed, the affected drafts
return for review. [Input implementation and verification](scripts/input/README.md).

## The Agents sidebar

Under each local agent, one row per Claude Code background subagent or shell, with its age:

- **Working**: a spinner.
- **Queued**: the task waits on purpose and says why. A process publishes a wait beacon
  (`~/.local/state/herdr/waits/<pid>.json`: pid, what, reason, beat, every) while it waits.
- **Stale**: red, after 30 min with no heartbeat and no new output. A stale shell shows **Stop**. After 10 s,
  unless **Undo** is clicked, its own process group (the shell Claude Code started for it) gets SIGTERM.
  A task stale for over an hour posts one Herdr toast.
- **Finished**: folded into one **N finished** row for a day, then moved to **Finished history** (in the
  menu behind the sort icon, kept 30 days).

Below the tasks, the agent's busiest processes with their CPU %. A worker whose branch, or whose name
(`pr-123-ship`), has an open or merged PR shows **#N** in GitHub's colours and links to it (gh, each branch
at most once per 5 min). The **Load** badge compares the 1-minute load average with the core count. The
sidebar reads process names only, never their arguments.

## Palette

Black background (`#000000`), soft foreground (`#d2d4d9`) and muted pastels: rose `#dc8c95`, sage `#a6bd91`,
sand `#d8be87`, steel `#96b2d7`, lilac `#b5a2ce`, teal `#8cbdc3`. Every value: [palette.md](palette.md).

The `colors` block also sets accents some Herdr mods read: `remote` (`#7ab8f5`) for spaces on another machine,
`orchestrator` (`#f2c46d`) and `reviewer` (`#c9a3f5`) for agent roles. Herdr ignores names it doesn't use.

## Keeping this repo current

```sh
scripts/capture.sh      # copy the live look from Herdr's folder back into this repo
scripts/palette.py      # rewrite palette.md from the theme
scripts/features.py     # copy the feature list above into RECIPE.md (the herdr.dev card)
scripts/screenshot.sh   # retake assets/preview.png (terminal colours)
scripts/workspace.sh    # retake preview.png: installs from this repo into a throwaway window
scripts/workspace.sh --images   # retake preview-images.png: the same window, three images pasted
scripts/workspace.sh --files    # retake preview-files.png: an image and two other files pasted
scripts/workspace.sh --tasks    # retake preview-tasks.png: stand-in background work under the Orchestrator
scripts/readme-check.py         # fail a branch that changes what users see without README.md or a preview
```

Both screenshot
scripts use their own Herdr folder and hc session with stand-in programs, so an image never shows real
work. `workspace.sh` also uses a stand-in home with neutral repos and worktrees, runs its stand-in agents as
`claude` with hc-run children, and frames Herdr's own render in the window's macOS chrome
(`scripts/window.swift`). Before shooting, `scripts/settle.py` waits until the terminal keeps its pane's
size for 1 s, the stand-in has drawn at that width and the agent icons have loaded (30 s, then it fails).
With `--tasks` the Orchestrator's stand-in also runs `scripts/demo-tasks.sh`: stand-in background records and
one busy process, with no files written. With `--images` it pastes `scripts/demo-images/` (with `--files`, one
image and `scripts/demo-files/`) into the message field from its own named pasteboard (never your clipboard).
`--images`, `--files` and `--tasks` bring the window to the front once, which needs the Automation permission
for System Events.
Both need Herdr on macOS; `workspace.sh` also needs swiftc and screen recording allowed for your terminal. `node mods/roles.test.mjs` tests the role rules.

The installer removes only the old theme-owned silent sound paths; other alert preferences remain unchanged.

## License

[MIT](LICENSE)

