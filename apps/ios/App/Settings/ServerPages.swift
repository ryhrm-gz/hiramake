import HiramakeCore
import SwiftUI

/// The agents' commands, their models and what they may do.
struct AgentsSettings: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let settings: ServerSettings

  var body: some View {
    let language = preferences.language
    let s = language.strings
    ForEach(ProviderKind.allCases, id: \.self) { AgentSection(provider: $0, agent: settings.agent($0)) }
    Section {
      LabeledContent(s.settings.agentsNamingModel) {
        ModelButton(
          label: s.settings.agentsNamingModel,
          menu: store.menu(for: settings.naming, noneLabel: s.settings.agentsSameAsThread, in: language)
        ) { store.save(.naming(store.choice(settings.naming, picking: $0))) }
      }
      Toggle(isOn: store.binding(settings.autoResumeOnUsageReset) { .autoResumeOnUsageReset($0) }) {
        SettingText(s.settings.agentsAutoResumeOnUsageReset, s.settings.agentsAutoResumeOnUsageResetDescription)
      }
      .tint(Flexoki.cy)
    }
    Section {
      Button(store.isLoadingModels ? s.settings.agentsRefreshing : s.settings.agentsModelsList, icon: .refresh) {
        Task { await store.loadModels(refresh: true) }
      }
      .accessibilityHint(s.common.refresh)
      .disabled(store.isLoadingModels)
      if let error = store.modelsError { Notice(text: error) }
    }
  }
}

private struct AgentSection: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let provider: ProviderKind
  let agent: AgentSettings

  var body: some View {
    let language = preferences.language
    let s = language.strings
    let models = store.catalogs[provider]?.models ?? []
    let count = models.count { store.isVisible($0, of: provider) }
    Section {
      AgentCliRow(provider: provider)
      Picker(s.settings.agentsPermissionMode, selection: store.binding(agent.permissionMode) { .permissionMode(provider, $0) }) {
        ForEach(store.permissionModes(of: provider)) { Text($0.name).tag($0.id) }
      }
      .tint(Flexoki.tx2)
      LabeledContent(s.settings.agentsDefaultModel) {
        ModelButton(
          label: s.settings.agentsProviderDefaultModel(provider: provider.label),
          menu: store.defaultsMenu(of: provider, in: language)
        ) {
          switch $0 {
          case .model(_, let value): store.save(.defaultModel(provider, value.isEmpty ? nil : value))
          case .effort(let value): store.save(.defaultEffort(provider, EffortLevel(rawValue: value)))
          case .none: break
          }
        }
      }
      if let error = store.catalogs[provider]?.error {
        Notice(text: error)
      } else if models.isEmpty {
        ValueRow(s.settings.agentsVisibleModels, store.isLoadingModels ? s.common.loading : s.settings.agentsNoModels)
      } else {
        NavigationLink {
          VisibleModels(provider: provider)
        } label: {
          ValueRow(
            s.settings.agentsVisibleModels,
            s.settings.agentsSelectedCount(selected: "\(count)", total: "\(models.count)"))
        }
      }
    } header: {
      HStack(spacing: 8) {
        ProviderLogo(provider: provider, size: 16).accessibilityHidden(true)
        Text(provider.label).textCase(nil)
      }
    }
  }
}

/// The version of the agent's command, and its update.
private struct AgentCliRow: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let provider: ProviderKind

  var body: some View {
    let language = preferences.language
    let s = language.strings.settings
    let cli = store.agentClis[provider]
    let update = store.agentCliUpdates[provider]
    HStack(spacing: 12) {
      SettingText(s.agentsCliVersion, description(cli, update, in: language))
      Spacer(minLength: 0)
      Button(update == .running ? s.agentsUpdating : s.agentsUpdate) {
        Task { await store.updateAgentCli(of: provider) }
      }
      .buttonStyle(.bordered)
      .font(.subheadline)
      .disabled(cli?.version == nil || update == .running)
      .accessibilityLabel(s.agentsUpdateCliLabel(provider: provider.label))
    }
    if case .failed(let error) = update { Notice(text: error) }
  }

  private func description(_ cli: AgentCli?, _ update: AgentCliUpdateState?, in language: AppLanguage) -> String {
    guard let cli else { return language.strings.settings.agentsChecking }
    let version = cli.version ?? cli.error ?? ""
    if case .done(let update) = update { return "\(version)\n\(update.summary(in: language))" }
    if let next = cli.availableUpdate {
      return "\(version) · \(language.strings.agentCli.updateAvailable(version: next))"
    }
    return version
  }
}

