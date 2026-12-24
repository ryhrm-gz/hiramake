import HiramakeCore
import SwiftUI

struct ProjectsSettings: View {
  @Environment(SettingsStore.self) private var store

  var body: some View {
    if store.projects.isEmpty {
      ContentUnavailableView {
        Label("プロジェクトがまだありません", icon: .folder, size: 32)
      } description: {
        Text("メインウィンドウのサイドバーから Git リポジトリを追加すると、Worktree を作成した直後の自動セットアップをここで設定できます。")
          .foregroundStyle(Flexoki.tx2)
      }
      .frame(maxWidth: .infinity)
    }
    ForEach(store.projects) { ProjectSection(project: $0) }
  }
}

/// What a new worktree of the project is set up with.
private struct ProjectSection: View {
  @Environment(SettingsStore.self) private var store
  let project: Project
  @FocusState private var isTyping: Bool

  var body: some View {
    let command = Binding(
      get: { store.setupCommand(of: project) }, set: { store.type($0, asSetupOf: project) })
    Section {
      VStack(alignment: .leading, spacing: 8) {
        SettingHeading(
          "セットアップコマンド",
          "Worktree を作成した直後に、そのフォルダで実行するシェルコマンドです。環境変数 HIRAMAKE_PROJECT_DIR・HIRAMAKE_WORKTREE_DIR・HIRAMAKE_WORKTREE_BRANCH が使えます。")
        CommandEditor(text: command)
          .focused($isTyping)
          .onChange(of: isTyping) { if !isTyping { save() } }
          .onDisappear(perform: save)
      }
    } header: {
      SettingHeading(project.name, (project.cwd as NSString).abbreviatingWithTildeInPath)
    }
  }

  private func save() {
    Task { await store.saveSetupCommands() }
  }
}

private struct CommandEditor: View {
  @Binding var text: String

  var body: some View {
    // Not a `TextField`, which would turn quotes into typographic ones.
    TextEditor(text: $text)
      .accessibilityLabel("セットアップコマンド")
      .scrollContentBackground(.hidden)
      .overlay(alignment: .topLeading) {
        if text.isEmpty {
          Text("cp \"$HIRAMAKE_PROJECT_DIR/.env\" .\nbun install")
            .foregroundStyle(Flexoki.tx3)
            // Where the editor has its text.
            .padding(.leading, 5)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
      }
      .font(.callout.monospaced())
      .frame(height: 80)
      .fieldBox()
  }
}
