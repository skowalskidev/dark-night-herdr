import AppKit

typealias Object = [String: Any]

struct ComposerService {
    let call: (String, Object) throws -> Object

    init(_ call: @escaping (String, Object) throws -> Object) { self.call = call }

    init(backend: String, core: String, node: String) {
        self.init { action, payload in
            let process = Process(), input = Pipe(), output = Pipe()
            if action == "complete" || action == "apply" {
                process.executableURL = URL(fileURLWithPath: node)
                process.arguments = [core, action, "--backend", backend]
            } else {
                process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
                var args = [backend, action]
                if let session = payload["session"] as? String { args += ["--session", session] }
                if ["send", "attach"].contains(action) { args += ["--input-json"] }
                process.arguments = args
            }
            process.standardInput = input
            process.standardOutput = output
            process.standardError = FileHandle.nullDevice
            let data = try JSONSerialization.data(withJSONObject: payload)
            try process.run()
            defer { if process.isRunning { process.terminate() } }
            try input.fileHandleForWriting.write(contentsOf: data)
            try input.fileHandleForWriting.close()
            let bytes = output.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            guard let reply = try? JSONSerialization.jsonObject(with: bytes) as? Object else {
                throw PasteError("The composer service did not respond.")
            }
            if let message = reply["error"] as? String { throw PasteError(message) }
            guard process.terminationStatus == 0 else { throw PasteError("The composer service failed.") }
            return reply
        }
    }
}

struct NativeDraft {
    var text = ""
    var attachments: [Attachment] = []
    var isEmpty: Bool { text.isEmpty && attachments.isEmpty }
}

final class ComposerTextView: NSTextView {
    weak var owner: NativeComposer?
    override func paste(_ sender: Any?) { owner?.paste(.general) }
    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        return owner?.accepts(sender.draggingPasteboard) == true ? .copy : super.draggingEntered(sender)
    }
    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation { draggingEntered(sender) }
    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool {
        owner?.accepts(sender.draggingPasteboard) == true || super.prepareForDragOperation(sender)
    }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if owner?.accepts(sender.draggingPasteboard) == true { return owner?.drop(sender.draggingPasteboard) == true }
        return super.performDragOperation(sender)
    }
    override func keyDown(with event: NSEvent) {
        guard !hasMarkedText(), let owner else { super.keyDown(with: event); return }
        switch event.keyCode {
        case 36, 76:
            if event.modifierFlags.contains(.shift) { insertNewline(nil) }
            else { owner.enter() }
        case 48 where !owner.suggestions.isEmpty: owner.acceptSelection()
        case 126 where !owner.suggestions.isEmpty: owner.moveSelection(-1)
        case 125 where !owner.suggestions.isEmpty: owner.moveSelection(1)
        case 53 where !owner.suggestions.isEmpty: owner.clearSuggestions()
        case 126 where selectedRange().location == 0: owner.browseHistory(-1)
        case 125 where NSMaxRange(selectedRange()) == (string as NSString).length: owner.browseHistory(1)
        default: super.keyDown(with: event)
        }
    }
}