/// Which models the prompt's menu offers.
private struct VisibleModels: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let provider: ProviderKind

  var body: some View {
    let s = preferences.language.strings.settings
    let visible = store.settings?.agent(provider).visibleModels
    Form {
      Section {
        ForEach(store.catalogs[provider]?.models ?? []) { model in
          Toggle(
            isOn: Binding {
              store.isVisible(model, of: provider)
            } set: {
              store.setModel(model.id, of: provider, isVisible: $0)
            }
          ) { SettingText(model.name, model.name == model.id ? nil : model.id) }
          .tint(Flexoki.cy)
        }
      } footer: {
        if visible == [] { Text(s.agentsNoneSelectedDescription) }
      }
      .listRowBackground(Flexoki.card)
      Section {
        Button(s.agentsSelectAll) { store.setVisibleModels(nil, of: provider) }.disabled(visible == nil)
        Button(s.agentsDeselectAll) { store.setVisibleModels([], of: provider) }.disabled(visible == [])
      }
      .listRowBackground(Flexoki.card)
    }
    .paper()
    .navigationTitle(provider.label)
    .navigationBarTitleDisplayMode(.inline)
  }
}

/// The other apps on the Mac that may use hiramake, and what their threads may do.
struct McpSettings: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let settings: ServerSettings

  var body: some View {
    let language = preferences.language
    let s = language.strings
    Section(s.settings.mcpAppsHeading) {
      if let connections = store.mcpConnections {
        ForEach(connections.apps) { ConnectionToggle(connection: $0) }
        HStack {
          Text(s.settings.mcpOtherApps)
          Spacer(minLength: 12)
          Button(s.settings.mcpCopyCommand) { UIPasteboard.general.string = connections.command }
            .buttonStyle(.bordered)
            .font(.subheadline)
        }
      } else {
        Text(s.common.loading).foregroundStyle(Flexoki.tx2)
      }
    }
    Section(s.settings.mcpThreadsHeading) {
      Picker(
        s.settings.mcpPermissionMode, selection: store.binding(settings.mcpPermissionMode) { .mcpPermissionMode($0) }
      ) {
        ForEach(McpPermissionMode.allCases, id: \.self) { Text($0.label(in: language)).tag($0) }
      }
      .tint(Flexoki.tx2)
    }
  }
}

private struct ConnectionToggle: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let connection: McpConnection

  var body: some View {
    let isConnected = Binding {
      connection.connected
    } set: { connected in
      Task { await store.setMcpConnection(of: connection.id, connected: connected) }
    }
    Toggle(isOn: isConnected) {
      SettingText(connection.name, connection.status(at: .now, in: preferences.language))
    }
    .tint(Flexoki.cy)
    .disabled(store.changingMcpApps.contains(connection.id))
    if let error = store.mcpErrors[connection.id] { Notice(text: error) }
  }
}

struct GitSettings: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let settings: ServerSettings
  /// Nil unless something has been typed and not saved yet.
  @State private var typed: String?
  @FocusState private var isTyping: Bool

  var body: some View {
    let s = preferences.language.strings.settings
    Section {
      Toggle(s.gitCoAuthor, isOn: store.binding(settings.coAuthor) { .coAuthor($0) })
      Toggle(s.gitPullMainWorktree, isOn: store.binding(settings.pullMainWorktree) { .pullMainWorktree($0) })
    }
    .tint(Flexoki.cy)
    Section(s.gitBranchPrefix) {
      TextField(
        s.gitBranchPrefix, text: Binding(get: { typed ?? settings.branchPrefix }, set: { typed = $0 }),
        prompt: Text(s.gitBranchPrefixNone)
      )
      .font(.callout.monospaced())
      .autocorrectionDisabled()
      .textInputAutocapitalization(.never)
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
    if next != settings.branchPrefix { store.save(.branchPrefix(next)) }
  }
}

