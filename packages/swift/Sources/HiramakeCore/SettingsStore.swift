import Foundation
import Observation

/// The requests of the settings window (`ServerClient`).
public protocol SettingsServer: Sendable {
  func settings() async throws -> ServerSettings
  func update(_ change: SettingsChange) async throws -> ServerSettings
  func repositories() async throws -> [Repository]
  /// Answers with the commands as the server has them, where a blank one is none.
  func update(_ commands: RepositoryCommands, ofRepositoryAt cwd: String) async throws -> RepositoryCommands
  /// `refresh` has the server ask the agents anew.
  func models(refresh: Bool) async throws -> [ProviderCatalog]
  func agentClis() async throws -> [AgentCli]
  /// Answers once the update is over, which can take minutes.
  func updateAgentCli(of provider: ProviderKind) async throws -> AgentCliUpdate
  func mcpConnections() async throws -> McpConnections
  /// Adds hiramake to the app's own settings, or takes it out.
  func setMcpConnection(of app: String, connected: Bool) async throws -> McpConnections
}

/// The server's settings for the settings window. Nothing else changes them, so they are read when the window comes to
/// the front, for the repositories, which the UI adds and removes.
@MainActor
@Observable
public final class SettingsStore {
  /// Nil until the server has told them. A change is in here at once, and taken back if the server refuses it.
  public private(set) var settings: ServerSettings?
  public private(set) var repositories: [Repository] = []
  public private(set) var catalogs: [ProviderKind: ProviderCatalog] = [:]
  public private(set) var isLoadingModels = false
  public private(set) var modelsError: String?
  public private(set) var agentClis: [ProviderKind: AgentCli] = [:]
  /// The last update of each agent's command, since the app was started.
  public private(set) var agentCliUpdates: [ProviderKind: AgentCliUpdateState] = [:]
  /// Nil until the server has told them.
  public private(set) var mcpConnections: McpConnections?
  /// The apps that are being connected or disconnected.
  public private(set) var changingMcpApps: Set<McpConnection.ID> = []
  /// Why the last change of an app's connection failed.
  public private(set) var mcpErrors: [McpConnection.ID: String] = [:]
  /// Why the settings could not be read.
  public private(set) var loadError: String?
  /// Why the last change of `save` was not saved, until it has been shown.
  public var saveError: String?

  @ObservationIgnored private var server: (any SettingsServer)?
  /// As the server has them.
  @ObservationIgnored private var saved: ServerSettings?
  @ObservationIgnored private var unsavedChanges = 0
  /// How often the server has answered to a change, of the settings or of a repository's commands.
  @ObservationIgnored private var answeredChanges = 0
  @ObservationIgnored private var lastSave: Task<Void, any Error>?
  @ObservationIgnored private var agentClisLoad: Task<Void, Never>?
  /// The commands of each repository in which something has been typed and not saved yet.
  private var typedCommands: [Repository.ID: RepositoryCommands] = [:]
  @ObservationIgnored private var lastCommandsSave: Task<Void, Never>?
  /// The prompts that have been changed and not saved yet.
  private var typedPrompts: [Prompt: PromptSetting] = [:]
  @ObservationIgnored private var lastPromptsSave: Task<Void, Never>?

  public init() {}

  /// Nil while no server runs: what was read is no longer to be changed.
  public func connect(to server: (any SettingsServer)?) {
    self.server = server
    loadError = nil
    if server == nil { settings = nil }
  }

  public func reload() async {
    // The repositories would come without what is on its way.
    await lastCommandsSave?.value
    guard let server else { return }
    if catalogs.isEmpty { Task { await loadModels(refresh: false) } }
    // The user may have updated one in a terminal.
    Task { await loadAgentClis() }
    // It may have been used, or changed in the other app.
    Task { await loadMcpConnections() }
    do {
      let answered = answeredChanges
      async let readRepositories = server.repositories()
      let settings = try await server.settings()
      let repositories = try await readRepositories
      // They may have been read before what has been saved in the meantime.
      if answeredChanges != answered { return await reload() }
      self.repositories = repositories
      loadError = nil
      // The answer to a change on its way will be newer.
      guard unsavedChanges == 0 else { return }
      saved = settings
      self.settings = settings
    } catch {
      loadError = error.localizedDescription
    }
  }

