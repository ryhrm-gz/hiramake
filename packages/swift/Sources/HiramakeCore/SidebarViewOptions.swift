import Foundation

/// How the sidebar groups what lies below the projects.
public enum SidebarGroupBy: String, CaseIterable, Codable, Identifiable, Sendable {
  case repository, status, updated, none

  public var id: Self { self }

  public func label(in language: AppLanguage) -> String {
    let s = language.strings.sidebar
    return switch self {
    case .repository: s.groupRepository
    case .status: s.groupStatus
    case .updated: s.groupUpdated
    case .none: s.groupNone
    }
  }
}

/// How threads are ordered within a group (or when ungrouped).
public enum SidebarThreadSort: String, CaseIterable, Codable, Identifiable, Sendable {
  case updated, status

  public var id: Self { self }

  public func label(in language: AppLanguage) -> String {
    let s = language.strings.sidebar
    return switch self {
    case .updated: s.sortUpdated
    case .status: s.sortStatus
    }
  }
}

/// How repository groups are ordered in repository view.
public enum SidebarGroupSort: String, CaseIterable, Codable, Identifiable, Sendable {
  case added, updated

  public var id: Self { self }

  public func label(in language: AppLanguage) -> String {
    let s = language.strings.sidebar
    return switch self {
    case .added: s.sortAdded
    case .updated: s.sortUpdated
    }
  }
}

/// The coarse status bucket of a thread in the sidebar's flat and status-grouped views.
public enum SidebarThreadStatus: String, CaseIterable, Codable, Hashable, Identifiable, Sendable {
  case needsYou, error, running, unread, waiting, done

  public var id: Self { self }

  fileprivate var order: Int { Self.allCases.firstIndex(of: self)! }

  public func label(in language: AppLanguage) -> String {
    let s = language.strings.sidebar
    return switch self {
    case .needsYou: s.statusNeedsYou
    case .error: s.statusError
    case .running: s.statusRunning
    case .unread: s.statusUnread
    case .waiting: s.statusWaiting
    case .done: s.statusDone
    }
  }
}

/// Optional metadata fields shown on each thread row when not grouped by repository.
public enum SidebarDisplayField: String, CaseIterable, Codable, Hashable, Identifiable, Sendable {
  case updatedAt, repository, pullRequest, branch, project

  public var id: Self { self }

  public static let defaultSet: Set<SidebarDisplayField> = [.updatedAt, .repository, .pullRequest, .branch]

  public func label(in language: AppLanguage) -> String {
    let s = language.strings.sidebar
    return switch self {
    case .updatedAt: s.displayUpdatedAt
    case .repository: s.displayRepository
    case .pullRequest: s.displayPullRequest
    case .branch: s.displayBranch
    case .project: s.displayProject
    }
  }
}

/// Persisted display, grouping, sorting, and filter preferences for the sidebar.
public struct SidebarViewOptions: Codable, Equatable, Sendable {
  public var groupBy: SidebarGroupBy
  public var threadSort: SidebarThreadSort
  public var groupSort: SidebarGroupSort
  public var displayFields: Set<SidebarDisplayField>
  public var filterStatuses: Set<SidebarThreadStatus>
  public var filterRepositories: Set<String>
  public var filterProviders: Set<ProviderKind>
  public var showArchived: Bool

  public init(
    groupBy: SidebarGroupBy = .repository,
    threadSort: SidebarThreadSort = .updated,
    groupSort: SidebarGroupSort = .added,
    displayFields: Set<SidebarDisplayField> = SidebarDisplayField.defaultSet,
    filterStatuses: Set<SidebarThreadStatus> = [],
    filterRepositories: Set<String> = [],
    filterProviders: Set<ProviderKind> = [],
    showArchived: Bool = false
  ) {
    self.groupBy = groupBy
    self.threadSort = threadSort
    self.groupSort = groupSort
    self.displayFields = displayFields
    self.filterStatuses = filterStatuses
    self.filterRepositories = filterRepositories
    self.filterProviders = filterProviders
    self.showArchived = showArchived
  }

  /// Only repository filters that still exist in `repositories`, so removing a repository cannot strand the filter.
  public func effectiveFilterRepositories(in repositories: [SidebarState.Repository]) -> Set<String> {
    filterRepositories.intersection(repositories.map(\.cwd))
  }

  /// Archived threads only appear in thread-level views, not in repository/worktree view.
  public var isArchivedFilterEffective: Bool { showArchived && groupBy != .repository }

  public func hasActiveFilters(in repositories: [SidebarState.Repository]) -> Bool {
    !filterStatuses.isEmpty || !filterProviders.isEmpty || isArchivedFilterEffective
      || !effectiveFilterRepositories(in: repositories).isEmpty
  }

  public mutating func toggle(_ field: SidebarDisplayField) { displayFields.formSymmetricDifference([field]) }

  public mutating func toggle(_ status: SidebarThreadStatus) { filterStatuses.formSymmetricDifference([status]) }

  public mutating func toggleRepository(_ cwd: String) { filterRepositories.formSymmetricDifference([cwd]) }

  public mutating func toggle(_ provider: ProviderKind) { filterProviders.formSymmetricDifference([provider]) }

  public mutating func clearFilters() {
    filterStatuses = []
    filterRepositories = []
    filterProviders = []
    showArchived = false
  }
}

/// One section of threads in the sidebar's grouped or flat thread views.
public struct SidebarThreadSection: Equatable, Identifiable, Sendable {
  public enum Tone: Equatable, Sendable { case normal, attention, error }

  public let id: String
  public let title: String
  public let tone: Tone
  public let threads: [SidebarState.Thread]
}

