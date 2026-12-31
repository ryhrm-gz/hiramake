import Foundation
import Testing

@testable import HiramakeCore

private func makeRepo(
  cwd: String = "/code/app",
  name: String = "app",
  icon: String? = nil,
  worktrees: [String] = []
) -> SidebarState.Repository {
  let wtItems = ([cwd] + worktrees).enumerated().map { idx, path in
    SidebarState.Worktree(
      path: path, label: idx == 0 ? "main" : URL(fileURLWithPath: path).lastPathComponent,
      unnamed: false, naming: false, isRoot: idx == 0,
      runningCount: 0, approvalCount: 0, unreadCount: 0, failedCount: 0,
      stopped: nil, hasSetup: false, setupStatus: nil, deleting: false, projectStatus: nil)
  }
  return SidebarState.Repository(
    cwd: cwd, name: name, disambiguator: nil, icon: icon,
    collapsed: false, creating: false, runningCount: 0, approvalCount: 0, unreadCount: 0, failedCount: 0,
    worktrees: wtItems)
}

private func makeThread(
  id: String,
  repo: String = "/code/app",
  repoName: String = "app",
  worktree: String = "/wt/a",
  provider: ProviderKind = .claude,
  running: Bool = false,
  approvals: Int = 0,
  unread: Bool = false,
  failed: Bool = false,
  stopped: Bool = false,
  projectStatus: ProjectThreadStatus? = nil,
  minutesAgo: Double = 0,
  now: Date = Date(timeIntervalSince1970: 1_750_000_000),
  archived: Bool = false
) -> SidebarState.Thread {
  SidebarState.Thread(
    threadId: id,
    title: "Thread \(id)",
    repositoryCwd: repo,
    repositoryName: repoName,
    worktreePath: worktree,
    worktreeLabel: "wt-\(id)",
    projectStatus: projectStatus,
    provider: provider,
    running: running,
    approvalCount: approvals,
    unread: unread,
    failed: failed,
    stopped: stopped ? SidebarState.Worktree.Stopped(resumesAt: nil) : nil,
    lastActiveAt: now.addingTimeInterval(-minutesAgo * 60),
    archived: archived
  )
}

@Test func threadStatusFollowsPriorityOrder() {
  #expect(makeThread(id: "1", running: true, approvals: 1, unread: true).status == .needsYou)
  #expect(makeThread(id: "2", projectStatus: .needsYou).status == .needsYou)
  #expect(makeThread(id: "3", running: true, unread: true).status == .running)
  #expect(makeThread(id: "4", projectStatus: .working).status == .running)
  #expect(makeThread(id: "5", unread: true).status == .unread)
  #expect(makeThread(id: "6", failed: true).status == .unread)
  #expect(makeThread(id: "7", projectStatus: .review).status == .review)
  #expect(makeThread(id: "8", stopped: true).status == .paused)
  #expect(makeThread(id: "9", projectStatus: .waiting).status == .paused)
  #expect(makeThread(id: "10").status == .idle)
}

@Test func groupsByStatusAndRespectsFilters() {
  let repos = [makeRepo(cwd: "/code/app", worktrees: ["/wt/a"])]
  let threads = [
    makeThread(id: "idle", minutesAgo: 1),
    makeThread(id: "wait", approvals: 1, minutesAgo: 5),
    makeThread(id: "run", provider: .antigravity, running: true, minutesAgo: 3),
    makeThread(id: "unread", unread: true, minutesAgo: 2),
    makeThread(id: "review", projectStatus: .review, minutesAgo: 4),
    makeThread(id: "arch", minutesAgo: 10, archived: true),
  ]

  var options = SidebarViewOptions(groupBy: .status)
  let sections = options.threadSections(from: threads, repositories: repos, language: .ja)
  #expect(sections.map(\.id) == ["status:needsYou", "status:running", "status:unread", "status:review", "status:idle"])
  #expect(sections.first?.isAttention == true)
  #expect(sections.flatMap(\.threads).map(\.threadId) == ["wait", "run", "unread", "review", "idle"])

  options.filterStatuses = [.needsYou, .running]
  #expect(options.filteredThreads(from: threads, repositories: repos).map(\.threadId) == ["run", "wait"])

  options.threadSort = .status
  #expect(options.filteredThreads(from: threads, repositories: repos).map(\.threadId) == ["wait", "run"])

  options.filterProviders = [.antigravity]
  #expect(options.filteredThreads(from: threads, repositories: repos).map(\.threadId) == ["run"])

  options.clearFilters()
  options.showArchived = true
  #expect(options.filteredThreads(from: threads, repositories: repos).map(\.threadId).contains("arch"))
}

