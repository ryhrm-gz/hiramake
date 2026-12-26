import SwiftUI

/// What is picked, with a chevron, and a menu to pick another from, which opens as it is pressed.
struct GhostPopupButton<Label: View>: View {
  let popup: MenuPopup
  let onPress: () -> Void
  @ViewBuilder let label: Label
  @State private var isHovered = false

  var body: some View {
    // The keys and VoiceOver press this one, the pointer what lies over it.
    Button(action: onPress) {
      HStack(spacing: 5) {
        label
        PageIcon.chevronDown.image(size: 14)
      }
      .font(.system(size: 13, weight: .medium))
      .lineLimit(1)
    }
    .buttonStyle(GhostButtonStyle(isLit: isHovered || popup.isOpen))
    .overlay { PopupAnchor(popup: popup, onPress: onPress).accessibilityHidden(true) }
    // The button itself does not get to know of a pointer over what lies on it.
    .onHover { isHovered = $0 }
    .onDisappear { popup.close() }
  }
}

/// Only its label, with a ground while it is lit.
private struct GhostButtonStyle: ButtonStyle {
  let isLit: Bool
  @Environment(\.isEnabled) private var isEnabled

  func makeBody(configuration: Configuration) -> some View {
    let isLit = isLit && isEnabled
    configuration.label
      .foregroundStyle(isEnabled ? Flexoki.tx : Flexoki.tx2)
      .padding(.horizontal, 8)
      .frame(height: 28)
      .background(isLit ? Flexoki.ui : .clear, in: .rect(cornerRadius: 8))
      .contentShape(.rect)
      .animation(.easeOut(duration: isLit ? 0.12 : 0.2), value: isLit)
  }
}
