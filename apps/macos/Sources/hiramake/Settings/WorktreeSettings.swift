import HiramakeCore
import SwiftUI

struct WorktreeSettings: View {
  @Environment(SettingsStore.self) private var store
  let settings: ServerSettings

  var body: some View {
    Section("Worktree フォルダ") {
      WorktreeFolder(root: settings.worktreeRoot)
    }
    Section("ブランチ名の自動生成") {
      ModelRow(
        title: "命名に使うモデル", description: "最初に送ったプロンプトからブランチ名を付けます。", noneLabel: "スレッドと同じ",
        choice: store.binding(settings.branchNaming) { .branchNaming($0) })
    }
    Section("Worktree の削除") {
      SettingToggle(
        "Worktree のスレッドも削除する",
        "オフにすると、削除した Worktree のスレッドはプロジェクトフォルダの履歴に読み取り専用として残ります。",
        isOn: store.binding(settings.deleteThreadsWithWorktree) { .deleteThreadsWithWorktree($0) })
      SettingToggle(
        "Worktree のローカルブランチも削除する",
        "他のブランチにマージ・プッシュされていないコミットを含め、ブランチは強制削除されます。",
        isOn: store.binding(settings.deleteBranchWithWorktree) { .deleteBranchWithWorktree($0) })
    }
  }
}

/// Where new worktrees go: the default folder, or one picked in a dialog.
private struct WorktreeFolder: View {
  @Environment(SettingsStore.self) private var store
  let root: String?

  private enum Choice: Hashable {
    case folder(String?)
    case other
  }

  var body: some View {
    let choice = Binding(get: { Choice.folder(root) }, set: pick)
    SettingRow(
      "保存先",
      "新しい Worktree は \(shownRoot)/<プロジェクト>/<worktree> に作成されます。既存の Worktree は移動されません。"
    ) {
      Picker("保存先", selection: choice) {
        Text("デフォルト").tag(Choice.folder(nil))
        if let root { Text(URL(filePath: root).lastPathComponent).tag(Choice.folder(root)) }
        Divider()
        Text("その他…").tag(Choice.other)
      }
    }
  }

  /// The default is the server's (`main.ts`), which has the app's variables.
  private var shownRoot: String {
    let folder = root ?? ProcessInfo.processInfo.environment["HIRAMAKE_WORKTREE_ROOT"] ?? "~/hiramake"
    return (folder as NSString).abbreviatingWithTildeInPath
  }

  private func pick(_ choice: Choice) {
    switch choice {
    case .folder(let folder): if folder != root { store.save(.worktreeRoot(folder)) }
    case .other: pickOther()
    }
  }

  private func pickOther() {
    // Not a `fileImporter`, which cannot create a folder.
    let panel = NSOpenPanel()
    panel.canChooseFiles = false
    panel.canChooseDirectories = true
    panel.canCreateDirectories = true
    panel.prompt = "選択"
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
