import HiramakeCore
import SwiftUI

struct ProjectsSettings: View {
  @Environment(SettingsStore.self) private var store

  var body: some View {
    if store.projects.isEmpty {
      ContentUnavailableView {
        Label("プロジェクトがまだありません", icon: .folder, size: 32)
      } description: {
        Text("メインウィンドウのサイドバーからプロジェクトを追加すると、Worktree のセットアップ・実行・クリーンアップのコマンドをここで設定できます。")
          .foregroundStyle(Flexoki.tx2)
      }
      .frame(maxWidth: .infinity)
    }
    ForEach(store.projects) { ProjectSection(project: $0) }
  }
}

/// The commands of the project.
private struct ProjectSection: View {
  let project: Project

  var body: some View {
    Section {
      CommandSetting(
        project: project, command: \.setup, title: "セットアップコマンド",
        description:
          "Worktree を作成した直後に、そのフォルダで実行します。環境変数 HIRAMAKE_PROJECT_DIR・HIRAMAKE_WORKTREE_DIR・HIRAMAKE_WORKTREE_BRANCH は、どのコマンドでも使えます。",
        example: "cp \"$HIRAMAKE_PROJECT_DIR/.env\" .\nbun install")
      RunSettings(project: project)
      CommandSetting(
        project: project, command: \.teardown, title: "クリーンアップコマンド",
        description: "Worktree を削除する直前に、そのフォルダで実行します。失敗したときや 5 分以内に終わらないときは、そのまま削除するかを確認します。",
        example: "docker compose down --volumes")
    } header: {
      SettingHeading(project.name, (project.cwd as NSString).abbreviatingWithTildeInPath)
    }
  }
}

private struct CommandSetting: View {
  @Environment(SettingsStore.self) private var store
  let project: Project
  let command: WritableKeyPath<ProjectCommands, String> & Sendable
  let title: String
  let description: String
  /// Shown while there is none.
  let example: String

  var body: some View {
    let text = Binding(
      get: { store.commands(of: project)[keyPath: command] },
      set: { text in store.editCommands(of: project) { $0[keyPath: command] = text } })
    VStack(alignment: .leading, spacing: 8) {
      SettingHeading(title, description)
      CommandEditor(text: text, label: title, example: example)
    }
  }
}

/// The run commands, of which a project can have any number.
private struct RunSettings: View {
  @Environment(SettingsStore.self) private var store
  let project: Project

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      SettingHeading(
        "実行コマンド",
        "開発サーバーの起動などに使います。いくつでも設定でき、ツールバーの実行ボタンで 1 つずつ開始・停止します。出力はサイドパネルの「実行」に表示されます。")
      ForEach(store.commands(of: project).runs) { run in
        RunEditor(project: project, run: run)
      }
      Button("実行コマンドを追加", icon: .plus) {
        store.editCommands(of: project) { $0.runs.append(RunCommand()) }
      }
    }
  }
}

private struct RunEditor: View {
  @Environment(SettingsStore.self) private var store
  let project: Project
  let run: RunCommand

  var body: some View {
    VStack(spacing: 6) {
      HStack(spacing: 8) {
        TextField(
          "実行コマンドの名前", text: text(\.name),
          prompt: Text("名前（省略するとコマンドを表示）").foregroundStyle(Flexoki.tx3)
        )
        .labelsHidden()
        .textFieldStyle(.plain)
        .font(.callout.weight(.regular))
        .fieldBox()
        .modifier(SavesCommands())
        Button("実行コマンドを削除", icon: .trash) {
          store.editCommands(of: project) { $0.runs.removeAll { $0.id == run.id } }
          Task { await store.saveCommands() }
        }
        .labelStyle(.iconOnly)
        .buttonStyle(.borderless)
        .help("実行コマンドを削除")
      }
      CommandEditor(text: text(\.command), label: "実行コマンド", example: "bun run dev")
    }
    .padding(.bottom, 6)
  }

  private func text(_ field: WritableKeyPath<RunCommand, String> & Sendable) -> Binding<String> {
    Binding(
      get: { run[keyPath: field] },
      set: { text in
        store.editCommands(of: project) { commands in
          // It may have been removed meanwhile.
          guard let index = commands.runs.firstIndex(where: { $0.id == run.id }) else { return }
          commands.runs[index][keyPath: field] = text
        }
      })
  }
}

/// Saves what was typed once the field loses the focus or goes away.
private struct SavesCommands: ViewModifier {
  @Environment(SettingsStore.self) private var store
  @FocusState private var isTyping: Bool

  func body(content: Content) -> some View {
    content
      .focused($isTyping)
      .onChange(of: isTyping) { if !isTyping { save() } }
      .onDisappear(perform: save)
  }

  private func save() {
    Task { await store.saveCommands() }
  }
}

private struct CommandEditor: View {
  @Binding var text: String
  let label: String
  let example: String

  var body: some View {
    // Not a `TextField`, which would turn quotes into typographic ones.
    TextEditor(text: $text)
      .accessibilityLabel(label)
      .scrollContentBackground(.hidden)
      .overlay(alignment: .topLeading) {
        if text.isEmpty {
          Text(example)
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
      .modifier(SavesCommands())
  }
}
