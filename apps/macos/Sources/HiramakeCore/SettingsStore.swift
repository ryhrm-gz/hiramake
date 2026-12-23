import Foundation
import Observation

/// The requests of the settings window (`ServerClient`).
public protocol SettingsServer: Sendable {
  func settings() async throws -> ServerSettings
  func update(_ change: SettingsChange) async throws -> ServerSettings
  func projects() async throws -> [Project]
  /// Answers with the setup as the server has cleaned it up.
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

  public init() {}

  /// Nil while no server runs: what was read is no longer to be changed.
  public func connect(to server: (any SettingsServer)?) {
    self.server = server
    loadError = nil
    if server == nil { settings = nil }
  }

  public func reload() async {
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

  /// Shows a change at once, and saves it. For a control that has no place of its own for an error.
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

  /// Saves a change that the server may refuse, such as what is typed in: it shows once it is saved, and the error is
  /// the caller's to show.
  public func submit(_ change: SettingsChange) async throws {
    guard let server, settings != nil else { return }
    try await send(change, to: server).value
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

  public func save(_ setup: WorktreeSetup, of project: Project) async throws {
    guard let server else { return }
    let saved = try await server.update(setup, ofProjectAt: project.cwd)
    guard let index = projects.firstIndex(where: { $0.id == project.id }) else { return }
    projects[index].worktreeSetup = saved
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
