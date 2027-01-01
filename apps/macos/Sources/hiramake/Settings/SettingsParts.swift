import HiramakeCore
import SwiftUI

/// What a setting or a section is called, over what it does.
struct SettingHeading: View {
  let title: String
  let description: String?

  init(_ title: String, _ description: String?) {
    self.title = title
    self.description = description
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(title)
      if let description {
        Text(description).font(.subheadline.weight(.regular)).foregroundStyle(Flexoki.tx2)
      }
    }
  }
}

/// A setting with its control at the end, halfway up the text. A `Form`'s own rows have it on the title's line.
struct SettingRow<Control: View>: View {
  let title: String
  let description: String?
  let control: Control

  init(_ title: String, _ description: String?, @ViewBuilder control: () -> Control) {
    self.title = title
    self.description = description
    self.control = control()
  }

  var body: some View {
    HStack(spacing: 16) {
      SettingHeading(title, description).frame(maxWidth: .infinity, alignment: .leading)
      control.labelsHidden().fixedSize()
    }
  }
}

struct SettingToggle: View {
  let title: String
  let description: String
  @Binding var isOn: Bool

  init(_ title: String, _ description: String, isOn: Binding<Bool>) {
    self.title = title
    self.description = description
    self._isOn = isOn
  }

  var body: some View {
    SettingRow(title, description) { SettingSwitch(title, isOn: $isOn) }
  }
}

/// The switch of a `SettingToggle`, for a row that has another control too.
struct SettingSwitch: View {
  let title: String
  @Binding var isOn: Bool

  init(_ title: String, isOn: Binding<Bool>) {
    self.title = title
    self._isOn = isOn
  }

  var body: some View {
    Toggle(title, isOn: $isOn)
      .toggleStyle(.switch)
      .tint(Flexoki.cy)
      // A switch whose label is hidden does nothing by itself when VoiceOver presses it.
      .accessibilityAction { isOn.toggle() }
  }
}

extension View {
  /// The box around text to type.
  func fieldBox() -> some View {
    padding(6)
      .background(Flexoki.bg, in: .rect(cornerRadius: 8))
      .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(Flexoki.ui2) }
  }
}

/// Why something did not work.
struct Notice: View {
  let text: String

  var body: some View {
    Label(text, icon: .alertTriangle)
      .foregroundStyle(Flexoki.re)
      .textSelection(.enabled)
  }
}

struct ProviderLabel: View {
  let provider: ProviderKind

  var body: some View {
    Label {
      Text(provider.label)
    } icon: {
      ProviderLogo(provider: provider, size: 16)
    }
  }
}

extension ProviderKind {
  /// The official file, which no brand lets anyone alter. Grok's is in one color, that of the text around it.
  var logo: NSImage? {
    let logo = Bundle.main.image(forResource: rawValue)
    logo?.isTemplate = self == .grok
    return logo
  }
}
