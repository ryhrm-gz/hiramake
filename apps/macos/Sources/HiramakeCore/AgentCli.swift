/// The command of an agent, which the user installed.
public struct AgentCli: Decodable, Equatable, Sendable {
  public let provider: ProviderKind
  /// Nil if it is not installed, or does not tell.
  public var version: String?
  /// Why there is no version.
  public var error: String?
}

/// How the update of an agent's command went. It finds the newest version itself.
public struct AgentCliUpdate: Decodable, Equatable, Sendable {
  /// The version before.
  public var from: String?
  public let cli: AgentCli
  /// The last lines of what the command said.
  public let output: String

  public var isNewVersion: Bool { cli.version != nil && cli.version != from }

  /// What came of it, for the user.
  public var summary: String {
    if isNewVersion, let from { return "\(from) から更新しました。" }
    if isNewVersion { return "更新しました。" }
    return output.isEmpty ? "バージョンは変わりませんでした。" : output
  }
}

/// Where the update of an agent's command is.
public enum AgentCliUpdateState: Equatable, Sendable {
  case running
  case done(AgentCliUpdate)
  case failed(String)
}
