import HiramakeCore
import SwiftUI

struct RepositoriesSettings: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences

  var body: some View {
    let s = preferences.language.strings.settings
    if store.repositories.isEmpty {
      ContentUnavailableView {
        Label(s.repositoriesEmptyTitle, icon: .folder, size: 32)
      } description: {
        Text(s.repositoriesEmptyDescription)
          .foregroundStyle(Flexoki.tx2)
      }
      .frame(maxWidth: .infinity)
    }
    ForEach(store.repositories) { RepositorySection(repository: $0) }
  }
}

/// The commands of the repository.
private struct RepositorySection: View {
  @Environment(Preferences.self) private var preferences
  let repository: Repository

  var body: some View {
    let s = preferences.language.strings.settings
    Section {
      CommandSetting(
        repository: repository, command: \.setup, title: s.repositoriesSetupCommand,
        description: s.repositoriesSetupDescription,
        example: "cp \"$HIRAMAKE_REPO_DIR/.env\" .\nbun install")
      RunSettings(repository: repository)
      CommandSetting(
        repository: repository, command: \.teardown, title: s.repositoriesTeardownCommand,
        description: s.repositoriesTeardownDescription,
        example: "docker compose down --volumes")
    } header: {
      SettingHeading(repository.name, (repository.cwd as NSString).abbreviatingWithTildeInPath)
    }
  }
}

private struct CommandSetting: View {
  @Environment(SettingsStore.self) private var store
  let repository: Repository
  let command: WritableKeyPath<RepositoryCommands, String> & Sendable
  let title: String
  let description: String
  /// Shown while there is none.
  let example: String

  var body: some View {
    let text = Binding(
      get: { store.commands(of: repository)[keyPath: command] },
      set: { text in store.editCommands(of: repository) { $0[keyPath: command] = text } })
    VStack(alignment: .leading, spacing: 8) {
      SettingHeading(title, description)
      CommandEditor(text: text, label: title, example: example)
    }
  }
}

/// The run commands, of which a repository can have any number.
private struct RunSettings: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let repository: Repository

  var body: some View {
    let s = preferences.language.strings.settings
    VStack(alignment: .leading, spacing: 8) {
      SettingHeading(s.repositoriesRunCommands, s.repositoriesRunDescription)
      ForEach(store.commands(of: repository).runs) { run in
        RunEditor(repository: repository, run: run)
      }
      Button(s.repositoriesAddRun, icon: .plus) {
        store.editCommands(of: repository) { $0.runs.append(RunCommand()) }
      }
    }
  }
}

private struct RunEditor: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let repository: Repository
  let run: RunCommand

  var body: some View {
    let s = preferences.language.strings.settings
    VStack(spacing: 6) {
      HStack(spacing: 8) {
        TextField(
          s.repositoriesRunNameLabel, text: text(\.name),
          prompt: Text(s.repositoriesRunNamePrompt).foregroundStyle(Flexoki.tx3)
        )
        .labelsHidden()
        .textFieldStyle(.plain)
        .font(.callout.weight(.regular))
        .fieldBox()
        .modifier(SavesCommands())
        Button(s.repositoriesDeleteRun, icon: .trash) {
          store.editCommands(of: repository) { $0.runs.removeAll { $0.id == run.id } }
          Task { await store.saveCommands() }
        }
        .labelStyle(.iconOnly)
        .buttonStyle(.borderless)
        .help(s.repositoriesDeleteRun)
      }
      CommandEditor(text: text(\.command), label: s.repositoriesRunCommandLabel, example: "bun run dev")
    }
    .padding(.bottom, 6)
  }

  private func text(_ field: WritableKeyPath<RunCommand, String> & Sendable) -> Binding<String> {
    Binding(
      get: { run[keyPath: field] },
      set: { text in
        store.editCommands(of: repository) { commands in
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
