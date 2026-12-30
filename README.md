# Dark Night

<!-- features -->
Herdr on pure black, built around one Orchestrator agent.  
• Orchestrator first: one agent runs every other agent and space.  
• Message field: thumbnails, file chips, file picker, skills by words in any order, a Send button.  
• Background work: subagents, shells, busy processes, Stop and Undo.  
• PR links and a Load badge.  
• Pure black theme: pastel colours, JetBrains Mono.  
• Team section: Orchestrator (crown) and Reviewer (eye) on top.  
• Profile sections, agent counts, remote tags, no focus rings.
<!-- /features -->

![Dark Night in Herdr: Team and Spaces each split into Personal, Acme Labs and Client sections, a coding agent's pane](preview.png)  
With profiles set up, Team and Spaces each split into a section per profile (here Personal, Acme Labs and a
folded Client with one agent waiting). Right-click a header to rename it.

![The Orchestrator's background subagents and shells under it in the sidebar, a worker on the machine cloud-box with its own background row, the Load badge and the message field's skill menu](preview-tasks.png)  
Each agent's background subagents and shells sit under it, finished ones folded into one row, then its
busiest processes. A stale shell shows **Stop**, a waiting one **queued** with its reason. A worker on another
machine (here `atlas-tiles` on `cloud-box`) shows its own background work under it too. The **Load** badge
beside Agents compares the load with the core count. In the message field, a slash then words in any order
lists the matching skills.

![The message field holding two pasted images as thumbnails and two file chips](preview-attachments.png)  
Images pasted into the message field show as thumbnails (hover one for a larger view); any other file shows as
a chip with its type icon and size.

## Use it with the agent config

Dark Night is made beside [dotagents](https://github.com/skowalskidev/dotagents), a config for Claude Code and Codex. Use both together:
the config starts and steers the agents, Dark Night shows them (who leads, which agents work, what waits on you).

| | Dark Night alone | With the agent config |
|---|---|---|
| Orchestrator and Reviewer | you name the spaces yourself | the config labels them, the marks follow |
| Waiting work | busy or idle | also **queued**, with its reason |
| Updates | you run the installer | the running look follows `main` by itself |

Each works without the other.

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
| Inline input | `mods/dark-night-input/` | Press Cmd+Shift+J to focus the message field below the active terminal, Cmd+Shift+A to attach files. Type a slash after whitespace to choose a skill. |
| Role marks | `mods/dark-night-spaces.patch`, `mods/dark-night-agents.patch`, `mods/roles.js`, `agent-roles.example.json` | Role agents (a `role=` label, or a space or tab named exactly as the role) get a gold crown or a violet eye and sit in a **Team** section at the top of Agents whatever their status |
| Quiet tabs | `mods/dark-night-agents.patch`, `mods/settle.js` | An agent tab with no activity for 3 days is put away once with Herdr's own `tab.settle` (still running; back when an agent needs you). One you bring back stays until something new happens in it. `"quiet_tab_days"` in `settings.json` sets the days; `0` turns it off |
| Profile sections | `mods/dark-night-spaces.patch`, `mods/dark-night-agents.patch`, `mods/profiles.js`, `mods/profile-ui.js` | With `profile=` labels or `profile_command` in `settings.json`, spaces and the Team's role agents sit under a quiet, foldable section per profile. See [Profile sections](#profile-sections) |
| Remote tags | `mods/dark-night-spaces.patch`, `mods/dark-night-agents.patch` | Spaces and agents on another machine get a blue cloud and the machine name |
| Background work | `mods/dark-night-agents.patch`, `mods/background.js`, `mods/remote.js` | Under each local agent, and under each worker on another machine: its Claude Code background subagents and shells and its busiest processes. Local agents also get a PR link; a **Load** badge sits beside Agents. See [The Agents sidebar](#the-agents-sidebar) |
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

To keep the running look on the newest `main`, let something that already runs on your computer call
`python3 scripts/update-live.py` after it has pulled this repo. It waits for a pause in your typing, makes a backup,
installs, checks, and puts the backup back if anything fails.

## Using the message field

Unsent text and attachments stay in the field, per terminal, when the look is updated.

Press **Cmd+Shift+J** to focus the field. Type `please /verify` and choose an installed skill. Words match in
any order, across dashes and colons: `/full ship`, `/ship full` and `/sk:ship full` all find `sk:ship-full-detailed-workflow`.
**Enter** accepts an open suggestion. A separate Enter submits the draft to its pinned terminal.
Each opening refreshes the skill list in the background, even when folder-change notifications are missed.
**Shift+Enter** adds a line. **Ctrl+P** and **Ctrl+N** browse the recipient’s history.
The field grows to 4 lines on its own. Drag its top edge to make it taller: the text then fills the box, and
that height stays for that terminal until you drag it back down.

The **Send** button at the right edge submits the draft as typed. While a delivery is still waiting on the
agent, it reads **Send now**: that cancels the waiting delivery and sends it again, only when the agent
confirms nothing was typed yet.

Paste an image, drop any readable local file, or click the **paperclip** left of the field (**Cmd+Shift+A**)
to pick files in the macOS file picker, several at once; Desktop, where screenshots land, is in its sidebar.
Picked files attach exactly as dropped ones do. An image shows as a thumbnail: hover for a larger preview,
click to open the original. Any other file shows as a chip with its type icon and size: hover a text file for its
first lines, click to show it in Finder. Use × to remove an attachment.
A script can paste the clipboard into the field without focusing it: `herdr-app do dark-night-input.import`
(a slash query it inserts opens the skill list).
The next draft remains editable during delivery. If delivery is unconfirmed, the affected drafts
return for review. [Input implementation and verification](scripts/input/README.md).

## Profile sections

If you work for several companies or clients from one window, the Spaces list and the Agents sidebar's Team can
group by profile: a hairline above each group and a small muted header with a fold chevron, nothing more. A
profile's spaces stay together whatever machine they run on; a remote row names its machine. Spaces with no
profile keep the machine headers.

The layout follows Herdr's own: a space is a place (a project folder on one machine) and its agents are tabs.
Each profile has a space named after it ("Personal", "Acme") with its **Orchestrator** tab, and a
**Reviewer** is a tab in the space of the repo it reviews. A role agent carries the labels
`role=<role> profile=<name>`, for example `hc run --label role=orchestrator --label profile=acme ...`.
Team shows one agent per role and profile. A labelled agent always holds its role; an unlabelled one named after
a role holds it only while its profile has no labelled agent of that role. So after a handover (the labels moved
to a successor, say a Codex Orchestrator when Claude's quota runs out) the old agent, still in its tab named
Orchestrator, drops to an ordinary row.

Where a space's or agent's profile comes from, first that answers:

1. A Herdr label `profile=<name>` on a terminal (`hc label <terminal> profile=acme`, or `hc run --label`). For a
   space, any terminal in it counts, its background workers too. Works on every machine.
2. On this computer, a command in `~/.config/herdr-app/settings.json`:

   ```json
   "profile_command": "python3 ~/bin/profile.py --cwd {folder}"
   ```

   Herdr runs it through `sh` for each space's folder (`{folder}` becomes that folder, already quoted: leave it
   unquoted). It prints one line, `name<TAB>label<TAB>class` (for example `acme`, `Acme`, `work`), and exits 0.
   Each folder is asked once, then again when the spaces mod would look at its git (a `cd`, a finished
   command, a commit), six at a time and at most 5 s each.
3. Otherwise none: such spaces go last, under a rule (or their machine's header).

Sections show only when more than one profile is present. Click a header to fold it; the folded state is kept.
A folded header shows how many of its agents wait on you. A missing or broken label, command or setting leaves
the list exactly as before.

Team does the same for its role agents, found by their `role=` label: each profile's Orchestrator, then its
projects' Orchestrators (the row shows the project), then its Reviewer, with their workers under them. An
unlabelled agent in a space or tab named exactly as a role (`agent-roles.json`) still counts. An agent with a `role=` label shows
even when its program never told Herdr a state, as can happen to a chat resumed after a restart of the computer.

Right-click a header and choose **Rename…** (Enter saves, Esc cancels). It runs `profile_edit_command` with the
profile's name and the new label as `$1` and `$2`, never pasted into the command text, then the profile command
runs again. Without the key the menu doesn't open.

```json
"profile_edit_command": "python3 ~/bin/profile.py edit \"$1\" --label \"$2\""
```

## The Agents sidebar

Under each local agent, one row per Claude Code background subagent or shell, with its age:

- **Working**: a spinner.
- **Queued**: the task waits on purpose and says why. A process publishes a wait beacon
  (`~/.local/state/herdr/waits/<pid>.json`, [format](docs/wait-beacon.md)) while it waits.
- **Stale**: red, after 30 min with no heartbeat and no new output. A stale shell shows **Stop**. After 10 s,
  unless **Undo** is clicked, its own process group (the shell Claude Code started for it) gets SIGTERM.
  A task stale for over an hour posts one Herdr toast.
- **Finished**: folded into one **N finished** row for a day, then moved to **Finished history** (in the
  menu behind the sort icon, kept 30 days).

Below the tasks, the agent's busiest processes with their CPU %. A worker whose branch, or whose name
(`pr-123-ship`), has an open or merged PR shows **#N** in GitHub's colours and links to it (gh, each branch
at most once per 5 min). The **Load** badge compares the 1-minute load average with the core count. The
sidebar reads process names only, never their arguments.

### Workers on other machines

A worker on another machine (`hc run --on <machine>`) shows its state, its machine and the same background rows
as a local agent, right under it. One whose lead isn't in the list gets a row in an **Other machines** section at
the end.

Herdr fixes a worker's parent when it starts. When its lead ended and another one took over, label the worker with
the new lead's address, `hc label build/t3 lead=t7`: it then stands under that lead for as long as it lives. A bare
address is a terminal on the computer whose window you look at.

- Each machine is asked at most once per refresh (every 10 s, only while the window shows), in the background: the
  local rows never wait for it. It reads process names, file times, session records and wait beacons, never arguments.
- A machine that can't be reached keeps its last known rows, greyed and still, with **old 5m** beside its name.
  They go when it answers again without those workers, and they aren't kept across a restart of Herdr.
- There is no **Stop**, PR link or stale toast for work on another machine, and its load is not in the **Load** badge.
- A row that involves another machine keeps its name readable. When it gets crowded it drops the CPU %, then shows
  one total for local and other-machine workers (the split is in the tooltip), then drops the age. Rows with only
  local work don't change.

## What each preview shows

Each phrase of the feature list above and the preview that shows it. `scripts/features.py --check` fails when a
part of the list has no row here, or a row's image is missing from this README.

| Feature | Preview | Seeded by |
|---|---|---|
| Orchestrator first | `preview.png`, `preview-tasks.png` | stand-in agents, and `hc run` children after the first shot |
| thumbnails | `preview-attachments.png` | `scripts/demo-images/` pasted |
| file chips | `preview-attachments.png` | `scripts/demo-files/` pasted |
| file picker | `preview-attachments.png`, `preview.png` | none: the paperclip left of the field is always shown |
| skills by words in any order | `preview-tasks.png` | stand-in skills under the stand-in home |
| Send button | `preview.png` | none: always shown |
| subagents | `preview-tasks.png` | `scripts/demo-tasks.sh` records and transcripts, one of them for a worker on the stand-in machine `cloud-box` |
| shells | `preview-tasks.png` | `scripts/demo-tasks.sh` records and held output files |
| busy processes | `preview-tasks.png` | `tile-render` spinning one core |
| Stop and Undo | `preview-tasks.png` | a stale held shell output (Stop; Undo shows after a click) |
| PR links | `preview.png` | `scripts/demo-gh.sh` (open green, merged purple) |
| Load badge | `preview.png`, `preview-tasks.png` | the machine's real load |
| Pure black theme | `preview.png` | none |
| JetBrains Mono | `preview.png` | none |
| Team section | `preview.png` | Orchestrator tabs in profile spaces, Reviewer tabs in the repos they review, `role=` labels, Acme mid-handover (the labelled Codex Orchestrator in Team, the old one an ordinary row) |
| Profile sections | `preview.png` | `scripts/demo-profile.sh` (Personal, Acme, Client), `scripts/demo-profile-edit.sh` (Acme renamed), `profile=` labels (a remote space), Client folded with its Reviewer waiting |
| agent counts | `preview.png` | stand-in agents |
| remote tags | `preview.png`, `preview-tasks.png` | the stand-in machine `cloud-box` (a space on it, and after the first shot a worker) |
| no focus rings | `preview.png` | none |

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
scripts/workspace.sh --all      # retake preview.png, preview-tasks.png and preview-attachments.png from one throwaway window, then show which changed
scripts/preview-diff.py         # which previews a retake changed: same, new, removed or changed with a crop
scripts/readme-check.py         # fail a branch that changes what users see without README.md or a preview
```

Both screenshot
scripts use their own Herdr folder and hc session with stand-in programs, so an image never shows real
work. `workspace.sh` also uses a stand-in home with neutral repos and worktrees, runs its stand-in agents as
`claude` with hc-run children, and frames Herdr's own render in the window's macOS chrome
(`scripts/window.swift`). Before shooting, `scripts/settle.py` waits until the terminal keeps its pane's
size for 1 s, the stand-in has drawn at that width and the agent icons have loaded (30 s, then it fails).
It opens one window, seeds it once and takes its three shots by changing what shows, with no network and
nothing of yours: a stand-in `gh` (`scripts/demo-gh.sh`) answers the PR lookups with open and merged PRs,
`profile_command` runs `scripts/demo-profile.sh` and `profile_edit_command` `scripts/demo-profile-edit.sh`.
Three profile spaces (Personal at the home folder, Acme renamed Acme Labs, Client folded with a waiting
agent) hold the Orchestrator tabs, each Reviewer is a tab in the repo it reviews, Acme is mid-handover (a
labelled Codex Orchestrator beside the old, unlabelled one) and a remote space is found by its `profile=` label. After the first shot the leads get
their `hc run` children, the Orchestrator also one on the stand-in machine `cloud-box` (`sh -c` on this computer,
so no other machine is contacted) with one background row, and the Orchestrator's stand-in starts `scripts/demo-tasks.sh` (stand-in background records with seeded session,
transcript, output and wait-beacon files: working, stale with Stop, queued, finished, and one busy process)
and the message field gets a skill query, then the rest of the message with `scripts/demo-images/` and
`scripts/demo-files/`, from its own named pasteboard (never your clipboard). The stand-in home is cached in
`/tmp/dns/<hash of the seed scripts>` and reused while they are unchanged. The window opens behind
yours and never comes to the front: it fills the message field with the input mod's `import` command, and the
Agents sidebar scans though the window is covered.
Both need Herdr on macOS; `workspace.sh` also needs swiftc, screen recording allowed for your terminal and an
unlocked screen (it stops at once when the screen is locked). `node mods/roles.test.mjs` tests the role rules.

The installer removes only the old theme-owned silent sound paths; other alert preferences remain unchanged.

## License

[MIT](LICENSE)

