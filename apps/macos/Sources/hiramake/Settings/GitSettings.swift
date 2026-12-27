import HiramakeCore
import SwiftUI

struct GitSettings: View {
  @Environment(SettingsStore.self) private var store
  let settings: ServerSettings

  var body: some View {
    Section("メイン Worktree") {
      SettingToggle(
        "リモートの変更を自動で取り込む",
        "起動時や 5 分ごと、ウィンドウに戻ったときに、各プロジェクトのメイン Worktree（追加したフォルダ自体）で開いているブランチを、リモートに合わせて fast-forward で更新します。ローカルのみのコミットや未コミットの変更がある場合は取り込みません。",
        isOn: store.binding(settings.pullMainWorktree) { .pullMainWorktree($0) })
    }
  }
}
