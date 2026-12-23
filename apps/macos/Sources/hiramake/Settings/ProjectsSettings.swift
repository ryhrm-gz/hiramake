import HiramakeCore
import SwiftUI

struct ProjectsSettings: View {
  @Environment(SettingsStore.self) private var store

  var body: some View {
    if store.projects.isEmpty {
      ContentUnavailableView(
        "プロジェクトがまだありません", systemImage: "folder",
        description: Text("メインウィンドウのサイドバーから Git リポジトリを追加すると、Worktree を作成した直後の自動セットアップをここで設定できます。")
          .foregroundStyle(Flexoki.tx2)
      )
      .frame(maxWidth: .infinity)
    }
    ForEach(store.projects) { ProjectSection(project: $0) }
  }
}

/// What a new worktree of the project is set up with.
private struct ProjectSection: View {
  @Environment(SettingsStore.self) private var store
  let project: Project
  @State private var draft = SetupDraft(WorktreeSetup())
  @State private var isSaving = false
  @State private var error: String?

  var body: some View {
    let saved = SetupDraft(project.worktreeSetup)
    Section {
      SetupField(
        title: "コピーするファイル / フォルダ",
        description: "新しい Worktree を作成したときに、プロジェクトフォルダからコピーする相対パスを 1 行につき 1 つ入力します。存在しないパスはスキップされます。",
        text: $draft.copyFiles)
      SetupField(
        title: "セットアップコマンド",
        description:
          "ファイルのコピー後に、新しい Worktree のフォルダで実行するシェルコマンドです。環境変数 HIRAMAKE_PROJECT_DIR・HIRAMAKE_WORKTREE_DIR・HIRAMAKE_WORKTREE_BRANCH が使えます。",
        text: $draft.setupCommand)
      if let error { Notice(text: error) }
      HStack {
        Spacer()
        Button("元に戻す") {
          draft = saved
          error = nil
        }
        SaveButton(isSaving: isSaving, action: save)
      }
      .disabled(isSaving || draft == saved)
    } header: {
      SettingHeading(project.name, (project.cwd as NSString).abbreviatingWithTildeInPath)
    }
    .onChange(of: project.worktreeSetup, initial: true) { draft = saved }
  }

  private func save() {
    isSaving = true
    error = nil
    Task {
      do {
        try await store.save(draft.setup, of: project)
        // Also where the server has only cleaned it up, and so nothing changes.
        draft = SetupDraft(store.projects.first { $0.id == project.id }?.worktreeSetup ?? draft.setup)
      } catch {
        self.error = error.localizedDescription
      }
      isSaving = false
    }
  }
}

/// A setup as it is typed: a path in each line.
private struct SetupDraft: Equatable {
  var copyFiles: String
  var setupCommand: String

  init(_ setup: WorktreeSetup) {
    copyFiles = setup.copyFiles.joined(separator: "\n")
    setupCommand = setup.setupCommand
  }

  var setup: WorktreeSetup {
    let paths = copyFiles.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }
    return WorktreeSetup(copyFiles: paths.filter { !$0.isEmpty }, setupCommand: setupCommand)
  }
}

private struct SetupField: View {
  let title: String
  let description: String
  @Binding var text: String

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      SettingHeading(title, description)
      // Not a `TextField`, which would turn quotes into typographic ones.
      TextEditor(text: $text)
        .font(.callout.monospaced())
        .accessibilityLabel(title)
        .scrollContentBackground(.hidden)
        .frame(height: 64)
        .fieldBox()
    }
  }
}
