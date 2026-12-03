# Input trial implementation

`composer.mjs` reuses the unmodified [Pi TUI](https://github.com/earendil-works/pi/tree/main/packages/tui)
Editor. The dependency is pinned to 1.8.0 with an MIT licence in the lockfile. Its upstream repository
had about 125k stars when selected. The native window uses Apple's built-in
[NSTextView](https://developer.apple.com/documentation/appkit/nstextview), with no third-party native editor.

`core.mjs` is the single completion adapter for both frontends. It reads `backend.py` skill discovery
on each request, gives Pi's unchanged provider the active slash token, and translates replacements
back into the draft. Exact name words rank ahead of description words and Pi's fuzzy subsequence
scores. Namespaces come from plugin manifests, including linked skill roots. No skill list is hardcoded.

`backend.py` owns XDG state, permissions, per-recipient history, current-agent lookup and `hc` send.
It reads generic user skill roots (`~/.agents/skills`, `~/.claude/skills`, plugin installs), copies
attachments and rejects changed recipients, shells and other sessions' attachments. Remote images
transfer before sending. No message is sent on completion, paste or drop.

`Clipboard.swift` is compiled into the terminal helper and native window. It tries image bytes,
file URLs, then paste-compatible promises. The native window adds the real AppKit drag-destination
callback for [promised files](https://developer.apple.com/documentation/appkit/nsfilepromisereceiver).
[Universal Clipboard](https://support.apple.com/102430) can transport images but does not guarantee a
single representation. [Pasteboard access](https://developer.apple.com/documentation/appkit/nspasteboard/accessbehavior-swift.enum)
depends on the user's privacy choice and whether access is user-originated. A native window is no
proof that an inaccessible source file can be read.

Run portable checks after the project-local dependency is installed:

```sh
bash scripts/test-input.sh
```

Expect Python backend/installer, JavaScript completion and layout routing checks to pass.
On macOS, `bash scripts/test-input.sh --native` also compiles and runs named-pasteboard and actual
NSTextView fixtures. These use private temporary data and never read the general clipboard.
Run native checks under the machine's normal build-capacity controller when one is configured.
Use a separate `HERDR_APP_HOME`, `HC_SOCKET`, `HC_SESSION`, `XDG_STATE_HOME` and `XDG_RUNTIME_DIR`
for full UI checks, with stand-in agents. The real iPhone paste is the final manual trial.

Both inputs follow Herdr’s resolved terminal appearance. Pi runs in a Herdr terminal pane, so the
same rendering engine applies font, size, weight, ligatures and row height to both terminal panes.
The native window reads the active layout and settings through `backend.py appearance` at startup
and every two seconds. Missing custom keys use Herdr’s built-in defaults; custom values always win. It preserves the draft and selection while applying changes.

Herdr embeds its default text fonts inside its executable. The native app therefore bundles the
same upstream font files and registers them only in its own process. The OFL licences, upstream
version and hashes live in `assets/input-fonts/`. Fonts from Herdr’s user and mod font directories
are also registered in the native process. No system font is installed. If a selected font cannot
be resolved, the window reports that error. Its row height uses Herdr’s font metrics and device-pixel
rounding rather than multiplying the point size. See the tagged upstream
[settings](https://github.com/herdrdev/herdr-app/blob/v0.1.18/src/settings.rs) and
[terminal renderer](https://github.com/herdrdev/herdr-app/blob/v0.1.18/src/terminal.rs).

The Pi bridge imports the canonical `mods/sidebar.js` machine classifier. Its source symlink is
materialized as an ordinary file by the input installer because Herdr rejects imports outside a mod.
