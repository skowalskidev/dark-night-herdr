# Dark Night

A pure black theme for [Herdr](https://herdr.dev) with soft pastel colours.

![Dark Night in Herdr: spaces, agents and a coding agent's pane](assets/workspace.png)

## Install with an AI agent

Paste this into Claude Code, Codex or any coding agent:

```text
Install the Dark Night theme for Herdr from https://github.com/skowalskidev/dark-night-herdr. Follow its AGENTS.md.
```

The agent finds Herdr's folder, backs up what it replaces, copies the theme in, offers the matching font,
turns the theme on and checks it. [AGENTS.md](AGENTS.md) has every step.

## Install by hand

1. Copy the theme into Herdr's themes folder:

   ```sh
   git clone https://github.com/skowalskidev/dark-night-herdr.git
   cp dark-night-herdr/themes/dark-night.json ~/.config/herdr-app/themes/
   ```

   Expect `dark-night` in Herdr's theme picker straight away.

2. Pick it: open Settings and choose **dark-night**, or run:

   ```sh
   herdr-app do app.theme '{"name":"dark-night"}'
   ```

3. Optional, the font it was made with: merge `extras/settings.json` into `~/.config/herdr-app/settings.json`
   (JetBrains Mono 13, weight 500, line height 1.2).

![Dark Night terminal colours](assets/preview.png)

## Palette

Black background (`#000000`), soft foreground (`#d2d4d9`) and muted pastels: rose `#dc8c95`, sage `#a6bd91`,
sand `#d8be87`, steel `#96b2d7`, lilac `#b5a2ce`, teal `#8cbdc3`. Every value: [palette.md](palette.md).

The `colors` block also sets accents some Herdr mods read: `remote` (`#7ab8f5`) for spaces on another machine,
`orchestrator` (`#f2c46d`) and `reviewer` (`#c9a3f5`) for agent roles. Herdr ignores names it doesn't use.

## Update the preview

```sh
scripts/palette.py      # rewrite palette.md from the theme
scripts/screenshot.sh   # retake assets/preview.png in a throwaway Herdr window
```

Expect `wrote …/assets/preview.png`. The script needs Herdr on macOS and removes its window and space when done.

## License

[MIT](LICENSE)
