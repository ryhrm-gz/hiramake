import Foundation
import Observation

// What `/providers/:provider/usage` answers (`packages/protocol/src/index.ts`). `test/protocol.test.ts` checks that both
// sides have the same.

/// How much is used of what the user's plan with an agent allows in a span of time.
public struct UsageWindow: Decodable, Equatable, Sendable {
  public enum Kind: String, Decodable, CaseIterable, Sendable {
    case fiveHour, weekly

    public func label(in language: AppLanguage) -> String {
      let s = language.strings.usage
      return switch self {
      case .fiveHour: s.fiveHour
      case .weekly: s.weekly
      }
    }
  }

  /// How soon the user has to think of it.
  public enum Level: Sendable { case normal, high, critical }

  public let kind: Kind
  /// The models it is for, where they have limits of their own.
  public let models: String?
  public let usedPercent: Int
  /// Nil while nothing is used.
  public let resetsAt: Date?

  init(kind: Kind, models: String? = nil, usedPercent: Int, resetsAt: Date? = nil) {
    self.kind = kind
    self.models = models
    self.usedPercent = usedPercent
    self.resetsAt = resetsAt
  }

  private enum CodingKeys: CodingKey { case kind, models, usedPercent, resetsAt }

  public init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    kind = try container.decode(Kind.self, forKey: .kind)
    models = try container.decodeIfPresent(String.self, forKey: .models)
    usedPercent = try container.decode(Int.self, forKey: .usedPercent)
    resetsAt = try container.decodeIfPresent(String.self, forKey: .resetsAt)
      .map { try Date($0, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) }
  }

  public var level: Level {
    switch usedPercent {
    case 90...: .critical
    case 75...: .high
    default: .normal
    }
  }

  /// In how long it starts over, in its two largest units at most. Nil while that is not known. `isShort` leaves out that
  /// this is what it tells, where there is no room for it.
  public func resetText(now: Date = .now, isShort: Bool = false, in language: AppLanguage) -> String? {
    let s = language.strings.usage
    guard let resetsAt else { return usedPercent == 0 ? s.unused : nil }
    // Rounded up, so that the last minute is still told as one.
    let minutes = Int((resetsAt.timeIntervalSince(now) / 60).rounded(.up))
    guard minutes > 0 else { return isShort ? s.resetsSoonShort : s.resetsSoon }
    let (days, hours, remMinutes) = (minutes / (24 * 60), minutes / 60 % 24, minutes % 60)
    let duration: String
    if days > 0 {
      duration = hours > 0 ? s.daysHours(days: "\(days)", hours: "\(hours)") : s.daysOnly(days: "\(days)")
    } else if hours > 0 {
      duration =
        remMinutes > 0 ? s.hoursMinutes(hours: "\(hours)", minutes: "\(remMinutes)") : s.hoursOnly(hours: "\(hours)")
    } else {
      duration = s.minutesOnly(minutes: "\(remMinutes)")
    }
    return isShort ? s.resetsInShort(duration: duration) : s.resetsIn(duration: duration)
  }
}

/// Where a thread is to stop before a window is used up, as the page tells it with the composer
/// (`packages/protocol/src/index.ts`).
public struct UsageStopLine: Decodable, Equatable, Sendable {
  public let window: UsageWindow.Kind
  /// The percentage that is left there.
  public let remaining: Int

  init(window: UsageWindow.Kind, remaining: Int) {
    self.window = window
    self.remaining = remaining
  }
}

public struct ProviderUsage: Decodable, Equatable, Sendable {
  public let windows: [UsageWindow]
  /// Why it could not be read just now. `windows` are then those that were read last.
  public let error: String?

  init(windows: [UsageWindow], error: String? = nil) {
    self.windows = windows
    self.error = error
  }

  /// Whether there is anything to say: an agent that is not installed, or has no such limits, has none.
  public var isEmpty: Bool { windows.isEmpty && error == nil }

