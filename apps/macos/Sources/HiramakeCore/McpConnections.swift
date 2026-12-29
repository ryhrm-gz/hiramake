import Foundation

/// Another app on this Mac, whose agents can use hiramake over MCP.
public struct McpConnection: Decodable, Equatable, Identifiable, Sendable {
  /// The server's name for it.
  public let app: String
  public let name: String
  /// The app's own settings have hiramake.
  public var connected: Bool
  /// When an agent in it last called hiramake, as the server writes a time.
  public var lastUsedAt: String?

  public var id: String { app }

  /// Whether it is connected, and when it was last used.
  public func status(at now: Date, in language: AppLanguage) -> String {
    let s = language.strings.settings
    guard connected else { return s.mcpNotConnected }
    guard let lastUsedAt, let date = try? Date(lastUsedAt, strategy: Self.timeFormat) else { return s.mcpConnectedUnused }
    let minutes = Int(now.timeIntervalSince(date) / 60)
    return minutes < 1 ? s.mcpConnectedJustUsed : s.mcpConnectedUsed(time: Self.age(minutes, in: language))
  }

  private static let timeFormat = Date.ISO8601FormatStyle(includingFractionalSeconds: true)

  private static func age(_ minutes: Int, in language: AppLanguage) -> String {
    let s = language.strings.time
    return switch minutes {
    case ..<60: s.minutesAgo(count: minutes)
    case ..<(24 * 60): s.hoursAgo(count: minutes / 60)
    default: s.daysAgo(count: minutes / (24 * 60))
    }
  }
}

/// The apps on this Mac that hiramake can add itself to, and what any other is to run.
public struct McpConnections: Decodable, Equatable, Sendable {
  public var apps: [McpConnection]
  public let command: String
}

/// How much a thread that another app starts may do without asking.
public enum McpPermissionMode: String, Codable, CaseIterable, Sendable {
  case auto, acceptEdits, bypassPermissions

  public func label(in language: AppLanguage) -> String {
    let s = language.strings.settings
    return switch self {
    case .auto: s.mcpModeAuto
    case .acceptEdits: s.mcpModeAcceptEdits
    case .bypassPermissions: s.mcpModeBypass
    }
  }

  public func description(in language: AppLanguage) -> String {
    let s = language.strings.settings
    return switch self {
    case .auto: s.mcpModeAutoDescription
    case .acceptEdits: s.mcpModeAcceptEditsDescription
    case .bypassPermissions: s.mcpModeBypassDescription
    }
  }
}
