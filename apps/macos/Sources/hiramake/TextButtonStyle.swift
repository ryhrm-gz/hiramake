import SwiftUI

/// The page's buttons (`buttonClass` in `apps/web`).
struct TextButtonStyle: ButtonStyle {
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
        .font(.system(size: 13, weight: .medium))
        .foregroundStyle(tone == .primary ? Flexoki.bg : tone == .secondary || isLit ? Flexoki.tx : Flexoki.tx2)
        .padding(.horizontal, 12)
        .frame(height: 36)
        .background(ground(isLit: isLit), in: .rect(cornerRadius: 8))
        .overlay { if tone == .secondary { RoundedRectangle(cornerRadius: 8).strokeBorder(Flexoki.ui2) } }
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

/// What such a button does, and the keys that do the same, which are taken where the text is typed.
struct KeyedLabel: View {
  let title: String
  let keys: String

  var body: some View {
    HStack(spacing: 6) {
      Text(title)
      Text(keys).fontWeight(.regular).opacity(0.6).accessibilityHidden(true)
    }
  }
}
