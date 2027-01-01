import HiramakeCore
import SwiftUI

/// A mention in the text box: one character, drawn as a chip with the name of the file, skill, model, thread or
/// terminal, or the start of a quote.
nonisolated final class MentionChip: NSTextAttachment {
  let mention: PromptMention

  @MainActor static let height = 21.0
  /// Between the chip and the text around it.
  @MainActor private static let margin = 1.0
  @MainActor private static let padding = 7.0
  @MainActor private static let gap = 4.0
  @MainActor private static let iconSize = 14.0
  @MainActor private static let maxWidth = 240.0

  /// `provider` is the one the message is for, whose skills it names.
  @MainActor init(_ mention: PromptMention, provider: ProviderKind, language: AppLanguage, style: UIUserInterfaceStyle) {
    self.mention = mention
    super.init(data: nil, ofType: nil)
    let drawing = Self.draw(mention, provider: provider, language: language, style: style)
    image = drawing
    // In the middle of the line.
    let font = PromptTextView.textFont
    bounds = CGRect(
      x: 0, y: (font.ascender + font.descender - Self.height) / 2, width: drawing.size.width, height: Self.height)
    accessibilityLabel = mention.title(in: language)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  @MainActor private static func draw(
    _ mention: PromptMention, provider: ProviderKind, language: AppLanguage, style: UIUserInterfaceStyle
  ) -> UIImage {
    let traits = UITraitCollection(userInterfaceStyle: style)
    let color = { (color: Color) in UIColor(color).resolvedColor(with: traits) }
    let isSkill = mention.kind == .skill
    let truncating = NSMutableParagraphStyle()
    truncating.lineBreakMode = .byTruncatingTail
    let name = NSAttributedString(
      string: mention.name(in: language),
      attributes: [
        .font: UIFont.systemFont(ofSize: 14), .paragraphStyle: truncating,
        .foregroundColor: color(isSkill ? Flexoki.maTx : Flexoki.tx),
      ])
    let trailing = mention.kind.isQuote ? 5 : margin
    let around = margin + 2 * padding + trailing + iconSize + gap
    let width = min(around + name.size().width.rounded(.up), maxWidth)
    let size = CGSize(width: width, height: height)
    return UIGraphicsImageRenderer(size: size).image { _ in
      let shape = CGRect(x: margin, y: 0, width: width - margin - trailing, height: height).insetBy(dx: 0.5, dy: 0.5)
      let path = UIBezierPath(roundedRect: shape, cornerRadius: shape.height / 2)
      color(isSkill ? Flexoki.maBg : Flexoki.ui).setFill()
      path.fill()
      color(isSkill ? Flexoki.maUi : Flexoki.ui2).setStroke()
      path.stroke()
      let place = CGRect(x: margin + padding, y: (height - iconSize) / 2, width: iconSize, height: iconSize)
      let (icon, isLogo) = icon(of: mention, provider: provider)
      // Only some logos have colors of their own. The others are in that of the text.
      let tint = isLogo ? (isSkill ? Flexoki.maTx : Flexoki.tx) : Flexoki.tx2
      (icon.renderingMode == .alwaysTemplate ? icon.withTintColor(color(tint)) : icon).draw(in: place)
      let start = place.maxX + gap
      let textHeight = name.size().height
      name.draw(
        with: CGRect(
          x: start, y: (height - textHeight) / 2, width: width - trailing - padding - start, height: textHeight),
        options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], context: nil)
    }
  }

  @MainActor private static func icon(of mention: PromptMention, provider: ProviderKind) -> (image: UIImage, isLogo: Bool) {
    switch mention.kind {
    case .skill: (provider.logo, true)
    case .model(let provider, _): (provider.logo, true)
    case .thread(let thread?), .reply(let thread?): (thread.provider.logo, true)
    case .thread(nil), .reply(nil): (PageIcon.message.uiImage, false)
    case .terminal, .output: (PageIcon.terminal.uiImage, false)
    case .directory: (PageIcon.folder.uiImage, false)
    case .quote: (PageIcon.quote.uiImage, false)
    case .file: (PageIcon.file.uiImage, false)
    }
  }
}
