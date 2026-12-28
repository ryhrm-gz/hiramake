import AppKit
import HiramakeCore
import SwiftUI

/// The text box of a comment. It has the keyboard as soon as it is shown.
final class CommentTextView: NSTextView {
  static let margins = NSSize(width: 10, height: 8)
  static let textFont = NSFont.systemFont(ofSize: 13)

  var onChange: () -> Void = {}
  /// Whether to send the comment at once.
  var onSubmit: (Bool) -> Void = { _ in }
  var onClose: () -> Void = {}

  static func make(language: AppLanguage) -> CommentTextView {
    let view = CommentTextView(usingTextLayoutManager: false)
    view.setUp(language: language)
    return view
  }

  private func setUp(language: AppLanguage) {
    setUpAsTextBox()
    textContainerInset = Self.margins
    font = Self.textFont
    textColor = NSColor(Flexoki.tx)
    isRichText = false
    setAccessibilityLabel(language.strings.comment.inputLabel)
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    window?.makeFirstResponder(self)
  }

  override func didChangeText() {
    super.didChangeText()
    onChange()
  }

  override func keyDown(with event: NSEvent) {
    // The input method has the keys until its text is settled.
    if !hasMarkedText(), MenuKey(event) == .close { onClose() } else { super.keyDown(with: event) }
  }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    guard window?.firstResponder === self, !hasMarkedText(),
      event.specialKey == .carriageReturn || event.specialKey == .enter
    else { return super.performKeyEquivalent(with: event) }
    switch event.heldKeys {
    case .command: onSubmit(false)
    case [.command, .shift]: onSubmit(true)
    default: return super.performKeyEquivalent(with: event)
    }
    return true
  }

  override func insertTab(_ sender: Any?) { window?.selectNextKeyView(self) }

  override func insertBacktab(_ sender: Any?) { window?.selectPreviousKeyView(self) }

  /// Of all the text in a box as wide as `width`.
  func height(inWidth width: CGFloat) -> CGFloat {
    guard let textContainer, let layoutManager else { return 0 }
    textContainer.size = NSSize(width: max(width - 2 * Self.margins.width, 1), height: .greatestFiniteMagnitude)
    layoutManager.ensureLayout(for: textContainer)
    return (layoutManager.usedRect(for: textContainer).height + 2 * Self.margins.height).rounded(.up)
  }
}

/// `CommentTextView`, which grows with the comment, up to a point.
struct CommentField: View {
  let draft: CommentDraft
  let preferences: Preferences
  let onSubmit: (Bool) -> Void
  let onClose: () -> Void

  var body: some View {
    let language = preferences.language
    CommentEditor(
      text: draft.text, language: language, onChange: { draft.text = $0 }, onSubmit: onSubmit, onClose: onClose
    )
    .overlay(alignment: .topLeading) {
      if draft.text.isEmpty {
        Text(language.strings.comment.placeholder)
          .font(Font(CommentTextView.textFont))
          .foregroundStyle(Flexoki.tx2)
          .padding(.horizontal, CommentTextView.margins.width)
          .padding(.vertical, CommentTextView.margins.height)
          .allowsHitTesting(false)
          .accessibilityHidden(true)
      }
    }
    .background(Flexoki.bg, in: .rect(cornerRadius: 8))
    .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Flexoki.ui2) }
  }
}

private struct CommentEditor: NSViewRepresentable {
  /// Only what its height goes by: the text box has the text itself.
  let text: String
  let language: AppLanguage
  let onChange: (String) -> Void
  let onSubmit: (Bool) -> Void
  let onClose: () -> Void

  func makeNSView(context: Context) -> NSScrollView {
    let scrollView = NSScrollView()
    scrollView.drawsBackground = false
    scrollView.hasVerticalScroller = true
    scrollView.scrollerStyle = .overlay
    scrollView.verticalScrollElasticity = .none
    scrollView.automaticallyAdjustsContentInsets = false
    scrollView.documentView = CommentTextView.make(language: language)
    return scrollView
  }

  func updateNSView(_ scrollView: NSScrollView, context: Context) {
    guard let textView = scrollView.documentView as? CommentTextView else { return }
    textView.setAccessibilityLabel(language.strings.comment.inputLabel)
    textView.onChange = { [weak textView] in
      if let textView { onChange(textView.string) }
    }
    textView.onSubmit = onSubmit
    textView.onClose = onClose
  }

  func sizeThatFits(_ proposal: ProposedViewSize, nsView scrollView: NSScrollView, context: Context) -> CGSize? {
    guard let width = proposal.width, width.isFinite, width > 0,
      let textView = scrollView.documentView as? CommentTextView
    else { return nil }
    return CGSize(width: width, height: min(max(textView.height(inWidth: width), 56), 160))
  }
}
