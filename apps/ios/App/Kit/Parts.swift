import HiramakeCore
import SwiftUI

/// An icon to press, with room around it for a finger.
struct IconButton: View {
  let label: String
  let icon: PageIcon
  var size: CGFloat = 22
  let action: () -> Void

  var body: some View {
    Button(action: action) { IconLabel(icon: icon, size: size) }.accessibilityLabel(label)
  }
}

/// The look of an `IconButton`, also for a menu.
struct IconLabel: View {
  let icon: PageIcon
  var size: CGFloat = 22
  @Environment(\.isEnabled) private var isEnabled

  var body: some View {
    icon.image(size: size)
      .foregroundStyle(isEnabled ? Flexoki.tx : Flexoki.tx3)
      .frame(width: 44, height: 44)
      .contentShape(.rect)
  }
}

/// The one thing to do on a screen, or with `isQuiet` another one.
struct WideButtonStyle: ButtonStyle {
  var isQuiet = false
  @Environment(\.isEnabled) private var isEnabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.body.weight(.medium))
      .foregroundStyle(isQuiet ? Flexoki.tx : isEnabled ? Flexoki.bg : Flexoki.tx2)
      .frame(maxWidth: .infinity, minHeight: 50)
      .background(isQuiet ? Flexoki.ui : isEnabled ? Flexoki.tx : Flexoki.ui2, in: .rect(cornerRadius: 14))
      .opacity(configuration.isPressed ? 0.8 : 1)
  }
}

/// A row that is lit while it is pressed.
struct RowButtonStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .contentShape(.rect)
      .background(configuration.isPressed ? Flexoki.side3 : .clear, in: .rect(cornerRadius: 10))
  }
}

/// What a sheet has in common: its title, and a button that closes it.
struct SheetFrame<Content: View>: View {
  let title: String
  @ViewBuilder let content: Content
  @Environment(\.dismiss) private var dismiss
  @Environment(Preferences.self) private var preferences

  var body: some View {
    NavigationStack {
      content
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button(preferences.language.strings.common.close, icon: .close) { dismiss() }.labelStyle(.iconOnly)
          }
        }
    }
  }
}

nonisolated extension Flexoki {
  /// A card on the ground `side`, lighter than it in both themes.
  static let card = Color(
    uiColor: UIColor { @Sendable traits in
      UIColor(traits.userInterfaceStyle == .dark ? Flexoki.bg2 : Flexoki.bg).resolvedColor(with: traits)
    })
}

extension View {
  /// A list or a form in the colors of the page. Its sections are cards (`Flexoki.card`).
  func paper() -> some View { scrollContentBackground(.hidden).background(Flexoki.side.ignoresSafeArea()) }
}
