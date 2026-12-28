import HiramakeCore
import SwiftUI

struct ProjectsSettings: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences

  var body: some View {
    let s = preferences.language.strings.settings
    if store.projects.isEmpty {
      ContentUnavailableView {
        Label(s.projectsEmptyTitle, icon: .folder, size: 32)
      } description: {
        Text(s.projectsEmptyDescription)
          .foregroundStyle(Flexoki.tx2)
      }
      .frame(maxWidth: .infinity)
    }
    ForEach(store.projects) { ProjectSection(project: $0) }
  }
}

/// The commands of the project.
private struct ProjectSection: View {
  @Environment(Preferences.self) private var preferences
  let project: Project

  var body: some View {
    let s = preferences.language.strings.settings
    Section {
      CommandSetting(
        project: project, command: \.setup, title: s.projectsSetupCommand,
        description: s.projectsSetupDescription,
        example: "cp \"$HIRAMAKE_PROJECT_DIR/.env\" .\nbun install")
      RunSettings(project: project)
      CommandSetting(
        project: project, command: \.teardown, title: s.projectsTeardownCommand,
        description: s.projectsTeardownDescription,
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
  @Environment(Preferences.self) private var preferences
  let project: Project

  var body: some View {
    let s = preferences.language.strings.settings
    VStack(alignment: .leading, spacing: 8) {
      SettingHeading(s.projectsRunCommands, s.projectsRunDescription)
      ForEach(store.commands(of: project).runs) { run in
        RunEditor(project: project, run: run)
      }
      Button(s.projectsAddRun, icon: .plus) {
        store.editCommands(of: project) { $0.runs.append(RunCommand()) }
      }
    }
  }
}

private struct RunEditor: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let project: Project
  let run: RunCommand

  var body: some View {
    let s = preferences.language.strings.settings
    VStack(spacing: 6) {
      HStack(spacing: 8) {
        TextField(
          s.projectsRunNameLabel, text: text(\.name),
          prompt: Text(s.projectsRunNamePrompt).foregroundStyle(Flexoki.tx3)
        )
        .labelsHidden()
        .textFieldStyle(.plain)
        .font(.callout.weight(.regular))
        .fieldBox()
        .modifier(SavesCommands())
        Button(s.projectsDeleteRun, icon: .trash) {
          store.editCommands(of: project) { $0.runs.removeAll { $0.id == run.id } }
          Task { await store.saveCommands() }
        }
        .labelStyle(.iconOnly)
        .buttonStyle(.borderless)
        .help(s.projectsDeleteRun)
      }
      CommandEditor(text: text(\.command), label: s.projectsRunCommandLabel, example: "bun run dev")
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
