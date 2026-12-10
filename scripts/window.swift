// window.swift: the macOS side of workspace.sh, compiled once with swiftc. Three commands:
//   window id <pid>                        the window number of that process's largest on-screen window,
//                                          for `screencapture -l`; exits 1 when it has none
//   window count <png> <r,g,b>             pixels within 10 of that colour in the image's left 6%, where
//                                          the sidebar draws agent icons
//   window frame <frame.png> <window.png> <out.png>
//     Put Herdr's own current frame (herdr-app shot) into the window's macOS chrome. window.png is
//     `screencapture -o -l` of the same window: its rounded corners and title-bar buttons are the
//     system's, but a window in the background is not repainted, so its content is stale. The output takes
//     the corners' transparency and the buttons' places from window.png, the content from frame.png, and
//     colours the buttons as macOS does for the window in front (close, minimise, zoom).
//   window paste <pasteboard> <file>... | window paste <pasteboard> --text <text>
//     Fill a named pasteboard (never the general one) with images (.png), other files or text, for the
//     message field's helper to read as a paste.
//   window colours <png> <x> <y> <w> <h>   distinct colours (4 bits a channel) in that rectangle, in pixels:
//                                          an image shows many, an empty placeholder few
import AppKit
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

func fail(_ m: String) -> Never { FileHandle.standardError.write("window: \(m)\n".data(using: .utf8)!); exit(1) }
let a = CommandLine.arguments
struct Bitmap { let w: Int, h: Int; var px: [UInt8] }   // RGBA, premultiplied
func load(_ path: String) -> Bitmap {
    guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
          let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { fail("cannot read \(path)") }
    var b = Bitmap(w: img.width, h: img.height, px: [UInt8](repeating: 0, count: img.width * img.height * 4))
    b.px.withUnsafeMutableBytes { buf in
        let ctx = CGContext(data: buf.baseAddress, width: b.w, height: b.h, bitsPerComponent: 8, bytesPerRow: b.w * 4,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.draw(img, in: CGRect(x: 0, y: 0, width: b.w, height: b.h))
    }
    return b
}
switch (a.count, a.count > 1 ? a[1] : "") {
case (3, "id"):
    guard let pid = Int32(a[2]) else { fail("id needs a pid") }
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    func area(_ w: [String: Any]) -> Double {
        let b = w[kCGWindowBounds as String] as? [String: Double] ?? [:]
        return (b["Width"] ?? 0) * (b["Height"] ?? 0)
    }
    let mine = all.filter { ($0[kCGWindowOwnerPID as String] as? Int32) == pid && ($0[kCGWindowLayer as String] as? Int) == 0 }
    guard let best = mine.max(by: { area($0) < area($1) }), let id = best[kCGWindowNumber as String] as? Int else { exit(1) }
    print(id)
case (4, "count"):
    let img = load(a[2]), want = a[3].split(separator: ",").compactMap { Int($0) }
    guard want.count == 3 else { fail("count needs r,g,b") }
    var n = 0
    for y in 0..<img.h { for x in 0..<(img.w * 6 / 100) {
        let i = (y * img.w + x) * 4
        if (0..<3).allSatisfy({ abs(Int(img.px[i + $0]) - want[$0]) <= 10 }) { n += 1 }
    }}
    print(n)
case (5, "frame"):
    let frame = load(a[2]), win = load(a[3])
    guard frame.w == win.w, frame.h == win.h else { fail("frame is \(frame.w)x\(frame.h) but the window is \(win.w)x\(win.h)") }
    let w = frame.w, h = frame.h
    var out = frame.px

    // Corners: the window's alpha, applied to the frame (premultiplied, so scale every channel).
    for i in stride(from: 0, to: out.count, by: 4) {
        let al = Int(win.px[i + 3])
        for c in 0..<4 { out[i + c] = UInt8(Int(frame.px[i + c]) * al / 255) }
    }

    // Buttons: in the top-left corner, where the window differs from the frame. Group them by column gaps.
    let bw = w * 8 / 100, bh = h * 7 / 100
    var diff = [Int](repeating: 0, count: bw * bh)
    var columns = [Bool](repeating: false, count: bw)
    for y in 0..<bh { for x in 0..<bw {
        let i = (y * w + x) * 4
        guard win.px[i + 3] == 255 else { continue }
        let d = (0..<3).map { abs(Int(win.px[i + $0]) - Int(frame.px[i + $0])) }.max()!
        if d > 12 { diff[y * bw + x] = d; columns[x] = true }
    }}
    var groups: [(Int, Int)] = []
    var x = 0
    while x < bw {
        if columns[x] { let s = x; while x < bw && columns[x] { x += 1 }; groups.append((s, x)) } else { x += 1 }
    }
    guard groups.count == 3 else { fail("found \(groups.count) title-bar buttons in the window capture, not 3") }
    let colours: [(Int, Int, Int)] = [(0xFF, 0x5F, 0x57), (0xFE, 0xBC, 0x2E), (0x28, 0xC8, 0x40)]
    for (g, (x0, x1)) in groups.enumerated() {
        var top = 1
        for y in 0..<bh { for x in x0..<x1 { top = max(top, diff[y * bw + x]) } }
        let (r, gg, b) = colours[g]
        for y in 0..<bh { for x in x0..<x1 {
            let d = diff[y * bw + x]; guard d > 0 else { continue }
            let t = min(1.0, Double(d) / Double(top)), i = (y * w + x) * 4
            for (c, v) in [r, gg, b].enumerated() { out[i + c] = UInt8(Double(out[i + c]) * (1 - t) + Double(v) * t) }
        }}
    }

    out.withUnsafeMutableBytes { buf in
        let ctx = CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        guard let img = ctx.makeImage(),
              let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: a[4]) as CFURL, UTType.png.identifier as CFString, 1, nil)
        else { fail("cannot write \(a[4])") }
        CGImageDestinationAddImage(dest, img, nil)
        guard CGImageDestinationFinalize(dest) else { fail("cannot write \(a[4])") }
    }
