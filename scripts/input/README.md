# Dark Night inline input

Herdr’s GPUI Textarea, Popup and HoverCard render the field and its previews below the active terminal.
`mods/skill-index.js` owns the cached skill list, ranking and token replacement. The mod starts
discovery in the background and uses recursive watches to refresh added, edited, removed and linked
skills. A failed refresh preserves the last usable snapshot. Keystrokes query the current snapshot
in-process. Results show the skill name and description, with exact name words ranked first.
The vendored fuzzy matcher carries its [MIT notice](../../mods/fuzzy.LICENSE).

Canonical `mods/input-delivery.js` owns the ordered submission queue and failure recovery. A submitted
snapshot keeps its recipient and attachments; it never owns the new editable draft. Local feedback
is independent of `hc send` acknowledgment. The backend retains agent identity, attachment ownership,
remote transfer and Herdr’s dialog/draft checks. Pending is never labeled delivered, and uncertainty
never triggers an automatic retry. Canonical `mods/input-target.js` resolves the active recipient.

The GPUI adapter cannot write to a subprocess’s stdin directly. It creates a private per-view request
folder, writes one request file and launches the shared Node adapter with its path. That adapter
validates the owned private folder, regular file and bounded size, sets 0600 and removes the request
before dispatch. Requests pass draft text through private files and stdin. Herdr’s `hc send` CLI receives its final payload as an argument. Runtime helper copies are generated
from canonical sources because Herdr rejects imports that resolve outside the mod folder.

Herdr’s popup and scroll handle keep suggestions outside document flow. The popup anchors to the field because a public caret rectangle is absent.

`Clipboard.swift` is the shared paste-time reader: PNG/TIFF/JPEG bytes, file URLs, then paste-compatible
promises. It immediately copies to owned 0700 directories/0600 files. A private file URL is no permission
bypass. A source that exposes only inaccessible bytes or a drag-only promise may require a saved file.
See Apple’s [pasteboard](https://developer.apple.com/documentation/appkit/nspasteboard) and
[file promise](https://developer.apple.com/documentation/appkit/nsfilepromisereceiver) APIs.
The physical [Universal Clipboard](https://support.apple.com/102430) check remains separate from fixtures.

Native attachments appear as rounded, aspect-preserved thumbnails in a horizontally scrollable strip.
The strip bounds images to 64 logical pixels. Hover an image for its larger anchored private PNG; click to open the full original in macOS.
Use its separate × to remove it from the draft. ImageIO creates bounded, orientation-normalized PNG previews in private session folders under
`HERDR_APP_HOME/data/dark-night-previews/`, using app-relative asset paths supported by GPUI.
Original attachments stay in their XDG session folder. Thumbnail metadata never replaces the original path sent to the agent, and
removing a draft attachment does not delete its file or history. Failed previews retain a readable
filename and removal control. See the mainstream [VS Code attachment controls](https://github.com/microsoft/vscode/blob/592fe365d0b1d99d88882b2715cd3867202d4b31/src/vs/workbench/contrib/chat/browser/attachments/chatAttachmentWidgets.ts#L176-L204)
and [Zed image preview](https://github.com/zed-industries/zed/blob/9790dd1aee86f8dd2caf07fbeaa3233e759aaaa7/crates/agent_ui/src/mention_set.rs#L1555-L1565).

`FontMetrics.swift` reuses Herdr’s face metrics and device-pixel rounding. It registers the upstream
OFL faces only in its process and reports row/cell dimensions; no system font is installed. Source
versions and hashes are in `assets/input-fonts/`. Backend settings resolution follows the active
layout and live font size. GPUI applies current settings and remeasures on change. Per-field ligature
control and exact fractional-row rendering are limits of the exposed Textarea API.

```sh
bash scripts/test-input.sh
```

Expect backend, installer, completion, submission and the layout adapter to pass. On macOS,
`bash scripts/test-input.sh --native` adds named-pasteboard and font-metric fixtures. These use temporary
owned data and never read the general clipboard. Run native checks under a build-capacity controller
when configured. Use separate HERDR_APP_HOME, HC_SOCKET, HC_SESSION and XDG state/runtime homes for
GUI proof. Herdr’s `check` renders once; it does not replace viewing the actual field.

Primary behavior references: [Warp’s docked input](https://docs.warp.dev/terminal/appearance/input-position/),
[VS Code’s suggestion layout](https://github.com/microsoft/vscode/blob/379592597900b25a7498735d5a0e70f4e434dbec/src/vs/workbench/services/suggest/browser/simpleSuggestWidget.ts#L755-L865),
[Zed’s local send event](https://github.com/zed-industries/zed/blob/0df3247a974614936f54feb8eab682ba61ced894/crates/agent_ui/src/message_editor.rs#L1000-L1007)
and [Herdr’s delivery guards](https://github.com/herdrdev/herdr-core/blob/master/schema/README.md).

The docked field uses the terminal pane's radius and border/focus token names, carried by the installer
from its source layout. Canonical `mods/styles.js` resolves the live theme tokens for the border.
The built-in HoverCard owns preview hover delays and keeps its popup inside the window. The original terminal remains visible above the message field.
