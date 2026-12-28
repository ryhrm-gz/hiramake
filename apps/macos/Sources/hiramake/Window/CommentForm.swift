import HiramakeCore
import SwiftUI

/// A comment as it is written. The page gets it once it is submitted.
@MainActor
@Observable
final class CommentDraft {
  var text = ""

  var isEmpty: Bool { text.allSatisfy(\.isWhitespace) }
}

/// What is commented on, the text box, and the buttons that put the comment into the composer, or also send it, or
/// neither.
struct CommentForm: View {
  let passage: String
  let draft: CommentDraft
  let preferences: Preferences
  /// Not while something else is in the composer, which would go with the comment.
  var canSend: Bool
  /// The comment, and whether to send it at once.
  let onSubmit: (String, Bool) -> Void
  let onClose: () -> Void

  var body: some View {
    let s = preferences.language.strings
    VStack(alignment: .leading, spacing: 10) {
      CommentedPassage(text: passage)
      CommentField(draft: draft, preferences: preferences, onSubmit: submit, onClose: onClose)
      HStack(spacing: 6) {
        Spacer()
        Button(s.common.cancel, action: onClose).buttonStyle(TextButtonStyle(tone: .quiet))
        Button { submit(send: false) } label: { KeyedLabel(title: s.comment.add, keys: "⌘↵") }
          .buttonStyle(TextButtonStyle(tone: .secondary))
        if canSend {
          Button { submit(send: true) } label: { KeyedLabel(title: s.common.send, keys: "⇧⌘↵") }
            .buttonStyle(TextButtonStyle(tone: .primary))
            .disabled(draft.isEmpty)
        }
      }
    }
    .padding(12)
    .frame(width: 384)
    .popoverGround()
    .accessibilityElement(children: .contain)
    .accessibilityLabel(s.comment.accessibilityLabel)
  }

  /// Without a comment the passage can only be quoted.
  private func submit(send: Bool) {
    if !send || (canSend && !draft.isEmpty) { onSubmit(draft.text, send) }
  }
}

private struct CommentedPassage: View {
  let text: String

  var body: some View {
    Text(text)
      .font(.system(size: 12))
      .lineSpacing(3)
      .lineLimit(3)
      .foregroundStyle(Flexoki.tx2)
      .padding(.leading, 12)
      .overlay(alignment: .leading) { Flexoki.ui3.frame(width: 2) }
      .fixedSize(horizontal: false, vertical: true)
  }
}

/// What a button does, and the keys that do the same (`CommentTextView`).
private struct KeyedLabel: View {
  let title: String
  let keys: String

  var body: some View {
    HStack(spacing: 6) {
      Text(title)
      Text(keys).fontWeight(.regular).opacity(0.6).accessibilityHidden(true)
    }
  }
}
