import AppKit
import CoreText

enum MetricsError: Error { case unavailableFont, invalidSize, missingScreen }

struct TerminalAppearance: Decodable {
    let font: String?
    let font_fallback: String?
    let font_size: CGFloat?
    let font_weight: CGFloat?
    let font_ligatures: Bool?
    let terminal_line_height: CGFloat?
    let font_directories: [String]?
    let bundled_fonts: String?
    let terminal_cell_width: CGFloat?

    func resolveFont(defaultFont: NSFont) throws -> NSFont {
        let size = font_size ?? defaultFont.pointSize
        guard size.isFinite, size > 0 else { throw MetricsError.invalidSize }
        let family = font ?? defaultFont.familyName ?? defaultFont.fontName
        let weights = [NSFont.Weight.ultraLight, .thin, .light, .regular, .medium, .semibold, .bold, .heavy, .black]
        let cssWeight = min(900, max(100, font_weight ?? 400))
        let nearest = weights[Int((cssWeight / 100).rounded()) - 1]
        func match(_ name: String) -> NSFont? {
            let descriptor = NSFontDescriptor(fontAttributes: [
                .family: name, .traits: [NSFontDescriptor.TraitKey.weight: nearest.rawValue]
            ])
            guard let face = NSFont(descriptor: descriptor, size: size),
                  face.familyName?.caseInsensitiveCompare(name) == .orderedSame else { return nil }
            return face
        }
        guard let face = match(family) ?? font_fallback.flatMap(match) else {
            throw MetricsError.unavailableFont
        }
        let weightTag = 0x77676874 // wght
        let axes = CTFontCopyVariationAxes(face) as? [[CFString: Any]] ?? []
        guard let axis = axes.first(where: { $0[kCTFontVariationAxisIdentifierKey] as? Int == weightTag }),
              let minimum = axis[kCTFontVariationAxisMinimumValueKey] as? CGFloat,
              let maximum = axis[kCTFontVariationAxisMaximumValueKey] as? CGFloat else { return face }
        let exact = face.fontDescriptor.addingAttributes([
            .variation: [weightTag: min(maximum, max(minimum, cssWeight))]
        ])
        return NSFont(descriptor: exact, size: size) ?? face
    }

    func rowHeight(font: NSFont, scale: CGFloat) -> CGFloat {
        // OpenType hhea and OS/2 offsets, in font units, following Herdr's font_cell_metrics.
        func field(_ data: Data?, _ offset: Int) -> UInt16 {
            guard let data, data.count >= offset + 2 else { return 0 }
            return UInt16(data[offset]) << 8 | UInt16(data[offset + 1])
        }
        func metrics(_ table: Data?, _ offset: Int) -> CGFloat {
            let ascent = Int(Int16(bitPattern: field(table, offset)))
            let descent = Int(Int16(bitPattern: field(table, offset + 2)))
            let gap = Int(Int16(bitPattern: field(table, offset + 4)))
            return CGFloat(ascent - descent + gap)
        }
        let os2 = CTFontCopyTable(font, 0x4F532F32, []) as Data?
        let hhea = CTFontCopyTable(font, 0x68686561, []) as Data?
        let typo = metrics(os2, 68), horizontal = metrics(hhea, 4)
        var units = horizontal
        if os2 != nil && (field(os2, 62) & 0x80 != 0 || horizontal == 0) {
            units = typo != 0 ? typo : CGFloat(Int(field(os2, 74)) + Int(field(os2, 76)))
        }
        let natural = units > 0 ? units * font.pointSize / CGFloat(CTFontGetUnitsPerEm(font)) :
                                   font.ascender - font.descender + font.leading
        let pixels = max(1, (natural * scale).rounded())
        return max(1, (pixels * (terminal_line_height ?? 1)).rounded()) / scale
    }
}

extension TerminalAppearance {
    func screenScale() throws -> CGFloat {
        // GPUI window bounds are display-relative. Use the main screen as a proxy
        // for the active Herdr display until the host exposes a display identifier.
        guard let screen = NSScreen.main else { throw MetricsError.missingScreen }
        return screen.backingScaleFactor
    }

    func measure(scale: CGFloat) throws -> [String: Any] {
        for path in (font_directories ?? []) + [bundled_fonts].compactMap({ $0 }) {
            let directory = URL(fileURLWithPath: path, isDirectory: true)
            let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
            for file in files where ["ttf", "otf", "ttc"].contains(file.pathExtension.lowercased()) {
                CTFontManagerRegisterFontsForURL(file as CFURL, .process, nil)
            }
        }
        let base = NSFont.userFixedPitchFont(ofSize: 0) ?? NSFont.monospacedSystemFont(ofSize: NSFont.systemFontSize, weight: .regular)
        let face = try resolveFont(defaultFont: base)
        // Herdr uses the widest printable ASCII advance and rounds twice in device pixels.
        var widest: CGFloat = 0
        for var character in UInt16(32)...UInt16(126) {
            var glyph = CGGlyph(), advance = CGSize.zero
            if CTFontGetGlyphsForCharacters(face, &character, &glyph, 1) {
                CTFontGetAdvancesForGlyphs(face, .horizontal, &glyph, &advance, 1)
                widest = max(widest, advance.width)
            }
        }
        let basePixels = max(1, (widest * scale).rounded())
        let width = max(1, (basePixels * (terminal_cell_width ?? 1)).rounded()) / scale
        return ["resolved_font": face.familyName ?? face.fontName, "scale": scale,
                "row_height": rowHeight(font: face, scale: scale), "cell_width": width]
    }
}

#if !FONT_METRICS_TEST
@main struct FontMetricsMain {
    static func main() {
        do {
            let style = try JSONDecoder().decode(TerminalAppearance.self, from: FileHandle.standardInput.readDataToEndOfFile())
            let result = try style.measure(scale: style.screenScale())
            FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
        } catch {
            print("{\"error\":\"Cannot measure the active terminal font.\"}")
            exit(1)
        }
    }
}
#endif
