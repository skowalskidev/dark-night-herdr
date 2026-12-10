import AppKit
import ApplicationServices
import Darwin
import ImageIO
import UniformTypeIdentifiers

struct PasteError: LocalizedError {
    var errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

struct Attachment: Codable {
    let path: String
    let name: String
    var thumbnail: String? = nil
    var preview: String? = nil
    var width: Int? = nil
    var height: Int? = nil
}

struct PasteResult: Codable {
    var attachments: [Attachment] = []
    // Local non-image (or over-limit image) files: the backend copies these by path, as for a drop.
    var files: [String]? = nil
    var text: String?
    var error: String?
}

let imageLimit = 25 * 1024 * 1024
let supportedTypes: [(NSPasteboard.PasteboardType, UTType, String)] = [
    (.png, .png, "png"), (.tiff, .tiff, "tiff"), (.init(UTType.jpeg.identifier), .jpeg, "jpg")
]

func ensurePrivateDirectory(_ url: URL) throws {
    if mkdir(url.path, 0o700) != 0 && errno != EEXIST {
        throw PasteError("Cannot create the private attachment folder.")
    }
    var info = stat()
    guard lstat(url.path, &info) == 0, info.st_mode & S_IFMT == S_IFDIR,
          info.st_uid == geteuid(), info.st_mode & 0o777 == 0o700 else {
        throw PasteError("The attachment folder must be owned by you with mode 0700.")
    }
}

func saveImage(_ data: Data, name: String?, expected: UTType? = nil, in folder: URL) throws -> Attachment {
    guard data.count <= imageLimit else { throw PasteError("Image exceeds 25 MiB.") }
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
          let id = CGImageSourceGetType(source) as String?,
          let type = supportedTypes.first(where: { $0.1.identifier == id }),
          expected == nil || type.1 == expected,
          CGImageSourceGetCount(source) > 0,
          CGImageSourceGetStatus(source) == .statusComplete,
          CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: 32
          ] as CFDictionary) != nil,
          CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete else {
        throw PasteError("Paste a complete PNG, TIFF or JPEG image.")
    }
    let target = folder.appendingPathComponent("\(UUID().uuidString).\(type.2)")
    let fd = open(target.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
    guard fd >= 0 else { throw PasteError("Cannot create attachment file.") }
    let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    do {
        try file.write(contentsOf: data)
        try file.close()
    } catch {
        try? FileManager.default.removeItem(at: target)
        throw error
    }
    return Attachment(path: target.path, name: name ?? "Clipboard.\(type.2)")
}

// An image small enough to read is imported as bytes; anything else stays a file path.
func isImageFile(_ url: URL) -> Bool {
    guard let type = UTType(filenameExtension: url.pathExtension), type.conforms(to: .image) else { return false }
    var info = stat()
    // A missing or unreadable image still goes through importFile, which says why.
    guard lstat(url.path, &info) == 0, info.st_mode & S_IFMT == S_IFREG else { return true }
    return info.st_size <= imageLimit
}

func importFile(_ url: URL, in folder: URL) throws -> Attachment {
    guard url.isFileURL, url.host.map({ $0.isEmpty || $0 == "localhost" }) ?? true else {
        throw PasteError("Paste a local image file.")
    }
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    let fd = open(url.path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW)
    guard fd >= 0 else {
        throw PasteError("Cannot read \(url.lastPathComponent): \(String(cString: strerror(errno))). Copy the image again.")
    }
    let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    defer { try? file.close() }
    var info = stat()
    guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG else {
        throw PasteError("Paste a regular image file.")
    }
    guard info.st_size <= imageLimit else { throw PasteError("Image exceeds 25 MiB.") }
    var data = Data()
    while let chunk = try file.read(upToCount: min(262144, imageLimit + 1 - data.count)), !chunk.isEmpty {
        data.append(chunk)
        guard data.count <= imageLimit else { throw PasteError("Image exceeds 25 MiB.") }
    }
    return try saveImage(data, name: url.lastPathComponent, in: folder)
}

