import Foundation
import Observation

/// The server but in tests.
public protocol ResourceSource: Sendable {
  func resources() async throws -> Resources
  /// Answers once it is gone.
  func stop(_ target: ResourceTarget) async throws
}

/// A line of the list in the resources window.
public struct ResourceRow: Equatable, Identifiable, Sendable {
  let node: ResourceNode
  public let depth: Int
  /// Nil if it can't be folded.
  public let isOpen: Bool?

  public var id: String { node.key }
  public var label: String { node.label }
  public var detail: String { node.detail }
  public var usage: ResourceUsage? { node.usage }
  public var canStop: Bool { node.target != nil }
  public var isApp: Bool { node.kind == .app }
  public var isWorktree: Bool { node.kind == .worktree }
  public var isTerminal: Bool { node.kind == .terminal }
  public var isProcesses: Bool { node.kind == .processes }
  public var provider: ProviderKind? { if case .thread(let provider) = node.kind { provider } else { nil } }

  /// What to ask before it is ended.
  public func stopQuestion(in language: AppLanguage = .fallback) -> (title: String, message: String) {
    let s = language.strings.resources
    return switch (node.kind, node.agent) {
    case (_, .running):
      (s.confirmStopAgentTitle(label: label), s.confirmStopAgentRunningBody)
    case (_, .idle):
      (s.confirmStopAgentTitle(label: label), s.confirmStopAgentBody)
    case (.terminal, _):
      (s.confirmStopTerminalTitle(label: label), s.confirmStopTerminalBody)
    default:
      (s.confirmTerminateTitle(label: label), s.confirmTerminateBody)
    }
  }
}

/// What was used at a time, by the keys of the rows.
public struct ResourceReading: Equatable, Identifiable, Sendable {
  public let at: Date
  public let total: ResourceUsage
  let usage: [String: ResourceUsage]

  public var id: Date { at }
  /// Nothing by what did not run then.
  public func usage(of key: String) -> ResourceUsage { usage[key] ?? .none }
}

/// What the resources window shows. It asks the server only while that is open, so what it knows starts there.
@MainActor
@Observable
public final class ResourceStore {
  /// How far back the readings go.
  public nonisolated static let span: TimeInterval = 5 * 60
  private nonisolated static let interval = Duration.seconds(2)

  /// Nil until the server has told, and while none runs.
  public private(set) var latest: ResourceReading?
  /// Since the window was opened, the oldest first.
  public private(set) var readings: [ResourceReading] = []
  /// Why nothing could be read. What was read last stays, as while the server starts anew in development.
  public private(set) var loadError: String?
  /// Why the last one was not ended, until it has been shown.
  public var stopError: String?
  public private(set) var sort = ResourceMetric.cpu
  /// The key and the name of the row whose use is drawn along with the total.
  public private(set) var selected: (key: String, label: String)?
  /// While the pointer is on the rows none changes its place, or a press would hit another than the user meant.
  public var holdsOrder = false { didSet { if !holdsOrder { rank() } } }
  /// The rows that are being ended, by their keys.
  public private(set) var stopping: Set<String> = []
  public var language: AppLanguage = .fallback {
    didSet {
      guard language != oldValue, let lastResources else { return }
      tree = lastResources.tree(in: language)
      if let key = selected?.key, let node = tree.flatMap(\.all).first(where: { $0.key == key }) {
        selected = (key, node.label)
      }
    }
  }

  private var tree: [ResourceNode] = []
  @ObservationIgnored private var lastResources: Resources?
  /// The rows that are the other way around than at first.
  private var toggled: Set<String> = []
  /// The place of each row among all.
  private var ranks: [String: Int] = [:]
  @ObservationIgnored private var source: (any ResourceSource)?
  @ObservationIgnored private var reading: Task<Void, Never>?
  @ObservationIgnored private var isOpen = false

  public init() {}

  /// Nil while no server runs.
  public func connect(to source: (any ResourceSource)?) {
    self.source = source
    clear()
    if isOpen { follow() }
  }

  /// The window is there from now on.
  public func open() {
    guard !isOpen else { return }
    isOpen = true
    follow()
  }