  public func loadModels(refresh: Bool) async {
    guard let server, !isLoadingModels else { return }
    isLoadingModels = true
    defer { isLoadingModels = false }
    do {
      let catalogs = try await server.models(refresh: refresh)
      self.catalogs = Dictionary(catalogs.map { ($0.provider, $0) }, uniquingKeysWith: { $1 })
      modelsError = nil
    } catch {
      modelsError = error.localizedDescription
    }
  }

  public var updatableAgentClis: [AgentCli] {
    ProviderKind.allCases.compactMap { agentClis[$0] }.filter(\.hasUpdate)
  }

  public func loadAgentClis() async {
    if let existing = agentClisLoad { return await existing.value }
    guard let server else { return }
    let task = Task {
      guard let clis = try? await server.agentClis() else { return }
      // One that is being updated can be gone for a moment.
      for cli in clis where agentCliUpdates[cli.provider] != .running {
        agentClis[cli.provider] = cli
        if !cli.hasUpdate, case .failed = agentCliUpdates[cli.provider] { agentCliUpdates[cli.provider] = nil }
      }
    }
    agentClisLoad = task
    await task.value
    if agentClisLoad == task { agentClisLoad = nil }
  }

  public func updateAgentCli(of provider: ProviderKind) async {
    guard let server, agentCliUpdates[provider] != .running else { return }
    agentCliUpdates[provider] = .running
    do {
      let update = try await server.updateAgentCli(of: provider)
      agentCliUpdates[provider] = .done(update)
      agentClis[provider] = update.cli
      // A new version can come with new models.
      if update.isNewVersion { await loadModels(refresh: true) }
    } catch {
      agentCliUpdates[provider] = .failed(error.localizedDescription)
    }
  }

  public func updateAllAgentClis() async {
    let providers = updatableAgentClis.map(\.provider)
    await withTaskGroup(of: Void.self) { group in
      for provider in providers {
        group.addTask { await self.updateAgentCli(of: provider) }
      }
    }
  }

  /// Shows a change at once, and saves it.
  @discardableResult
  public func save(_ change: SettingsChange) -> Task<Void, Never>? {
    guard let server, var next = settings else { return nil }
    change.apply(to: &next)
    settings = next
    let sent = send(change, to: server)
    return Task {
      do { try await sent.value } catch { saveError = error.localizedDescription }
    }
  }

  /// One change after the other, in the order they were made.
  private func send(_ change: SettingsChange, to server: any SettingsServer) -> Task<Void, any Error> {
    unsavedChanges += 1
    let before = lastSave
    let sent = Task {
      _ = await before?.result
      defer {
        unsavedChanges -= 1
        answeredChanges += 1
        if unsavedChanges == 0 && settings != nil { settings = saved }
      }
      saved = try await server.update(change)
    }
    lastSave = sent
    return sent
  }
}

extension SettingsStore {
  /// Saves all that has been typed in.
  public func saveTyped() async {
    await saveCommands()
    await savePrompts()
  }
}

/// The other apps that may use hiramake.
extension SettingsStore {
  func loadMcpConnections() async {
    guard let server, let connections = try? await server.mcpConnections() else { return }
    // It may have been read before what is being changed.
    if changingMcpApps.isEmpty { mcpConnections = connections }
  }

  public func setMcpConnection(of app: McpConnection.ID, connected: Bool) async {
    guard let server, changingMcpApps.insert(app).inserted else { return }
    defer { changingMcpApps.remove(app) }
    do {
      mcpConnections = try await server.setMcpConnection(of: app, connected: connected)
      mcpErrors[app] = nil
    } catch {
      mcpErrors[app] = error.localizedDescription
    }
  }
}

/// The prompts, which are saved as the commands are.
extension SettingsStore {
  public func prompt(_ prompt: Prompt) -> PromptSetting {
    typedPrompts[prompt] ?? settings?.prompt(prompt) ?? PromptSetting()
  }

  /// As the user types, until `savePrompts`.
  public func editPrompt(_ prompt: Prompt, _ edit: (inout PromptSetting) -> Void) {
    var setting = self.prompt(prompt)
    edit(&setting)
    if setting != self.prompt(prompt) { typedPrompts[prompt] = setting }
  }

