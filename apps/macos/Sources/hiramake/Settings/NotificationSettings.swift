import AppKit
import HiramakeCore
import SwiftUI

/// What the user is notified of, and with which sounds. These are the app's own preferences, which need no server.
struct NotificationSettings: View {
  @Environment(UserNotifications.self) private var notifications
  @Environment(Preferences.self) private var preferences
  @State private var sounds: [NoticeSound] = []

  var body: some View {
    let s = preferences.language.strings.settings
    if notifications.areDenied {
      Section {
        SettingRow(s.notificationsDeniedTitle, s.notificationsDeniedDescription) {
          Button(s.notificationsOpenSystemSettings, action: notifications.openSystemSettings)
        }
      }
    }
    Section {
      ForEach(NoticeKind.ofThreads, id: \.self) { NoticeRow(kind: $0, sounds: sounds) }
    } header: {
      SettingHeading(s.notificationsThreadHeading, s.notificationsBackgroundHint)
    }
    Section {
      ForEach(NoticeKind.ofPullRequests, id: \.self) { NoticeRow(kind: $0, sounds: sounds) }
    } header: {
      SettingHeading(s.notificationsPullRequestHeading, s.notificationsBackgroundHint)
    }
    .onAppear { sounds = NoticeSound.files() }
  }
}

private struct NoticeRow: View {
  @Environment(Preferences.self) private var preferences
  let kind: NoticeKind
  let sounds: [NoticeSound]

  var body: some View {
    @Bindable var preferences = preferences
    let language = preferences.language
    let kindLabel = kind.label(in: language)
    let setting = $preferences[kind]
    SettingRow(kindLabel, kind.description(in: language)) {
      HStack(spacing: 16) {
        SoundPicker(
          title: language.strings.settings.notificationsSoundLabel(kind: kindLabel),
          sound: setting.sound, sounds: sounds, language: language)
          .disabled(!setting.wrappedValue.isOn)
        SettingSwitch(kindLabel, isOn: setting.isOn)
      }
    }
  }
}

/// The sounds in a menu, and a button to hear the one that is picked.
private struct SoundPicker: View {
  let title: String
  @Binding var sound: NoticeSound
  let sounds: [NoticeSound]
  let language: AppLanguage
  @State private var playing: NSSound?

  var body: some View {
    let s = language.strings.settings
    HStack(spacing: 8) {
      OptionPicker(title, selection: $sound, groups: [[.none, .standard], listed]) { $0.label(in: language) }
      Button(s.notificationsPlaySound(title: title), icon: .playCircle, size: 18, action: play)
        .labelStyle(.iconOnly)
        .buttonStyle(.borderless)
        .disabled(sound.url() == nil)
        .help(s.notificationsPlay)
    }
  }

  /// Also the one that is picked if its file is gone.
  private var listed: [NoticeSound] {
    if case .file = sound, !sounds.contains(sound) { [sound] + sounds } else { sounds }
  }

  private func play() {
    playing?.stop()
    playing = sound.url().flatMap { NSSound(contentsOf: $0, byReference: true) }
    playing?.play()
  }
}

extension NoticeKind {
  fileprivate static let ofPullRequests: [NoticeKind] = [.checksPassed, .checksFailed]
  fileprivate static let ofThreads = allCases.filter { !ofPullRequests.contains($0) }

  fileprivate func description(in language: AppLanguage) -> String {
    let s = language.strings.notices
    return switch self {
    case .approval: s.approvalDescription
    case .question: s.questionDescription
    case .completed: s.completedDescription
    case .failed: s.failedDescription
    case .checksPassed: s.checksPassedDescription
    case .checksFailed: s.checksFailedDescription
    }
  }
}