extension SidebarState.Thread {
  /// First pending approvals, then running, then failed, then project needsYou/review, then unread, then waiting, and last done.
  public var status: SidebarThreadStatus {
    if approvalCount > 0 { return .needsYou }
    if running || projectStatus == .working { return .running }
    if failed { return .error }
    if projectStatus == .needsYou || projectStatus == .review { return .needsYou }
    if unread { return .unread }
    if stopped != nil || projectStatus == .waiting || projectStatus == .proposed { return .waiting }
    return .done
  }

  /// How long ago it was last active, for the right side of a thread row.
  public func activity(at now: Date, in language: AppLanguage) -> String {
    let s = language.strings.time
    let minutes = Int(max(0, now.timeIntervalSince(lastActiveAt)) / 60)
    if minutes < 1 { return s.justNow }
    if minutes < 60 { return s.minutesAgo(count: minutes) }
    let hours = minutes / 60
    if hours < 24 { return s.hoursAgo(count: hours) }
    return s.daysAgo(count: hours / 24)
  }
}

extension SidebarViewOptions {
  /// Threads matching the active filters, ordered by `threadSort`.
  public func filteredThreads(
    from threads: [SidebarState.Thread],
    repositories: [SidebarState.Repository]
  ) -> [SidebarState.Thread] {
    let repoFilter = effectiveFilterRepositories(in: repositories)
    return threads.filter { matches($0, repoFilter: repoFilter) }.sorted { a, b in
      if threadSort == .status, a.status.order != b.status.order {
        return a.status.order < b.status.order
      }
      if a.lastActiveAt != b.lastActiveAt { return a.lastActiveAt > b.lastActiveAt }
      return a.threadId < b.threadId
    }
  }

  private func matches(_ thread: SidebarState.Thread, repoFilter: Set<String>) -> Bool {
    if !showArchived && thread.archived { return false }
    if !filterStatuses.isEmpty && !filterStatuses.contains(thread.status) { return false }
    if !repoFilter.isEmpty && !repoFilter.contains(thread.repositoryCwd) { return false }
    if !filterProviders.isEmpty && !filterProviders.contains(thread.provider) { return false }
    return true
  }

  /// Grouped sections for `.status`, `.updated`, and `.none`.
  public func threadSections(
    from threads: [SidebarState.Thread],
    repositories: [SidebarState.Repository],
    now: Date = .now,
    calendar: Calendar = .current,
    language: AppLanguage
  ) -> [SidebarThreadSection] {
    let list = filteredThreads(from: threads, repositories: repositories)
    guard !list.isEmpty else { return [] }
    let s = language.strings.sidebar
    switch groupBy {
    case .none:
      return [SidebarThreadSection(id: "all", title: s.threads, tone: .normal, threads: list)]
    case .status:
      return SidebarThreadStatus.allCases.compactMap { status in
        let items = list.filter { $0.status == status }
        guard !items.isEmpty else { return nil }
        let tone: SidebarThreadSection.Tone = switch status {
        case .needsYou: .attention
        case .error: .error
        case .running, .unread, .waiting, .done: .normal
        }
        return SidebarThreadSection(
          id: "status:\(status.rawValue)",
          title: status.label(in: language),
          tone: tone,
          threads: items)
      }
    case .updated:
      return updatedSections(list, now: now, calendar: calendar, language: language)
    case .repository:
      return []
    }
  }

  private func updatedSections(
    _ threads: [SidebarState.Thread],
    now: Date,
    calendar: Calendar,
    language: AppLanguage
  ) -> [SidebarThreadSection] {
    let s = language.strings.sidebar
    let today = calendar.startOfDay(for: now)
    let daysBefore = { (days: Int) in calendar.date(byAdding: .day, value: -days, to: today)! }
    let sections = [
      (id: "updated:today", title: s.updatedToday, start: today),
      (id: "updated:yesterday", title: s.updatedYesterday, start: daysBefore(1)),
      (id: "updated:week", title: s.updatedLast7Days, start: daysBefore(7)),
      (id: "updated:older", title: s.updatedOlder, start: .distantPast),
    ]
    let threadsById = Dictionary(grouping: threads) { thread in
      sections.first { thread.lastActiveAt >= $0.start }?.id
    }
    return sections.compactMap { id, title, _ in
      threadsById[id].map { SidebarThreadSection(id: id, title: title, tone: .normal, threads: $0) }
    }
  }

  /// Repositories for `.repository` grouping, respecting active filters and `groupSort`.
  public func filteredRepositories(
    from repositories: [SidebarState.Repository],
    threads: [SidebarState.Thread]
  ) -> [SidebarState.Repository] {
    let repoFilter = effectiveFilterRepositories(in: repositories)
    // Archived threads have no active worktree and must never match the repository's root worktree.
    let active = threads.filter { !$0.archived }
    var result = repositories.filter { repoFilter.isEmpty || repoFilter.contains($0.cwd) }
    if !filterStatuses.isEmpty || !filterProviders.isEmpty {
      let matching = Set(active.filter { matches($0, repoFilter: repoFilter) }.map(\.worktreePath))
      result = result.compactMap { repository in
        var shown = repository
        shown.worktrees.removeAll { !matching.contains($0.path) }
        return shown.worktrees.isEmpty ? nil : shown
      }
    }
    guard groupSort == .updated else { return result }
    let latest = Dictionary(active.map { ($0.repositoryCwd, $0.lastActiveAt) }, uniquingKeysWith: max)
    return result.sorted { a, b in
      let (atA, atB) = (latest[a.cwd] ?? .distantPast, latest[b.cwd] ?? .distantPast)
      return atA == atB ? a.name.localizedStandardCompare(b.name) == .orderedAscending : atA > atB
    }
  }
}
