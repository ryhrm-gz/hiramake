import HiramakeCore
import SwiftUI

/// The app's own preferences, which need no server.
struct GeneralSettings: View {
  @Environment(Preferences.self) private var preferences

  var body: some View {
    @Bindable var preferences = preferences
    let language = preferences.language
    let s = language.strings.settings
    Section(s.generalAppearance) {
      LabeledContent(s.generalTheme) { ThemePicker(theme: $preferences.theme) }
      SettingRow(s.generalLanguage, s.generalLanguageDescription) {
        OptionPicker(s.generalLanguage, selection: $preferences.language, options: AppLanguage.allCases, name: \.name)
      }
      SettingRow(s.generalUsageDisplay, s.generalUsageDescription) {
        OptionPicker(s.generalUsageDisplay, selection: $preferences.usageDisplay, options: UsageDisplay.allCases) {
          $0.label(in: language)
        }
      }
    }
    Section(s.generalBehavior) {
      SettingRow(s.generalSendKey, s.generalSendKeyDescription(lineBreak: preferences.sendKey.lineBreakLabel)) {
        OptionPicker(s.generalSendKey, selection: $preferences.sendKey, options: SendKey.allCases, name: \.label)
      }
      SettingRow(
        s.generalFollowUp,
        s.generalFollowUpDescription(
          effect: preferences.followUp.effect(in: language),
          otherAction: preferences.followUp.other.action(in: language),
          sendKey: preferences.sendKey.shortLabel)
      ) {
        OptionPicker(s.generalFollowUp, selection: $preferences.followUp, options: FollowUp.allCases) {
          $0.label(in: language)
        }
      }
    }
  }
}

/// The themes as small pictures of the app, as the system's settings have them.
struct ThemePicker: View {
  @Environment(Preferences.self) private var preferences
  @Binding var theme: Theme

  var body: some View {
    let language = preferences.language
    HStack(spacing: 16) {
      ForEach(Theme.allCases) { option in
        Button {
          theme = option
        } label: {
          ThemeOption(theme: option, isPicked: option == theme, language: language)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(option.label(in: language))
        .accessibilityAddTraits(option == theme ? .isSelected : [])
      }
    }
    .padding(.vertical, 4)
  }
}

private struct ThemeOption: View {
  let theme: Theme
  let isPicked: Bool
  let language: AppLanguage

  var body: some View {
    VStack(spacing: 8) {
      picture
        .frame(width: 76, height: 50)
        .clipShape(.rect(cornerRadius: 8))
        .padding(3)
        .overlay {
          RoundedRectangle(cornerRadius: 11).strokeBorder(isPicked ? Flexoki.cy : .clear, lineWidth: 2)
        }
      Text(theme.label(in: language)).font(.caption).foregroundStyle(isPicked ? Flexoki.tx : Flexoki.tx2)
    }
    .contentShape(.rect)
  }

  @ViewBuilder private var picture: some View {
    switch theme {
    case .light: AppPicture().environment(\.colorScheme, .light)
    case .dark: AppPicture().environment(\.colorScheme, .dark)
    case .system:
      AppPicture().environment(\.colorScheme, .light)
        .overlay {
          AppPicture().environment(\.colorScheme, .dark)
            .mask { HStack(spacing: 0) { Color.clear; Color.black } }
        }
    }
  }
}

/// A window with a sidebar, some text and the message field, on a desktop.
private struct AppPicture: View {
  var body: some View {
    HStack(spacing: 0) {
      VStack(alignment: .leading, spacing: 4) {
        HStack(spacing: 2) {
          ForEach([Flexoki.re, Flexoki.ye, Flexoki.gr], id: \.self) { Circle().fill($0).frame(width: 3, height: 3) }
        }
        line(12)
        line(12)
        Spacer(minLength: 0)
      }
      .padding(4)
      .background(Flexoki.side2)
      VStack(alignment: .leading, spacing: 4) {
        line(28)
        line(16)
        Spacer(minLength: 0)
        Capsule().fill(Flexoki.ui).frame(height: 8)
      }
      .padding(6)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      .background(Flexoki.bg)
    }
    .clipShape(.rect(topLeadingRadius: 5))
    .padding([.top, .leading], 12)
    .background(Flexoki.ui3)
  }

  private func line(_ width: CGFloat) -> some View {
    Capsule().fill(Flexoki.tx3).frame(width: width, height: 2)
  }
}
