import Foundation

// The server's settings as they go over the wire (`packages/protocol/src/index.ts`). `test/protocol.test.ts` checks that
// both sides have the same.

public enum ProviderKind: String, Codable, CodingKeyRepresentable, CaseIterable, Sendable {
  case claude, antigravity, grok

  public var label: String {
    switch self {
    case .claude: "Claude"
    case .antigravity: "Antigravity"
    case .grok: "Grok"
    }
  }

  public var effortLevels: [EffortLevel] {
    EffortLevel.allCases.filter { self != .antigravity || $0 != .max }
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

/// The model that does one of the app's own jobs. `model` and `effort` are nil for the provider's defaults.
public struct ModelChoice: Codable, Equatable, Sendable {
  public var provider: ProviderKind
  public var model: String?
  public var effort: EffortLevel?

  /// The server wants the nulls written out.
  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    try container.encode(provider, forKey: .provider)
    try container.encode(model, forKey: .model)
    try container.encode(effort, forKey: .effort)
  }
}

public struct AgentSettings: Decodable, Equatable, Sendable {
  /// The provider's own id for it.
  public var permissionMode = "default"
  public var defaultModel: String?
  public var defaultEffort: EffortLevel?
  /// Those offered in the prompt's model menu; nil for all.
  public var visibleModels: [String]?
}

/// When a worktree whose pull request is merged is removed by itself.
public enum AutoDeleteWorktree: String, Codable, CaseIterable, Sendable {
  case off, onLeave, after24Hours, after7Days

  public func label(in language: AppLanguage) -> String {
    let s = language.strings.settings
    return switch self {
    case .off: s.worktreeAutoDeleteOff
    case .onLeave: s.worktreeAutoDeleteOnLeave
    case .after24Hours: s.worktreeAutoDeleteAfter24Hours
    case .after7Days: s.worktreeAutoDeleteAfter7Days
    }
  }
}

public struct ServerSettings: Decodable, Equatable, Sendable {
  /// Nil for the server's default.
  public var worktreeRoot: String?
  public var autoDeleteWorktree = AutoDeleteWorktree.off
  public var deleteThreadsWithWorktree = false
  public var deleteBranchWithWorktree = true
  public var pullMainWorktree = true
  /// Whether the agents' commits name hiramake as their co-author.
  public var coAuthor = false
  /// Put before the names that worktrees' branches are given.
  public var branchPrefix = "hiramake/"
  /// Names threads, worktrees and their branches. Nil leaves it to the thread's own model.
  public var naming: ModelChoice?
  /// What agents are asked for the git actions, and for titles and branch names.
  public var prompts = Dictionary(uniqueKeysWithValues: Prompt.allCases.map { ($0, PromptSetting()) })
  public var agents: [ProviderKind: AgentSettings] = [
    .claude: AgentSettings(permissionMode: "bypassPermissions"),
    .antigravity: AgentSettings(permissionMode: "--dangerously-skip-permissions"),
    .grok: AgentSettings(permissionMode: "bypassPermissions"),
  ]
  /// The mode of the threads that other apps start, in place of the agent's own.
  public var mcpPermissionMode = McpPermissionMode.auto
  /// Automatically resumes threads and projects paused by a provider usage limit once the limit resets.
  public var autoResumeOnUsageReset = false

  public func agent(_ provider: ProviderKind) -> AgentSettings {
    agents[provider] ?? AgentSettings()
  }

  public func prompt(_ prompt: Prompt) -> PromptSetting {
    prompts[prompt] ?? PromptSetting()
  }
}

/// The shell commands of a repository. An empty one is none.
public struct RepositoryCommands: Codable, Equatable, Sendable {
  /// Run in a worktree right after it is created.
  public var setup = ""
  /// Each run in a worktree when the user starts it.
  public var runs: [RunCommand] = []
  /// Run in a worktree right before it is removed.
  public var teardown = ""
}

/// One of a repository's run commands.
public struct RunCommand: Codable, Equatable, Identifiable, Sendable {
  /// Stays the same when the rest is changed.
  public let runId: String
  /// Empty for one that goes by its command.
  public var name = ""
  public var command = ""

  public var id: String { runId }

  /// A new one, to be typed in.
  public init() { runId = UUID().uuidString.lowercased() }

  init(runId: String, name: String = "", command: String = "") {
    self.runId = runId
    self.name = name
    self.command = command
  }
}

public struct Repository: Decodable, Equatable, Identifiable, Sendable {
  public let repositoryId: String
  public let cwd: String
  /// The one the user gave it; nil while it goes by its folder's.
  var givenName: String?
  public var commands: RepositoryCommands

  private enum CodingKeys: String, CodingKey {
    case repositoryId, cwd, commands
    case givenName = "name"
  }

  public var id: String { repositoryId }
  public var name: String { givenName ?? URL(filePath: cwd).lastPathComponent }
}

public struct ProviderModel: Decodable, Equatable, Identifiable, Sendable {
  public let id: String
  public let name: String
  public var description: String?
  public var resolvedModel: String?
  public var supportedEfforts: [EffortLevel]?
}

/// A permission mode as the provider presents it.
public struct ProviderPermissionMode: Decodable, Equatable, Identifiable, Sendable {
  public let id: String
  public let name: String
  public var description: String?
}

/// The models and the permission modes a provider has.
public struct ProviderCatalog: Decodable, Equatable, Sendable {
  public let provider: ProviderKind
  public var permissionModes: [ProviderPermissionMode]
  public var models: [ProviderModel]
  public var defaultModelId: String?
  /// Why there are none.
  public var error: String?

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
