import SwiftUI

/// As `iconButtonClass` in the page.
struct IconButtonStyle: ButtonStyle {
  /// Lit as a circle.
  var isRound = false
  /// Also without the pointer on the button itself, as while the menu it opens is there.
  var isLit = false

  func makeBody(configuration: Configuration) -> some View {
    Icon(configuration: configuration, isRound: isRound, isLit: isLit)
  }

  private struct Icon: View {
    let configuration: Configuration
    let isRound: Bool
    let isLit: Bool
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var isHovered = false

    var body: some View {
      let isLit = (isHovered || isLit) && isEnabled
      configuration.label
        .foregroundStyle(isLit ? Flexoki.tx : Flexoki.tx2)
        .frame(width: 28, height: 28)
        .background(isLit ? Flexoki.ui : .clear, in: .rect(cornerRadius: isRound ? 14 : 8))
        .contentShape(.rect)
        .opacity(isEnabled ? 1 : 0.45)
        .scaleEffect(configuration.isPressed && !reduceMotion ? 0.95 : 1)
        .animation(.easeOut(duration: configuration.isPressed ? 0.08 : 0.15), value: configuration.isPressed)
        .onHover { isHovered = $0 }
    }
  }
}