final class NativeComposer: NSObject, NSTextViewDelegate, NSTableViewDataSource, NSTableViewDelegate, NSWindowDelegate {
    let service: ComposerService
    let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 590, height: 340),
                        styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
    let editor = ComposerTextView(), targetLabel = NSTextField(labelWithString: ""), status = NSTextField(labelWithString: "")
    let chips = NSStackView(), choices = NSTableView(), choicesScroll = NSScrollView()
    let switchButton = NSButton(title: "Use selected terminal", target: nil, action: nil)
    let sendButton = NSButton(title: "Send", target: nil, action: nil)
    var target = "", attachments: [Attachment] = [], suggestions: [Object] = []
    private var drafts: [String: NativeDraft] = [:]
    private var history: [NativeDraft] = [], historyIndex: Int?, originalDraft: NativeDraft?
    private var busy = false, generation = 0
    private var pendingDrops = 0, opening = false
    private var scheduled: DispatchWorkItem?
    private let completionQueue = DispatchQueue(label: "herdr.input.completion")
    private var choicesHeight: NSLayoutConstraint!
    var draft: NativeDraft { NativeDraft(text: editor.string, attachments: attachments) }

    init(service: ComposerService) {
        self.service = service
        super.init()
        panel.title = "Herdr Composer"
        panel.isReleasedWhenClosed = false
        panel.delegate = self
        panel.minSize = NSSize(width: 440, height: 280)
        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 8
        let content = NSView()
        panel.contentView = content
        content.addSubview(stack)
        stack.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -16),
            stack.topAnchor.constraint(equalTo: content.topAnchor, constant: 12),
            stack.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -12)])
        let floating = NSButton(checkboxWithTitle: "Keep on top", target: self, action: #selector(changeLevel(_:)))
        switchButton.target = self
        switchButton.action = #selector(selectTarget)
        targetLabel.font = .systemFont(ofSize: 13, weight: .semibold)
        let header = NSStackView(views: [targetLabel, NSView(), switchButton, floating])
        let editScroll = NSScrollView()
        editScroll.borderType = .bezelBorder
        editScroll.hasVerticalScroller = true
        editScroll.documentView = editor
        editor.delegate = self
        editor.owner = self
        editor.isRichText = false
        editor.allowsUndo = true
        editor.isContinuousSpellCheckingEnabled = true
        editor.isVerticallyResizable = true
        editor.autoresizingMask = [.width]
        editor.textContainer?.widthTracksTextView = true
        editor.textContainerInset = NSSize(width: 6, height: 6)
        editor.font = .systemFont(ofSize: 15)
        editor.isAutomaticQuoteSubstitutionEnabled = false
        editor.isAutomaticDashSubstitutionEnabled = false
        editor.registerForDraggedTypes([.fileURL, .png, .tiff, supportedTypes[2].0, promisedURLType] +
            NSFilePromiseReceiver.readableDraggedTypes.map { .init($0) })
        editor.setAccessibilityLabel("Message")
        chips.orientation = .horizontal
        chips.alignment = .centerY
        let column = NSTableColumn(identifier: .init("suggestion"))
        choices.addTableColumn(column)
        choices.headerView = nil
        choices.style = .plain
        choices.rowHeight = 22
        choices.delegate = self
        choices.dataSource = self
        choices.target = self
        choices.action = #selector(acceptSelection)
        choicesScroll.documentView = choices
        choicesScroll.hasVerticalScroller = true
        choicesScroll.isHidden = true
        choicesHeight = choicesScroll.heightAnchor.constraint(equalToConstant: 0)
        choicesHeight.isActive = true
        status.font = .systemFont(ofSize: 12)
        status.textColor = .secondaryLabelColor
        status.lineBreakMode = .byTruncatingTail
        status.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        sendButton.target = self
        sendButton.action = #selector(send)
        let footer = NSStackView(views: [status, NSView(), sendButton])
        for row in [header, editScroll, choicesScroll, chips, footer] {
            stack.addArrangedSubview(row)
            row.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }
        panel.initialFirstResponder = editor
        display()
    }
    @objc func changeLevel(_ sender: NSButton) { panel.level = sender.state == .on ? .floating : .normal }
    func show(initialTarget: String?) {
        opening = true
        defer { opening = false }
        if let initialTarget { pin(initialTarget) } else { selectTarget() }
        panel.center()
        panel.makeKeyAndOrderFront(nil)
        panel.makeFirstResponder(editor)
        NSApp.activate(ignoringOtherApps: true)
    }
    func windowDidBecomeKey(_ notification: Notification) {
        if !opening && !busy && pendingDrops == 0 && draft.isEmpty { selectTarget() }
    }
    @objc func selectTarget() {
        guard !busy, pendingDrops == 0 else { return }
        do {
            guard let value = try service.call("target", [:])["target"] as? String, !value.isEmpty else {
                throw PasteError("Select a Herdr terminal.")
            }
            pin(value)
        } catch { report(error.localizedDescription) }
    }
    func pin(_ value: String) {
        if value == target { return }
        if !target.isEmpty { drafts[target] = draft }
        target = value
        restore(drafts[value] ?? NativeDraft())
        historyIndex = nil
        originalDraft = nil
        do {
            let entries = try service.call("history", ["session": target])["history"] as? [Object] ?? []
            history = entries.filter { $0["target"] as? String == value }.map {
                NativeDraft(text: $0["text"] as? String ?? "", attachments: decodeAttachments($0))
            }
            report("")
        } catch { history = []; report(error.localizedDescription) }
    }
    func decodeAttachments(_ value: Object) -> [Attachment] {
        (value["attachments"] as? [Object] ?? []).compactMap {
            guard let path = $0["path"] as? String, let name = $0["name"] as? String else { return nil }
            return Attachment(path: path, name: name)
        }
    }
    func restore(_ entry: NativeDraft) {
        editor.string = entry.text
        editor.setSelectedRange(NSRange(location: (entry.text as NSString).length, length: 0))
        editor.undoManager?.removeAllActions()
        attachments = entry.attachments
        clearSuggestions()
        display()
    }
    func browseHistory(_ direction: Int) {
        guard !busy, !history.isEmpty else { return }
        let next = min(history.count, max(0, (historyIndex ?? history.count) + direction))
        if next == history.count && historyIndex == nil { return }
        if originalDraft == nil { originalDraft = draft }
        if next == history.count { restore(originalDraft!); originalDraft = nil; historyIndex = nil }
        else { restore(history[next]); historyIndex = next }
    }
    func report(_ message: String) {
        status.stringValue = message.isEmpty ? "Enter to send · Shift+Enter for a new line" : message
        status.toolTip = status.stringValue
    }
    func display() {
        targetLabel.stringValue = target.isEmpty ? "Select a terminal" : "To " + target
        sendButton.isEnabled = !busy && pendingDrops == 0 && !target.isEmpty && !draft.isEmpty
        editor.isEditable = !busy && !target.isEmpty
        switchButton.isEnabled = !busy && pendingDrops == 0
        for view in chips.arrangedSubviews { chips.removeArrangedSubview(view); view.removeFromSuperview() }
        chips.isHidden = attachments.isEmpty
        for (index, item) in attachments.enumerated() {
            let button = NSButton(title: item.name + " ×", target: self, action: #selector(removeChip(_:)))
            button.tag = index
            button.toolTip = "Remove " + item.name
            button.setAccessibilityLabel("Remove " + item.name)
            button.isEnabled = !busy
            chips.addArrangedSubview(button)
        }
    }
    @objc func removeChip(_ sender: NSButton) {
        guard !busy, attachments.indices.contains(sender.tag) else { return }
        attachments.remove(at: sender.tag)
        display()
    }
    func clearSuggestions() {
        generation += 1
        scheduled?.cancel()
        suggestions = []
        choices.reloadData()
        choicesScroll.isHidden = true
        choicesHeight.constant = 0
    }
    func textDidChange(_ notification: Notification) {
        historyIndex = nil
        originalDraft = nil
        updateCompletions()
        display()
    }
    func textViewDidChangeSelection(_ notification: Notification) { updateCompletions() }
    func updateCompletions() {
        clearSuggestions()
        guard !editor.hasMarkedText(), editor.selectedRange().length == 0, !editor.string.isEmpty, !busy else { return }
        let version = generation, snapshot = editor.string, cursor = editor.selectedRange().location
        let service = self.service
        let item = DispatchWorkItem { [weak self] in
            do {
                let result = try service.call("complete", ["text": snapshot, "cursor": cursor])
                DispatchQueue.main.async {
                    guard let self, self.generation == version, self.editor.string == snapshot,
                          self.editor.selectedRange().location == cursor, !self.editor.hasMarkedText() else { return }
                    self.showSuggestions(result["items"] as? [Object] ?? [])
                }
            } catch {
                DispatchQueue.main.async { [weak self] in
                    guard self?.generation == version else { return }
                    self?.report(error.localizedDescription)
                }
            }
        }
        scheduled = item
        completionQueue.asyncAfter(deadline: .now() + 0.12, execute: item)
    }
    func showSuggestions(_ items: [Object]) {
        suggestions = items
        choices.reloadData()
        choicesScroll.isHidden = items.isEmpty
        choicesHeight.constant = CGFloat(min(items.count, 4)) * 24
        if !items.isEmpty { choices.selectRowIndexes(IndexSet(integer: 0), byExtendingSelection: false) }
    }
    func numberOfRows(in tableView: NSTableView) -> Int { suggestions.count }
    func tableView(_ tableView: NSTableView, viewFor tableColumn: NSTableColumn?, row: Int) -> NSView? {
        guard suggestions.indices.contains(row) else { return nil }
        let item = suggestions[row]
        let label = item["label"] as? String ?? item["value"] as? String ?? ""
        let details = item["description"] as? String ?? ""
        let field = NSTextField(labelWithString: details.isEmpty ? label : label + "   " + details)
        field.lineBreakMode = .byTruncatingTail
        return field
    }
    func moveSelection(_ amount: Int) {
        let next = max(0, min(choices.selectedRow + amount, suggestions.count - 1))
        choices.selectRowIndexes(IndexSet(integer: next), byExtendingSelection: false)
        choices.scrollRowToVisible(next)
    }
    @objc func acceptSelection() {
        guard !busy, suggestions.indices.contains(choices.selectedRow) else { return }
        do {
            let value = try service.call("apply", ["text": editor.string, "cursor": editor.selectedRange().location,
                                                   "item": suggestions[choices.selectedRow]])
            guard let text = value["text"] as? String, let cursor = value["cursor"] as? Int,
                  (0...(text as NSString).length).contains(cursor) else { throw PasteError("Invalid completion.") }
            editor.insertText(text, replacementRange: NSRange(location: 0, length: (editor.string as NSString).length))
            editor.setSelectedRange(NSRange(location: cursor, length: 0))
            clearSuggestions()
            panel.makeFirstResponder(editor)
        } catch { report(error.localizedDescription) }
    }
    func enter() {
        if suggestions.isEmpty { send() } else { acceptSelection() }
    }
    @objc func send() {
        guard !busy, pendingDrops == 0, !target.isEmpty, !draft.isEmpty, !editor.hasMarkedText() else { return }
        let entry = draft, pinned = target, service = self.service
        let payload: Object = ["target": pinned, "session": pinned, "text": entry.text,
                               "attachments": entry.attachments.map { ["name": $0.name, "path": $0.path] }]
        busy = true
        clearSuggestions()
        display()
        report("Sending…")
        DispatchQueue.global(qos: .userInitiated).async {
            let result = Result { try service.call("send", payload) }
            DispatchQueue.main.async {
                self.busy = false
                do {
                    let reply = try result.get()
                    guard reply["sent"] as? Bool == true else { throw PasteError("Delivery unconfirmed. Check the terminal.") }
                    self.history.append(entry)
                    self.historyIndex = nil
                    self.originalDraft = nil
                    self.restore(NativeDraft())
                    self.report(reply["warning"] as? String ?? "Sent")
                } catch { self.report(error.localizedDescription) }
                self.display()
            }
        }
    }
    func captureFolder() throws -> URL {
        guard let path = try service.call("capture-folder", ["session": target])["destination"] as? String else {
            throw PasteError("Could not prepare the private attachment folder.")
        }
        return URL(fileURLWithPath: path, isDirectory: true)
    }
    @discardableResult func paste(_ board: NSPasteboard) -> Bool {
        guard !busy, !target.isEmpty else { return false }
        do {
            let folder = try captureFolder()
            var keep = false
            defer { if !keep { try? FileManager.default.removeItem(at: folder) } }
            let result = try capture(board, in: folder)
            attachments += result.attachments
            keep = !result.attachments.isEmpty
            if let text = result.text { editor.insertText(text, replacementRange: editor.selectedRange()) }
            display()
            report("")
            return true
        } catch { report(error.localizedDescription); return false }
    }
    func accepts(_ board: NSPasteboard) -> Bool {
        guard !busy, !target.isEmpty else { return false }
        let types = board.types ?? []
        return types.contains(.fileURL) || supportedTypes.contains { types.contains($0.0) } || containsFilePromise(board)
    }
    func drop(_ board: NSPasteboard) -> Bool {
        let flavors = board.types ?? []
        if flavors.contains(.fileURL) || supportedTypes.contains(where: { flavors.contains($0.0) }) {
            if paste(board) { return true }
        }
        let receivers = board.readObjects(forClasses: [NSFilePromiseReceiver.self]) as? [NSFilePromiseReceiver] ?? []
        guard !receivers.isEmpty, !busy else { return false }
        do {
            let folder = try captureFolder()
            let staging = folder.appendingPathComponent("incoming", isDirectory: true)
            try ensurePrivateDirectory(staging)
            let queue = OperationQueue()
            queue.maxConcurrentOperationCount = 1
            let pinned = target
            let receipt = DragReceipt(folder: folder, staging: staging)
            var delivered = 0, finished = false
            pendingDrops += 1
            report("Receiving image…")
            display()
            func finishIfReady(timeout: Bool) {
                guard !finished else { return }
                let expected = receivers.reduce(0) { $0 + max(1, $1.fileNames.isEmpty ? $1.fileTypes.count : $1.fileNames.count) }
                guard timeout || delivered >= expected else { return }
                finished = true
                _ = receipt.finish()
                pendingDrops -= 1
                display()
                if delivered < expected { report("A promised image timed out. Drop the saved file again.") }
                else if status.stringValue == "Receiving image…" { report("") }
            }
            for receiver in receivers {
                receiver.receivePromisedFiles(atDestination: staging, options: [:], operationQueue: queue) { url, error in
                    let result = receipt.receive(url, error: error)
                    DispatchQueue.main.async {
                        guard let result else { return }
                        switch result {
                        case .success(let attachment):
                            if self.target == pinned { self.attachments.append(attachment); self.display() }
                            else { self.drafts[pinned, default: NativeDraft()].attachments.append(attachment) }
                        case .failure(let error): self.report(error.localizedDescription)
                        }
                        delivered += 1
                        finishIfReady(timeout: false)
                    }
                }
            }
            // Keep the receiver alive while AppKit coordinates its callbacks.
            DispatchQueue.main.asyncAfter(deadline: .now() + 15) {
                finishIfReady(timeout: true)
            }
            return true
        } catch { report(error.localizedDescription); return false }
    }
}

