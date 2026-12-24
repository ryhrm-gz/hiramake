import HiramakeCore
import SwiftUI

/// The picked model in short, with a menu of others and of the effort, which opens as it is pressed. Everywhere
/// a model is picked, it is with this.
struct ModelPicker: View {
  /// What the model is for.
  let label: String
  let menu: ModelMenu
  let onPick: (ModelMenu.Choice) -> Void
  @State private var picker = ModelPickerPopup()
  @State private var isHovered = false

  var body: some View {
    // The keys and VoiceOver press this one, the pointer what lies over it.
    Button(action: toggle) {
      HStack(spacing: 5) {
        if let provider = menu.provider { ProviderLogo(provider: provider, size: 14) }
        Text(menu.modelLabel).truncationMode(.tail)
        if let effort = menu.effortLabel { Text(effort).fixedSize() }
        TablerIcon.chevronDown.image(size: 14)
      }
      .font(.system(size: 13, weight: .medium))
      .lineLimit(1)
    }
    .buttonStyle(GhostButtonStyle(isLit: isHovered || picker.popup.isOpen))
    .overlay { PopupAnchor(popup: picker.popup, onPress: toggle).accessibilityHidden(true) }
    // The button itself does not get to know of a pointer over what lies on it.
    .onHover { isHovered = $0 }
    .disabled(menu.isFixed)
    // What a pick does depends on what is picked already.
    .onChange(of: menu) { picker.update(menu, onPick: onPick) }
    .onDisappear { picker.popup.close() }
    .accessibilityLabel(label)
    .accessibilityValue(
      [menu.provider?.label, menu.modelLabel, menu.effortLabel].compactMap(\.self).joined(separator: " "))
  }

  private func toggle() { picker.toggle(menu, onPick: onPick) }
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

struct ProviderLogo: View {
  let provider: ProviderKind
  let size: CGFloat

  var body: some View {
    if let logo = provider.logo {
      Image(nsImage: logo).resizable().scaledToFit().frame(width: size, height: size).accessibilityHidden(true)
    }
  }
}