case (_, "paste") where a.count >= 4:
    let board = NSPasteboard(name: .init(a[2]))
    board.clearContents()
    if a[3] == "--text" {
        guard a.count == 5, board.setString(a[4], forType: .string) else { fail("cannot write the text") }
    } else {
        // A .png goes in as image bytes, any other file as its file URL (a copied file in Finder).
        let items = a.dropFirst(3).map { path -> NSPasteboardItem in
            let item = NSPasteboardItem()
            if path.lowercased().hasSuffix(".png") {
                guard let data = FileManager.default.contents(atPath: path) else { fail("cannot read \(path)") }
                item.setData(data, forType: .png)
            } else {
                guard FileManager.default.isReadableFile(atPath: path) else { fail("cannot read \(path)") }
                item.setString(URL(fileURLWithPath: path).absoluteString, forType: .fileURL)
            }
            return item
        }
        guard board.writeObjects(items) else { fail("cannot write the files") }
    }
case (7, "colours"):
    let img = load(a[2]), r = a[3...6].compactMap { Int($0) }
    guard r.count == 4 else { fail("colours needs x y w h") }
    var seen = Set<Int>()
    for y in max(0, r[1])..<min(img.h, r[1] + r[3]) { for x in max(0, r[0])..<min(img.w, r[0] + r[2]) {
        let i = (y * img.w + x) * 4
        seen.insert(Int(img.px[i] >> 4) << 8 | Int(img.px[i + 1] >> 4) << 4 | Int(img.px[i + 2] >> 4))
    }}
    print(seen.count)
default:
    fail("usage: window id <pid> | window count <png> <r,g,b> | window frame <frame.png> <window.png> <out.png> | window paste <pasteboard> <file>... | window paste <pasteboard> --text <text> | window colours <png> <x> <y> <w> <h>")
}