@Test func staleRemovedRepositoryFilterDoesNotStrandTheList() {
  let repos = [makeRepo(cwd: "/code/app", worktrees: ["/wt/a"])]
  let threads = [makeThread(id: "t1", repo: "/code/app")]

  var options = SidebarViewOptions(groupBy: .none)
  options.filterRepositories = ["/code/removed"]

  #expect(options.effectiveFilterRepositories(in: repos).isEmpty)
  #expect(!options.hasActiveFilters(in: repos))
  #expect(options.filteredThreads(from: threads, repositories: repos).map(\.threadId) == ["t1"])
  #expect(options.filteredRepositories(from: repos, threads: threads).map(\.cwd) == ["/code/app"])
}

@Test func archivedThreadsNeverMatchRootWorktreeInRepositoryGrouping() {
  let repos = [makeRepo(cwd: "/code/app", worktrees: ["/wt/a"])]
  // Archived thread falls back to repo root as its worktreePath.
  let threads = [
    makeThread(id: "arch", repo: "/code/app", worktree: "/code/app", provider: .antigravity, archived: true),
    makeThread(id: "active", repo: "/code/app", worktree: "/wt/a", provider: .claude, archived: false),
  ]

  var options = SidebarViewOptions(groupBy: .repository)
  options.showArchived = true
  #expect(!options.isArchivedFilterEffective)
  #expect(!options.hasActiveFilters(in: repos))

  options.filterProviders = [.antigravity]
  #expect(options.filteredRepositories(from: repos, threads: threads).isEmpty)
}

@Test func groupsByUpdatedCalendarBuckets() {
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = TimeZone(secondsFromGMT: 0)!
  let now = Date(timeIntervalSince1970: 1_750_000_000) // 2025-06-15 15:06:40 UTC
  let repos = [makeRepo(cwd: "/code/app")]
  let threads = [
    makeThread(id: "t-today", minutesAgo: 30, now: now),
    makeThread(id: "t-yesterday", minutesAgo: 60 * 24, now: now),
    makeThread(id: "t-week", minutesAgo: 60 * 24 * 4, now: now),
    makeThread(id: "t-old", minutesAgo: 60 * 24 * 12, now: now),
  ]
  let options = SidebarViewOptions(groupBy: .updated)
  let sections = options.threadSections(from: threads, repositories: repos, now: now, calendar: calendar, language: .en)
  #expect(sections.map(\.id) == ["updated:today", "updated:yesterday", "updated:week", "updated:older"])
  #expect(sections.map(\.title) == ["Today", "Yesterday", "Last 7 Days", "Older"])
}

@MainActor
@Test func persistsSidebarOptionsWithoutTriggeringAppWideOnChange() async throws {
  try await withTemporaryDefaults { defaults in
    let first = Preferences(defaults)
    var onChangeCount = 0
    first.onChange = { onChangeCount += 1 }
    first.sidebarOptions.groupBy = .status
    first.sidebarOptions.threadSort = .status
    first.sidebarOptions.toggle(.needsYou)
    first.sidebarOptions.showArchived = true

    #expect(onChangeCount == 0)

    let second = Preferences(defaults)
    #expect(second.sidebarOptions.groupBy == .status)
    #expect(second.sidebarOptions.threadSort == .status)
    #expect(second.sidebarOptions.filterStatuses == [.needsYou])
    #expect(second.sidebarOptions.showArchived == true)
  }
}