  /// What cannot be saved stays as it was typed, for the next time.
  public func savePrompts() async {
    let before = lastPromptsSave
    let save = Task {
      await before?.value
      for (prompt, setting) in typedPrompts { await save(setting, of: prompt) }
    }
    lastPromptsSave = save
    await save.value
  }

  private func save(_ setting: PromptSetting, of prompt: Prompt) async {
    guard let server, settings != nil else { return }
    if settings?.prompt(prompt) != setting {
      do {
        try await send(.prompt(prompt, setting), to: server).value
      } catch {
        saveError = error.localizedDescription
        return
      }
    }
    // Unless the user has typed on in the meantime.
    if typedPrompts[prompt] == setting { typedPrompts[prompt] = nil }
  }
}

/// The repositories' commands. One that is half typed must not run in a worktree, so it is saved only once the user turns to
/// something else.
extension SettingsStore {
  public func commands(of repository: Repository) -> RepositoryCommands {
    typedCommands[repository.id] ?? repository.commands
  }

  /// As the user types, until `saveCommands`.
  public func editCommands(of repository: Repository, _ edit: (inout RepositoryCommands) -> Void) {
    var commands = commands(of: repository)
    edit(&commands)
    typedCommands[repository.id] = commands
  }

  /// Saves what has been typed in. What cannot be saved stays as it was typed, for the next time.
  public func saveCommands() async {
    let before = lastCommandsSave
    let save = Task {
      await before?.value
      for (id, commands) in typedCommands { await save(commands, of: id) }
    }
    lastCommandsSave = save
    await save.value
  }

  private func save(_ commands: RepositoryCommands, of id: Repository.ID) async {
    guard let server else { return }
    if let repository = repositories.first(where: { $0.id == id }), repository.commands != commands {
      do {
        let saved = try await server.update(commands, ofRepositoryAt: repository.cwd)
        answeredChanges += 1
        if let index = repositories.firstIndex(where: { $0.id == id }) { repositories[index].commands = saved }
      } catch {
        saveError = error.localizedDescription
        return
      }
    }
    // Unless the user has typed on in the meantime.
    if typedCommands[id] == commands { typedCommands[id] = nil }
  }
}

/// What the choices of a model work out to.
extension SettingsStore {
  /// Shows a model in the prompt's menu, or hides it.
  public func setModel(_ model: String, of provider: ProviderKind, isVisible: Bool) {
    guard let agent = settings?.agent(provider) else { return }
    let all = catalogs[provider]?.models.map(\.id) ?? []
    var visible = Set(agent.visibleModels ?? all)
    if isVisible { visible.insert(model) } else { visible.remove(model) }
    let models = all.allSatisfy(visible.contains) ? nil : all.filter(visible.contains)
    setVisibleModels(models, of: provider)
  }

  /// Nil shows all, also those that come later.
  public func setVisibleModels(_ models: [String]?, of provider: ProviderKind) {
    let chosen = settings?.agent(provider).defaultModel
    let clears = if let models, let chosen { !models.contains(chosen) } else { false }
    save(.visibleModels(provider, models, clearsDefaultModel: clears))
  }

  public func isVisible(_ model: ProviderModel, of provider: ProviderKind) -> Bool {
    settings?.agent(provider).visibleModels?.contains(model.id) ?? true
  }

  /// The provider's modes to pick from, and the chosen one also when it is not among them, as before they are loaded.
  /// Planning is for a single task, not for every thread.
  public func permissionModes(of provider: ProviderKind) -> [ProviderPermissionMode] {
    let chosen = settings?.agent(provider).permissionMode
    let modes = (catalogs[provider]?.permissionModes ?? []).filter { $0.id != "plan" || $0.id == chosen }
    guard let chosen, !modes.contains(where: { $0.id == chosen }) else { return modes }
    return [ProviderPermissionMode(id: chosen, name: chosen)] + modes
  }

  /// The visible models, and the chosen one also when it is not among them.
  func defaultModels(of provider: ProviderKind) -> [ProviderModel] {
    let visible = (catalogs[provider]?.models ?? []).filter { isVisible($0, of: provider) }
    return Self.including(settings?.agent(provider).defaultModel, in: visible)
  }

