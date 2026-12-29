# Dark Night inline input

Herdr’s GPUI Textarea, Popup and HoverCard render the field and its previews below the active terminal.
`mods/skill-index.js` owns the cached skill list, ranking and token replacement. The mod starts
discovery in the background and uses recursive watches to refresh added, edited, removed and linked
skills. A failed refresh preserves the last usable snapshot. Keystrokes query the current snapshot
in-process. Results show the skill name and description.
Opening the slash menu refreshes its list in the background, including changes missed by folder watches, without restarting Herdr.

Matching is token based and order-free. The query and each skill name split on spaces, dashes,
colons, slashes, dots and underscores; each query word must start or appear inside some name word.
`/full ship`, `/ship full`, `/full-ship` and `/sk:ship full` all find `sk:ship-full-detailed-workflow`.
Ranking: exact name, then words matched, then prefix matches, then words in the same order, then the
shorter name. One unmatched trailing word still lists the rest (`/full ship extra`). After an exact
skill name, further words must start-match a name, so a sentence after `/verify` opens no menu.
This follows VS Code's command palette
([`matchesWords`](https://github.com/microsoft/vscode/blob/main/src/vs/base/common/filters.ts), word
separators include `-`, `/`, `:`), [fzf](https://junegunn.github.io/fzf/search-syntax/) (space-separated
terms, any order) and [Alfred](https://www.alfredapp.com/help/workflows/inputs/script-filter/)
("Word matching - Any order").

Canonical `mods/input-delivery.js` owns the ordered submission queue and failure recovery. A submitted
snapshot keeps its recipient and attachments; it never owns the new editable draft. Local feedback
is independent of `hc send` acknowledgment. The backend retains agent identity, attachment ownership,
remote transfer and Herdr’s dialog/draft checks. Pending is never labeled delivered, and uncertainty
never triggers an automatic retry. Canonical `mods/input-target.js` resolves the active recipient.

The GPUI adapter cannot write to a subprocess’s stdin directly. It creates a private per-view request
folder, writes one request file and launches the shared Node adapter with its path. That adapter
validates the owned private folder, regular file and bounded size, sets 0600 and removes the request
before dispatch. Requests pass draft text through private files and stdin, including the final framed `hc connect` request. Runtime helper copies are generated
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

The paperclip left of the field and Cmd+Shift+A (`dark-night-input.attach` in `keys.json`, Apple Mail's
Attach Files shortcut) open the system file picker through Herdr's `pickFiles` (an `NSOpenPanel`, several files
at once). The chosen paths go to the same `attach` request a Finder drop sends, so both share one copy, sniff
and chip path. One picker opens at a time, a cancel attaches nothing, and files picked after the tab changed are
not attached to the new tab.

Any other file (a zip, a PDF, a log, a disk image) attaches as a file chip: a type icon, the name, the
kind and the size. The backend classifies a file by its first 4 KB only and copies it with an APFS clone
(`cp -c`), so a 500 MB file attaches in about a second without being read. A text file's hover shows at
most its first 4 KB, 12 lines and 200 columns, decoded leniently with control and bidi characters dropped.
Archives and binaries are never opened, parsed or listed, and a click reveals them in Finder rather than
opening them. A pasted Finder file that is not an image (or is an image over 25 MiB) is copied the same way.
This matches [VS Code's chat attachments](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/contrib/chat/browser/attachments/chatAttachmentWidgets.ts)
(file-kind icon and name, no contents) and Zed's agent, which falls back to the first 1 KB of an oversized file.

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

The right-edge **Send** button submits the literal draft. It is filled with the field's blue and labelled in
a colour at least 4.5:1 against it, following Apple's guidance to give the likely action a prominent,
accent-filled button with a press state ([HIG Buttons](https://developer.apple.com/design/human-interface-guidelines/buttons)).
Hover brightens it on a dark theme (darkens on a light one), press sinks it, keyboard focus adds a ring at
least 3:1 against the fill, and the pointer is a hand. Disabled drops the fill and the pointer
([WCAG 1.4.11](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) exempts inactive controls). Enter still accepts suggestions while its menu is open. While a submission is pending,
that button becomes **Send now**. It signals that exact delivery to cancel its original `terminal.send`
RPC. Only `error.data.kind: "cancelled"` together with the exact message `send cancelled before typing` permits clearing the terminal draft
and sending the original payload again. If the original send already typed, its success
wins and no keys or second send run. An uncertain connection failure is never retried automatically.
A late release after confirmation does nothing. Enter continues to queue new submissions.

In hc 0.1.23, `send --force` bypasses blocked status but still waits on the draft gate.
The gate counts human key input rather than reading the visible prompt. Typing then using Ctrl+W
can leave an empty prompt with a nonzero draft count. Ctrl+U is an explicit EndDraft key in
[hc's input implementation](https://github.com/herdrdev/herdr-core/blob/master/crates/herdr-core/src/input.rs).
The composer cannot inspect that private counter, so pending status uses “waiting on terminal”.
That status lives in the Send now button's tooltip and label, never in a row of its own: a send must not
change the footer's height, because each resize redraws the agent's terminal above it. Resizes the field
asks for come back late on a loaded Mac; a size it asked for is never read as a drag.
The cursor block and update banner are not evidence of a real draft. After cancellation, Send now
stashes an idle or working Claude Code draft with its documented
[Ctrl+S stash](https://code.claude.com/docs/en/interactive-mode#keyboard-shortcuts) (Ctrl+S on an empty
prompt brings it back), then presses Ctrl+U to release hc's gate. It presses no arrow key: Down from the
last row selects Claude's background-task footer, and later keys stop editing the input. The sequence
uses no interrupt key. An already empty input uses Ctrl+U alone. The adapter then reads the complete current
prompt and refuses to paste if any draft remains. A faint placeholder is distinguished from actual
input using the current prompt's styled observer paint, rather than accepting particular words.
Unknown input layouts, other agent types and a Claude dialog (blocked) require clearing the terminal manually.

Each submission stays its own entry, matching Claude Code's
[message queue](https://code.claude.com/docs/en/interactive-mode#queue-messages-while-claude-works).
Claude Code can drop the Enter that follows a paste while it attaches an image (`Pasting…`), runs
hooks or compacts, leaving the text in its input where the next message would append to it.
The adapter watches the input box from the moment it sends, because `hc` answers only when a turn
starts or after about five seconds without one. While the box holds exactly this submission (image and
pasted-text placeholders aside) for one second, it presses Enter, at most five times and for at most
60 seconds after the answer. Text that was in the box before the send gets no Enter until `hc` has
answered. Any other text, an empty box or a queued message stops it. If the text is
still held, the send reports a warning instead of a failure, so the draft is never restored twice.

The bridge uses the documented [framed API](https://github.com/herdrdev/herdr-core/blob/master/schema/README.md)
through `hc connect`, with a private per-delivery marker. Ordinary sends wait up to 400 seconds,
and a question the agent shows counts as waiting: the message goes out once it is answered. A send that fails
leaves one line in `returned.jsonl` (when, which terminal, how long, why; never its text). After a reload the field
ends the sends that were still waiting (`recall`) before it gives their text back, so none can arrive later;
the replacement send waits up to 8 seconds. Expiry requests cancellation and drains replies for
2 more seconds before closing. A late success wins; only definite before-typing cancellation preserves the draft as unsent.
Relay cancellation that says it may still have been typed remains unconfirmed and never triggers replay.
Send now reports phase feedback immediately and on repeated clicks, including the confirmation wait.
