import Foundation

// What `/host/resources` answers and takes (`packages/protocol/src/index.ts`). `test/protocol.test.ts` checks that both
// sides have the same.

public struct ResourceUsage: Decodable, Equatable, Sendable {
  /// Of one core, so that it can be over 100.
  public var cpuPercent: Double
  /// What the Activity Monitor calls memory.
  public var memoryBytes: Double

  static let none = ResourceUsage(cpuPercent: 0, memoryBytes: 0)

  static func + (a: Self, b: Self) -> Self {
    Self(cpuPercent: a.cpuPercent + b.cpuPercent, memoryBytes: a.memoryBytes + b.memoryBytes)
  }
}

public enum ResourceMetric: CaseIterable, Sendable {
  case cpu, memory

  public func label(in language: AppLanguage) -> String {
    switch self {
    case .cpu: "CPU"
    case .memory: language.strings.resources.memory
    }
  }

  public func value(of usage: ResourceUsage) -> Double {
    switch self {
    case .cpu: usage.cpuPercent
    case .memory: usage.memoryBytes
    }
  }

  /// As the Activity Monitor tells it, but without a fraction that nobody reads.
  public func text(_ value: Double) -> String {
    switch self {
    case .cpu: value < 99.95 ? String(format: "%.1f%%", value) : String(format: "%.0f%%", value)
    case .memory:
      if value >= 1000 * Self.megabyte {
        String(format: "%.2f GB", value / Self.gigabyte)
      } else {
        String(format: value < 10 * Self.megabyte ? "%.1f MB" : "%.0f MB", value / Self.megabyte)
      }
    }
  }

  /// The end of a scale that has room for `value`, of which the half is a round number too.
  public func scaleEnd(for value: Double) -> Double {
    let unit = self == .cpu ? 1 : Self.gigabyte
    let steps: [Double] = self == .cpu ? [20, 50, 100, 200, 400, 600, 800, 1000] : [1, 2, 4, 6, 8, 12, 16, 24, 32, 48, 64]
    let wanted = value / unit
    let last = steps[steps.count - 1]
    return (steps.first { $0 >= wanted } ?? (wanted / last).rounded(.up) * last) * unit
  }

  /// What a scale has at `value`.
  public func scaleText(_ value: Double) -> String {
    switch self {
    case .cpu: value == 0 ? "0" : String(format: "%.0f%%", value)
    case .memory: value == 0 ? "0" : String(format: "%g GB", value / Self.gigabyte)
    }
  }

  private static let megabyte: Double = 1024 * 1024
  private static let gigabyte: Double = 1024 * 1024 * 1024
}

/// What hiramake and all that runs in it use, by process.
public struct Resources: Decodable, Equatable, Sendable {
  public struct Worktree: Decodable, Equatable, Sendable {
    let path: String
    let label: String
    let repository: String
  }

  public struct Thread: Decodable, Equatable, Sendable {
    enum Status: String, Decodable, Sendable { case running, idle, stopped }

    let threadId: String
    let title: String
    let provider: ProviderKind
    /// Nil once its worktree was removed.
    let path: String?
    let status: Status
  }

  /// What a process works for.
  enum Owner: Decodable, Hashable, Sendable {
    enum Part: String, Decodable, Sendable { case window, server, helper }

    case thread(String)
    /// `run` is the name of the run command in it.
    case terminal(id: String, cwd: String, run: String?)
    case worktree(path: String)
    case app(Part)

    private enum CodingKeys: String, CodingKey { case tag = "_tag", threadId, terminalId, cwd, run, path, part }

    init(from decoder: any Decoder) throws {
      let container = try decoder.container(keyedBy: CodingKeys.self)
      switch try container.decode(String.self, forKey: .tag) {
      case "Thread": self = .thread(try container.decode(String.self, forKey: .threadId))
      case "Terminal":
        self = .terminal(
          id: try container.decode(String.self, forKey: .terminalId),
          cwd: try container.decode(String.self, forKey: .cwd),
          run: try container.decodeIfPresent(String.self, forKey: .run))
      case "Worktree": self = .worktree(path: try container.decode(String.self, forKey: .path))
      case "App": self = .app(try container.decode(Part.self, forKey: .part))
      case let tag:
        throw DecodingError.dataCorruptedError(forKey: .tag, in: container, debugDescription: "Unknown owner \(tag)")
      }
    }
  }

  public struct Process: Decodable, Equatable, Sendable {
    let pid: Int
    /// The process that started it, if that is one of these too.
    let parentPid: Int?
    let startedAt: String?
    let name: String
    let args: String
    let owner: Owner
    /// Nil where the system does not tell, as for a process of another user.
    let usage: ResourceUsage?
  }

  let worktrees: [Worktree]
  let threads: [Thread]
  let processes: [Process]
}

/// What to end: a tab with all that it has started, or processes with all that they have.
public enum ResourceTarget: Encodable, Hashable, Sendable {
  public struct Process: Codable, Hashable, Sendable {
    let pid: Int
    let startedAt: String
  }

  case thread(String)
  case terminal(String)
  case processes([Process])

  private enum CodingKeys: String, CodingKey { case tag = "_tag", threadId, terminalId, processes }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    switch self {
    case .thread(let id):
      try container.encode("Thread", forKey: .tag)
      try container.encode(id, forKey: .threadId)
    case .terminal(let id):
      try container.encode("Terminal", forKey: .tag)
      try container.encode(id, forKey: .terminalId)
    case .processes(let processes):
      try container.encode("Processes", forKey: .tag)
      try container.encode(processes, forKey: .processes)
    }
  }
}
