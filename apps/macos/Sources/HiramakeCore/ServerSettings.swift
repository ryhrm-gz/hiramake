import Foundation

// The server's settings as they go over the wire (`packages/protocol/src/index.ts`). `test/protocol.test.ts` checks that
// both sides have the same.

public enum ProviderKind: String, Codable, CodingKeyRepresentable, CaseIterable, Sendable {
  case claude, antigravity

  public var label: String {
    switch self {
    case .claude: "Claude"
    case .antigravity: "Antigravity"
    }
  }

  public var permissionModes: [PermissionMode] {
    PermissionMode.allCases.filter { self != .antigravity || $0 != .dontAsk }
  }

  public var effortLevels: [EffortLevel] {
    EffortLevel.allCases.filter { self != .antigravity || $0 != .max }
  }
}

public enum PermissionMode: String, Codable, CaseIterable, Sendable {
  case `default`, acceptEdits, auto, plan, dontAsk, bypassPermissions

  public var label: String {
    switch self {
    case .default: "default — ツール実行前に確認"
    case .acceptEdits: "acceptEdits — 編集を自動許可"
    case .auto: "auto — モデルが自動判定"
    case .plan: "plan — プランのみ"
    case .dontAsk: "dontAsk — 未許可ツールを拒否"
    case .bypassPermissions: "bypassPermissions — すべての確認をスキップ"
    }
  }
}

/// From the least effort to the most.
public enum EffortLevel: String, Codable, CaseIterable, Sendable {
  case low, medium, high, xhigh, max

  public var label: String {
    switch self {
    case .low: "Low"
    case .medium: "Medium"
    case .high: "High"
    case .xhigh: "Extra High"
    case .max: "Max"
    }
  }

  /// The closest level below that is among `supported`, or else the first of those.
  func clamped(to supported: [EffortLevel]) -> EffortLevel? {
    if supported.contains(self) { return self }
    let lower = Self.allCases.prefix { $0 != self }
    return lower.last(where: supported.contains) ?? supported.first
  }
}

public enum GitAction: String, Codable, CodingKeyRepresentable, CaseIterable, Sendable {
  case commit, commitAndPush, createPullRequest, resolveConflicts
}

/// The model that does one of the app's own jobs. `model` and `effort` are nil for the provider's defaults.
public struct ModelChoice: Codable, Equatable, Sendable {
  public var provider: ProviderKind
  public var model: String?
  public var effort: EffortLevel?

  public init(provider: ProviderKind, model: String? = nil, effort: EffortLevel? = nil) {
    self.provider = provider
    self.model = model
    self.effort = effort
  }

  /// The server wants the nulls written out.
  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encode(provider, forKey: .provider)
    try container.encode(model, forKey: .model)
    try container.encode(effort, forKey: .effort)
  }
}

public struct AgentSettings: Decodable, Equatable, Sendable {
  public var permissionMode = PermissionMode.default
  public var defaultModel: String?
  public var defaultEffort: EffortLevel?
  /// Those offered in the prompt's model menu; nil for all.
  public var visibleModels: [String]?

  public init() {}
}

public struct ServerSettings: Decodable, Equatable, Sendable {
  /// Nil for the server's default.
  public var worktreeRoot: String?
  public var deleteThreadsWithWorktree = true
  public var deleteBranchWithWorktree = true
  public var pullPrimaryBranch = true
  /// Nil leaves it to the thread's own model.
  public var branchNaming: ModelChoice?
  public var gitActions: [GitAction: ModelChoice] = [:]
  public var agents: [ProviderKind: AgentSettings] = [:]

  public init() {}

  public func agent(_ provider: ProviderKind) -> AgentSettings {
    agents[provider] ?? AgentSettings()
  }

  public func model(for action: GitAction) -> ModelChoice {
    gitActions[action] ?? ModelChoice(provider: .claude)
  }
}

/// What the server runs for a project right after it creates a worktree for it.
public struct WorktreeSetup: Codable, Equatable, Sendable {
  public var setupCommand: String

  public init(setupCommand: String = "") {
    self.setupCommand = setupCommand
  }
}

public struct Project: Decodable, Equatable, Identifiable, Sendable {
  public let projectId: String
  public let cwd: String
  public var worktreeSetup: WorktreeSetup

  public var id: String { projectId }
  public var name: String { URL(filePath: cwd).lastPathComponent }

  public init(projectId: String, cwd: String, worktreeSetup: WorktreeSetup = WorktreeSetup()) {
    self.projectId = projectId
    self.cwd = cwd
    self.worktreeSetup = worktreeSetup
  }
}

public struct ProviderModel: Decodable, Equatable, Identifiable, Sendable {
  public let id: String
  public let name: String
  public var description: String?
  public var resolvedModel: String?
  public var supportedEfforts: [EffortLevel]?

  public init(id: String, name: String, supportedEfforts: [EffortLevel]? = nil) {
    self.id = id
    self.name = name
    self.supportedEfforts = supportedEfforts
  }
}

/// The models a provider has.
public struct ProviderCatalog: Decodable, Equatable, Sendable {
  public let provider: ProviderKind
  public var models: [ProviderModel]
  public var defaultModelId: String?
  /// Why there are none.
  public var error: String?

  public init(provider: ProviderKind, models: [ProviderModel], defaultModelId: String? = nil) {
    self.provider = provider
    self.models = models
    self.defaultModelId = defaultModelId
  }

  /// The levels of a model, or of the default one for nil.
  public func efforts(of model: String?) -> [EffortLevel] {
    guard let id = model ?? defaultModelId ?? models.first?.id else { return [] }
    return match(id)?.supportedEfforts ?? []
  }

  private func match(_ id: String) -> ProviderModel? {
    let resolved = models.filter { $0.resolvedModel == id }
    return models.first { $0.id == id } ?? resolved.first { $0.id != "default" } ?? resolved.first
  }

  /// The name of the model that `model`, the agent's default, stands for now.
  func resolvedName(of model: ProviderModel) -> String? {
    guard model.id == "default", let id = model.resolvedModel else { return nil }
    return models.first { $0.id != "default" && $0.resolvedModel == id }?.name
  }

  /// What a model is called in the end, if it is known.
  func name(of id: String) -> String? {
    match(id).map { resolvedName(of: $0) ?? $0.name }
  }
}
