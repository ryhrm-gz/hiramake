import AppKit
import HiramakeCore
import SwiftUI

/// A mention in the text box: one character, drawn as a chip with the name of the file, skill, model, thread or
/// terminal, or the start of a quote.
final class MentionChip: NSTextAttachment {
  let mention: PromptMention

  @MainActor init(_ mention: PromptMention, language: AppLanguage = .fallback) {
    self.mention = mention
    super.init(data: nil, ofType: nil)
    attachmentCell = MentionCell(mention, language: language)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }
}

private final class MentionCell: NSTextAttachmentCell {
  private nonisolated static let height = 20.0
  /// Between the chip and the text around it.
  private nonisolated static let margin = 1.0
  private nonisolated static let padding = 7.0
  private nonisolated static let gap = 4.0
  /// Of a quote or a thread's title, which would else leave no room for what is written about it.
  private nonisolated static let maxWidth = 320.0

  private let mention: PromptMention
  private let name: NSAttributedString
  private let iconSize: Double
  /// After the chip. Between a quote and the comment is no space of its own.
  private nonisolated let trailing: Double
  /// With the margins, where there is room for the whole name.
  private nonisolated let width: Double

  init(_ mention: PromptMention, language: AppLanguage) {
    self.mention = mention
    let style = NSMutableParagraphStyle()
    style.lineBreakMode = .byTruncatingTail
    name = NSAttributedString(
      string: mention.name(in: language),
      attributes: [
        .font: NSFont.systemFont(ofSize: 13), .paragraphStyle: style,
        .foregroundColor: NSColor(mention.kind == .skill ? Flexoki.maTx : Flexoki.tx),
      ])
    iconSize =
      switch mention.kind {
      case .skill, .model, .thread(.some), .reply(.some): 12
      case .file, .directory, .quote, .thread(nil), .reply(nil), .terminal, .output: 14
      }
    trailing = mention.kind.isQuote ? 5 : Self.margin
    let sides = Self.margin + 2 * Self.padding + trailing
    let whole = sides + iconSize + Self.gap + name.size().width.rounded(.up)
    width =
      switch mention.kind {
      case .quote, .reply, .thread, .terminal, .output: min(whole, Self.maxWidth)
      case .file, .directory, .skill, .model: whole
      }
    super.init(textCell: "")
    setAccessibilityLabel(mention.title(in: language))
  }

  @available(*, unavailable)
  required init(coder: NSCoder) { fatalError() }

  override nonisolated func cellFrame(
    for container: NSTextContainer, proposedLineFragment line: NSRect, glyphPosition position: NSPoint,
    characterIndex index: Int
  ) -> NSRect {
    // In the middle of the line.
    let bottom = PromptTextView.baseline - (PromptTextView.lineHeight + Self.height) / 2
    return NSRect(x: 0, y: bottom, width: min(width, container.size.width), height: Self.height)
  }

  override func draw(withFrame frame: NSRect, in view: NSView?, characterIndex index: Int, layoutManager: NSLayoutManager)
  {
    let textView = view as? PromptTextView
    let isSelected = textView?.selectedRanges.contains { NSLocationInRange(index, $0.rangeValue) } == true
    let isSkill = mention.kind == .skill
    let shape = NSRect(
      x: frame.minX + Self.margin, y: frame.minY, width: frame.width - Self.margin - trailing, height: frame.height
    ).insetBy(dx: 0.5, dy: 0.5)
    let path = NSBezierPath(roundedRect: shape, xRadius: shape.height / 2, yRadius: shape.height / 2)
    (isSelected ? .selectedTextBackgroundColor : NSColor(isSkill ? Flexoki.maBg : Flexoki.ui)).setFill()
    path.fill()
    NSColor(isSkill ? Flexoki.maUi : Flexoki.ui2).setStroke()
    path.stroke()

    let icon = NSRect(
      x: frame.minX + Self.margin + Self.padding, y: frame.midY - iconSize / 2, width: iconSize, height: iconSize)
    image(textView)?.draw(
      in: icon, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true,
      hints: [.interpolation: NSImageInterpolation.high.rawValue])
    let height = name.size().height
    let start = icon.maxX + Self.gap
    let end = frame.maxX - Self.padding - trailing
    name.draw(
      with: NSRect(
        x: start, y: (frame.midY - height / 2).rounded(), width: end - start, height: height),
      options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine])
  }

  private func image(_ textView: PromptTextView?) -> NSImage? {
    switch mention.kind {
    case .skill: logo(of: textView?.provider, in: Flexoki.maTx)
    case .model(let provider, _): logo(of: provider, in: Flexoki.tx)
    case .thread(let thread?), .reply(let thread?): logo(of: thread.provider, in: Flexoki.tx)
    case .thread(nil), .reply(nil): PageIcon.message.nsImage().tinted(NSColor(Flexoki.tx2))
    case .terminal, .output: PageIcon.terminal.nsImage().tinted(NSColor(Flexoki.tx2))
    case .directory: PageIcon.folder.nsImage().tinted(NSColor(Flexoki.tx2))
    case .quote: PageIcon.quote.nsImage().tinted(NSColor(Flexoki.tx2))
    case .file: PageIcon.file.nsImage().tinted(NSColor(Flexoki.tx2))
    }
  }

  /// `text` is the color of one that has none of its own.
  private func logo(of provider: ProviderKind?, in text: Color) -> NSImage? {
    guard let logo = provider?.logo else { return nil }
    return logo.isTemplate ? logo.tinted(NSColor(text)) : logo
  }
}

extension NSImage {
  fileprivate func tinted(_ color: NSColor) -> NSImage {
    NSImage(size: size, flipped: false) { bounds in
      self.draw(in: bounds)
      color.set()
      bounds.fill(using: .sourceAtop)
      return true
    }
  }
}
