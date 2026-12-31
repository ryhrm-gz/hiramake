import HiramakeCore
import SwiftUI

struct WorktreeSettings: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let settings: ServerSettings

  var body: some View {
    let language = preferences.language
    let s = language.strings.settings
    Section(s.worktreeFolderSection) {
      WorktreeFolder(root: settings.worktreeRoot)
    }
    Section(s.worktreeDeleteSection) {
      SettingRow(s.worktreeAutoDelete, s.worktreeAutoDeleteDescription) {
        OptionPicker(
          s.worktreeAutoDelete,
          selection: store.binding(settings.autoDeleteWorktree) { .autoDeleteWorktree($0) },
          options: AutoDeleteWorktree.allCases
        ) { $0.label(in: language) }
      }
      SettingToggle(
        s.worktreeDeleteThreads,
        s.worktreeDeleteThreadsDescription,
        isOn: store.binding(settings.deleteThreadsWithWorktree) { .deleteThreadsWithWorktree($0) })
      SettingToggle(
        s.worktreeDeleteBranch,
        s.worktreeDeleteBranchDescription,
        isOn: store.binding(settings.deleteBranchWithWorktree) { .deleteBranchWithWorktree($0) })
    }
  }
}

/// Where new worktrees go: the default folder, or one picked in a dialog.
private struct WorktreeFolder: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let root: String?

  private enum Choice: Hashable {
    case folder(String?)
    case other

    func label(in language: AppLanguage) -> String {
      switch self {
      case .folder(nil): language.strings.common.default
      case .folder(let root?): URL(filePath: root).lastPathComponent
      case .other: language.strings.settings.worktreeOtherFolder
      }
    }
  }

  var body: some View {
    let language = preferences.language
    let s = language.strings.settings
    let choice = Binding(get: { Choice.folder(root) }, set: pick)
    SettingRow(
      s.worktreeLocation,
      s.worktreeLocationDescription(root: shownRoot)
    ) {
      OptionPicker(
        s.worktreeLocation, selection: choice, groups: [[.folder(nil)] + (root.map { [.folder($0)] } ?? []), [.other]]
      ) { $0.label(in: language) }
    }
  }

  /// The default is the server's (`main.ts`), which has the app's variables.
  private var shownRoot: String {
    let folder = root ?? ProcessInfo.processInfo.environment["HIRAMAKE_WORKTREE_ROOT"] ?? "~/hiramake"
    return (folder as NSString).abbreviatingWithTildeInPath
  }

  private func pick(_ choice: Choice) {
    switch choice {
    case .folder(let folder): store.save(.worktreeRoot(folder))
    case .other: pickOther()
    }
  }

  private func pickOther() {
    // Not a `fileImporter`, which cannot create a folder.
    let panel = NSOpenPanel()
    panel.canChooseFiles = false
    panel.canChooseDirectories = true
    panel.canCreateDirectories = true
    panel.prompt = preferences.language.strings.repository.pickFolderPrompt
    if let root { panel.directoryURL = URL(filePath: root) }
    Task {
      // No window is key while another app is at the front, as when VoiceOver presses the menu.
      let response =
        if let window = NSApp.keyWindow { await panel.beginSheetModal(for: window) } else { await panel.begin() }
      guard response == .OK, let folder = panel.url else { return }
      store.save(.worktreeRoot(folder.path(percentEncoded: false)))
    }
  }
}
