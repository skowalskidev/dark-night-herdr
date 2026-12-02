# Dark Night (simon layout)

Herdr's main window on pure black: spaces and agents in a dark sidebar on the left, the active tab's panes
in rounded frames on the right, JetBrains Mono 13 throughout. Two spaces have a role. The space named
`Orchestrator` gets a gold crown and the one named `Reviewer` a violet eye, and their agents sit in a
**Team** section at the top of Agents whatever their status. Only those two make a sound or a toast when
they finish or need you; every other agent stays listed but quiet. Anything on another machine carries a
blue cloud and the machine's name.

![Dark Night (simon layout)](preview.png)

## What you see

Left to right, then top to bottom:

- **Sidebar**, 268px wide, fixed (not resizable, min 44, max 480), on `chrome` (`#040405`):
  - **Brand bar**, 46px: Herdr's logo and name, search and sidebar toggle. Drags the window. The macOS
    traffic lights sit at (12, 16); there is no title bar.
  - **Spaces**, half of the remaining height (min 90px). A header per machine: `This computer` with a
    monitor icon, or a remote machine with a 13px cloud and its name, both in `remote` (`#7ab8f5`). Each
    space row: an 18px rounded (5px) square avatar in the space's colour (default `#22a99a`) with its
    first letter in bold white 10.5px, the name, then the git branch on the right in dim text. Worktrees
    sit under their space, indented 22px behind a branch icon, names in `muted`. The `Orchestrator` row's
    name is gold (`#f2c46d`) with a 13px crown after it; `Reviewer` is violet (`#c9a3f5`) with an eye. A
    space on another machine has a 13px blue cloud after its name.
  - **Agents**, the other half (min 90px). Sections in this order: **Team** (the Orchestrator's and
    Reviewer's agents, in that order), **Pinned**, then **Needs you**, **Done**, **Working**, **Idle**
    (or one group per space when sorted that way). Each row: the program's 16px icon, the name, how long
    since its status changed (`<1m`), then its status mark. Team rows show the space name in its role
    colour with an 11px crown or eye, then `· <what it's doing>` in dim text. Sub-agents hang under
    their lead, indented 39px with tree lines. A row on another machine ends with an 11px cloud and the
    machine name in 10px `remote` text; sub-agents too.
  - **Footer**, 69px: `Settings` and `Add machine`.
- **Work area**, the rest, on `canvas` (`#060708`), split from the sidebar by a 1px `border` line:
  - **Tabs**, 42px: the space's tabs, each with its agent's icon and status. Drags the window.
  - **Panes**, padded 8px with 8px gaps: each pane in a frame with 10px corners, a 1px `border` outline
    (1px `accent` when focused) and a 30px header always shown (program, folder). Even a lone pane gets
    the frame. Terminals are black (`#000000`) with text `#d2d4d9`, padded 14px by 12px, line height 1.2,
    JetBrains Mono 13 at weight 500.
  - **Side panel**, 368px (280 to 900), hidden until opened: Files and Changes stacked, Files first.
  - **Status bar**, 28px: machine, branch, agent count, `⌘⇧P commands`.

Palette: `themes/dark-night.json`. Chrome text `#c4c6cc`, popovers `#141518`, raised `#1a1b1e`, ANSI
pastels (rose `#dc8c95`, sage `#a6bd91`, sand `#d8be87`, steel `#96b2d7`, lilac `#b5a2ce`, teal
`#8cbdc3`). The status colours (`working`, `done`, `blocked`, `idle`) are the ones Herdr derives from it.

## How it behaves

- **Agent status marks** (Agents list): working is a 12px spinner turning every 900ms in `working`;
  blocked is a `Needs you` pill (18px tall, 5px corners, `blocked` text on `blocked` at 15% opacity), or
  a 14px `!` square under a header that already says Needs you; done is a filled 7px dot; idle is a 7px
  ring with a 1.5px edge. A folded section header shows its count and its most urgent mark.
- **Collapsed sidebar** (44px rail): each space is its number, with a `●` in its status colour when
  blocked or done and `·` otherwise.
- **Team never moves.** The two role agents stay in Team whether working, done or blocked; everyone else
  moves between Needs you, Done, Working and Idle as their status changes.
- **Sounds and toasts.** A role space's top-level agent plays Herdr's done sound when it finishes while
  you're looking elsewhere, and its request sound when it becomes blocked, and shows Herdr's toast.
  A finish you watched (working to idle) is silent, as in stock Herdr. Workers, including sub-agents a
  role agent starts, make no sound and their toasts close before they show. With no roles file, every
  top-level agent pings, as stock Herdr.
- **Roles are read live.** Editing `agent-roles.json` (or the file `settings.json`'s `agent_roles`
  names) moves the crown, eye and Team section within a second; deleting it clears them.
- **Clicks and keys** are Herdr's own: a space row selects it, an agent row focuses its pane, hovering an
  agent row swaps its time for a pin button, a section header folds it, the icon by `Agents` opens the sort
  menu (Priority or Grouped by space). No keys are added or changed.

## Built from

- **`layouts/simon.json`**, a `layout.clone` of the shipped `main` (0.1.18). Root `row` with
  `background: canvas`, `titlebar: none`, `traffic_lights: [12, 16]`, `terminal_padding: [14, 12]`,
  `divider: {width 1, color border}`, `font: JetBrains Mono`, `font_size: 13`, `font_weight: 500`,
  `terminal_line_height: 1.2`, `toast: simon-toast`.
  - `sidebar` column, `{px: 268}`, `min 44`, `max 480`, `background: chrome`, `resizable: false`:
    `brand` (`workspace-chrome`, 46px, `window_drag`), `sidebar-lists` column of `spaces`
    (`simon-spaces`, weight 1, min 90) and `agents` (`simon-agents`, weight 1, min 90), `sidebar-footer`
    (`workspace-chrome` with props `{footer: true}`, 69px).
  - `work` column, `resizable: false`: `tabs` (`tabs`, 42px, `window_drag`); `work-body` row
    (padding 8, gap 8) of `main` (`tab: active`, pane frames: header `pane` mod, height 30, top,
    `reveal: always`; `background: background`; border 1 `border`; focus 1 `accent`; radius 10; gap 8;
    `lone: true`) and `panel` column (368px, min 280, max 900, `hidden`) holding a `stack` of `files`
    and `changes`, `active: files`; `status` (`workspace-status`, 28px).
- **`mods/simon-spaces/`**, `mod.clone` of `spaces`: role colour and icon on the role spaces' names,
  `muted` worktree names, a `remote`-tinted cloud on remote machine headers and space rows, machine
  names in `remote`. Runs `git` and `hc machine ls` (as the shipped mod does).
- **`mods/simon-agents/`**, `mod.clone` of `agents`: the Team section first in the order handed to
  `setAgentOrder`, role colour and icon on Team rows and role space headers, the cloud and machine tag on
  every remote row (sub-agents too), and `playSound("sounds/herdr-done.mp3" | "sounds/herdr-blocked.mp3")`
  for role agents.
- **`mods/simon-toast/`**, `mod.clone` of `toast`: decides once in `init` whether a toast for
  `agent.focus` belongs to a role agent; a worker's closes with `closeOverlay`.
- **`roles.js`**, one copy in each mod folder: finds the roles file (`settings.json` `agent_roles`, `~/`
  allowed, relative to Herdr's folder; else `agent-roles.json`), parses
  `{"roles": [{"role": "orchestrator", "space": "Orchestrator"}, {"role": "reviewer", "space": "Reviewer"}]}`
  and follows it with `watchFolder`. Uses `readTextFile`, `home`, `appHome`, `watchFolder`, `agents`,
  `terminals` (a terminal with a `parent` is a sub-agent).
- **Shipped mods used as they are:** `workspace-chrome` (brand, footer, and its `monitor`, `branch`,
  `spinner`, `pin`, `chevron-right` icons), `tabs`, `pane`, `files`, `changes`, `workspace-status`.
- **Theme** `themes/dark-night.json`, shown with `app.theme {"name": "dark-night"}` (light mode:
  `paper`). Its `colors` add `remote` `#7ab8f5`, `orchestrator` `#f2c46d`, `reviewer` `#c9a3f5`; the mods
  read them as `t.remote`, `t[role]`.
- **Settings keys:** `font`, `font_size`, `font_weight`, `font_ligatures: false`,
  `terminal_line_height`, and `sounds: {enabled: true, done: "sounds/silent.mp3", blocked: "sounds/silent.mp3"}`
  so Herdr's own sounds are silent and only the agents mod sounds.
- **Art:** `mods/simon-spaces/cloud.svg`, `orchestrator.svg` (crown), `reviewer.svg` (eye), 24×24
  outlines, `stroke="currentColor"`, width 1.6, so `text_color` tints them. **Sounds:**
  `sounds/herdr-done.mp3` and `sounds/herdr-blocked.mp3` (Herdr's own `done.mp3` and `request.mp3`,
  Apache-2.0) and a silent `sounds/silent.mp3`.

## Watch out

- The layout sets no theme. Without `themes/dark-night.json` shown, the layout still works but the role
  and remote marks fall back to `accent` and the window is Herdr's default colours.
- A theme file takes colours only: a `font` in it makes Herdr reject the theme. The font goes on the
  layout root and in `settings.json`.
- A mod can't import from another mod's folder, so `roles.js` is copied into all three.
- The sound files and `settings.json` sounds keys live outside the layout. Without `sounds/herdr-*.mp3`
  the role pings play nothing; without the silenced keys every agent still sounds through Herdr.
- Call host functions from `init` inside `cx.spawn`, never in `render`. The agents mod records every
  status on its first pass without sounding, or opening Herdr would ping for every agent already done.
- A role is an exact space-name match (`Orchestrator`, not `orchestrator`). Sub-agents in a role space
  are workers.
- `font_weight: 500` changes nothing visible: Herdr's bundled JetBrains Mono has one weight.
- `mod.clone` refuses a folder that already exists: clone first, then add the icons.
- Herdr's `hc` and `git` calls in the spaces mod run for real, even during `herdr-app check`.

## Done when

1. `herdr-app check mods/simon-spaces`, `mods/simon-agents` and `mods/simon-toast` each print
   `Check passed`.
2. `herdr-app do layout.switch '{"name":"simon"}'` and `app.theme '{"name":"dark-night"}'` succeed and
   `herdr-app status` shows `"errors": []`.
3. `herdr-app shot` shows a 268px sidebar on `#040405`, black terminals in 10px-corner frames with a
   30px header, and the side panel closed.
4. A space named `Orchestrator` shows its name in `#f2c46d` with a crown; `Reviewer` in `#c9a3f5` with an
   eye; their agents sit under **Team** at the top of Agents and stay there while their status changes.
5. A space on another machine (`hc machine add`) shows a `#7ab8f5` cloud and the machine name, on the
   space, on its agents and on their sub-agents.
6. A worker that finishes makes no sound and no toast; the Orchestrator's agent finishing while another
   space is shown plays `herdr-done.mp3` and shows a toast.
7. Renaming a space in `agent-roles.json` moves the crown or eye within a second.
