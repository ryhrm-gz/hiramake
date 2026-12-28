import HiramakeCore
import SwiftUI

/// The picked model in short, with a menu of others and of the effort, which opens as it is pressed. Everywhere
/// a model is picked, it is with this.
struct ModelPicker: View {
  @Environment(Preferences.self) private var preferences
  /// What the model is for.
  let label: String
  let menu: ModelMenu
  let onPick: (ModelMenu.Choice) -> Void
  @State private var picker = ModelPickerPopup()

  var body: some View {
    GhostPopupButton(popup: picker.popup, onPress: toggle) {
      if let provider = menu.provider { ProviderLogo(provider: provider, size: 14) }
      Text(menu.modelLabel).truncationMode(.tail)
      if let effort = menu.effortLabel { Text(effort).fixedSize() }
    }
    .disabled(menu.isFixed)
    // What a pick does depends on what is picked already.
    .onChange(of: menu) { picker.update(menu, onPick: onPick) }
    .accessibilityLabel(label)
    .accessibilityValue(
      [menu.provider?.label, menu.modelLabel, menu.effortLabel].compactMap(\.self).joined(separator: " "))
  }

  private func toggle() { picker.toggle(menu, language: preferences.language, onPick: onPick) }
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