// ImageIO decodes a bounded preview without rewriting the original sent image.
func makeThumbnail(_ url: URL, in folder: URL) throws -> Attachment {
    try ensurePrivateDirectory(folder)
    let fd = open(url.path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW)
    guard fd >= 0 else { throw PasteError("Cannot read the attachment preview.") }
    let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    defer { try? file.close() }
    var info = stat()
    guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
          info.st_uid == geteuid(), info.st_mode & 0o077 == 0,
          info.st_size > 0, info.st_size <= imageLimit else {
        throw PasteError("Preview requires a private image attachment.")
    }
    var data = Data()
    while let chunk = try file.read(upToCount: min(262144, imageLimit + 1 - data.count)), !chunk.isEmpty {
        data.append(chunk)
        guard data.count <= imageLimit else { throw PasteError("Image exceeds 25 MiB.") }
    }
    guard data.count <= imageLimit,
          let source = CGImageSourceCreateWithData(data as CFData, nil),
          let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 256
          ] as CFDictionary) else { throw PasteError("Cannot decode the attachment preview.") }
    func writePNG(_ image: CGImage) throws -> URL {
        let bytes = NSMutableData()
        guard let writer = CGImageDestinationCreateWithData(bytes, UTType.png.identifier as CFString, 1, nil) else {
            throw PasteError("Cannot create the attachment preview.")
        }
        CGImageDestinationAddImage(writer, image, nil)
        guard CGImageDestinationFinalize(writer) else { throw PasteError("Cannot encode the attachment preview.") }
        let target = folder.appendingPathComponent(UUID().uuidString + ".png")
        let out = open(target.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        guard out >= 0 else { throw PasteError("Cannot save the attachment preview.") }
        let output = FileHandle(fileDescriptor: out, closeOnDealloc: true)
        do { try output.write(contentsOf: bytes as Data); try output.close() }
        catch { try? FileManager.default.removeItem(at: target); throw error }
        return target
    }
    guard let large = CGImageSourceCreateThumbnailAtIndex(source, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 1600
      ] as CFDictionary) else { throw PasteError("Cannot decode the attachment preview.") }
    let target = try writePNG(image)
    do {
        let expanded = try writePNG(large)
        return Attachment(path: url.path, name: url.lastPathComponent, thumbnail: target.path,
                          preview: expanded.path, width: image.width, height: image.height)
    } catch { try? FileManager.default.removeItem(at: target); throw error }
}

let promisedURLType = NSPasteboard.PasteboardType("com.apple.pasteboard.promised-file-url")
let promisedContentType = NSPasteboard.PasteboardType("com.apple.pasteboard.promised-file-content-type")

func importPromise(_ board: NSPasteboard, index: Int, item: NSPasteboardItem, in folder: URL) throws -> Attachment {
    let diagnostic = PasteError("The source could not provide its promised image. Save the image, then drop the saved file or copy it in Finder.")
    guard let content = item.string(forType: promisedContentType),
          supportedTypes.contains(where: { $0.1.identifier == content }) else { throw diagnostic }
    let staging = folder.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try ensurePrivateDirectory(staging)
    defer { try? FileManager.default.removeItem(at: staging) }
    var ref: Pasteboard?
    guard PasteboardCreate(board.name.rawValue as CFString, &ref) == noErr, let ref else { throw diagnostic }
    _ = PasteboardSynchronize(ref)
    var itemID: PasteboardItemID?
    var reply: CFData?
    guard PasteboardSetPasteLocation(ref, staging as CFURL) == noErr,
          PasteboardGetItemIdentifier(ref, index + 1, &itemID) == noErr, let itemID,
          PasteboardCopyItemFlavorData(ref, itemID, promisedURLType.rawValue as CFString, &reply) == noErr,
          let bytes = reply as Data?,
          let raw = String(data: bytes, encoding: .utf8), let url = URL(string: raw), url.isFileURL,
          url.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL.path ==
              staging.resolvingSymlinksInPath().standardizedFileURL.path else { throw diagnostic }
    return try importFile(url, in: folder)
}

