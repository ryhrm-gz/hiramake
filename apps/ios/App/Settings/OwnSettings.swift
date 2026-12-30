import HiramakeCore
import SwiftUI

/// The phone's own preferences.
struct GeneralSettings: View {
  @Environment(Preferences.self) private var preferences

  var body: some View {
    @Bindable var preferences = preferences
    let language = preferences.language
    let s = language.strings.settings
    Section {
      Picker(s.generalTheme, selection: $preferences.theme) {
        ForEach(Theme.allCases) { Text($0.label(in: language)).tag($0) }
      }
      Picker(s.generalLanguage, selection: $preferences.language) {
        ForEach(AppLanguage.allCases, id: \.self) { Text($0.name).tag($0) }
      }
      Picker(s.generalUsageDisplay, selection: $preferences.usageDisplay) {
        ForEach(UsageDisplay.allCases) { Text($0.label(in: language)).tag($0) }
      }
      Picker(s.generalFollowUp, selection: $preferences.followUp) {
        ForEach(FollowUp.allCases) { Text($0.label(in: language)).tag($0) }
      }
    }
    .tint(Flexoki.tx2)
  }
}

/// What the phone tells of.
struct NotificationSettings: View {
  @Environment(AppModel.self) private var app
  @Environment(Preferences.self) private var preferences

  private static let ofPullRequests: [NoticeKind] = [.checksPassed, .checksFailed]

  var body: some View {
    let s = preferences.language.strings
    if app.notices.areDenied {
      Section {
        Button(s.phone.openSettings) {
          UIApplication.shared.open(URL(string: UIApplication.openNotificationSettingsURLString)!)
        }
      } header: {
        Text(s.phone.notificationsDenied)
      }
    }
    Section(s.settings.notificationsThreadHeading) {
      toggles(NoticeKind.allCases.filter { !Self.ofPullRequests.contains($0) })
    }
    Section(s.settings.notificationsPullRequestHeading) { toggles(Self.ofPullRequests) }
  }

  private func toggles(_ kinds: [NoticeKind]) -> some View {
    @Bindable var preferences = preferences
    return ForEach(kinds, id: \.self) { kind in
      Toggle(kind.label(in: preferences.language), isOn: $preferences[kind].isOn).tint(Flexoki.cy)
    }
    .disabled(app.notices.areDenied)
  }
}
