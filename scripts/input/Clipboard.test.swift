import AppKit
import ApplicationServices
import ImageIO

final class FixtureProvider: NSObject, NSFilePromiseProviderDelegate {
    let data: Data
    init(_ data: Data) { self.data = data }
    func filePromiseProvider(_ provider: NSFilePromiseProvider, fileNameForType type: String) -> String {
        "Native promise.png"
    }
    func filePromiseProvider(_ provider: NSFilePromiseProvider, writePromiseTo url: URL,
                             completionHandler: @escaping (Error?) -> Void) {
        do { try data.write(to: url); completionHandler(nil) }
        catch { completionHandler(error) }
    }
}

final class LazyImageProvider: NSObject, NSPasteboardItemDataProvider {
    let data: Data
    init(_ data: Data) { self.data = data }

    func pasteboard(_ pasteboard: NSPasteboard?, item: NSPasteboardItem,
                    provideDataForType type: NSPasteboard.PasteboardType) {
        if type == .png {
            item.setData(data, forType: type)
            return
        }
        guard let pasteboard else { return }
        var ref: Pasteboard?
        var location: CFURL?
        guard PasteboardCreate(pasteboard.name.rawValue as CFString, &ref) == noErr, let ref,
              PasteboardCopyPasteLocation(ref, &location) == noErr,
              let folder = location as URL? else { return }
        let url = folder.appendingPathComponent("Promised image.png")
        do {
            try data.write(to: url)
            item.setString(url.absoluteString, forType: type)
        } catch { return }
    }
}

@main
enum ClipboardTests {
    static func main() throws {
        let board = NSPasteboard.withUniqueName()
        defer { board.releaseGlobally() }
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try ensurePrivateDirectory(root)
        defer { try? FileManager.default.removeItem(at: root) }
        let dest = root.appendingPathComponent("session", isDirectory: true)
        let source = root.appendingPathComponent("Universal Clipboard image.png")
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 3, pixelsHigh: 3, bitsPerSample: 8,
                                      samplesPerPixel: 3, hasAlpha: false, isPlanar: false, colorSpaceName: .deviceRGB,
                                      bytesPerRow: 9, bitsPerPixel: 24)!
        let png = bitmap.representation(using: .png, properties: [:])!
        let tiff = bitmap.representation(using: .tiff, properties: [:])!
        let jpeg = bitmap.representation(using: .jpeg, properties: [:])!
        func offer(_ item: NSPasteboardItem) {
            board.clearContents()
            precondition(board.writeObjects([item]), "Could not publish named test pasteboard")
        }
        func fileItem() -> NSPasteboardItem {
            let item = NSPasteboardItem()
            item.setString(source.absoluteString, forType: .fileURL)
            return item
        }
        func checkError(_ needle: String, _ body: () throws -> Void) {
            do { try body(); fatalError("Expected \(needle)") }
            catch { precondition(error.localizedDescription.contains(needle), error.localizedDescription) }
        }
        func noPromise(_ board: NSPasteboard) -> Bool {
            fatalError("Promise lookup before higher priority representation")
        }
        // A remote paste can advertise only public.file-url, with no image byte flavor.
        try png.write(to: source)
        offer(fileItem())
        if let executable = CommandLine.arguments.dropFirst().first {
            let child = Process()
            let output = Pipe()
            child.executableURL = URL(fileURLWithPath: executable)
            child.arguments = ["--destination", dest.path, "--pasteboard", board.name.rawValue]
            child.standardOutput = output
            try child.run()
            let json = output.fileHandleForReading.readDataToEndOfFile()
            child.waitUntilExit()
            let reply = try JSONDecoder().decode(PasteResult.self, from: json)
            precondition(child.terminationStatus == 0 && reply.attachments.count == 1)
        }
        let first = try capture(board, in: dest, hasPromise: noPromise)
        precondition(first.attachments.count == 1 && first.attachments[0].name == source.lastPathComponent)
        try FileManager.default.removeItem(at: source)
        let copied = try Data(contentsOf: URL(fileURLWithPath: first.attachments[0].path))
        precondition(copied == png)
        var info = stat()
        precondition(stat(first.attachments[0].path, &info) == 0 && info.st_mode & 0o777 == 0o600)
        precondition(stat(dest.path, &info) == 0 && info.st_mode & 0o777 == 0o700)
        checkError("Cannot read") { _ = try capture(board, in: dest, hasPromise: noPromise) }
        try png.write(to: source)
        if geteuid() != 0 {
            precondition(chmod(source.path, 0) == 0)
            checkError("Cannot read") { _ = try capture(board, in: dest, hasPromise: noPromise) }
            precondition(chmod(source.path, 0o600) == 0)
        }
        let flavors = [(supportedTypes[0].0, png), (supportedTypes[1].0, tiff), (supportedTypes[2].0, jpeg)]
        for index in flavors.indices {
            let item = fileItem()
            for (type, data) in flavors[index...].reversed() { item.setData(data, forType: type) }
            offer(item)
            let result = try capture(board, in: dest, hasPromise: noPromise)
            let actual = try Data(contentsOf: URL(fileURLWithPath: result.attachments[0].path))
            precondition(actual == flavors[index].1)
        }
        let invalidBytesWithURL = fileItem()
        invalidBytesWithURL.setData(Data("invalid PNG".utf8), forType: .png)
        offer(invalidBytesWithURL)
        let recoveredURL = try capture(board, in: dest, hasPromise: noPromise)
        let recoveredBytes = try Data(contentsOf: URL(fileURLWithPath: recoveredURL.attachments[0].path))
        precondition(recoveredBytes == png && recoveredURL.attachments[0].name == source.lastPathComponent)
        let invalid = NSPasteboardItem()
        invalid.setData(Data("not an image".utf8), forType: .png)
        offer(invalid)
        checkError("complete PNG") { _ = try capture(board, in: dest) }
        try Data(repeating: 0, count: imageLimit + 1).write(to: source)
        offer(fileItem())
        checkError("25 MiB") { _ = try capture(board, in: dest, hasPromise: noPromise) }

        board.clearContents()
        let lazy = LazyImageProvider(png)
        let lazyImage = NSPasteboardItem()
        lazyImage.setDataProvider(lazy, forTypes: [.png])
        offer(lazyImage)
        let lazyResult = try capture(board, in: dest)
        let lazyBytes = try Data(contentsOf: URL(fileURLWithPath: lazyResult.attachments[0].path))
        precondition(lazyBytes == png)
        try FileManager.default.removeItem(at: source)
        let promise = fileItem()
        promise.setString("public.png", forType: promisedContentType)
        promise.setDataProvider(lazy, forTypes: [promisedURLType])
        offer(promise)
        let fulfilled = try withExtendedLifetime(lazy) { try capture(board, in: dest) }
        let promisedBytes = try Data(contentsOf: URL(fileURLWithPath: fulfilled.attachments[0].path))
        precondition(promisedBytes == png && fulfilled.attachments[0].name == "Promised image.png")
        board.clearContents()
        let writer = FixtureProvider(png)
        let provider = NSFilePromiseProvider(fileType: "public.png", delegate: writer)
        precondition(board.writeObjects([provider]))
        withExtendedLifetime(writer) {
            checkError("Save the image") { _ = try capture(board, in: dest) }
        }
        board.clearContents()
        board.setString("two\nlines", forType: .string)
        let text = try capture(board, in: dest)
        precondition(text.text == "two\nlines" && text.attachments.isEmpty)
        print("Passed named-pasteboard image, file URL, lazy image, fulfilled file promise, drag-only diagnostic, permissions, persistence, size limit and text fixtures.")
    }
}
