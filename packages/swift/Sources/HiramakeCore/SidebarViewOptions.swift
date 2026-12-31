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
  case needsYou, running, unread, review, paused, idle

  public var id: Self { self }

  public var order: Int {
    switch self {
    case .needsYou: 0
    case .running: 1
    case .unread: 2
    case .review: 3
    case .paused: 4
    case .idle: 5
    }
  }

  public func label(in language: AppLanguage) -> String {
    let s = language.strings.sidebar
    return switch self {
    case .needsYou: s.statusNeedsYou
    case .running: s.statusRunning
    case .unread: s.statusUnread
    case .review: s.statusReview
    case .paused: s.statusPaused
    case .idle: s.statusIdle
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
    guard !filterRepositories.isEmpty else { return [] }
    let existing = Set(repositories.map(\.cwd))
    return filterRepositories.intersection(existing)
  }

  /// Archived threads only appear in thread-level views, not in repository/worktree view.
  public var isArchivedFilterEffective: Bool { showArchived && groupBy != .repository }

  public func activeFilterCount(in repositories: [SidebarState.Repository]) -> Int {
    filterStatuses.count
      + effectiveFilterRepositories(in: repositories).count
      + filterProviders.count
      + (isArchivedFilterEffective ? 1 : 0)
  }

  public func hasActiveFilters(in repositories: [SidebarState.Repository]) -> Bool {
    activeFilterCount(in: repositories) > 0
  }

  public mutating func toggle(_ field: SidebarDisplayField) {
    if displayFields.contains(field) { displayFields.remove(field) } else { displayFields.insert(field) }
  }

  public mutating func toggle(_ status: SidebarThreadStatus) {
    if filterStatuses.contains(status) { filterStatuses.remove(status) } else { filterStatuses.insert(status) }
  }

  public mutating func toggleRepository(_ cwd: String) {
    if filterRepositories.contains(cwd) { filterRepositories.remove(cwd) } else { filterRepositories.insert(cwd) }
  }

  public mutating func toggle(_ provider: ProviderKind) {
    if filterProviders.contains(provider) { filterProviders.remove(provider) } else { filterProviders.insert(provider) }
  }

  public mutating func clearFilters() {
    filterStatuses = []
    filterRepositories = []
    filterProviders = []
    showArchived = false
  }
}

/// One section of threads in the sidebar's grouped or flat thread views.
public struct SidebarThreadSection: Equatable, Identifiable, Sendable {
  public let id: String
  public let title: String
  public let isAttention: Bool
  public let threads: [SidebarState.Thread]
}

extension SidebarState.Thread {
  /// First what asks something of the user, then what runs, then unread, then project review, then paused, and last idle.
  public var status: SidebarThreadStatus {
    if approvalCount > 0 || projectStatus == .needsYou { return .needsYou }
    if running || projectStatus == .working { return .running }
    if unread || failed { return .unread }
    if projectStatus == .review { return .review }
    if stopped != nil || projectStatus == .waiting { return .paused }
    return .idle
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
      return [SidebarThreadSection(id: "all", title: s.threads, isAttention: false, threads: list)]
    case .status:
      return SidebarThreadStatus.allCases.compactMap { status in
        let items = list.filter { $0.status == status }
        guard !items.isEmpty else { return nil }
        return SidebarThreadSection(
          id: "status:\(status.rawValue)",
          title: status.label(in: language),
          isAttention: status == .needsYou,
          threads: items)
      }
    case .updated:
      let buckets = updatedBuckets(list, now: now, calendar: calendar, language: language)
      return buckets.filter { !$0.threads.isEmpty }
    case .repository:
      return []
    }
  }

  private func updatedBuckets(
    _ threads: [SidebarState.Thread],
    now: Date,
    calendar: Calendar,
    language: AppLanguage
  ) -> [SidebarThreadSection] {
    let s = language.strings.sidebar
    let today = calendar.startOfDay(for: now)
    let yesterday = calendar.date(byAdding: .day, value: -1, to: today) ?? today
    let week = calendar.date(byAdding: .day, value: -7, to: today) ?? today

    var todayItems: [SidebarState.Thread] = []
    var yesterdayItems: [SidebarState.Thread] = []
    var weekItems: [SidebarState.Thread] = []
    var olderItems: [SidebarState.Thread] = []

    for thread in threads {
      if thread.lastActiveAt >= today {
        todayItems.append(thread)
      } else if thread.lastActiveAt >= yesterday {
        yesterdayItems.append(thread)
      } else if thread.lastActiveAt >= week {
        weekItems.append(thread)
      } else {
        olderItems.append(thread)
      }
    }

    return [
      SidebarThreadSection(id: "updated:today", title: s.updatedToday, isAttention: false, threads: todayItems),
      SidebarThreadSection(id: "updated:yesterday", title: s.updatedYesterday, isAttention: false, threads: yesterdayItems),
      SidebarThreadSection(id: "updated:week", title: s.updatedLast7Days, isAttention: false, threads: weekItems),
      SidebarThreadSection(id: "updated:older", title: s.updatedOlder, isAttention: false, threads: olderItems),
    ]
  }

  /// Repositories for `.repository` grouping, respecting active filters and `groupSort`.
  public func filteredRepositories(
    from repositories: [SidebarState.Repository],
    threads: [SidebarState.Thread]
  ) -> [SidebarState.Repository] {
    let repoFilter = effectiveFilterRepositories(in: repositories)
    let hasThreadFilter = !filterStatuses.isEmpty || !filterProviders.isEmpty
    // Archived threads have no active worktree and must never match the repository's root worktree.
    let matchingWorktrees: Set<String>? =
      hasThreadFilter
      ? Set(threads.filter { !$0.archived && matches($0, repoFilter: repoFilter) }.map(\.worktreePath))
      : nil

    var result: [SidebarState.Repository] = repositories.compactMap { repo in
      if !repoFilter.isEmpty && !repoFilter.contains(repo.cwd) { return nil }
      guard let matchingWorktrees else { return repo }
      var copy = repo
      copy.worktrees = repo.worktrees.filter { matchingWorktrees.contains($0.path) }
      return copy.worktrees.isEmpty ? nil : copy
    }

    if groupSort == .updated {
      var latestByRepo: [String: Date] = [:]
      for thread in threads where !thread.archived {
        let current = latestByRepo[thread.repositoryCwd]
        if current == nil || thread.lastActiveAt > current! {
          latestByRepo[thread.repositoryCwd] = thread.lastActiveAt
        }
      }
      result.sort { a, b in
        let da = latestByRepo[a.cwd] ?? .distantPast
        let db = latestByRepo[b.cwd] ?? .distantPast
        if da != db { return da > db }
        return a.name.localizedStandardCompare(b.name) == .orderedAscending
      }
    }

    return result
  }
}
