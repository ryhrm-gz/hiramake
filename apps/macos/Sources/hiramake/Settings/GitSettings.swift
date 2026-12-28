import HiramakeCore
import SwiftUI

struct GitSettings: View {
  @Environment(SettingsStore.self) private var store
  let settings: ServerSettings

  var body: some View {
    Section("コミット") {
      SettingToggle(
        "hiramake を Co-Author に入れる",
        "エージェントが作るコミットのメッセージに、hiramake の Co-Authored-By の行を付けます。オフのときは、エージェント自身の名前も入れません。変更は新しいスレッドから反映されます。",
        isOn: store.binding(settings.coAuthor) { .coAuthor($0) })
    }
    Section("ブランチ") {
      BranchPrefix(prefix: settings.branchPrefix)
    }
    Section("メイン Worktree") {
      SettingToggle(
        "リモートの変更を自動で取り込む",
        "起動時や 5 分ごと、ウィンドウに戻ったときに、各プロジェクトのメイン Worktree（追加したフォルダ自体）で開いているブランチを、リモートに合わせて fast-forward で更新します。ローカルのみのコミットや未コミットの変更がある場合は取り込みません。",
        isOn: store.binding(settings.pullMainWorktree) { .pullMainWorktree($0) })
    }
  }
}

private struct BranchPrefix: View {
  @Environment(SettingsStore.self) private var store
  let prefix: String
  /// Nil unless something has been typed and not saved yet.
  @State private var typed: String?
  @FocusState private var isTyping: Bool

  var body: some View {
    SettingRow(
      "ブランチ名のプレフィックス",
      "自動で付けるブランチ名の先頭に入れます。「hiramake」なら hiramake/feat/export-csv のようになります。"
    ) {
      TextField(
        "ブランチ名のプレフィックス", text: Binding(get: { typed ?? prefix }, set: { typed = $0 }),
        prompt: Text("なし").foregroundStyle(Flexoki.tx3)
      )
      .textFieldStyle(.plain)
      .font(.callout.monospaced())
      .autocorrectionDisabled()
      .frame(width: 160)
      .fieldBox()
      .focused($isTyping)
      .onSubmit(save)
      .onChange(of: isTyping) { if !isTyping { save() } }
      .onDisappear(perform: save)
    }
  }

  private func save() {
    guard let typed else { return }
    self.typed = nil
    let next = typed.trimmingCharacters(in: .whitespaces)
    if next != prefix { store.save(.branchPrefix(next)) }
  }
}
