import AppKit

@main
enum NativeComposerTests {
    static func main() throws {
        _ = NSApplication.shared
        NSApp.setActivationPolicy(.accessory)
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try ensurePrivateDirectory(tmp)
        defer { try? FileManager.default.removeItem(at: tmp) }
        var selected = "t1", shouldFail = false
        var sends: [Object] = []
        let appearanceLock = NSLock()
        let systemFamily = NSFont.userFixedPitchFont(ofSize: 0)!.familyName!
        var style: Object = ["font": systemFamily, "font_size": 13, "font_weight": 400,
                             "font_ligatures": false, "terminal_line_height": 1.2]
        if let i = CommandLine.arguments.firstIndex(of: "--appearance-json") {
            let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[i + 1]))
            style = try JSONSerialization.jsonObject(with: data) as! Object
        }
        func readStyle() -> Object {
            appearanceLock.lock()
            defer { appearanceLock.unlock() }
            return style
        }
        let service = ComposerService { operation, body in
            switch operation {
            case "appearance": return readStyle()
            case "target": return ["target": selected]
            case "history": return ["history": []]
            case "capture-folder":
                let folder = tmp.appendingPathComponent(UUID().uuidString)
                try ensurePrivateDirectory(folder)
                return ["destination": folder.path]
            case "complete":
                return ["items": body["text"] as? String == "/sk" ?
                    [["value": "/sk:test", "label": "/sk:test", "description": "Test a feature"]] : []]
            case "apply": return ["text": "/sk:test ", "cursor": 9]
            case "send":
                sends.append(body)
                if shouldFail { throw PasteError("Delivery unconfirmed. Check the terminal.") }
                return ["sent": true]
            default: fatalError(operation)
            }
        }
        let repoFonts = URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent("assets/input-fonts")
        let composer = NativeComposer(service: service, bundledFonts: repoFonts)
        composer.show(initialTarget: nil)
        func snapshot(_ name: String) throws {
            guard let i = CommandLine.arguments.firstIndex(of: "--snapshot-dir") else { return }
            let dir = URL(fileURLWithPath: CommandLine.arguments[i + 1], isDirectory: true)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let view = composer.panel.contentView!
            view.layoutSubtreeIfNeeded()
            view.display()
            let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
            view.cacheDisplay(in: view.bounds, to: bitmap)
            let flat = NSImage(size: view.bounds.size, flipped: false) { rect in
                let dark = view.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
                NSColor(calibratedWhite: dark ? 0.16 : 0.94, alpha: 1).setFill()
                rect.fill()
                NSImage(cgImage: bitmap.cgImage!, size: view.bounds.size).draw(
                    in: rect, from: .zero, operation: .sourceOver, fraction: 1)
                return true
            }
            let data = NSBitmapImageRep(data: flat.tiffRepresentation!)!.representation(using: .png, properties: [:])!
            try data.write(to: dir.appendingPathComponent(name + ".png"))
        }
        func spin(until condition: () -> Bool) {
            let deadline = Date().addingTimeInterval(5)
            while !condition(), Date() < deadline { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
            precondition(condition(), "Expected state transition. Font: \(composer.editor.font?.fontName ?? "none"), status: \(composer.status.stringValue)")
        }
        func key(_ code: UInt16, _ chars: String, _ modifiers: NSEvent.ModifierFlags = []) {
            let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: modifiers,
                                         timestamp: 0, windowNumber: composer.panel.windowNumber, context: nil,
                                         characters: chars, charactersIgnoringModifiers: chars, isARepeat: false, keyCode: code)!
            composer.editor.keyDown(with: event)
        }
        precondition(composer.target == "t1")
        let initial = readStyle()
        spin { composer.editor.font?.familyName == initial["font"] as? String &&
               composer.editor.font?.pointSize == CGFloat((initial["font_size"] as! NSNumber).doubleValue) &&
               composer.editor.typingAttributes[.ligature] as? Int == 0 }
        if let axes = CTFontCopyVariation(composer.editor.font!) as? [NSNumber: NSNumber],
           let actualWeight = axes[0x77676874] {
            precondition(actualWeight.doubleValue == (initial["font_weight"] as! NSNumber).doubleValue)
        }
        let glyphs = "Il1 0O {}\nIl1 0O {}"
        composer.editor.insertText(glyphs, replacementRange: composer.editor.selectedRange())
        let previousLineHeight = composer.editor.defaultParagraphStyle!.minimumLineHeight
        let glyphLayout = composer.editor.layoutManager!
        glyphLayout.ensureLayout(for: composer.editor.textContainer!)
        let top = glyphLayout.lineFragmentRect(forGlyphAt: 0, effectiveRange: nil)
        let next = glyphLayout.lineFragmentRect(forGlyphAt: 10, effectiveRange: nil)
        precondition(abs(next.minY - top.minY - previousLineHeight) <= 1 / composer.panel.backingScaleFactor)
        print("Native font \(composer.editor.font!.fontName), size \(composer.editor.font!.pointSize), row \(next.minY - top.minY) pt")
        try snapshot("glyphs")
        let selection = NSRange(location: 2, length: 3)
        composer.editor.setSelectedRange(selection)
        appearanceLock.lock()
        let changedFamily = systemFamily == initial["font"] as? String ? "Courier" : systemFamily
        style["font"] = changedFamily
        style["font_size"] = 19
        style["font_weight"] = 700
        style["font_ligatures"] = true
        style["terminal_line_height"] = 1.7
        appearanceLock.unlock()
        spin { composer.editor.font?.familyName == changedFamily && composer.editor.font?.pointSize == 19 &&
               composer.editor.typingAttributes[.ligature] as? Int == 1 }
        precondition(composer.editor.string == glyphs && composer.editor.selectedRange() == selection)
        precondition(composer.editor.defaultParagraphStyle!.minimumLineHeight > previousLineHeight)
        let attributes = composer.editor.textStorage!.attributes(at: 0, effectiveRange: nil)
        precondition((attributes[.font] as? NSFont)?.pointSize == 19 && attributes[.ligature] as? Int == 1)
        appearanceLock.lock()
        style["font"] = "Missing font family for fixture"
        style["font_fallback"] = initial["font"]
        appearanceLock.unlock()
        spin { composer.editor.font?.familyName == initial["font"] as? String && composer.editor.font?.pointSize == 19 }
        precondition(composer.editor.string == glyphs && composer.editor.selectedRange() == selection)
        appearanceLock.lock()
        style = initial
        appearanceLock.unlock()
        spin { composer.editor.font?.pointSize == CGFloat((initial["font_size"] as! NSNumber).doubleValue) &&
               composer.editor.typingAttributes[.ligature] as? Int == 0 }
        composer.restore(NativeDraft())
        try snapshot("empty")
        composer.editor.insertText("/sk", replacementRange: composer.editor.selectedRange())
        spin { !composer.suggestions.isEmpty }
        try snapshot("completion")
        key(36, "\r")
        precondition(composer.editor.string == "/sk:test " && sends.isEmpty)
        key(36, "\r", .shift)
        precondition(composer.editor.string == "/sk:test \n" && sends.isEmpty)
        selected = "t2"
        composer.selectTarget()
        precondition(composer.target == "t2" && composer.editor.string.isEmpty)
        selected = "t1"
        composer.selectTarget()
        precondition(composer.editor.string == "/sk:test \n")
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        let image = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 2, pixelsHigh: 2, bitsPerSample: 8,
                                     samplesPerPixel: 3, hasAlpha: false, isPlanar: false, colorSpaceName: .deviceRGB,
                                     bytesPerRow: 6, bitsPerPixel: 24)!
        board.setData(image.representation(using: .png, properties: [:])!, forType: .png)
        composer.paste(board)
        precondition(composer.attachments.count == 1 && sends.isEmpty)
        try snapshot("attachment")
        selected = "t2"
        shouldFail = true
        key(36, "\r")
        spin { composer.status.stringValue.hasPrefix("Delivery unconfirmed") }
        precondition(sends.count == 1 && sends[0]["target"] as? String == "t1" && composer.attachments.count == 1)
        try snapshot("error")
        shouldFail = false
        key(36, "\r")
        spin { composer.status.stringValue == "Sent" }
        precondition(composer.draft.isEmpty && sends.count == 2)
        key(126, "")
        precondition(composer.attachments.count == 1 && composer.editor.string == "/sk:test \n")
        key(125, "")
        precondition(composer.draft.isEmpty)
        let droppedFile = tmp.appendingPathComponent("Dropped image.png")
        try image.representation(using: .png, properties: [:])!.write(to: droppedFile)
        board.clearContents()
        board.setString(droppedFile.absoluteString, forType: .fileURL)
        precondition(composer.drop(board) && composer.attachments.count == 1 && sends.count == 2)
        let before = composer.attachments[0].path
        try FileManager.default.removeItem(at: droppedFile)
        precondition(FileManager.default.fileExists(atPath: before))
        let receiptDir = try composer.captureFolder()
        let incoming = receiptDir.appendingPathComponent("incoming", isDirectory: true)
        try ensurePrivateDirectory(incoming)
        let inFlight = incoming.appendingPathComponent("Promised image.png")
        try image.representation(using: .png, properties: [:])!.write(to: inFlight)
        let receipt = DragReceipt(folder: receiptDir, staging: incoming)
        let delivered = try receipt.receive(inFlight, error: nil)!.get()
        precondition(receipt.finish() == 1 && FileManager.default.fileExists(atPath: delivered.path))
        precondition(receipt.receive(inFlight, error: nil) == nil)
        composer.panel.orderOut(nil)
        let fixture = tmp.appendingPathComponent("skills.py")
        let python = """
        import json
        print(json.dumps({"skills":[{"name":"verify","description":"Verify a feature"},{"name":"full","description":"Full workflow"}]}))
        """
        try python.write(to: fixture, atomically: true, encoding: .utf8)
        let node = ProcessInfo.processInfo.environment["PATH"]!.split(separator: ":")
            .map { String($0) + "/node" }.first { FileManager.default.isExecutableFile(atPath: $0) }!
        let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        let real = ComposerService(backend: fixture.path, core: root.appendingPathComponent("scripts/input/core.mjs").path, node: node)
        let integrated = NativeComposer(service: ComposerService { action, input in
            if ["complete", "apply"].contains(action) { return try real.call(action, input) }
            return try service.call(action, input)
        })
        integrated.show(initialTarget: "t1")
        precondition(integrated.target == "t1")
        integrated.editor.insertText("🧪 please /verify", replacementRange: integrated.editor.selectedRange())
        spin { !integrated.suggestions.isEmpty }
        integrated.acceptSelection()
        precondition(integrated.editor.string == "🧪 please /verify ")
        integrated.editor.insertText("/full", replacementRange: integrated.editor.selectedRange())
        spin { !integrated.suggestions.isEmpty }
        integrated.acceptSelection()
        precondition(integrated.editor.string == "🧪 please /verify /full ")
        precondition(integrated.editor.selectedRange().location == (integrated.editor.string as NSString).length)
        integrated.panel.orderOut(nil)
        print("Passed native editor selection, Enter, Shift+Enter, pinned drafts, image paste, failure retention, send and history.")
    }
}
