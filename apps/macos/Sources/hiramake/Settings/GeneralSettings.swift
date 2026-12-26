import HiramakeCore
import SwiftUI

/// The app's own preferences, which need no server.
struct GeneralSettings: View {
  @Environment(Preferences.self) private var preferences

  var body: some View {
    @Bindable var preferences = preferences
    Section("外観") {
      LabeledContent("テーマ") { ThemePicker(theme: $preferences.theme) }
      SettingRow("使用量の表示", "メッセージ欄の下に、プランの上限のうち使った割合か、残りの割合を表示します。") {
        Picker("使用量の表示", selection: $preferences.usageDisplay) {
          ForEach(UsageDisplay.allCases) { Text($0.label) }
        }
      }
    }
    Section("動作") {
      SettingRow("送信キー", "メッセージの送信に使うキーです。改行は \(preferences.sendKey.lineBreakLabel) です。") {
        Picker("送信キー", selection: $preferences.sendKey) {
          ForEach(SendKey.allCases) { Text($0.label) }
        }
      }
      SettingRow(
        "応答中の送信",
        "エージェントの応答中に \(preferences.sendKey.shortLabel) で送ると、\(preferences.followUp.effect)。"
          + "\(preferences.followUp.other.action)には Tab を押します。"
      ) {
        Picker("応答中の送信", selection: $preferences.followUp) {
          ForEach(FollowUp.allCases) { Text($0.label) }
        }
      }
    }
  }
}

/// The themes as small pictures of the app, as the system's settings have them.
private struct ThemePicker: View {
  @Binding var theme: Theme

  var body: some View {
    HStack(spacing: 16) {
      ForEach(Theme.allCases) { option in
        Button {
          theme = option
        } label: {
          ThemeOption(theme: option, isPicked: option == theme)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(option.label)
        .accessibilityAddTraits(option == theme ? .isSelected : [])
      }
    }
    .padding(.vertical, 4)
  }
}

private struct ThemeOption: View {
  let theme: Theme
  let isPicked: Bool

  var body: some View {
    VStack(spacing: 8) {
      picture
        .frame(width: 76, height: 50)
        .clipShape(.rect(cornerRadius: 8))
        .padding(3)
        .overlay {
          RoundedRectangle(cornerRadius: 11).strokeBorder(isPicked ? Flexoki.bl : .clear, lineWidth: 2)
        }
      Text(theme.label).font(.caption).foregroundStyle(isPicked ? Flexoki.tx : Flexoki.tx2)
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