struct WorktreeSettings: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let settings: ServerSettings
  @State private var isBrowsing = false

  var body: some View {
    let language = preferences.language
    let s = language.strings
    Section(s.settings.worktreeLocation) {
      Button { isBrowsing = true } label: {
        HStack {
          Text(settings.worktreeRoot ?? s.common.default).lineLimit(1).truncationMode(.head)
          Spacer(minLength: 0)
          PageIcon.chevronRight.image(size: 14).foregroundStyle(Flexoki.tx3)
        }
      }
      if settings.worktreeRoot != nil {
        Button(s.settings.shortcutsReset) { store.save(.worktreeRoot(nil)) }
      }
    }
    .sheet(isPresented: $isBrowsing) { FolderBrowser(purpose: .worktreeRoot) { store.save(.worktreeRoot($0)) } }
    Section(s.settings.worktreeDeleteSection) {
      Picker(
        s.settings.worktreeAutoDelete,
        selection: store.binding(settings.autoDeleteWorktree) { .autoDeleteWorktree($0) }
      ) {
        ForEach(AutoDeleteWorktree.allCases, id: \.self) { Text($0.label(in: language)).tag($0) }
      }
      .tint(Flexoki.tx2)
      Toggle(
        s.settings.worktreeDeleteThreads,
        isOn: store.binding(settings.deleteThreadsWithWorktree) { .deleteThreadsWithWorktree($0) })
      Toggle(isOn: store.binding(settings.deleteBranchWithWorktree) { .deleteBranchWithWorktree($0) }) {
        // What is lost by it is not to be guessed.
        SettingText(s.settings.worktreeDeleteBranch, s.settings.worktreeDeleteBranchDescription)
      }
    }
    .tint(Flexoki.cy)
  }
}

/// A page for each repository.
struct RepositoriesSettings: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences

  var body: some View {
    if store.repositories.isEmpty {
      Text(preferences.language.strings.settings.repositoriesEmptyTitle)
        .foregroundStyle(Flexoki.tx2)
        .frame(maxWidth: .infinity)
        .listRowBackground(Color.clear)
    } else {
      Section {
        ForEach(store.repositories) { repository in
          NavigationLink(repository.name) { RepositoryCommandsPage(repository: repository) }
        }
      }
    }
  }
}

private struct RepositoryCommandsPage: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let repository: Repository

  var body: some View {
    let s = preferences.language.strings.settings
    Form {
      Group {
        command(\.setup, s.repositoriesSetupCommand, example: "cp \"$HIRAMAKE_REPO_DIR/.env\" .\nbun install")
        Section(s.repositoriesRunCommands) {
          ForEach(store.commands(of: repository).runs) { RunEditor(repository: repository, run: $0) }
          Button(s.repositoriesAddRun, icon: .plus) {
            store.editCommands(of: repository) { $0.runs.append(RunCommand()) }
          }
        }
        command(\.teardown, s.repositoriesTeardownCommand, example: "docker compose down --volumes")
      }
      .listRowBackground(Flexoki.card)
    }
    .paper()
    .scrollDismissesKeyboard(.interactively)
    .navigationTitle(repository.name)
    .navigationBarTitleDisplayMode(.inline)
    .onDisappear(perform: save)
  }

  private func command(
    _ command: WritableKeyPath<RepositoryCommands, String> & Sendable, _ title: String, example: String
  ) -> some View {
    Section(title) {
      PlainTextBox(
        text: store.commands(of: repository)[keyPath: command], label: title, placeholder: example,
        onChange: { text in store.editCommands(of: repository) { $0[keyPath: command] = text } }, onEnd: save)
    }
  }

  private func save() { Task { await store.saveCommands() } }
}

private struct RunEditor: View {
  @Environment(SettingsStore.self) private var store
  @Environment(Preferences.self) private var preferences
  let repository: Repository
  let run: RunCommand
  @FocusState private var isNaming: Bool

  var body: some View {
    let s = preferences.language.strings.settings
    VStack(alignment: .leading, spacing: 10) {
      TextField(
        s.repositoriesRunNameLabel, text: Binding { run.name } set: { text in edit { $0.name = text } },
        prompt: Text(s.repositoriesRunNamePrompt)
      )
      .focused($isNaming)
      .onChange(of: isNaming) { if !isNaming { save() } }
      PlainTextBox(
        text: run.command, label: s.repositoriesRunCommandLabel, placeholder: "bun run dev",
        onChange: { text in edit { $0.command = text } }, onEnd: save)
    }
    .swipeActions {
      Button(s.repositoriesDeleteRun, icon: .trash, role: .destructive, action: remove).labelStyle(.iconOnly)
    }
    .contextMenu { Button(s.repositoriesDeleteRun, icon: .trash, role: .destructive, action: remove) }
  }

  private func edit(_ change: @escaping (inout RunCommand) -> Void) {
    store.editCommands(of: repository) { commands in
      // It may have been removed meanwhile.
      guard let index = commands.runs.firstIndex(where: { $0.id == run.id }) else { return }
      change(&commands.runs[index])
    }
  }

  private func remove() {
    store.editCommands(of: repository) { $0.runs.removeAll { $0.id == run.id } }
    save()
  }

  private func save() { Task { await store.saveCommands() } }
}