  /// The one of each kind that has the least left, which is where the user has to stop first.
  public var tightest: [UsageWindow] {
    UsageWindow.Kind.allCases.compactMap { kind in
      windows.filter { $0.kind == kind }.max { $0.usedPercent < $1.usedPercent }
    }
  }

  /// The windows that are for the same models, in the order the agent names them, the shorter span first.
  public var groups: [[UsageWindow]] {
    var names: [String?] = []
    for window in windows where !names.contains(window.models) { names.append(window.models) }
    return names.map { name in
      UsageWindow.Kind.allCases.flatMap { kind in windows.filter { $0.models == name && $0.kind == kind } }
    }
  }
}

extension ProviderKind {
  /// The spans that its plans have limits for, as far as it tells: Grok only knows of the week.
  public var usageWindows: [UsageWindow.Kind] { self == .grok ? [.weekly] : UsageWindow.Kind.allCases }
}

/// The server but in tests.
public protocol UsageSource: Sendable {
  func usage(of provider: ProviderKind) async throws -> ProviderUsage
}

/// What is used of the user's plans, for the line below the composer and the list of all agents. The server decides when to
/// ask the agents anew, so it can be asked whenever something may have changed.
@MainActor
@Observable
public final class UsageStore {
  public private(set) var usage: [ProviderKind: ProviderUsage] = [:]
  /// Whether there is a server to ask.
  public private(set) var isConnected = false
  /// The agents that are asked while that takes longer than a moment.
  public private(set) var waiting: Set<ProviderKind> = []
  /// Those of them of which nothing is known yet. They may turn out to have no limits.
  public var loading: Set<ProviderKind> { waiting.filter { usage[$0] == nil } }
  /// Whether any agent is asked now, also for only a moment.
  public var isAsking: Bool { !reads.isEmpty }

  /// What the server already has comes sooner than this, and would only flicker.
  @ObservationIgnored private let moment: Duration
  @ObservationIgnored private var source: (any UsageSource)?
  @ObservationIgnored private var shown: Set<ProviderKind> = []
  private(set) var reads: [ProviderKind: Task<Void, Never>] = [:]

  public init() { moment = .milliseconds(300) }

  init(moment: Duration) { self.moment = moment }

  /// Nil while no server runs.
  public func connect(to source: (any UsageSource)?, refresh shouldRefresh: Bool = true) {
    for read in reads.values { read.cancel() }
    reads = [:]
    waiting = []
    self.source = source
    isConnected = source != nil
    if source == nil { usage = [:] } else if shouldRefresh { refresh() }
  }

  /// The agents whose usage the composers show now. Only those are asked again and again, so that unused agents don't start
  /// a process each time.
  public func show(_ providers: Set<ProviderKind>, refresh shouldRefresh: Bool = true) {
    guard providers != shown else { return }
    shown = providers
    if shouldRefresh { refresh() }
  }

  /// Asks for the shown agents' usage, unless a read for one is already on its way.
  public func refresh() { ask(shown) }

  /// Asks once for the usage of these agents, as when the user opens the list of all.
  public func ask(_ providers: some Sequence<ProviderKind>) {
    guard let source else { return }
    for provider in providers where reads[provider] == nil { read(provider, from: source) }
  }

  private func read(_ provider: ProviderKind, from source: any UsageSource) {
    reads[provider] = Task {
      // Ends with the read, also when that is cancelled.
      async let _ = tellWaiting(for: provider)
      let answer = try? await source.usage(of: provider)
      // Of a server that is gone.
      if Task.isCancelled { return }
      reads[provider] = nil
      waiting.remove(provider)
      // What was last known stays while the server can't be asked, as while it starts anew in development.
      if let answer, usage[provider] != answer { usage[provider] = answer }
    }
  }

  private func tellWaiting(for provider: ProviderKind) async {
    try? await Task.sleep(for: moment)
    if !Task.isCancelled { waiting.insert(provider) }
  }

  /// Until the reads on their way are done.
  func settle() async {
    for read in reads.values { await read.value }
  }
}
