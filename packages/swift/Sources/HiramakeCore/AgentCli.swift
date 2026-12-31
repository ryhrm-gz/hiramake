/// The command of an agent, which the user installed.
public struct AgentCli: Decodable, Equatable, Sendable {
  public let provider: ProviderKind
  /// Nil if it is not installed, or does not tell.
  public var version: String?
  /// Newer version available to update to, or nil if up to date or unknown.
  public var availableUpdate: String?
  /// Why there is no version.
  public var error: String?

  public init(provider: ProviderKind, version: String? = nil, availableUpdate: String? = nil, error: String? = nil) {
    self.provider = provider
    self.version = version
    self.availableUpdate = availableUpdate
    self.error = error
  }

  public var hasUpdate: Bool { version != nil && availableUpdate != nil }
}

/// How the update of an agent's command went. It finds the newest version itself.
public struct AgentCliUpdate: Decodable, Equatable, Sendable {
  /// The version before.
  public var from: String?
  public let cli: AgentCli
  /// The last lines of what the command said.
  public let output: String

  public init(from: String? = nil, cli: AgentCli, output: String = "") {
    self.from = from
    self.cli = cli
    self.output = output
  }

  public var isNewVersion: Bool { cli.version != nil && cli.version != from }

  /// What came of it, for the user.
  public func summary(in language: AppLanguage) -> String {
    let s = language.strings.agentCli
    if isNewVersion, let from { return s.updatedFrom(from: from) }
    if isNewVersion { return s.updated }
    return output.isEmpty ? s.unchanged : output
  }
}

/// Where the update of an agent's command is.
public enum AgentCliUpdateState: Equatable, Sendable {
  case running
  case done(AgentCliUpdate)
  case failed(String)
}
