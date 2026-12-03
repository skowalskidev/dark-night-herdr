import AppKit

@main struct FontMetricsTest {
    static func main() throws {
        let fonts = CommandLine.arguments[1]
        func sample(_ family: String, _ size: Double, width: Double = 1) throws -> [String: Any] {
            let properties: [String: Any] = ["font": family, "font_fallback": "JetBrains Mono",
                "font_size": size, "font_weight": 500, "terminal_line_height": 1.2,
                "bundled_fonts": fonts, "terminal_cell_width": width]
            let style = try JSONDecoder().decode(TerminalAppearance.self, from: JSONSerialization.data(withJSONObject: properties))
            return try style.measure(scale: 2)
        }
        let first = try sample("JetBrains Mono", 13)
        precondition(first["row_height"] as? CGFloat == 20.5)
        precondition(first["cell_width"] as? CGFloat == 8)
        precondition(first["resolved_font"] as? String == "JetBrains Mono")
        let changed = try sample("Missing Fixture Font", 19, width: 1.2)
        precondition(changed["resolved_font"] as? String == "JetBrains Mono")
        precondition((changed["row_height"] as! CGFloat) > 20.5)
        precondition((changed["cell_width"] as! CGFloat) > 8)
        print("Verified bundled face, fallback, physical rows and cell widths at both font sizes.")
    }
}
