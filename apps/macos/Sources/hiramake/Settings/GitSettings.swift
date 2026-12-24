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
  }
}
