import Foundation

/// Markdown as plain text, for the places that show the start of a reply and do not lay it out.
public enum MarkdownText {
  /// Without the marks of headings, quotes, emphasis, code and links, and without blank lines. Items keep a bullet.
  public static func plain(_ markdown: String) -> String {
    var isCode = false
    return markdown.split(whereSeparator: \.isNewline).compactMap { line -> String? in
      let trimmed = line.trimmingCharacters(in: .whitespaces)
      if trimmed.hasPrefix("```") || trimmed.hasPrefix("~~~") {
        isCode.toggle()
        return nil
      }
      if trimmed.isEmpty { return nil }
      return isCode ? String(line) : inline(trimmed.replacing(/^(?:#{1,6}|>)\s+/, with: "").replacing(/^[-*+]\s+/, with: "• "))
    }.joined(separator: "\n")
  }

  private static func inline(_ line: String) -> String {
    let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
    return (try? AttributedString(markdown: line, options: options)).map { String($0.characters) } ?? line
  }
}