  /// What to pick the model of a job from. `noneLabel` is what it is called to have none, where that can be.
  public func menu(for choice: ModelChoice?, noneLabel: String? = nil, in language: AppLanguage = .fallback) -> ModelMenu {
    let agents = ProviderKind.allCases.map { provider in
      let chosen = choice?.provider == provider ? choice?.model : nil
      let models = Self.including(chosen, in: catalogs[provider]?.models ?? [])
      let standard = settings?.agent(provider).defaultModel ?? catalogs[provider]?.defaultModelId
      return menuAgent(provider, models: models, defaultModel: standard, in: language)
    }
    return ModelMenu(
      provider: choice?.provider, model: choice?.model ?? "", agents: agents,
      effort: choice.flatMap { Self.menuEffort($0.effort, of: efforts(for: $0), in: language) }, noneLabel: noneLabel)
  }

  /// What to pick a provider's default model and effort from.
  public func defaultsMenu(of provider: ProviderKind, in language: AppLanguage = .fallback) -> ModelMenu {
    let agent = settings?.agent(provider)
    let models = menuAgent(
      provider, models: defaultModels(of: provider), defaultModel: catalogs[provider]?.defaultModelId, in: language)
    return ModelMenu(
      provider: provider, model: agent?.defaultModel ?? "", agents: [models],
      // Of any model: it is for those that are picked later too.
      effort: Self.menuEffort(agent?.defaultEffort, of: provider.effortLevels, in: language))
  }

  /// `defaultModel` is what no choice stands for.
  private func menuAgent(
    _ provider: ProviderKind, models: [ProviderModel], defaultModel: String?, in language: AppLanguage
  ) -> ModelMenu.Agent {
    let catalog = catalogs[provider]
    let standard = ModelMenu.Model(
      value: "", label: language.strings.modelPicker.defaultModel, resolved: defaultModel.flatMap { catalog?.name(of: $0) })
    let named = models.map { ModelMenu.Model(value: $0.id, label: $0.name, resolved: catalog?.resolvedName(of: $0)) }
    return ModelMenu.Agent(provider: provider, models: [standard] + named)
  }

  private static func menuEffort(_ effort: EffortLevel?, of levels: [EffortLevel], in language: AppLanguage) -> ModelMenu.Effort? {
    if levels.isEmpty { return nil }
    let options = levels.map { ModelMenu.Effort.Option(value: $0.rawValue, label: $0.label) }
    return ModelMenu.Effort(value: effort?.rawValue ?? "", options: [.init(value: "", label: language.strings.common.default)] + options)
  }

  /// `choice` after a pick in its menu.
  public func choice(_ choice: ModelChoice?, picking pick: ModelMenu.Choice) -> ModelChoice? {
    switch pick {
    case .none: return nil
    case .model(let provider, let value):
      // Another provider has other levels.
      let before = if let choice, choice.provider == provider { choice } else { ModelChoice(provider: provider) }
      return self.choice(before, with: value.isEmpty ? nil : value)
    case .effort(let value):
      var next = choice
      next?.effort = EffortLevel(rawValue: value)
      return next
    }
  }

  /// The levels of the chosen model, and the chosen level also when it is not among them.
  func efforts(for choice: ModelChoice) -> [EffortLevel] {
    let supported = supportedEfforts(of: choice.model, provider: choice.provider)
    return EffortLevel.allCases.filter { $0 == choice.effort || supported.contains($0) }
  }

  /// `choice` with another model, whose effort stays as far as the model has that level.
  func choice(_ choice: ModelChoice, with model: String?) -> ModelChoice {
    let supported = supportedEfforts(of: model, provider: choice.provider)
    return ModelChoice(provider: choice.provider, model: model, effort: choice.effort?.clamped(to: supported))
  }

  private func supportedEfforts(of model: String?, provider: ProviderKind) -> [EffortLevel] {
    catalogs[provider]?.efforts(of: model ?? settings?.agent(provider).defaultModel) ?? []
  }

  private static func including(_ chosen: String?, in models: [ProviderModel]) -> [ProviderModel] {
    guard let chosen, !models.contains(where: { $0.id == chosen }) else { return models }
    return [ProviderModel(id: chosen, name: chosen)] + models
  }
}
