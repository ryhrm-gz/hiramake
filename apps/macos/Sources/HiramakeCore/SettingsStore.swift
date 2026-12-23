import Foundation
import Observation

/// The requests of the settings window (`ServerClient`).
public protocol SettingsServer: Sendable {
  func settings() async throws -> ServerSettings
  func update(_ change: SettingsChange) async throws -> ServerSettings
  func projects() async throws -> [Project]
  /// Answers with the setup as the server has it, where a blank command is none.
  func update(_ setup: WorktreeSetup, ofProjectAt cwd: String) async throws -> WorktreeSetup
  /// `refresh` has the server ask the agents anew.
  func models(refresh: Bool) async throws -> [ProviderCatalog]
}

/// The server's settings for the settings window. Nothing else changes them, so they are read when the window comes to
/// the front, for the projects, which the UI adds and removes.
@MainActor
@Observable
public final class SettingsStore {
  /// Nil until the server has told them. A change is in here at once, and taken back if the server refuses it.
  public private(set) var settings: ServerSettings?
  public private(set) var projects: [Project] = []
  public private(set) var catalogs: [ProviderKind: ProviderCatalog] = [:]
  public private(set) var isLoadingModels = false
  public private(set) var modelsError: String?
  /// Why the settings could not be read.
  public private(set) var loadError: String?
  /// Why the last change of `save` was not saved, until it has been shown.
  public var saveError: String?

  @ObservationIgnored private var server: (any SettingsServer)?
  /// As the server has them.
  @ObservationIgnored private var saved: ServerSettings?
  @ObservationIgnored private var unsavedChanges = 0
  @ObservationIgnored private var lastSave: Task<Void, any Error>?
  /// The setup commands that have been typed in and not saved yet, by project.
  private var typedCommands: [Project.ID: String] = [:]
  @ObservationIgnored private var lastCommandsSave: Task<Void, Never>?

  public init() {}

  /// Nil while no server runs: what was read is no longer to be changed.
  public func connect(to server: (any SettingsServer)?) {
    self.server = server
    loadError = nil
    if server == nil { settings = nil }
  }

  public func reload() async {
    // The projects would come without what is on its way.
    await lastCommandsSave?.value
    guard let server else { return }
    if catalogs.isEmpty && !isLoadingModels { Task { await loadModels(refresh: false) } }
    do {
      async let projects = server.projects()
      let settings = try await server.settings()
      self.projects = try await projects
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
        if unsavedChanges == 0 && settings != nil { settings = saved }
      }
      saved = try await server.update(change)
    }
    lastSave = sent
    return sent
  }
}

/// The projects' setup commands. One that is half typed must not run in a new worktree, so it is saved only once the
/// user turns to something else.
extension SettingsStore {
  public func setupCommand(of project: Project) -> String {
    typedCommands[project.id] ?? project.worktreeSetup.setupCommand
  }

  public func type(_ command: String, asSetupOf project: Project) {
    typedCommands[project.id] = command
  }

  /// Saves what has been typed in. What cannot be saved stays as it was typed, for the next time.
  public func saveSetupCommands() async {
    let before = lastCommandsSave
    let save = Task {
      await before?.value
      for (id, command) in typedCommands { await save(command, asSetupOf: id) }
    }
    lastCommandsSave = save
    await save.value
  }

  private func save(_ command: String, asSetupOf id: Project.ID) async {
    guard let server else { return }
    if let project = projects.first(where: { $0.id == id }), project.worktreeSetup.setupCommand != command {
      do {
        let saved = try await server.update(WorktreeSetup(setupCommand: command), ofProjectAt: project.cwd)
        if let index = projects.firstIndex(where: { $0.id == id }) { projects[index].worktreeSetup = saved }
      } catch {
        saveError = error.localizedDescription
        return
      }
    }
    // Unless the user has typed on in the meantime.
    if typedCommands[id] == command { typedCommands[id] = nil }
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

  /// The visible models, and the chosen one also when it is not among them.
  public func defaultModels(of provider: ProviderKind) -> [ProviderModel] {
    let visible = (catalogs[provider]?.models ?? []).filter { isVisible($0, of: provider) }
    return Self.including(settings?.agent(provider).defaultModel, in: visible)
  }

  public func models(for choice: ModelChoice) -> [ProviderModel] {
    Self.including(choice.model, in: catalogs[choice.provider]?.models ?? [])
  }

  /// The levels of the chosen model, and the chosen level also when it is not among them.
  public func efforts(for choice: ModelChoice) -> [EffortLevel] {
    let supported = supportedEfforts(of: choice.model, provider: choice.provider)
    guard let effort = choice.effort, !supported.contains(effort) else { return supported }
    return [effort] + supported
  }

  /// `choice` with another model, whose effort stays as far as the model has that level.
  public func choice(_ choice: ModelChoice, with model: String?) -> ModelChoice {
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
