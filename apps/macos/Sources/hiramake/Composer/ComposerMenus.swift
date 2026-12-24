import HiramakeCore
import SwiftUI

/// What the turn runs with: the provider, which a thread that runs keeps, its model and, when that has levels, its
/// effort.
struct ComposerMenus: View {
  let model: ComposerModel
  let state: ComposerState

  var body: some View {
    // The provider's logo tells it too, and leaves more room for the others.
    ViewThatFits(in: .horizontal) {
      menus(namesProvider: true)
      menus(namesProvider: false)
    }
  }

  private func menus(namesProvider: Bool) -> some View {
    HStack(spacing: 0) {
      if state.variant == .start {
        ProviderMenu(provider: state.provider, isNamed: namesProvider) { model.perform(.pickProvider($0)) }
          .disabled(state.sending)
      } else {
        ProviderName(provider: state.provider, isNamed: namesProvider)
          .font(.system(size: 12))
          .foregroundStyle(Flexoki.tx2)
          .padding(.horizontal, 8)
      }
      OptionMenu(label: "モデル", menu: state.model) { model.perform(.pickModel($0)) }
      if let effort = state.effort {
        OptionMenu(label: "Effort", menu: effort) { model.perform(.pickEffort($0)) }
      }
    }
  }
}

private struct ProviderName: View {
  let provider: ProviderKind
  let isNamed: Bool

  var body: some View {
    HStack(spacing: 5) {
      if let logo = provider.logo {
        Image(nsImage: logo).resizable().scaledToFit().frame(width: 14, height: 14).accessibilityHidden(true)
      }
      if isNamed { Text(provider.label).lineLimit(1).fixedSize() }
    }
    .accessibilityElement()
    .accessibilityLabel(provider.label)
    .help(isNamed ? "" : provider.label)
  }
}

private struct ProviderMenu: View {
  let provider: ProviderKind
  let isNamed: Bool
  let onPick: (ProviderKind) -> Void

  var body: some View {
    Menu {
      Picker("エージェント", selection: .init(get: { provider }, set: { if $0 != provider { onPick($0) } })) {
        ForEach(ProviderKind.allCases, id: \.self) { provider in
          Label {
            Text(provider.label)
          } icon: {
            if let logo = provider.menuLogo { Image(nsImage: logo) }
          }
        }
      }
      .pickerStyle(.inline)
      .labelsHidden()
    } label: {
      MenuTrigger { ProviderName(provider: provider, isNamed: isNamed) }
    }
    .modifier(PlainMenu(label: "エージェント", value: provider.label))
  }
}

private struct OptionMenu: View {
  let label: String
  let menu: ComposerState.Menu
  let onPick: (String) -> Void

  var body: some View {
    Menu {
      Picker(label, selection: .init(get: { menu.value }, set: { if $0 != menu.value { onPick($0) } })) {
        ForEach(menu.options) { Text($0.label).tag($0.value) }
      }
      .pickerStyle(.inline)
      .labelsHidden()
    } label: {
      MenuTrigger { Text(menu.label).lineLimit(1).truncationMode(.tail) }
    }
    .modifier(PlainMenu(label: label, value: menu.label))
    .help(menu.label)
    .disabled(menu.disabled)
  }
}

/// The picked value, which fills on hover.
private struct MenuTrigger<Content: View>: View {
  @ViewBuilder let content: Content
  @Environment(\.isEnabled) private var isEnabled
  @State private var isHovered = false

  var body: some View {
    let isLit = isHovered && isEnabled
    HStack(spacing: 4) {
      content
      TablerIcon.chevronDown.image(size: 14).foregroundStyle(Flexoki.tx3)
    }
    .font(.system(size: 12))
    .foregroundStyle(isLit ? Flexoki.tx : Flexoki.tx2)
    .padding(.horizontal, 8)
    .frame(height: 28)
    .background(isLit ? Flexoki.ui : .clear, in: .rect(cornerRadius: 6))
    .contentShape(.rect)
    .onHover { isHovered = $0 }
  }
}

private struct PlainMenu: ViewModifier {
  let label: String
  let value: String

  func body(content: Content) -> some View {
    content
      .menuStyle(.button)
      .buttonStyle(.plain)
      .menuIndicator(.hidden)
      .accessibilityLabel(label)
      .accessibilityValue(value)
  }
}

extension ProviderKind {
  /// At the size of the menu's text: a menu shows an image as large as it is.
  fileprivate var menuLogo: NSImage? {
    guard let logo = logo?.copy() as? NSImage else { return nil }
    logo.size = NSSize(width: 16, height: 16)
    return logo
  }
}