func containsFilePromise(_ board: NSPasteboard) -> Bool {
    board.canReadObject(forClasses: [NSFilePromiseReceiver.self], options: nil)
}

func capture(_ board: NSPasteboard, in folder: URL,
             hasPromise: (NSPasteboard) -> Bool = containsFilePromise) throws -> PasteResult {
    try ensurePrivateDirectory(folder)
    var saved: [Attachment] = []
    var files: [String] = []
    do {
        let items = board.pasteboardItems ?? []
        var scopedURLs: [URL]?
        for (index, item) in items.enumerated() {
            var fallbackError: Error?
            var imported = false
            for type in supportedTypes where item.types.contains(type.0) {
                guard let bytes = item.data(forType: type.0) else { continue }
                do {
                    saved.append(try saveImage(bytes, name: nil, expected: type.1, in: folder))
                    imported = true
                    break
                } catch { fallbackError = error }
            }
            if imported { continue }
            if item.types.contains(.fileURL) {
                do {
                    guard let raw = item.string(forType: .fileURL), let url = URL(string: raw), url.isFileURL else {
                        throw PasteError("Invalid clipboard file URL. Copy the image again.")
                    }
                    if scopedURLs == nil {
                        scopedURLs = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
                    }
                    let source = scopedURLs?.first { $0 == url } ?? url
                    if isImageFile(source) {
                        saved.append(try importFile(source, in: folder))
                    } else {
                        guard source.host.map({ $0.isEmpty || $0 == "localhost" }) ?? true else {
                            throw PasteError("Paste a local file.")
                        }
                        files.append(source.path)
                    }
                    continue
                } catch { fallbackError = error }
            }
            if item.types.contains(promisedURLType) {
                saved.append(try importPromise(board, index: index, item: item, in: folder))
            } else if let fallbackError { throw fallbackError }
        }
        if !saved.isEmpty || !files.isEmpty { return PasteResult(attachments: saved, files: files.isEmpty ? nil : files) }
        if hasPromise(board) {
            // AppKit raises NSInternalInconsistencyException if a CLI calls receivePromisedFiles
            // outside an active NSDraggingDestination callback.
            throw PasteError("This app promised a file during a drag. Save the image, then drop the saved file or copy it in Finder.")
        }
        if let text = board.string(forType: .string) { return PasteResult(text: text) }
        throw PasteError("Clipboard contains no supported image or text.")
    } catch {
        for item in saved { try? FileManager.default.removeItem(atPath: item.path) }
        throw error
    }
}

#if !CLIPBOARD_TEST
@main
enum ClipboardCommand {
    static func main() {
        var result: PasteResult
        do {
            var args = Array(CommandLine.arguments.dropFirst()).makeIterator()
            var destination: String?
            var name: String?
            var thumbnail: String?
            while let flag = args.next() {
                guard let value = args.next(), !value.isEmpty else { throw PasteError("Missing argument value.") }
                switch flag {
                case "--destination": destination = value
                case "--pasteboard": name = value
                case "--thumbnail": thumbnail = value
                default: throw PasteError("Unknown argument.")
                }
            }
            guard let destination, destination.hasPrefix("/") else { throw PasteError("Supply an absolute --destination folder.") }
            let folder = URL(fileURLWithPath: destination, isDirectory: true)
            if let thumbnail {
                guard thumbnail.hasPrefix("/"), name == nil else { throw PasteError("Invalid preview arguments.") }
                result = PasteResult(attachments: [try makeThumbnail(URL(fileURLWithPath: thumbnail), in: folder)])
            } else {
                let board = name.map { NSPasteboard(name: .init($0)) } ?? .general
                result = try capture(board, in: folder)
            }
        } catch { result = PasteResult(error: error.localizedDescription) }
        if let json = try? JSONEncoder().encode(result) {
            FileHandle.standardOutput.write(json)
            FileHandle.standardOutput.write(Data([10]))
        }
        if result.error != nil { exit(1) }
    }
}
#endif
