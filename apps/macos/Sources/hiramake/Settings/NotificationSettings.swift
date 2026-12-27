import AppKit
import HiramakeCore
import SwiftUI

/// What the user is notified of, and with which sounds. These are the app's own preferences, which need no server.
struct NotificationSettings: View {
  @Environment(UserNotifications.self) private var notifications
  @State private var sounds: [NoticeSound] = []

  var body: some View {
    if notifications.areDenied {
      Section {
        SettingRow("通知が許可されていません", "macOS のシステム設定で hiramake の通知を許可してください。") {
          Button("システム設定を開く", action: notifications.openSystemSettings)
        }
      }
    }
    Section {
      ForEach(NoticeKind.ofThreads, id: \.self) { NoticeRow(kind: $0, sounds: sounds) }
    } header: {
      SettingHeading("スレッドの通知", "hiramake のウィンドウを見ていないときだけ届きます。")
    }
    Section {
      ForEach(NoticeKind.ofPullRequests, id: \.self) { NoticeRow(kind: $0, sounds: sounds) }
    } header: {
      SettingHeading("プルリクエストの通知", "hiramake のウィンドウを見ていないときだけ届きます。")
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
    let setting = $preferences[kind]
    SettingRow(kind.label, kind.description) {
      HStack(spacing: 16) {
        SoundPicker(title: "\(kind.label)のサウンド", sound: setting.sound, sounds: sounds)
          .disabled(!setting.wrappedValue.isOn)
        SettingSwitch(kind.label, isOn: setting.isOn)
      }
    }
  }
}

/// The sounds in a menu, and a button to hear the one that is picked.
private struct SoundPicker: View {
  let title: String
  @Binding var sound: NoticeSound
  let sounds: [NoticeSound]
  @State private var playing: NSSound?

  var body: some View {
    HStack(spacing: 8) {
      OptionPicker(title, selection: $sound, groups: [[.none, .standard], listed], name: \.label)
      Button("\(title)を再生", icon: .playCircle, size: 18, action: play)
        .labelStyle(.iconOnly)
        .buttonStyle(.borderless)
        .disabled(sound.url() == nil)
        .help("再生")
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

  fileprivate var description: String {
    switch self {
    case .approval: "エージェントがツール実行の承認を待っているとき。"
    case .question: "エージェントが質問への回答を待っているとき。"
    case .completed: "エージェントの応答が完了したとき。"
    case .failed: "エージェントの応答がエラーで停止したとき。"
    case .checksPassed: "プルリクエストの CI がすべて成功したとき。"
    case .checksFailed: "プルリクエストの CI が失敗したとき。"
    }
  }
}
