import HiramakeCore
import SwiftUI

/// The shortcuts of the main window. These are the app's own preferences, which need no server.
struct ShortcutSettings: View {
  @Environment(Preferences.self) private var preferences
  @State private var recorder = ShortcutRecorder()
  @State private var isResetting = false

  var body: some View {
    let language = preferences.language
    let s = language.strings
    Section {
      Text(s.settings.shortcutsHint)
        .font(.subheadline)
        .foregroundStyle(Flexoki.tx2)
    }
    ForEach(ShortcutCommand.groups(in: language), id: \.title) { group in
      Section(group.title) {
        ForEach(group.commands) { ShortcutRow(command: $0, recorder: recorder) }
      }
    }
    Section {
      SettingRow(s.settings.shortcutsAll, nil) {
        Button(s.settings.shortcutsResetAllPrompt) { isResetting = true }
          .disabled(preferences.shortcuts.areStandard)
          .confirmationDialog(s.settings.shortcutsResetAllConfirm, isPresented: $isResetting) {
            Button(s.settings.shortcutsResetAll, role: .destructive) { preferences.shortcuts = Shortcuts() }
            Button(s.common.cancel, role: .cancel) {}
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
      SettingRow(command.title(in: preferences.language), nil) {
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
    let language = preferences.language
    let s = language.strings.settings
    if recorder.field == field {
      RecordingField(recorder: recorder, canRemove: true)
    } else {
      Button {
        recorder.start(field, in: preferences)
      } label: {
        Text(shortcut.label).keyCap()
      }
      .buttonStyle(.plain)
      .help(s.shortcutsClickToChange)
      .accessibilityLabel(s.shortcutsCommandShortcut(command: field.command.title(in: language)))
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
    let language = preferences.language
    let s = language.strings.settings
    let field = ShortcutRecorder.Field(command: command, index: nil)
    if recorder.field == field {
      RecordingField(recorder: recorder, canRemove: false)
    } else {
      Button(s.shortcutsAddForCommand(command: command.title(in: language)), icon: .plus) {
        recorder.start(field, in: preferences)
      }
      .labelStyle(.iconOnly)
      .buttonStyle(.borderless)
      .help(s.shortcutsAdd)
    }
  }
}

/// Waits for a key, and shows the modifiers that are held until it comes.
private struct RecordingField: View {
  @Environment(Preferences.self) private var preferences
  let recorder: ShortcutRecorder
  let canRemove: Bool

  var body: some View {
    let s = preferences.language.strings
    HStack(spacing: 6) {
      Text(recorder.held.isEmpty ? s.settings.shortcutsTypeKey : recorder.held.label)
        .foregroundStyle(recorder.held.isEmpty ? Flexoki.tx2 : Flexoki.tx)
      if canRemove {
        Button(s.settings.shortcutsRemove, icon: .close, size: 12, action: recorder.remove)
          .labelStyle(.iconOnly)
          .buttonStyle(.plain)
          .foregroundStyle(Flexoki.tx2)
          .help(s.common.delete)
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
    let language = preferences.language
    let s = language.strings.settings
    let isStandard = preferences.shortcuts.isStandard(command)
    Button(s.shortcutsResetForCommand(command: command.title(in: language)), icon: .refresh) {
      recorder.reset(command, in: preferences)
    }
    .labelStyle(.iconOnly)
    .buttonStyle(.borderless)
    .help(s.shortcutsReset)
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
      .background(isRecording ? Flexoki.bg : Flexoki.ui, in: .rect(cornerRadius: 8))
      .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(isRecording ? Flexoki.cy : .clear) }
      .contentShape(.rect)
  }
}
