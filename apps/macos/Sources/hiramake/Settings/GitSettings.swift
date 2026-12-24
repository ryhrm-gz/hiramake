import HiramakeCore
import SwiftUI

struct GitSettings: View {
  @Environment(SettingsStore.self) private var store
  let settings: ServerSettings

  var body: some View {
    Section("プライマリブランチ") {
      SettingToggle(
        "リモートの変更を自動で取り込む",
        "起動時と 5 分ごと、ウィンドウに戻ったときに、各プロジェクトのデフォルトブランチ（main など）をリモートに合わせて fast-forward します。ローカルだけのコミットや未コミットの変更がある間は取り込みません。",
        isOn: store.binding(settings.pullPrimaryBranch) { .pullPrimaryBranch($0) })
    }
    Section {
      ForEach(GitAction.allCases, id: \.self) { action in
        ModelRow(
          title: action.title, description: action.description,
          choice: store.binding(settings.model(for: action)) { .gitAction(action, $0) })
      }
    } header: {
      SettingHeading(
        "操作ごとのモデル",
        "ツールバーの git ボタンから選んだ操作は、ここで選んだモデルが新しいスレッドで実行します。コマンドの実行に承認が要るかどうかは、エージェントの権限モードに従います。プッシュとマージはモデルを使わず、git をそのまま実行します。")
    }
  }
}

extension GitAction {
  /// As the toolbar's git button has it (`apps/ui/src/components/git/lib/gitOperations.ts`).
  fileprivate var title: String {
    switch self {
    case .commit: "コミット"
    case .commitAndPush: "コミットしてプッシュ"
    case .createPullRequest: "PR を作成"
    case .resolveConflicts: "競合を解決"
    }
  }

  fileprivate var description: String {
    switch self {
    case .commit: "変更を意味のある単位に分けてコミットします。プッシュはしません。"
    case .commitAndPush: "変更を意味のある単位に分けてコミットし、リモートの同じ名前のブランチへプッシュします。"
    case .createPullRequest: "未コミットの変更をコミットしてプッシュし、PR（GitLab では MR）を作成します。"
    case .resolveConflicts: "分岐元を取り込み、両側の変更の意図を読み取って競合を解決し、プッシュします。"
    }
  }
}
