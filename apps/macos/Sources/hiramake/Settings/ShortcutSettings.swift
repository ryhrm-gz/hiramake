import HiramakeCore
import SwiftUI

/// The shortcuts of the main window. These are the app's own preferences, which need no server.
struct ShortcutSettings: View {
  @Environment(Preferences.self) private var preferences
  @State private var recorder = ShortcutRecorder()
  @State private var isResetting = false

  var body: some View {
    Section {
      Text("ショートカットをクリックしてから、新しいキーを押します。Delete で削除、Esc でキャンセルできます。")
        .font(.subheadline)
        .foregroundStyle(Flexoki.tx2)
    }
    ForEach(ShortcutCommand.groups, id: \.title) { group in
      Section(group.title) {
        ForEach(group.commands) { ShortcutRow(command: $0, recorder: recorder) }
      }
    }
    Section {
      SettingRow("すべてのショートカット", nil) {
        Button("デフォルトに戻す…") { isResetting = true }
          .disabled(preferences.shortcuts.areStandard)
          .confirmationDialog("すべてのショートカットをデフォルトに戻しますか？", isPresented: $isResetting) {
            Button("デフォルトに戻す", role: .destructive) { preferences.shortcuts = Shortcuts() }
            Button("キャンセル", role: .cancel) {}
          }
      }
    }
    .onDisappear { recorder.stop() }
  }
}

private struct ShortcutRow: View {
  @Environment(Preferences.self) private var preferences
  let command: ShortcutCommand
  let recorder: ShortcutRecorder

  var body: some View {
    let shortcuts = preferences.shortcuts[command]
    VStack(alignment: .leading, spacing: 4) {
      SettingRow(command.title, nil) {
        HStack(spacing: 6) {
          ForEach(Array(shortcuts.enumerated()), id: \.element) { index, shortcut in
            ShortcutField(field: .init(command: command, index: index), shortcut: shortcut, recorder: recorder)
          }
          AddedField(command: command, recorder: recorder)
          ResetButton(command: command, recorder: recorder)
        }
        // As high as a shortcut, also without one.
        .frame(minHeight: 24)
      }
      if let problem = recorder.problem, problem.command == command {
        Text(problem.text).font(.subheadline).foregroundStyle(Flexoki.re)
      }
    }
  }
}

/// A shortcut, which a press has replaced by the next key.
private struct ShortcutField: View {
  @Environment(Preferences.self) private var preferences
  let field: ShortcutRecorder.Field
  let shortcut: Shortcut
  let recorder: ShortcutRecorder

  var body: some View {
    if recorder.field == field {
      RecordingField(recorder: recorder, canRemove: true)
    } else {
      Button {
        recorder.start(field, in: preferences)
      } label: {
        Text(shortcut.label).keyCap()
      }
      .buttonStyle(.plain)
      .help("クリックして変更")
      .accessibilityLabel("\(field.command.title)のショートカット")
      .accessibilityValue(shortcut.label)
    }
  }
}

/// The button for one more shortcut, or the field for its key.
private struct AddedField: View {
  @Environment(Preferences.self) private var preferences
  let command: ShortcutCommand
  let recorder: ShortcutRecorder

  var body: some View {
    let field = ShortcutRecorder.Field(command: command, index: nil)
    if recorder.field == field {
      RecordingField(recorder: recorder, canRemove: false)
    } else {
      Button("\(command.title)のショートカットを追加", icon: .plus) { recorder.start(field, in: preferences) }
        .labelStyle(.iconOnly)
        .buttonStyle(.borderless)
        .help("ショートカットを追加")
    }
  }
}

/// Waits for a key, and shows the modifiers that are held until it comes.
private struct RecordingField: View {
  let recorder: ShortcutRecorder
  let canRemove: Bool

  var body: some View {
    HStack(spacing: 6) {
      Text(recorder.held.isEmpty ? "キーを入力…" : recorder.held.label)
        .foregroundStyle(recorder.held.isEmpty ? Flexoki.tx2 : Flexoki.tx)
      if canRemove {
        Button("ショートカットを削除", icon: .close, size: 12, action: recorder.remove)
          .labelStyle(.iconOnly)
          .buttonStyle(.plain)
          .foregroundStyle(Flexoki.tx2)
          .help("削除")
      }
    }
    .keyCap(isRecording: true)
    .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { recorder.area = $0 }
  }
}

/// Keeps its place while there is nothing to reset, so that the shortcuts of all rows end at the same line.
private struct ResetButton: View {
  @Environment(Preferences.self) private var preferences
  let command: ShortcutCommand
  let recorder: ShortcutRecorder

  var body: some View {
    let isStandard = preferences.shortcuts.isStandard(command)
    Button("\(command.title)のショートカットをデフォルトに戻す", icon: .refresh) {
      recorder.reset(command, in: preferences)
    }
    .labelStyle(.iconOnly)
    .buttonStyle(.borderless)
    .help("デフォルトに戻す")
    .disabled(isStandard)
    .opacity(isStandard ? 0 : 1)
    .accessibilityHidden(isStandard)
  }
}

extension View {
  fileprivate func keyCap(isRecording: Bool = false) -> some View {
    font(.system(size: 13, weight: .medium))
      .padding(.horizontal, 8)
      .frame(minWidth: 28, minHeight: 24)
      .background(isRecording ? Flexoki.bg : Flexoki.ui, in: .rect(cornerRadius: 6))
      .overlay { RoundedRectangle(cornerRadius: 6).strokeBorder(isRecording ? Flexoki.bl : .clear) }
      .contentShape(.rect)
  }
}
