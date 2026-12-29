import AppKit
import HiramakeCore
import SwiftUI

/// The text box of a comment. It has the keyboard as soon as it is shown.
final class CommentTextView: GrowingTextView {
  /// Whether to send the comment at once.
  var onSubmit: (Bool) -> Void = { _ in }
  var onClose: () -> Void = {}

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    window?.makeFirstResponder(self)
  }

  override func keyDown(with event: NSEvent) {
    // The input method has the keys until its text is settled.
    if !hasMarkedText(), MenuKey(event) == .close { onClose() } else { super.keyDown(with: event) }
  }

  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    guard window?.firstResponder === self, !hasMarkedText(), event.isReturn
    else { return super.performKeyEquivalent(with: event) }
    switch event.heldKeys {
    case .command: onSubmit(false)
    case [.command, .shift]: onSubmit(true)
    default: return super.performKeyEquivalent(with: event)
    }
    return true
  }
}

/// `CommentTextView`, which grows with the comment, up to a point.
struct CommentField: View {
  let draft: CommentDraft
  let preferences: Preferences
  let onSubmit: (Bool) -> Void
  let onClose: () -> Void

  var body: some View {
    let s = preferences.language.strings.comment
    GrowingTextBox(
      text: draft.text, label: s.inputLabel, placeholder: s.placeholder,
      style: TextBoxStyle(font: .systemFont(ofSize: 13), margins: NSSize(width: 10, height: 8)), heights: 56...160,
      make: { CommentTextView(usingTextLayoutManager: false) },
      onChange: { draft.text = $0 },
      update: {
        $0.onSubmit = onSubmit
        $0.onClose = onClose
      }
    )
    .background(Flexoki.bg, in: .rect(cornerRadius: 8))
    .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Flexoki.ui2) }
  }
}
