import AppKit
import SwiftUI

struct TextBoxStyle {
  let font: NSFont
  var margins = NSSize.zero
  var lineSpacing = 0.0
}

/// A text box for plain text, in which Tab goes on to the next control.
class GrowingTextView: NSTextView {
  fileprivate var onChange: (String) -> Void = { _ in }

  fileprivate func setUp(_ style: TextBoxStyle, text: String) {
    setUpAsTextBox()
    isRichText = false
    textContainerInset = style.margins
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineSpacing = style.lineSpacing
    defaultParagraphStyle = paragraph
    let attributes: [NSAttributedString.Key: Any] = [
      .font: style.font, .foregroundColor: NSColor(Flexoki.tx), .paragraphStyle: paragraph,
    ]
    textStorage?.setAttributedString(NSAttributedString(string: text, attributes: attributes))
    typingAttributes = attributes
  }

  override func didChangeText() {
    super.didChangeText()
    onChange(string)
  }

  override func insertTab(_ sender: Any?) { window?.selectNextKeyView(self) }

  override func insertBacktab(_ sender: Any?) { window?.selectPreviousKeyView(self) }

  /// Of all the text in a box as wide as `width`.
  fileprivate func height(inWidth width: CGFloat) -> CGFloat {
    guard let textContainer, let layoutManager else { return 0 }
    textContainer.size = NSSize(width: max(width - 2 * textContainerInset.width, 1), height: .greatestFiniteMagnitude)
    layoutManager.ensureLayout(for: textContainer)
    return (layoutManager.usedRect(for: textContainer).height + 2 * textContainerInset.height).rounded(.up)
  }
}

/// A `GrowingTextView`, as high as its text within `heights`, and scrolled where that is higher.
struct GrowingTextBox<TextView: GrowingTextView>: View {
  /// The text box begins with it, and from then on has the text itself. The height goes by it too.
  let text: String
  let label: String
  let placeholder: String
  let style: TextBoxStyle
  let heights: ClosedRange<CGFloat>
  /// With TextKit 1, by which the height is measured.
  let make: () -> TextView
  let onChange: (String) -> Void
  let update: (TextView) -> Void

  var body: some View {
    TextBoxHost(box: self)
      .overlay(alignment: .topLeading) {
        if text.isEmpty {
          Text(placeholder)
            .font(Font(style.font))
            .lineSpacing(style.lineSpacing)
            .foregroundStyle(Flexoki.tx2)
            .padding(.horizontal, style.margins.width)
            .padding(.vertical, style.margins.height)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
      }
  }
}

private struct TextBoxHost<TextView: GrowingTextView>: NSViewRepresentable {
  let box: GrowingTextBox<TextView>

  func makeNSView(context: Context) -> NSScrollView {
    let scrollView = NSScrollView()
    scrollView.drawsBackground = false
    scrollView.hasVerticalScroller = true
    scrollView.scrollerStyle = .overlay
    scrollView.verticalScrollElasticity = .none
    scrollView.automaticallyAdjustsContentInsets = false
    let textView = box.make()
    textView.setUp(box.style, text: box.text)
    scrollView.documentView = textView
    return scrollView
  }

  func updateNSView(_ scrollView: NSScrollView, context: Context) {
    guard let textView = scrollView.documentView as? TextView else { return }
    textView.setAccessibilityLabel(box.label)
    textView.setAccessibilityPlaceholderValue(box.placeholder)
    textView.isEditable = context.environment.isEnabled
    textView.onChange = box.onChange
    box.update(textView)
  }

  func sizeThatFits(_ proposal: ProposedViewSize, nsView scrollView: NSScrollView, context: Context) -> CGSize? {
    guard let width = proposal.width, width.isFinite, width > 0, let textView = scrollView.documentView as? TextView
    else { return nil }
    let height = textView.height(inWidth: width)
    return CGSize(width: width, height: min(max(height, box.heights.lowerBound), box.heights.upperBound))
  }
}
