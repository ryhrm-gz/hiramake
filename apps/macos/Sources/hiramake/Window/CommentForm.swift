import HiramakeCore
import SwiftUI

/// A comment as it is written. The page gets it once it is submitted.
@MainActor
@Observable
final class CommentDraft {
  var text = ""

  var isEmpty: Bool { text.allSatisfy(\.isWhitespace) }
}

/// What is commented on, the text box, and the buttons that put the comment into the composer, or also send what is
/// there, or neither.
struct CommentForm: View {
  let passage: String
  let draft: CommentDraft
  /// The comment, and whether to send it at once.
  let onSubmit: (String, Bool) -> Void
  let onClose: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      CommentedPassage(text: passage)
      CommentField(draft: draft, onSubmit: submit, onClose: onClose)
      HStack(spacing: 6) {
        Spacer()
        Button("キャンセル", action: onClose).buttonStyle(CommentButtonStyle(tone: .quiet))
        Button { submit(send: false) } label: { KeyedLabel(title: "追加", keys: "⌘↵") }
          .buttonStyle(CommentButtonStyle(tone: .secondary))
        Button { submit(send: true) } label: { KeyedLabel(title: "送信", keys: "⇧⌘↵") }
          .buttonStyle(CommentButtonStyle(tone: .primary))
          .disabled(draft.isEmpty)
      }
    }
    .padding(12)
    .frame(width: 384)
    // As in the popover of the usage.
    .background { Flexoki.bg2.opacity(0.6).ignoresSafeArea() }
    .accessibilityElement(children: .contain)
    .accessibilityLabel("選択範囲へのコメント")
  }

  /// Without a comment the passage can only be quoted.
  private func submit(send: Bool) {
    if !send || !draft.isEmpty { onSubmit(draft.text, send) }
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

/// The page's small buttons (`buttonClass` in `apps/ui`).
private struct CommentButtonStyle: ButtonStyle {
  enum Tone { case quiet, secondary, primary }

  let tone: Tone

  func makeBody(configuration: Configuration) -> some View { Label(tone: tone, configuration: configuration) }

  private struct Label: View {
    let tone: Tone
    let configuration: Configuration
    @Environment(\.isEnabled) private var isEnabled
    @State private var isHovered = false

    var body: some View {
      let isLit = isHovered && isEnabled
      configuration.label
        .font(.system(size: 12, weight: .medium))
        .foregroundStyle(tone == .primary ? Flexoki.bg : tone == .secondary || isLit ? Flexoki.tx : Flexoki.tx2)
        .padding(.horizontal, 10)
        .frame(height: 26)
        .background(ground(isLit: isLit), in: .rect(cornerRadius: 8))
        .overlay { if tone == .secondary { RoundedRectangle(cornerRadius: 8).strokeBorder(Flexoki.ui3) } }
        .contentShape(.rect(cornerRadius: 8))
        .opacity(!isEnabled ? 0.45 : tone == .primary && isLit ? 0.85 : 1)
        .onHover { isHovered = $0 }
    }

    private func ground(isLit: Bool) -> Color {
      switch tone {
      case .quiet: isLit ? Flexoki.ui : .clear
      case .secondary: isLit ? Flexoki.ui2 : Flexoki.ui
      case .primary: Flexoki.tx
      }
    }
  }
}