final class DragReceipt {
    let folder: URL, staging: URL
    private let lock = NSLock()
    private var active = true, count = 0
    init(folder: URL, staging: URL) { self.folder = folder; self.staging = staging }
    func receive(_ url: URL, error: Error?) -> Result<Attachment, Error>? {
        lock.lock()
        defer { lock.unlock() }
        guard active else { return nil }
        count += 1
        return Result {
            if let error { throw error }
            guard url.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL.path ==
                    staging.resolvingSymlinksInPath().standardizedFileURL.path else {
                throw PasteError("Promised file arrived outside its destination.")
            }
            return try importFile(url, in: folder)
        }
    }
    func finish() -> Int {
        lock.lock()
        defer { lock.unlock() }
        active = false
        try? FileManager.default.removeItem(at: staging)
        return count
    }
}

#if !NATIVE_TEST
@main
final class NativeApp: NSObject, NSApplicationDelegate {
    var composer: NativeComposer?
    static func main() {
        let app = NSApplication.shared
        let delegate = NativeApp()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        withExtendedLifetime(delegate) { app.run() }
    }
    func applicationDidFinishLaunching(_ notification: Notification) {
        let args = ProcessInfo.processInfo.arguments
        func flag(_ key: String) -> String? {
            guard let index = args.firstIndex(of: key), args.indices.contains(index + 1) else { return nil }
            return args[index + 1]
        }
        let root = flag("--root") ?? FileManager.default.currentDirectoryPath
        let backend = flag("--backend") ?? root + "/scripts/input/backend.py"
        let core = flag("--core") ?? root + "/scripts/input/core.mjs"
        let node = flag("--node") ?? ProcessInfo.processInfo.environment["HERDR_NODE"] ?? "/opt/homebrew/bin/node"
        let menu = NSMenu(), appMenu = NSMenu(), edit = NSMenu(title: "Edit")
        let appItem = menu.addItem(withTitle: "Herdr Composer", action: nil, keyEquivalent: "")
        menu.setSubmenu(appMenu, for: appItem)
        appMenu.addItem(withTitle: "Quit Herdr Composer", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let editItem = menu.addItem(withTitle: "Edit", action: nil, keyEquivalent: "")
        menu.setSubmenu(edit, for: editItem)
        for (label, selector, key) in [("Undo","undo:","z"), ("Redo","redo:","Z"), ("Cut","cut:","x"),
                                        ("Copy","copy:","c"), ("Paste","paste:","v"), ("Select All","selectAll:","a")] {
            edit.addItem(withTitle: label, action: Selector(selector), keyEquivalent: key)
        }
        NSApp.mainMenu = menu
        composer = NativeComposer(service: ComposerService(backend: backend, core: core, node: node))
        composer?.show(initialTarget: flag("--target"))
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
#endif
