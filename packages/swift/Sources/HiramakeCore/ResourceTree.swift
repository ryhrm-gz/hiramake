import Foundation

/// A worktree, a tab in it, or a process, with what is below it.
struct ResourceNode: Equatable, Sendable {
  enum Kind: Equatable, Sendable {
    case worktree, terminal, processes, app, process
    case thread(ProviderKind)
  }

  let key: String
  let kind: Kind
  let label: String
  /// What tells it from others of the same name, or how it is.
  var detail = ""
  /// Its own, or of all below it if it is no process. Nil if the system tells none.
  let usage: ResourceUsage?
  var children: [ResourceNode] = []
  /// Nil for what can't be ended, as hiramake itself.
  var target: ResourceTarget?
  /// How the agent of a thread is.
  var agent: Resources.Thread.Status?

  var isFoldable: Bool { kind != .process }
  /// The tabs are, not what runs in them.
  var isOpenAtFirst: Bool { kind == .worktree }
}

extension Resources {
  var total: ResourceUsage { processes.compactMap(\.usage).reduce(.none, +) }

  /// The worktrees that have processes, with their tabs, and last what hiramake itself runs.
  func tree(in language: AppLanguage = .fallback) -> [ResourceNode] {
    let s = language.strings.resources
    let threadsById = Dictionary(threads.map { ($0.threadId, $0) }, uniquingKeysWith: { $1 })
    let listed = Set(worktrees.map(\.path))
    /// Nil for hiramake's own, and "" for one of a worktree that is not listed.
    func path(of process: Process) -> String? {
      let path: String? =
        switch process.owner {
        case .app: nil
        case .thread(let id): threadsById[id]?.path
        case .terminal(_, let cwd, _): cwd
        case .worktree(let path): path
        }
      if case .app = process.owner { return nil }
      return path.flatMap { listed.contains($0) ? $0 : nil } ?? ""
    }
    let byPath = Dictionary(grouping: processes, by: path)

    func worktree(_ path: String, _ label: String, _ detail: String) -> ResourceNode? {
      byPath[path].map { own in
        ResourceNode(
          key: "worktree:\(path)", kind: .worktree, label: label, detail: detail, usage: own.usage,
          children: tabs(of: own, in: path, language: language))
      }
    }
    let others = worktree("", s.otherWorktrees, "")
    let app = byPath[nil].map { own in
      ResourceNode(
        key: ResourceNode.appKey, kind: .app, label: s.appSelf, detail: s.appSelfDetail, usage: own.usage,
        children: own.nodes(in: language) { _ in false })
    }
    return worktrees.compactMap { worktree($0.path, $0.label, $0.repository) } + [others, app].compactMap(\.self)
  }

  /// The threads, the newest first, then the terminals, then what is no tab's.
  private func tabs(of all: [Process], in path: String, language: AppLanguage) -> [ResourceNode] {
    var byThread: [String: [Process]] = [:]
    var byTerminal: [String: [Process]] = [:]
    var rest: [Process] = []
    for process in all {
      switch process.owner {
      case .thread(let id): byThread[id, default: []].append(process)
      case .terminal(let id, _, _): byTerminal[id, default: []].append(process)
      case .worktree, .app: rest.append(process)
      }
    }
    return threads.compactMap { thread in byThread[thread.threadId].map { threadNode(thread, $0, language: language) } }
      + byTerminal.sorted { $0.key.localizedStandardCompare($1.key) == .orderedAscending }
        .map { terminalNode($0.key, $0.value, language: language) }
      + (rest.isEmpty
        ? []
        : [
          ResourceNode(
            key: "other:\(path)", kind: .processes, label: language.strings.resources.otherProcesses, usage: rest.usage,
            children: rest.nodes(in: language) { _ in true }, target: rest.target)
        ])
  }

  private func threadNode(_ thread: Thread, _ own: [Process], language: AppLanguage) -> ResourceNode {
    let s = language.strings.resources
    let detail =
      switch thread.status {
      case .running: s.agentRunning
      case .idle: s.agentIdle
      case .stopped: s.agentStopped
      }
    return ResourceNode(
      key: "thread:\(thread.threadId)", kind: .thread(thread.provider), label: thread.title, detail: detail,
      usage: own.usage,
      // The agent ends with its thread. What was left behind has no parent any more.
      children: own.nodes(in: language) { thread.status == .stopped || $0.parentPid == nil },
      target: .thread(thread.threadId),
      agent: thread.status)
  }

  private func terminalNode(_ id: String, _ own: [Process], language: AppLanguage) -> ResourceNode {
    var run: String?
    if case .terminal(_, _, let name) = own[0].owner { run = name }
    let pids = Set(own.map(\.pid))
    let shells = Set(own.filter { !pids.contains($0.parentPid ?? 0) }.map(\.pid))
    // Which one it is among the tabs is only known to the page, so it goes by what runs in it.
    let command = own.last { shells.contains($0.parentPid ?? 0) }
    return ResourceNode(
      key: "terminal:\(id)", kind: .terminal, label: run ?? language.strings.common.toolTerminal,
      detail: command.map { "\($0.name) \($0.args)".trimmingCharacters(in: .whitespaces) } ?? "", usage: own.usage,
      children: own.nodes(in: language) { _ in false }, target: .terminal(id))
  }
}

extension ResourceNode {
  static let appKey = "app"
}

extension [Resources.Process] {
  /// Of all of them, or nil if the system tells it of none.
  fileprivate var usage: ResourceUsage? {
    let known = compactMap(\.usage)
    return known.isEmpty ? nil : known.reduce(.none, +)
  }

  fileprivate var target: ResourceTarget? {
    let processes = compactMap { process in process.startedAt.map { ResourceTarget.Process(pid: process.pid, startedAt: $0) } }
    return processes.isEmpty ? nil : .processes(processes)
  }

  /// Each under the one that started it if that is among them. `canEnd` is for those that are under none: what runs
  /// below can be ended unless it is hiramake's.
  fileprivate func nodes(in language: AppLanguage, canEnd: (Resources.Process) -> Bool) -> [ResourceNode] {
    let pids = Set(map(\.pid))
    let byParent = Dictionary(grouping: self) { $0.parentPid.flatMap { pids.contains($0) ? $0 : nil } }
    func node(_ process: Resources.Process, canEnd: Bool) -> ResourceNode {
      let label = process.label(in: language)
      return ResourceNode(
        key: "process:\(process.pid):\(process.startedAt ?? "")", kind: .process, label: label,
        detail: label == process.name ? process.args : process.name, usage: process.usage,
        children: (byParent[process.pid] ?? []).map { node($0, canEnd: !$0.isOfApp) },
        target: canEnd ? [process].target : nil)
    }
    return (byParent[nil] ?? []).map { node($0, canEnd: canEnd($0)) }
  }
}

extension Resources.Process {
  fileprivate var isOfApp: Bool { if case .app = owner { true } else { false } }

  fileprivate func label(in language: AppLanguage) -> String {
    let s = language.strings.resources
    return switch owner {
    case .app(.window): s.appWindow
    case .app(.server): s.appServer
    // What WebKit runs for the page, in processes of its own.
    case .app(.helper):
      switch name {
      case "com.apple.WebKit.WebContent": s.webContent
      case "com.apple.WebKit.GPU": s.gpuProcess
      case "com.apple.WebKit.Networking": s.networking
      default: name
      }
    default: name
    }
  }
}
