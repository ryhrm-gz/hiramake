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

/// Where new worktrees go: typed in, or picked in a dialog.
private struct WorktreeFolder: View {
  @Environment(SettingsStore.self) private var store
  let root: String?
  @State private var draft = ""
  @State private var isPicking = false

  var body: some View {
    // The server has the actual default.
    VStack(alignment: .leading, spacing: 8) {
      SettingHeading(
        "保存先",
        "新しい Worktree は <保存先>/<プロジェクト>/<worktree> に作成されます。空欄にするとデフォルト（~/hiramake）が使われます。既存の Worktree は移動されません。")
      TextField("保存先", text: $draft, prompt: Text("~/hiramake").foregroundStyle(Flexoki.tx3))
        .labelsHidden()
        .textFieldStyle(.plain)
        .multilineTextAlignment(.leading)
        .fieldBox()
        .onSubmit(save)
    }
    .onChange(of: root, initial: true) { draft = shownRoot }
    HStack {
      Button("フォルダを選択…") { isPicking = true }
      Spacer()
      Button("デフォルトに戻す") { store.save(.worktreeRoot(nil)) }.disabled(root == nil)
      SaveButton(action: save).disabled(draft == shownRoot)
    }
    .fileImporter(isPresented: $isPicking, allowedContentTypes: [.folder]) { result in
      if case .success(let folder) = result { store.save(.worktreeRoot(folder.path(percentEncoded: false))) }
    }
  }

  private var shownRoot: String {
    root.map { ($0 as NSString).abbreviatingWithTildeInPath } ?? ""
  }

  private func save() {
    let path = draft.trimmingCharacters(in: .whitespaces)
    store.save(.worktreeRoot(path.isEmpty ? nil : path))
  }
}