  /// Nothing is read any more, and what was is dropped: the next time there would be a gap.
  public func close() {
    isOpen = false
    clear()
  }

  private func clear() {
    reading?.cancel()
    reading = nil
    latest = nil
    readings = []
    tree = []
    lastResources = nil
    ranks = [:]
    loadError = nil
    selected = nil
    stopping = []
    holdsOrder = false
  }

  private func follow() {
    guard source != nil else { return }
    reading = Task { [weak self] in
      while !Task.isCancelled {
        await self?.read()
        try? await Task.sleep(for: Self.interval)
      }
    }
  }

  func read(now: @Sendable () -> Date = { .now }) async {
    guard let source else { return }
    do {
      let resources = try await source.resources()
      if Task.isCancelled { return }
      take(resources, at: now())
    } catch {
      if !Task.isCancelled { loadError = error.localizedDescription }
    }
  }

  private func take(_ resources: Resources, at now: Date) {
    lastResources = resources
    tree = resources.tree(in: language)
    loadError = nil
    let nodes = tree.flatMap(\.all)
    let reading = ResourceReading(
      at: now, total: resources.total,
      usage: Dictionary(nodes.compactMap { node in node.usage.map { (node.key, $0) } }, uniquingKeysWith: { $1 }))
    latest = reading
    // One from before the start is kept, for the line to begin at the edge.
    let start = now.addingTimeInterval(-Self.span)
    let firstInside = readings.firstIndex { $0.at >= start } ?? readings.count
    readings = readings.dropFirst(max(0, firstInside - 1)) + [reading]
    if let key = selected?.key {
      if let node = nodes.first(where: { $0.key == key }) {
        selected = (key, node.label)
      } else if !readings.contains(where: { $0.usage[key] != nil }) {
        selected = nil
      }
    }
    if !holdsOrder { rank() }
  }

  public func sort(by metric: ResourceMetric) {
    sort = metric
    rank()
  }

  /// Selects the row, and folds or unfolds it if it can be.
  public func press(_ row: ResourceRow) {
    selected = (row.id, row.label)
    if row.isOpen != nil { toggled.formSymmetricDifference([row.id]) }
  }

  public func stop(_ row: ResourceRow) async {
    guard let source, let target = row.node.target, !stopping.contains(row.id) else { return }
    stopping.insert(row.id)
    do { try await source.stop(target) } catch { stopError = error.localizedDescription }
    await read()
    stopping.remove(row.id)
  }

  /// From the top, without those in a folded one.
  public var rows: [ResourceRow] {
    func rows(_ nodes: [ResourceNode], _ depth: Int) -> [ResourceRow] {
      // One that is new comes last until all get their places again.
      nodes.enumerated()
        .sorted { (ranks[$0.element.key] ?? .max, $0.offset) < (ranks[$1.element.key] ?? .max, $1.offset) }
        .flatMap { _, node in
          let isOpen = node.isFoldable ? node.isOpenAtFirst != toggled.contains(node.key) : nil
          return [ResourceRow(node: node, depth: depth, isOpen: isOpen)]
            + (isOpen == false ? [] : rows(node.children, depth + 1))
        }
    }
    return rows(tree, 0)
  }

  /// What uses the most of any row but the total, for the bars.
  public func most(_ metric: ResourceMetric) -> Double {
    tree.compactMap(\.usage).map(metric.value).max() ?? 0
  }

  /// Gives each row its place by what it uses, the most first, with hiramake itself at the end.
  private func rank() {
    func flattened(_ nodes: [ResourceNode]) -> [String] {
      nodes.enumerated()
        .sorted { (order($0.element), $0.offset) < (order($1.element), $1.offset) }
        .flatMap { [$0.element.key] + flattened($0.element.children) }
    }
    func order(_ node: ResourceNode) -> Double {
      if node.kind == .app { return .infinity }
      return node.usage.map { -sort.value(of: $0) } ?? 1
    }
    ranks = Dictionary(uniqueKeysWithValues: flattened(tree).enumerated().map { ($1, $0) })
  }
}

extension ResourceNode {
  /// With all that is below it.
  fileprivate var all: [ResourceNode] { [self] + children.flatMap(\.all) }
}
